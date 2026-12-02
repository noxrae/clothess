-- ===================================================================
-- Purestance — migration 009
-- Cash on Delivery.
--
-- A large share of first-time Indian shoppers will not pay online at a
-- store they have not bought from before. COD is also the only order
-- path that works with no payment gateway at all, so the shop can take
-- real orders before Razorpay is live.
--
-- Shape of a COD order:
--   status         = 'confirmed'   (it is a real order; go and pack it)
--   payment_status = 'pending'     (no money yet)
--   payment_method = 'cod'
-- When the courier hands over the cash, the admin presses "Cash
-- collected" and payment_status becomes 'paid'. No new enum values are
-- needed, so nothing that already reads these columns has to change.
--
-- Stock is decremented when the COD order is confirmed, exactly as it
-- is when a card payment is captured. The goods are committed either
-- way, and a COD order that is never paid is handled by cancelling it,
-- which is what fail_order and the Cancelled status are for.
--
-- COD is OFF by default. Nothing changes until the admin turns it on.
--
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. How the order was paid for, and the COD handling fee.
--
--    cod_fee gets its own column rather than being folded into
--    shipping_total: the customer is told it is a COD charge, the
--    invoice has to show it as one, and a refund must be able to tell
--    the two apart.
-- ------------------------------------------------------------------
alter table orders add column if not exists payment_method text not null default 'online';
alter table orders add column if not exists cod_fee numeric(10,2) not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_payment_method_check') then
    alter table orders add constraint orders_payment_method_check
      check (payment_method in ('online', 'cod'));
  end if;
end $$;

-- ------------------------------------------------------------------
-- 2. The settings the admin controls. Defaults keep COD switched off.
--
--    cod_max exists because COD carries real risk: a refused delivery
--    costs the shipping both ways and the goods come back unsellable
--    if they have been opened. Most Indian stores cap it.
-- ------------------------------------------------------------------
insert into settings (key, value)
values ('payments', jsonb_build_object(
  'cod_enabled', false,
  'cod_fee',     0,
  'cod_min',     0,
  'cod_max',     0        -- 0 means "no upper limit"
))
on conflict (key) do update
  set value = jsonb_build_object(
    'cod_enabled', coalesce(settings.value->'cod_enabled', to_jsonb(false)),
    'cod_fee',     coalesce(settings.value->'cod_fee',     to_jsonb(0)),
    'cod_min',     coalesce(settings.value->'cod_min',     to_jsonb(0)),
    'cod_max',     coalesce(settings.value->'cod_max',     to_jsonb(0))
  ) || settings.value;

-- ------------------------------------------------------------------
-- 3. create_pending_order, now aware of how the customer intends to pay.
--
--    Everything above the totals block is byte-for-byte what db/004
--    established and db/008 kept: the per-line validation, the stock
--    check and the pricing read from product_variants. That is the
--    part that stops a tampered browser setting its own price, so it
--    is not touched.
--
--    The COD rules are enforced HERE, not in the Edge Function and
--    certainly not in the browser, because this is the only place that
--    knows the real total.
-- ------------------------------------------------------------------
create or replace function create_pending_order(
  p_items            jsonb,
  p_email            text,
  p_phone            text,
  p_shipping_address jsonb,
  p_billing_address  jsonb default null,
  p_coupon_code      text default null,
  p_user_id          uuid default null,
  p_customer_note    text default null,
  p_payment_method   text default 'online'
)
returns table (order_id uuid, order_number text, grand_total numeric, currency text, payment_method text)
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
  v_bundle        numeric(10,2) := 0;
  v_shipping      numeric(10,2) := 0;
  v_tax           numeric(10,2) := 0;
  v_cod_fee       numeric(10,2) := 0;
  v_grand         numeric(10,2) := 0;
  v_variant_title text;
  v_image         text;
  v_coupon        record;
  v_ship_cfg      jsonb;
  v_pay_cfg       jsonb;
  v_free_above    numeric;
  v_flat_rate     numeric;
  v_method        text;
  v_goods         numeric(10,2);
  v_cod_min       numeric;
  v_cod_max       numeric;
begin
  v_method := lower(coalesce(nullif(trim(p_payment_method), ''), 'online'));
  if v_method not in ('online', 'cod') then
    raise exception 'Unknown payment method.' using errcode = 'P0001';
  end if;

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
    shipping_address, billing_address, customer_note, currency, payment_method
  ) values (
    v_number, p_user_id, lower(trim(p_email)), p_phone, 'pending', 'pending',
    p_shipping_address, coalesce(p_billing_address, p_shipping_address),
    p_customer_note, 'INR', v_method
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

  -- ---- look bundle, computed from the lines just written ----
  v_bundle := coalesce(look_bundle_discount(v_order_id), 0);

  -- ---- coupon, re-validated server side ----
  if p_coupon_code is not null and length(trim(p_coupon_code)) > 0 then
    select * into v_coupon from validate_coupon(p_coupon_code, v_subtotal);
    if v_coupon.valid then
      v_discount := v_coupon.discount;
      update orders set coupon_code = upper(trim(p_coupon_code)) where id = v_order_id;
    end if;
  end if;

  v_discount := least(v_discount + v_bundle, v_subtotal);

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

  -- ---- cash on delivery ----
  -- Checked against the value of the GOODS after discount, which is the
  -- figure the limits are meant to be about, not the figure inflated by
  -- shipping and the COD fee itself.
  if v_method = 'cod' then
    select value into v_pay_cfg from settings where key = 'payments';

    if not coalesce((v_pay_cfg->>'cod_enabled')::boolean, false) then
      raise exception 'Cash on delivery is not available at the moment.'
        using errcode = 'P0001';
    end if;

    v_goods   := v_subtotal - v_discount;
    v_cod_min := coalesce((v_pay_cfg->>'cod_min')::numeric, 0);
    v_cod_max := coalesce((v_pay_cfg->>'cod_max')::numeric, 0);

    if v_cod_min > 0 and v_goods < v_cod_min then
      raise exception 'Cash on delivery needs an order of at least %. Please pay online instead.',
        to_char(v_cod_min, 'FM999999990') using errcode = 'P0001';
    end if;
    if v_cod_max > 0 and v_goods > v_cod_max then
      raise exception 'Cash on delivery is not available above %. Please pay online instead.',
        to_char(v_cod_max, 'FM999999990') using errcode = 'P0001';
    end if;

    v_cod_fee := greatest(0, coalesce((v_pay_cfg->>'cod_fee')::numeric, 0));
  end if;

  v_grand := round(v_subtotal - v_discount + v_shipping + v_cod_fee, 2);
  if v_grand < 1 then
    raise exception 'Order total is too small to charge.' using errcode = 'P0001';
  end if;

  update orders set
    subtotal = v_subtotal, discount_total = v_discount,
    shipping_total = v_shipping, tax_total = v_tax,
    cod_fee = v_cod_fee, grand_total = v_grand
  where id = v_order_id;

  insert into order_events (order_id, status, note)
  values (v_order_id, 'pending',
    case when v_method = 'cod'
         then 'Cash on delivery order started'
         else 'Order created, awaiting payment' end);

  return query select v_order_id, v_number, v_grand, 'INR'::text, v_method;
end $$;

-- Only the Edge Function's service role may call this. The browser
-- never reaches it directly. Both signatures are revoked: the 8-argument
-- one from db/004 and db/008 may still exist alongside the new one.
revoke execute on function create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text)
  from anon, authenticated, public;
revoke execute on function create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text, text)
  from anon, authenticated, public;

-- The old 8-argument version would now write orders with no payment
-- method recorded. Drop it so there is exactly one way to create an
-- order and no stale overload can be reached by mistake.
drop function if exists create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text);

-- ------------------------------------------------------------------
-- 4. Confirm a COD order.
--
--    Does what confirm_order_payment does, minus the money: commits the
--    stock, redeems the coupon, and moves the order into the packing
--    queue. payment_status stays 'pending' because no cash has been
--    handed over yet.
--
--    Idempotent on placed_at, so a retried Edge Function call cannot
--    decrement the same stock twice.
-- ------------------------------------------------------------------
create or replace function confirm_cod_order(p_order_id uuid)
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
  if v_order.payment_method <> 'cod' then
    raise exception 'That order is not a cash on delivery order.' using errcode = 'P0001';
  end if;

  if v_order.placed_at is not null then
    return query select true, true, v_order.order_number;
    return;
  end if;

  for v_item in select * from order_items where order_id = p_order_id loop
    if v_item.variant_id is null then continue; end if;

    update product_variants
       set stock_quantity = stock_quantity - v_item.quantity
     where id = v_item.variant_id
    returning stock_quantity into v_left;

    if v_left < 0 then
      raise exception 'Sold out while the order was being placed: %', v_item.product_title
        using errcode = 'P0002';
    end if;

    insert into inventory_movements (variant_id, delta, reason, reference_id, note)
    values (v_item.variant_id, -v_item.quantity, 'order', p_order_id,
            'COD order ' || v_order.order_number);
  end loop;

  update orders
     set status    = 'confirmed',
         placed_at = now()
   where id = p_order_id;

  if v_order.coupon_code is not null then
    update coupons set used_count = used_count + 1
     where upper(code) = upper(v_order.coupon_code);
    insert into coupon_redemptions (coupon_id, order_id, user_id, amount)
    select c.id, p_order_id, v_order.user_id, v_order.discount_total
      from coupons c where upper(c.code) = upper(v_order.coupon_code)
    on conflict do nothing;
  end if;

  insert into order_events (order_id, status, note)
  values (p_order_id, 'confirmed', 'Cash on delivery order confirmed');

  return query select true, false, v_order.order_number;
end $$;

revoke execute on function confirm_cod_order(uuid) from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 5. The admin records the cash the courier handed over.
--
--    is_admin() is checked inside the definer, so granting it to
--    `authenticated` does not let a customer mark their own COD order
--    paid.
-- ------------------------------------------------------------------
create or replace function mark_cod_collected(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_order orders%rowtype;
begin
  if not is_admin() then
    raise exception 'Only an administrator may record a payment'
      using errcode = '42501';
  end if;

  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'cod' then
    raise exception 'That order is not a cash on delivery order.' using errcode = 'P0001';
  end if;
  if v_order.payment_status = 'paid' then
    return;                                  -- already recorded
  end if;

  update orders set payment_status = 'paid' where id = p_order_id;

  insert into payments (
    order_id, provider, amount, currency, status, method
  ) values (
    p_order_id, 'cod', v_order.grand_total, v_order.currency, 'captured', 'cash'
  );

  insert into order_events (order_id, status, note)
  values (p_order_id, v_order.status::text, 'Cash collected on delivery');
end $$;

revoke execute on function mark_cod_collected(uuid) from anon, public;
grant execute on function mark_cod_collected(uuid) to authenticated;

-- ------------------------------------------------------------------
-- 6. The storefront must know whether to offer COD, and on what terms,
--    before the customer gets to the payment step. Only the four public
--    facts are exposed; `settings` itself stays admin-only.
-- ------------------------------------------------------------------
create or replace function cod_terms()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'enabled', coalesce((value->>'cod_enabled')::boolean, false),
    'fee',     coalesce((value->>'cod_fee')::numeric, 0),
    'min',     coalesce((value->>'cod_min')::numeric, 0),
    'max',     coalesce((value->>'cod_max')::numeric, 0)
  )
  from settings where key = 'payments';
$$;

grant execute on function cod_terms() to anon, authenticated;

-- ------------------------------------------------------------------
-- 7. get_order_receipt must show how the order is being paid for, or
--    the confirmation page cannot tell a COD customer what to keep
--    ready for the courier.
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
    'payment_method',v_order.payment_method,
    'subtotal',      v_order.subtotal,
    'discount_total',v_order.discount_total,
    'shipping_total',v_order.shipping_total,
    'cod_fee',       v_order.cod_fee,
    'grand_total',   v_order.grand_total,
    'currency',      v_order.currency,
    'placed_at',     v_order.placed_at,
    'shipping_address', v_order.shipping_address,
    'items',         v_items
  );
end $$;

grant execute on function get_order_receipt(uuid, text) to anon, authenticated;
