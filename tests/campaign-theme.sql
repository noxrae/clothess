-- db/016: themes, chapters, and the home band.
--
-- The thing being tested is detachment. An unpublished sale must leak
-- nothing -- not its chapter names, not its band -- and switching it
-- off must leave the home page with nothing to draw.
--
--   psql -d purestance -f tests/campaign-theme.sql

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into categories (id, name, slug)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'Test', 'test-cat-016');

insert into products (id, category_id, slug, title, base_price, status, tax_rate)
values ('aaaaaaaa-0000-0000-0000-000000000002',
        'aaaaaaaa-0000-0000-0000-000000000001',
        'test-tee-016', 'Test Tee', 1000, 'active', 0);

create or replace function t(label text, got anyelement, want anyelement)
returns void language plpgsql as $$
begin
  if got is not distinct from want then raise notice 'ok    % (%)', label, got;
  else raise notice 'FAIL  % -- got %, wanted %', label, got, want; end if;
end $$;

-- ================= defaults =================
insert into campaigns (id, slug, title, discount_percent, state)
values ('aaaaaaaa-0000-0000-0000-000000000003', 'doom-016', 'Doom', 25, 'draft');

select t('a campaign made before 016 is minimal by default',
         (select theme from campaigns where slug = 'doom-016'), 'minimal');
select t('and is not on the home page',
         (select show_on_home from campaigns where slug = 'doom-016'), false);

-- ================= the theme has to be one we can serve ============
do $$
begin
  begin
    update campaigns set theme = 'neon-cyberpunk' where slug = 'doom-016';
    raise notice 'FAIL  an unknown theme was accepted';
  exception when check_violation then
    raise notice 'ok    a theme with no stylesheet is refused';
  end;
end $$;

update campaigns set theme = 'doom' where slug = 'doom-016';
select t('a known theme is accepted',
         (select theme from campaigns where slug = 'doom-016'), 'doom');

-- ================= chapters present a sale, never define it ========
insert into campaign_chapters (id, campaign_id, position, title, tagline)
values ('aaaaaaaa-0000-0000-0000-000000000004',
        'aaaaaaaa-0000-0000-0000-000000000003', 0, 'The Vanguard', 'Bold.');

insert into campaign_products (campaign_id, product_id, chapter_id)
values ('aaaaaaaa-0000-0000-0000-000000000003',
        'aaaaaaaa-0000-0000-0000-000000000002',
        'aaaaaaaa-0000-0000-0000-000000000004');

delete from campaign_chapters where id = 'aaaaaaaa-0000-0000-0000-000000000004';

select t('deleting a chapter leaves the piece in the sale',
         (select count(*)::int from campaign_products
           where campaign_id = 'aaaaaaaa-0000-0000-0000-000000000003'), 1);
select t('and merely unfiles it',
         (select chapter_id from campaign_products
           where campaign_id = 'aaaaaaaa-0000-0000-0000-000000000003'), null::uuid);

-- ================= the home band ===================================
select t('a draft campaign puts nothing on the home page',
         (select count(*)::int from home_campaign_band()), 0);

update campaigns
   set state = 'live', show_on_home = true,
       starts_at = now() - interval '1 hour', ends_at = now() + interval '2 days'
 where slug = 'doom-016';

select t('a running campaign that asked for it is on the home page',
         (select count(*)::int from home_campaign_band()), 1);
select t('and the band carries its theme',
         (select theme from home_campaign_band()), 'doom');

update campaigns set show_on_home = false where slug = 'doom-016';
select t('switching the band off leaves nothing to draw',
         (select count(*)::int from home_campaign_band()), 0);

update campaigns set show_on_home = true, ends_at = now() - interval '1 minute'
 where slug = 'doom-016';
select t('and the band ends when the sale does, with nothing to switch off',
         (select count(*)::int from home_campaign_band()), 0);

-- ================= one band, not a pile ============================
update campaigns set ends_at = now() + interval '2 days' where slug = 'doom-016';
insert into campaigns (slug, title, discount_percent, state, show_on_home,
                       starts_at, ends_at)
values ('clearance-016', 'Clearance', 10, 'live', true,
        now() - interval '30 minutes', now() + interval '1 day');

select t('two campaigns both wanting the home page yield one band',
         (select count(*)::int from home_campaign_band()), 1);

-- ================= what an unpublished sale leaks ==================
grant usage on schema public to anon;
grant select on campaigns, campaign_products, campaign_chapters to anon;

insert into campaigns (id, slug, title, discount_percent, state, theme)
values ('aaaaaaaa-0000-0000-0000-000000000005',
        'secret-016', 'Secret Drop', 40, 'draft', 'doom');
insert into campaign_chapters (campaign_id, position, title)
values ('aaaaaaaa-0000-0000-0000-000000000005', 0, 'The Unannounced');

set local role anon;
do $$
declare n int;
begin
  select count(*) into n from campaign_chapters cp
    join campaigns c on c.id = cp.campaign_id
   where c.slug = 'secret-016';
  if n = 0 then raise notice 'ok    an unpublished sale does not leak its chapter names';
  else raise notice 'FAIL  campaign_chapters leaks a draft sale''s structure'; end if;

  select count(*) into n from home_campaign_band();
  if n <= 1 then raise notice 'ok    the public band read returns at most one row (%)', n;
  else raise notice 'FAIL  home_campaign_band returned % rows', n; end if;
end $$;
reset role;

rollback;
