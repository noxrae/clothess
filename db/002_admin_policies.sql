-- ===================================================================
-- Purestance — migration 002
-- Fixes two problems found by probing the live project:
--   1. schema.sql wrote only SELECT policies. With RLS on, the admin
--      panel (a browser app using the publishable key) could not
--      INSERT/UPDATE/DELETE anything. Admin write policies added here.
--   2. The `pages` and `settings` seed rows were not inserted.
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. RLS on, explicitly, for every table. Never rely on a default.
-- ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','addresses','categories','products','product_images',
    'product_tags','product_options','product_option_values',
    'product_variants','variant_option_values','looks','look_products',
    'home_sections','carts','cart_items','wishlist_items','coupons',
    'shipping_zones','shipping_rates','orders','order_items',
    'order_events','shipments','payments','refunds','webhook_events',
    'inventory_movements','reviews','pages','settings',
    'newsletter_subscribers'
  ] loop
    execute format('alter table %I enable row level security;', t);
  end loop;
end $$;

-- ------------------------------------------------------------------
-- 2. Admin full access.
--    is_admin() covers role in ('admin','staff'). One policy per table,
--    dropped first so this migration is idempotent.
-- ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','addresses','categories','products','product_images',
    'product_tags','product_options','product_option_values',
    'product_variants','variant_option_values','looks','look_products',
    'home_sections','coupons','shipping_zones','shipping_rates',
    'orders','order_items','order_events','shipments','payments',
    'refunds','webhook_events','inventory_movements','reviews',
    'pages','settings','newsletter_subscribers','carts','cart_items'
  ] loop
    execute format('drop policy if exists "admin full access" on %I;', t);
    execute format(
      'create policy "admin full access" on %I
         for all using (is_admin()) with check (is_admin());', t);
  end loop;
end $$;

-- ------------------------------------------------------------------
-- 3. Public read for the catalog tables schema.sql missed.
--    Without these the storefront cannot render images, options or
--    size values at all.
-- ------------------------------------------------------------------
drop policy if exists "public reads product images" on product_images;
create policy "public reads product images" on product_images
  for select using (exists (
    select 1 from products p
    where p.id = product_id and (p.status = 'active' or is_admin())
  ));

drop policy if exists "public reads product tags" on product_tags;
create policy "public reads product tags" on product_tags
  for select using (true);

drop policy if exists "public reads options" on product_options;
create policy "public reads options" on product_options
  for select using (true);

drop policy if exists "public reads option values" on product_option_values;
create policy "public reads option values" on product_option_values
  for select using (true);

drop policy if exists "public reads variant option values" on variant_option_values;
create policy "public reads variant option values" on variant_option_values
  for select using (true);

drop policy if exists "public reads shipping zones" on shipping_zones;
create policy "public reads shipping zones" on shipping_zones
  for select using (is_active or is_admin());

drop policy if exists "public reads shipping rates" on shipping_rates;
create policy "public reads shipping rates" on shipping_rates
  for select using (is_active or is_admin());

drop policy if exists "public reads published pages" on pages;
create policy "public reads published pages" on pages
  for select using (is_published or is_admin());

-- Settings: only the storefront-safe keys are public.
-- Payment config stays admin-only. Secrets never belong in this table.
drop policy if exists "public reads safe settings" on settings;
create policy "public reads safe settings" on settings
  for select using (key in ('store','shipping') or is_admin());

-- Anyone may subscribe to the newsletter, nobody may read the list.
drop policy if exists "anyone subscribes" on newsletter_subscribers;
create policy "anyone subscribes" on newsletter_subscribers
  for insert with check (true);

-- ------------------------------------------------------------------
-- 4. Coupon validation without leaking the coupon list.
--    A shopper must never be able to SELECT * from coupons and read
--    every code. This function checks one code and returns only the
--    discount it produces.
-- ------------------------------------------------------------------
create or replace function validate_coupon(p_code text, p_subtotal numeric)
returns table (valid boolean, reason text, discount numeric, coupon_type text)
language plpgsql security definer set search_path = public as $$
declare c coupons%rowtype; d numeric := 0;
begin
  select * into c from coupons
   where upper(code) = upper(p_code) and is_active limit 1;

  if not found then
    return query select false, 'That code is not recognised.', 0::numeric, null::text; return;
  end if;
  if c.starts_at is not null and now() < c.starts_at then
    return query select false, 'That code is not active yet.', 0::numeric, null::text; return;
  end if;
  if c.ends_at is not null and now() > c.ends_at then
    return query select false, 'That code has expired.', 0::numeric, null::text; return;
  end if;
  if c.usage_limit is not null and c.used_count >= c.usage_limit then
    return query select false, 'That code has been fully redeemed.', 0::numeric, null::text; return;
  end if;
  if p_subtotal < c.min_order_amount then
    return query select false,
      'Spend at least ' || c.min_order_amount::text || ' to use this code.',
      0::numeric, null::text; return;
  end if;

  if c.type = 'percent' then
    d := round(p_subtotal * c.value / 100.0, 2);
    if c.max_discount_amount is not null then d := least(d, c.max_discount_amount); end if;
  elsif c.type = 'fixed' then
    d := least(c.value, p_subtotal);
  else
    d := 0;                                   -- free_shipping handled at shipping step
  end if;

  return query select true, null::text, d, c.type::text;
end $$;

grant execute on function validate_coupon(text, numeric) to anon, authenticated;

-- ------------------------------------------------------------------
-- 5. Stock is derived, never hand-edited.
--    Applying a movement and updating the variant must be one step or
--    the audit trail and the quantity drift apart.
-- ------------------------------------------------------------------
create or replace function apply_inventory_movement(
  p_variant_id uuid, p_delta int, p_reason inventory_reason,
  p_reference_id uuid default null, p_note text default null
) returns int language plpgsql security definer set search_path = public as $$
declare new_qty int;
begin
  update product_variants
     set stock_quantity = stock_quantity + p_delta
   where id = p_variant_id
  returning stock_quantity into new_qty;

  if not found then raise exception 'Variant % not found', p_variant_id; end if;
  if new_qty < 0 then raise exception 'Insufficient stock for variant %', p_variant_id; end if;

  insert into inventory_movements (variant_id, delta, reason, reference_id, note, created_by)
  values (p_variant_id, p_delta, p_reason, p_reference_id, p_note, auth.uid());

  return new_qty;
end $$;

revoke execute on function apply_inventory_movement(uuid, int, inventory_reason, uuid, text) from anon;
grant   execute on function apply_inventory_movement(uuid, int, inventory_reason, uuid, text) to authenticated;

-- ------------------------------------------------------------------
-- 6. Seed rows that did not land the first time.
-- ------------------------------------------------------------------
insert into pages (slug, title) values
  ('terms',      'Terms & Conditions'),
  ('privacy',    'Privacy Policy'),
  ('refund',     'Cancellation & Refund Policy'),
  ('shipping',   'Shipping Policy'),
  ('contact',    'Contact Us'),
  ('about',      'About Us'),
  ('size-guide', 'Size Guide')
on conflict (slug) do nothing;

insert into settings (key, value) values
  ('store',    '{"name":"Purestance","currency":"INR","email":"","phone":"","gstin":"","address":""}'::jsonb),
  ('shipping', '{"free_above":2000,"flat_rate":99}'::jsonb),
  ('payment',  '{"provider":"razorpay","mode":"test"}'::jsonb)
on conflict (key) do nothing;

insert into shipping_zones (name, countries) values ('India', array['IN'])
on conflict do nothing;

insert into shipping_rates (zone_id, name, price, free_above, min_days, max_days)
select id, 'Standard', 99, 2000, 3, 5 from shipping_zones where name = 'India'
on conflict do nothing;

insert into home_sections (type, title, position) values
  ('runway',            'Wear the Season.', 1),
  ('category_grid',     'Shop by category', 2),
  ('featured_products', 'Selected pieces',  3)
on conflict do nothing;
