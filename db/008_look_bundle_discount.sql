-- ===================================================================
-- Purestance — migration 008
-- A real, admin-controlled look bundle discount.
--
-- The runway panel advertised "Bundle all 3 and save 10%" and a struck
-- through total, but nothing applied it: checkout recomputes every
-- price from this database, where no such rule existed. A customer was
-- quoted the discounted figure and charged the full one.
--
-- The percentage now lives in settings->'pricing'->'look_bundle_percent'
-- and DEFAULTS TO 0, so nothing is promised until the admin sets it.
-- The storefront reads the same number, so the figure shown and the
-- figure charged come from one source.
--
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. The setting. Default 0 = no bundle offer, nothing advertised.
-- ------------------------------------------------------------------
insert into settings (key, value)
values ('pricing', jsonb_build_object('look_bundle_percent', 0))
on conflict (key) do update
  set value = settings.value || jsonb_build_object(
    'look_bundle_percent',
    coalesce(settings.value->'look_bundle_percent', to_jsonb(0))
  );

-- ------------------------------------------------------------------
-- 2. How much bundle discount an order has earned.
--
--    A look qualifies when EVERY product in it is present in the
--    order. The discount is the percentage of one unit of each of
--    those products, at the price actually charged on the line.
--
--    Each order line can only be consumed by one look, so two looks
--    sharing a product cannot both discount the same garment. Looks
--    are considered in `position` order, which is the order the admin
--    arranged them in, so the outcome is deterministic rather than
--    depending on row order.
-- ------------------------------------------------------------------
create or replace function look_bundle_discount(p_order_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_percent  numeric;
  v_total    numeric := 0;
  v_look     record;
  v_pid      uuid;
  v_item     record;
  v_consumed uuid[] := '{}';   -- order_items already used by a look
  v_picked   uuid[];
  v_sum      numeric;
  v_ok       boolean;
begin
  select coalesce((value->>'look_bundle_percent')::numeric, 0)
    into v_percent
    from settings where key = 'pricing';

  if coalesce(v_percent, 0) <= 0 then
    return 0;
  end if;
  -- Never let a mistyped setting discount more than the goods are worth.
  v_percent := least(v_percent, 100);

  for v_look in
    select l.id from looks l where l.is_published order by l.position, l.id
  loop
    v_picked := '{}';
    v_sum    := 0;
    v_ok     := true;

    for v_pid in
      select distinct lp.product_id
        from look_products lp
       where lp.look_id = v_look.id
         and lp.product_id is not null
    loop
      -- cheapest unconsumed line for this product, so the discount is
      -- never inflated by picking the dearest variant
      select oi.id, oi.unit_price
        into v_item
        from order_items oi
        join product_variants pv on pv.id = oi.variant_id
       where oi.order_id = p_order_id
         and pv.product_id = v_pid
         and not (oi.id = any(v_consumed))
         and not (oi.id = any(v_picked))
       order by oi.unit_price asc
       limit 1;

      if not found then
        v_ok := false;
        exit;                       -- this look is incomplete
      end if;

      v_picked := v_picked || v_item.id;
      v_sum    := v_sum + v_item.unit_price;
    end loop;

    -- A look with no products must never count as "complete".
    if v_ok and array_length(v_picked, 1) > 0 then
      v_consumed := v_consumed || v_picked;
      v_total    := v_total + (v_sum * v_percent / 100.0);
    end if;
  end loop;

  return round(v_total, 2);
end $$;

revoke execute on function look_bundle_discount(uuid) from anon, public;
grant execute on function look_bundle_discount(uuid) to authenticated;

-- ------------------------------------------------------------------
-- 3. Apply it inside create_pending_order.
--
--    Only the totals block changes. Everything above it — the
--    per-line validation, the stock check and the pricing from
--    product_variants — is byte-for-byte what db/004 established,
--    because that is the part that stops a tampered browser setting
--    its own price.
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
  v_bundle        numeric(10,2) := 0;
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

  -- ---- look bundle, computed from the lines just written ----
  v_bundle := coalesce(look_bundle_discount(v_order_id), 0);

  -- ---- coupon, re-validated server side ----
  -- Validated against the undiscounted subtotal so a coupon's minimum
  -- spend means what the customer actually spent on goods.
  if p_coupon_code is not null and length(trim(p_coupon_code)) > 0 then
    select * into v_coupon from validate_coupon(p_coupon_code, v_subtotal);
    if v_coupon.valid then
      v_discount := v_coupon.discount;
      update orders set coupon_code = upper(trim(p_coupon_code)) where id = v_order_id;
    end if;
  end if;

  -- A coupon and a bundle can stack, but never past the value of the
  -- goods: otherwise shipping alone could make the total negative.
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

-- Same lockdown db/004 set: only the Edge Function's service role may
-- call this. The browser never reaches it directly.
revoke execute on function create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text)
  from anon, authenticated, public;
