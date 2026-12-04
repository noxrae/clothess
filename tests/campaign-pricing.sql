-- The campaign discount has to be decided by the database at the moment
-- of sale, never by the page. These are the cases that matter.
--
-- Run against a scratch database with the whole db/ chain applied:
--   psql -d purestance -f tests/campaign-pricing.sql

\set ON_ERROR_STOP on
\pset pager off

begin;

-- ---- a product to sell ----
insert into categories (id, name, slug)
values ('11111111-1111-1111-1111-111111111111', 'Test', 'test-cat');

insert into products (id, category_id, slug, title, base_price, status, tax_rate)
values ('22222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111',
        'test-tee', 'Test Tee', 1000, 'active', 0);

insert into product_variants (id, product_id, sku, price, stock_quantity, is_active)
values ('33333333-3333-3333-3333-333333333333',
        '22222222-2222-2222-2222-222222222222', 'TT-M', 1000, 50, true);

insert into settings (key, value)
values ('shipping', '{"free_above": 999999, "flat_rate": 0}'::jsonb)
on conflict (key) do update set value = excluded.value;

-- The live function takes a payment method; name the arguments so the
-- call cannot silently bind to the wrong one.

-- ---- helper ----
create or replace function t(label text, got numeric, want numeric)
returns void language plpgsql as $$
begin
  if got is not distinct from want then
    raise notice 'ok    % (%)', label, got;
  else
    raise notice 'FAIL  % -- got %, wanted %', label, got, want;
  end if;
end $$;

-- ================= no campaign =================
select t('no campaign: full price',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 0);

-- ================= draft campaign =================
insert into campaigns (id, slug, title, discount_percent, state)
values ('44444444-4444-4444-4444-444444444444', 'diwali', 'Diwali', 30, 'draft');
insert into campaign_products (campaign_id, product_id)
values ('44444444-4444-4444-4444-444444444444',
        '22222222-2222-2222-2222-222222222222');

select t('a DRAFT campaign discounts nothing',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 0);

-- ================= live, but not started =================
update campaigns set state = 'live',
       starts_at = now() + interval '2 days', ends_at = now() + interval '9 days'
 where id = '44444444-4444-4444-4444-444444444444';
select t('live but not yet started discounts nothing',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 0);

-- ================= live and running =================
update campaigns set starts_at = now() - interval '1 hour',
       ends_at = now() + interval '2 days'
 where id = '44444444-4444-4444-4444-444444444444';
select t('running campaign gives its percentage',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 30);
select t('and the effective price follows',
         effective_variant_price('33333333-3333-3333-3333-333333333333'), 700);

-- ================= the sale is charged at the campaign price ========
select t('an order is charged the campaign price',
  (select grand_total from create_pending_order(
      p_items => '[{"variant_id":"33333333-3333-3333-3333-333333333333","quantity":2}]'::jsonb,
      p_email => 'buyer@example.com', p_phone => '9876543210',
      p_shipping_address =>
        '{"line1":"1 Road","city":"Chennai","postal_code":"600001"}'::jsonb)),
  1400);

-- ================= the window closing ends it ========================
update campaigns set ends_at = now() - interval '1 minute'
 where id = '44444444-4444-4444-4444-444444444444';
select t('once the end time passes, full price returns',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 0);
select t('a stale tab cannot still buy at the sale price',
  (select grand_total from create_pending_order(
      p_items => '[{"variant_id":"33333333-3333-3333-3333-333333333333","quantity":2}]'::jsonb,
      p_email => 'buyer@example.com', p_phone => '9876543210',
      p_shipping_address =>
        '{"line1":"1 Road","city":"Chennai","postal_code":"600001"}'::jsonb)),
  2000);

-- ================= ended by hand, dates still open ===================
update campaigns set state = 'ended',
       starts_at = now() - interval '1 day', ends_at = now() + interval '5 days'
 where id = '44444444-4444-4444-4444-444444444444';
select t('marking it ended stops it even inside its dates',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 0);

-- ================= two campaigns: the shopper gets the better ========
update campaigns set state = 'live', ends_at = now() + interval '5 days'
 where id = '44444444-4444-4444-4444-444444444444';
update campaigns set discount_percent = 20
 where id = '44444444-4444-4444-4444-444444444444';

insert into campaigns (id, slug, title, discount_percent, state, starts_at, ends_at)
values ('55555555-5555-5555-5555-555555555555', 'clearance', 'Clearance', 45, 'live',
        now() - interval '1 hour', now() + interval '1 day');
insert into campaign_products (campaign_id, product_id)
values ('55555555-5555-5555-5555-555555555555',
        '22222222-2222-2222-2222-222222222222');

select t('with two campaigns the shopper gets the better one',
         active_campaign_percent('22222222-2222-2222-2222-222222222222'), 45);

-- ================= the product itself is untouched ===================
select t('the product price was never edited',
         (select base_price from products
           where id = '22222222-2222-2222-2222-222222222222'), 1000);
select t('and nor was the variant price',
         (select price from product_variants
           where id = '33333333-3333-3333-3333-333333333333'), 1000);

-- ================= a discount cannot exceed its bound ================
do $$
begin
  begin
    insert into campaigns (slug, title, discount_percent, state)
    values ('silly', 'Silly', 500, 'draft');
    raise notice 'FAIL  a 500%% discount was accepted';
  exception when check_violation then
    raise notice 'ok    a discount over 90%% is refused';
  end;
end $$;

-- ================= who can see an unpublished campaign ==============
-- A Diwali page being prepared must not be findable by guessing its
-- address before it is published.
grant usage on schema public to anon;
grant select on campaigns, campaign_products to anon;

insert into campaigns (id, slug, title, discount_percent, state)
values ('66666666-6666-6666-6666-666666666666', 'secret-diwali', 'Secret', 30, 'draft');
insert into campaign_products (campaign_id, product_id)
values ('66666666-6666-6666-6666-666666666666',
        '22222222-2222-2222-2222-222222222222');

set local role anon;
do $$
declare n int;
begin
  select count(*) into n from campaigns where slug = 'secret-diwali';
  if n = 0 then raise notice 'ok    a draft campaign is invisible to the public';
  else raise notice 'FAIL  the draft campaign is readable by anyone'; end if;

  select count(*) into n from campaigns where state <> 'live';
  if n = 0 then raise notice 'ok    and so is anything not running';
  else raise notice 'FAIL  % non-running campaigns are readable', n; end if;

  select count(*) into n from campaign_products cp
    join campaigns c on c.id = cp.campaign_id
   where c.slug = 'secret-diwali';
  if n = 0 then raise notice 'ok    its product list is hidden too';
  else raise notice 'FAIL  campaign_products leaks the draft list'; end if;
end $$;
reset role;

rollback;
