-- ------------------------------------------------------------------
-- 015  Campaign pages — festival and special sales.
--
-- A campaign is a ROW, not a file. It groups products that already
-- exist, gives them a page of their own with its own banner and copy,
-- and takes a percentage off while it runs.
--
-- The important property: a campaign only ever REFERENCES products.
-- They stay in the normal shop the whole time, with their own stock,
-- edited in one place. So ending a campaign moves nothing and cleans up
-- nothing — the page stops resolving and the shop is exactly as it was.
-- There is no state in which a product is in limbo, and no way for a
-- campaign to strand stock.
--
-- The product's own price is never edited either. The discount lives on
-- the campaign, so when it ends the real price is simply what it always
-- was.
--
-- Safe to run twice.
-- ------------------------------------------------------------------

-- "Safe to run twice" has to include the type. CREATE TYPE has no
-- IF NOT EXISTS, so ask first.
do $$
begin
  if not exists (select 1 from pg_type where typname = 'campaign_state') then
    create type campaign_state as enum ('draft', 'live', 'ended');
  end if;
end $$;

create table if not exists campaigns (
  id               uuid primary key default uuid_generate_v4(),
  slug             text not null unique,
  title            text not null,
  headline         text,
  blurb            text,
  banner_url       text,
  accent_colour    text,
  discount_percent numeric(5,2) not null default 0
                     check (discount_percent >= 0 and discount_percent <= 90),
  starts_at        timestamptz,
  ends_at          timestamptz,
  state            campaign_state not null default 'draft',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists campaign_products (
  campaign_id uuid not null references campaigns on delete cascade,
  product_id  uuid not null references products  on delete cascade,
  position    int  not null default 0,
  primary key (campaign_id, product_id)
);
create index if not exists campaign_products_product_idx
  on campaign_products (product_id);

-- ------------------------------------------------------------------
-- When is a campaign actually running?
--
-- Both things must hold: the admin has set it live, AND the clock is
-- inside its window. state is the hard override, so a campaign can be
-- stopped instantly without anyone editing dates at midnight; the dates
-- do the routine switching so nobody has to be awake for it.
--
-- A null start means "from now", a null end means "until stopped".
-- ------------------------------------------------------------------
create or replace function campaign_running(
  p_state campaign_state, p_starts_at timestamptz, p_ends_at timestamptz
) returns boolean
language sql
immutable
as $$
  select p_state = 'live'
     and (p_starts_at is null or p_starts_at <= now())
     and (p_ends_at   is null or p_ends_at   >  now());
$$;

-- The discount in force for one product, as a percentage. Where two
-- campaigns cover the same product the shopper gets the better one --
-- the alternative is for the answer to depend on row order, which is no
-- answer at all.
create or replace function active_campaign_percent(p_product_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(c.discount_percent), 0)
    from campaign_products cp
    join campaigns c on c.id = cp.campaign_id
   where cp.product_id = p_product_id
     and campaign_running(c.state, c.starts_at, c.ends_at);
$$;

-- The price a piece actually sells for right now.
create or replace function effective_variant_price(p_variant_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select round(v.price * (1 - active_campaign_percent(v.product_id) / 100.0), 2)
    from product_variants v
   where v.id = p_variant_id;
$$;

-- ------------------------------------------------------------------
-- Row level security
--
-- The browser may read a campaign only while it is running. A draft or
-- an ended one is invisible to the storefront, so an unfinished Diwali
-- page cannot be found by guessing its address before you publish it.
-- ------------------------------------------------------------------
alter table campaigns         enable row level security;
alter table campaign_products enable row level security;

drop policy if exists "public reads running campaigns" on campaigns;
create policy "public reads running campaigns" on campaigns
  for select using (campaign_running(state, starts_at, ends_at));

drop policy if exists "admin manages campaigns" on campaigns;
create policy "admin manages campaigns" on campaigns
  for all using (is_admin()) with check (is_admin());

drop policy if exists "public reads running campaign products" on campaign_products;
create policy "public reads running campaign products" on campaign_products
  for select using (exists (
    select 1 from campaigns c
     where c.id = campaign_id
       and campaign_running(c.state, c.starts_at, c.ends_at)
  ));

drop policy if exists "admin manages campaign products" on campaign_products;
create policy "admin manages campaign products" on campaign_products
  for all using (is_admin()) with check (is_admin());

-- keep updated_at honest
create or replace function touch_campaign()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists campaigns_touch on campaigns;
create trigger campaigns_touch before update on campaigns
  for each row execute function touch_campaign();

-- ------------------------------------------------------------------
-- Charge the campaign price.
--
-- This is the function db/012 installed, with one change: a line is
-- priced at the campaign price rather than the raw variant price.
--
-- Note the signature. db/004 and db/008 defined an EIGHT-argument
-- version; db/009 added p_payment_method and db/012 refined that
-- nine-argument one, which is what the create-order Edge Function
-- actually calls. Both still existed, so `create or replace` on the
-- old shape would have left the live function untouched -- campaigns
-- would have shown a sale price and charged the full one. The stale
-- overload is dropped below so the ambiguity cannot bite again.
-- ------------------------------------------------------------------
drop function if exists create_pending_order(
  jsonb, text, text, jsonb, jsonb, text, uuid, text);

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
  v_unit          numeric(10,2);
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

    -- The campaign price, as it stands this second. Never the price
    -- the page quoted: a tab left open since last week must not be
    -- able to buy at a festival price after the festival has ended.
    v_unit := round(
      v_variant.price * (1 - active_campaign_percent(v_variant.product_id) / 100.0), 2);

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
      v_image, v_unit, v_qty, v_unit * v_qty
    );

    v_subtotal := v_subtotal + (v_unit * v_qty);
    v_tax := v_tax + round(v_unit * v_qty * coalesce(v_product.tax_rate, 0) / 100.0, 2);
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
