-- ===================================================================
-- Purestance — migration 012
-- Every order failed. This is why.
--
-- db/009 decided whether shipping was free like this:
--
--   if (v_subtotal - v_discount) >= v_free_above
--      or (v_coupon is not null and v_coupon.coupon_type = 'free_shipping')
--
-- When no coupon was typed, v_coupon was never assigned, and in
-- PL/pgSQL a RECORD that has not been assigned has no tuple structure
-- yet. Reading one -- even only to ask whether it IS NULL -- raises
--
--   55000  record "v_coupon" is not assigned yet
--
-- SQL's OR is not required to stop at the first true operand, so the
-- left-hand test passing did not save it. Every checkout hit this,
-- and because the error is not our own P0001 class, create-order
-- returned a flat 500 "Could not start checkout."
--
-- The fix is to stop reading the record at all. A plain boolean is set
-- inside the coupon branch, where the record is known to be assigned,
-- and the shipping test reads the boolean. The SELECT INTO is also
-- guarded with FOUND, because validate_coupon returning no row leaves
-- the record unassigned in the same way.
--
-- Nothing else in the function changes.
-- Safe to re-run.
-- ===================================================================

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
  v_free_ship     boolean := false;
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
    /* FOUND first: validate_coupon returning no row leaves v_coupon
       unassigned, and touching any field of it raises 55000. */
    if found and coalesce(v_coupon.valid, false) then
      v_discount := v_coupon.discount;
      v_free_ship := (v_coupon.coupon_type = 'free_shipping');
      update orders set coupon_code = upper(trim(p_coupon_code)) where id = v_order_id;
    end if;
  end if;

  v_discount := least(v_discount + v_bundle, v_subtotal);

  -- ---- shipping ----
  select value into v_ship_cfg from settings where key = 'shipping';
  v_free_above := coalesce((v_ship_cfg->>'free_above')::numeric, 2000);
  v_flat_rate  := coalesce((v_ship_cfg->>'flat_rate')::numeric, 99);

  if (v_subtotal - v_discount) >= v_free_above or v_free_ship then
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

-- The browser never calls this; only the Edge Function's service role.
revoke execute on function create_pending_order(jsonb, text, text, jsonb, jsonb, text, uuid, text, text)
  from anon, authenticated, public;

-- ===================================================================
-- Done.
-- ===================================================================
