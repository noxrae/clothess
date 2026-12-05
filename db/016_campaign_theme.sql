-- ------------------------------------------------------------------
-- 016  Campaign themes, chapters, and the home-page band.
--
-- Three additions, all of them optional, none of them required for a
-- campaign to work. A sale created before this migration goes on
-- behaving exactly as it did: theme 'minimal', no chapters, not on the
-- home page.
--
-- 1. THEME. The look of a campaign page is a column, not a file. A
--    Diwali sale and a post-apocalyptic drop are the same code wearing
--    different skins, so the next one needs a value here rather than a
--    rebuild.
--
-- 2. CHAPTERS. An optional grouping inside one sale -- three named
--    sections with their own picture and line of copy. Leave them out
--    and the page goes straight to the grid.
--
-- 3. THE BAND. A campaign may show a block on the home page. It is the
--    same detachable idea as the page itself: the home page reads one
--    boolean, and when it is false the section is never rendered. No
--    reserved space, nothing left behind.
--
-- Nothing here touches products, prices or stock.
--
-- Safe to run twice.
-- ------------------------------------------------------------------

-- ------------------------------------------------------------------
-- 1. Theme and the home-page band
-- ------------------------------------------------------------------
alter table campaigns add column if not exists theme text not null default 'minimal';
alter table campaigns add column if not exists show_on_home boolean not null default false;
alter table campaigns add column if not exists home_banner_url text;

-- A themed page loads a stylesheet whose name comes from this column.
-- Constrain it to the themes that exist: an unknown value would ask the
-- browser for a file that is not there, and the page would arrive
-- unstyled rather than merely plain.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'campaigns_theme_known') then
    alter table campaigns add constraint campaigns_theme_known
      check (theme in ('minimal', 'doom'));
  end if;
end $$;

comment on column campaigns.theme is
  'Which skin the campaign page wears. Add a value here and a matching
   assets/css/campaign-<theme>.css to introduce another.';
comment on column campaigns.show_on_home is
  'Whether the home page carries this campaign''s band. False means the
   section is never rendered, not hidden.';
comment on column campaigns.home_banner_url is
  'Artwork for the home band. The page banner is a different crop, so
   this is deliberately a separate image rather than a reuse.';

-- ------------------------------------------------------------------
-- 2. Chapters
--
-- A chapter belongs to one campaign and gathers some of its products.
-- A product may sit in no chapter -- it still appears in the sale's
-- grid -- so chapters are a way of presenting the sale, never a way of
-- deciding what is in it. That separation is what lets the admin add a
-- product to a sale without having to think about chapters at all.
-- ------------------------------------------------------------------
create table if not exists campaign_chapters (
  id          uuid primary key default uuid_generate_v4(),
  campaign_id uuid not null references campaigns on delete cascade,
  position    int  not null default 0,
  title       text not null,
  tagline     text,
  image_url   text,
  created_at  timestamptz not null default now()
);
create index if not exists campaign_chapters_campaign_idx
  on campaign_chapters (campaign_id, position);

-- Which chapter a product sits in, if any. ON DELETE SET NULL, not
-- CASCADE: deleting a chapter must rearrange the page, never quietly
-- drop pieces out of the sale.
alter table campaign_products
  add column if not exists chapter_id uuid references campaign_chapters on delete set null;
create index if not exists campaign_products_chapter_idx
  on campaign_products (chapter_id);

-- ------------------------------------------------------------------
-- Row level security -- the same rule the rest of 015 follows: the
-- browser sees a campaign's parts only while that campaign is running.
-- An unpublished sale's chapters must not be readable either; the
-- names alone would give the drop away.
-- ------------------------------------------------------------------
alter table campaign_chapters enable row level security;

drop policy if exists "public reads running campaign chapters" on campaign_chapters;
create policy "public reads running campaign chapters" on campaign_chapters
  for select using (exists (
    select 1 from campaigns c
     where c.id = campaign_id
       and campaign_running(c.state, c.starts_at, c.ends_at)
  ));

drop policy if exists "admin manages campaign chapters" on campaign_chapters;
create policy "admin manages campaign chapters" on campaign_chapters
  for all using (is_admin()) with check (is_admin());

-- ------------------------------------------------------------------
-- 3. The home band, read in one go.
--
-- The home page asks one question -- "is there a band to draw?" -- and
-- must be able to answer it without knowing what a campaign is. This
-- returns at most one row, and nothing at all when no running campaign
-- has asked to be on the home page.
--
-- Deliberately not a table of its own. A second place to turn the band
-- on is a second place for it to be left on by mistake after the sale
-- has ended.
-- ------------------------------------------------------------------
create or replace function home_campaign_band()
returns table (
  slug            text,
  title           text,
  headline        text,
  theme           text,
  accent_colour   text,
  home_banner_url text,
  ends_at         timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select c.slug, c.title, c.headline, c.theme,
         c.accent_colour, c.home_banner_url, c.ends_at
    from campaigns c
   where c.show_on_home
     and campaign_running(c.state, c.starts_at, c.ends_at)
   order by c.starts_at desc nulls last, c.created_at desc
   limit 1;
$$;

-- security invoker, so the policy above still decides what is visible.
grant execute on function home_campaign_band() to anon, authenticated;
