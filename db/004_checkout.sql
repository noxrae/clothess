-- ===================================================================
-- Purestance — migration 004: checkout
--
-- Totals and stock are computed in the database, never in the browser
-- and never from what the client posts. A checkout that trusts the
-- client is a checkout that can be bought from for ₹1.
--
-- Both functions below are SECURITY DEFINER and callable only by the
-- service role (the Edge Functions), never by anon or authenticated.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. Build an order from a client-supplied basket.
--
--    p_items is [{"variant_id":"<uuid>","quantity":2}, ...] — the only
--    thing taken from the browser is WHICH variant and HOW MANY. Every
--    price is read from product_variants, so a tampered payload cannot
--    change what is charged.
--
--    Stock is checked but NOT yet decremented: the customer has not
--    paid. Holding stock at this point would let anyone empty the shop
--    by opening checkout repeatedly.
-- ------------------------------------------------------------------
create or replace function create_pending_order(
  p_items            jsonb,
  p_email            text,
  p_phone            text,
  p_shipping_address jsonb,
  p_billing_address  jsonb default null,
  p_coupon_code      text default null,
  p_user_id          uuid default null,
  p_customer_note    text default null
)
returns table (order_id uuid, order_number text, grand_total numeric, currency text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id      uuid;
  v_number        text;
  v_item          jsonb;
  v_variant       product_variants%rowtype;
  v_product       products%rowtype;
  v_qty           int;
  v_subtotal      numeric(10,2) := 0;
  v_discount      numeric(10,2) := 0;
  v_shipping      numeric(10,2) := 0;
  v_tax           numeric(10,2) := 0;
  v_grand         numeric(10,2) := 0;
  v_variant_title text;
  v_image         text;
  v_coupon        record;
  v_ship_cfg      jsonb;
  v_free_above    numeric;
  v_flat_rate     numeric;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Your bag is empty.' using errcode = 'P0001';
  end if;
  if p_email is null or p_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    raise exception 'A valid email address is required.' using errcode = 'P0001';
  end if;
  if p_shipping_address is null then
    raise exception 'A delivery address is required.' using errcode = 'P0001';
  end if;

  v_number := next_order_number();

  insert into orders (
    order_number, user_id, email, phone, status, payment_status,
    shipping_address, billing_address, customer_note, currency
  ) values (
    v_number, p_user_id, lower(trim(p_email)), p_phone, 'pending', 'pending',
    p_shipping_address, coalesce(p_billing_address, p_shipping_address),
    p_customer_note, 'INR'
  ) returning id into v_order_id;

  -- ---- line items, priced from the database ----
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := greatest(1, least(20, coalesce((v_item->>'quantity')::int, 1)));

    select * into v_variant from product_variants
     where id = (v_item->>'variant_id')::uuid;
    if not found then
      raise exception 'One of the pieces in your bag is no longer available.'
        using errcode = 'P0001';
    end if;
    if not v_variant.is_active then
      raise exception 'A piece in your bag is no longer on sale.' using errcode = 'P0001';
    end if;
    if v_variant.stock_quantity < v_qty then
      raise exception 'Only % left of one of your pieces.', v_variant.stock_quantity
        using errcode = 'P0001';
    end if;

    select * into v_product from products where id = v_variant.product_id;
    if not found or v_product.status <> 'active' then
      raise exception 'A piece in your bag is no longer on sale.' using errcode = 'P0001';
    end if;

    select pov.value into v_variant_title
      from variant_option_values vov
      join product_option_values pov on pov.id = vov.option_value_id
     where vov.variant_id = v_variant.id
     limit 1;

    select url into v_image
      from product_images
     where product_id = v_product.id
     order by is_primary desc, position asc
     limit 1;

    insert into order_items (
      order_id, variant_id, product_title, variant_title, sku,
      image_url, unit_price, quantity, line_total
    ) values (
      v_order_id, v_variant.id, v_product.title, v_variant_title, v_variant.sku,
      v_image, v_variant.price, v_qty, v_variant.price * v_qty
    );

    v_subtotal := v_subtotal + (v_variant.price * v_qty);
    v_tax := v_tax + round(v_variant.price * v_qty * coalesce(v_product.tax_rate, 0) / 100.0, 2);
  end loop;

  -- ---- coupon, re-validated server side ----
  if p_coupon_code is not null and length(trim(p_coupon_code)) > 0 then
    select * into v_coupon from validate_coupon(p_coupon_code, v_subtotal);
    if v_coupon.valid then
      v_discount := v_coupon.discount;
      update orders set coupon_code = upper(trim(p_coupon_code)) where id = v_order_id;
    end if;
  end if;

  -- ---- shipping ----
  select value into v_ship_cfg from settings where key = 'shipping';
  v_free_above := coalesce((v_ship_cfg->>'free_above')::numeric, 2000);
  v_flat_rate  := coalesce((v_ship_cfg->>'flat_rate')::numeric, 99);

  if (v_subtotal - v_discount) >= v_free_above
     or (v_coupon is not null and v_coupon.coupon_type = 'free_shipping') then
    v_shipping := 0;
  else
    v_shipping := v_flat_rate;
  end if;

  v_grand := round(v_subtotal - v_discount + v_shipping, 2);
  if v_grand < 1 then
    raise exception 'Order total is too small to charge.' using errcode = 'P0001';
  end if;

  update orders set
    subtotal = v_subtotal, discount_total = v_discount,
    shipping_total = v_shipping, tax_total = v_tax, grand_total = v_grand
  where id = v_order_id;

  insert into order_events (order_id, status, note)
  values (v_order_id, 'pending', 'Order created, awaiting payment');

  return query select v_order_id, v_number, v_grand, 'INR'::text;
end $$;

revoke execute on function create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text)
  from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 2. Confirm a verified payment.
--
--    One transaction: mark paid, decrement stock, write the audit
--    trail, redeem the coupon. If any line has sold out in the
--    meantime the whole thing rolls back and the caller refunds —
--    far better than a paid order we cannot fulfil.
--
--    Idempotent: calling it twice for the same order is a no-op, which
--    matters because the browser callback AND the webhook both fire.
-- ------------------------------------------------------------------
create or replace function confirm_order_payment(
  p_order_id            uuid,
  p_provider_payment_id text,
  p_provider_order_id   text,
  p_method              text default null,
  p_raw                 jsonb default null
)
returns table (ok boolean, already boolean, order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_item  order_items%rowtype;
  v_left  int;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;

  if v_order.payment_status = 'paid' then
    return query select true, true, v_order.order_number;   -- already done
    return;
  end if;

  for v_item in select * from order_items where order_id = p_order_id loop
    if v_item.variant_id is null then continue; end if;

    update product_variants
       set stock_quantity = stock_quantity - v_item.quantity
     where id = v_item.variant_id
    returning stock_quantity into v_left;

    if v_left < 0 then
      raise exception 'Sold out while payment was in progress: %', v_item.product_title
        using errcode = 'P0002';
    end if;

    insert into inventory_movements (variant_id, delta, reason, reference_id, note)
    values (v_item.variant_id, -v_item.quantity, 'order', p_order_id,
            'Order ' || v_order.order_number);
  end loop;

  update orders
     set payment_status = 'paid',
         status         = 'confirmed',
         placed_at      = now()
   where id = p_order_id;

  insert into payments (
    order_id, provider, provider_order_id, provider_payment_id,
    amount, currency, status, method, raw_payload
  ) values (
    p_order_id, 'razorpay', p_provider_order_id, p_provider_payment_id,
    v_order.grand_total, v_order.currency, 'captured', p_method, p_raw
  )
  on conflict (provider_payment_id) do nothing;

  if v_order.coupon_code is not null then
    update coupons set used_count = used_count + 1
     where upper(code) = upper(v_order.coupon_code);
    insert into coupon_redemptions (coupon_id, order_id, user_id, amount)
    select c.id, p_order_id, v_order.user_id, v_order.discount_total
      from coupons c where upper(c.code) = upper(v_order.coupon_code)
    on conflict do nothing;
  end if;

  insert into order_events (order_id, status, note)
  values (p_order_id, 'confirmed', 'Payment verified');

  return query select true, false, v_order.order_number;
end $$;

revoke execute on function confirm_order_payment(uuid, text, text, text, jsonb)
  from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 3. Release a failed or abandoned order.
-- ------------------------------------------------------------------
create or replace function fail_order(p_order_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update orders
     set payment_status = 'failed', status = 'cancelled'
   where id = p_order_id and payment_status = 'pending';

  if found then
    insert into order_events (order_id, status, note)
    values (p_order_id, 'cancelled', coalesce(p_reason, 'Payment failed'));
  end if;
end $$;

revoke execute on function fail_order(uuid, text) from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 4. coupon_redemptions was referenced by the schema but never created.
-- ------------------------------------------------------------------
create table if not exists coupon_redemptions (
  id         uuid primary key default uuid_generate_v4(),
  coupon_id  uuid not null references coupons on delete cascade,
  order_id   uuid not null references orders on delete cascade,
  user_id    uuid references profiles on delete set null,
  amount     numeric(10,2) not null default 0,
  created_at timestamptz not null default now(),
  unique (coupon_id, order_id)
);

alter table coupon_redemptions enable row level security;

drop policy if exists "admin full access" on coupon_redemptions;
create policy "admin full access" on coupon_redemptions
  for all using (is_admin()) with check (is_admin());

-- ------------------------------------------------------------------
-- 5. A customer must be able to read back the order they just placed,
--    including as a guest who has no account. The Edge Function hands
--    the browser the order id; this lets that one order be fetched.
-- ------------------------------------------------------------------
create or replace function get_order_receipt(p_order_id uuid, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_order orders%rowtype; v_items jsonb;
begin
  select * into v_order from orders
   where id = p_order_id and lower(email) = lower(trim(p_email));
  if not found then
    return null;                                   -- do not reveal which part was wrong
  end if;

  select coalesce(jsonb_agg(to_jsonb(oi) - 'order_id'), '[]'::jsonb)
    into v_items from order_items oi where oi.order_id = p_order_id;

  return jsonb_build_object(
    'order_number',  v_order.order_number,
    'status',        v_order.status,
    'payment_status',v_order.payment_status,
    'subtotal',      v_order.subtotal,
    'discount_total',v_order.discount_total,
    'shipping_total',v_order.shipping_total,
    'grand_total',   v_order.grand_total,
    'currency',      v_order.currency,
    'placed_at',     v_order.placed_at,
    'shipping_address', v_order.shipping_address,
    'items',         v_items
  );
end $$;

grant execute on function get_order_receipt(uuid, text) to anon, authenticated;
