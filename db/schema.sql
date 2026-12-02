-- ===================================================================
-- Purestance — Postgres schema (Supabase)
-- Run in the Supabase SQL editor. Designed so new product types are a
-- row in `categories`, never a schema change.
-- ===================================================================

create extension if not exists "uuid-ossp";
create extension if not exists pg_trgm;        -- fuzzy product search

-- ------------------------------------------------------------------
-- 1. PEOPLE
-- ------------------------------------------------------------------
create type user_role as enum ('customer', 'staff', 'admin');

create table profiles (
  id            uuid primary key references auth.users on delete cascade,
  full_name     text,
  phone         text,
  role          user_role not null default 'customer',
  marketing_opt_in boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create type address_type as enum ('shipping', 'billing');

create table addresses (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid not null references profiles on delete cascade,
  type        address_type not null default 'shipping',
  full_name   text not null,
  phone       text not null,
  line1       text not null,
  line2       text,
  landmark    text,
  city        text not null,
  state       text not null,
  pincode     text not null,
  country     text not null default 'IN',
  is_default  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index on addresses (user_id);

-- ------------------------------------------------------------------
-- 2. CATALOG
--    New product types (Sweatshirt, Hoodie, Jacket, …) are rows here.
--    parent_id allows sub-categories later with no migration.
-- ------------------------------------------------------------------
create table categories (
  id              uuid primary key default uuid_generate_v4(),
  parent_id       uuid references categories on delete set null,
  slug            text not null unique,
  name            text not null,
  description     text,
  image_url       text,
  position        int not null default 0,
  is_active       boolean not null default true,
  seo_title       text,
  seo_description text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create type product_status as enum ('draft', 'active', 'archived');

create table products (
  id                 uuid primary key default uuid_generate_v4(),
  category_id        uuid references categories on delete set null,
  slug               text not null unique,
  title              text not null,
  short_description  text,
  description        text,
  material           text,
  care_instructions  text,
  fit_notes          text,
  base_price         numeric(10,2) not null check (base_price >= 0),
  compare_at_price   numeric(10,2) check (compare_at_price >= 0),
  cost_price         numeric(10,2),
  currency           text not null default 'INR',
  hsn_code           text,                         -- GST classification
  tax_rate           numeric(5,2) not null default 5.00,
  status             product_status not null default 'draft',
  is_featured        boolean not null default false,
  position           int not null default 0,
  seo_title          text,
  seo_description    text,
  published_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index on products (category_id);
create index on products (status);
create index products_title_trgm on products using gin (title gin_trgm_ops);

create table product_images (
  id         uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products on delete cascade,
  url        text not null,
  alt        text,
  position   int not null default 0,
  is_primary boolean not null default false,
  width      int,
  height     int
);
create index on product_images (product_id, position);

create table product_tags (
  product_id uuid not null references products on delete cascade,
  tag        text not null,
  primary key (product_id, tag)
);

-- Options are generic: "Size", "Colour", or anything added later.
create table product_options (
  id         uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products on delete cascade,
  name       text not null,
  position   int not null default 0,
  unique (product_id, name)
);

create table product_option_values (
  id         uuid primary key default uuid_generate_v4(),
  option_id  uuid not null references product_options on delete cascade,
  value      text not null,
  hex        text,                                 -- colour swatch
  position   int not null default 0,
  unique (option_id, value)
);

create table product_variants (
  id                   uuid primary key default uuid_generate_v4(),
  product_id           uuid not null references products on delete cascade,
  sku                  text unique,
  barcode              text,
  price                numeric(10,2) not null check (price >= 0),
  compare_at_price     numeric(10,2),
  stock_quantity       int not null default 0 check (stock_quantity >= 0),
  low_stock_threshold  int not null default 3,
  weight_grams         int,
  is_active            boolean not null default true,
  position             int not null default 0,
  created_at           timestamptz not null default now()
);
create index on product_variants (product_id);

-- A variant is the combination of one value per option.
create table variant_option_values (
  variant_id      uuid not null references product_variants on delete cascade,
  option_value_id uuid not null references product_option_values on delete cascade,
  primary key (variant_id, option_value_id)
);

-- ------------------------------------------------------------------
-- 3. LOOKBOOK / RUNWAY
--    The home-page carousel. Admin uploads the model cut-out, attaches
--    products, and drags each pin — stored as % of the figure box.
-- ------------------------------------------------------------------
create table looks (
  id               uuid primary key default uuid_generate_v4(),
  slug             text not null unique,
  name             text not null,
  description      text,
  model_image_640  text not null,                  -- transparent cut-out, 640w
  model_image_1080 text not null,                  -- same, 1080w
  position         int not null default 0,
  is_published     boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table look_products (
  id         uuid primary key default uuid_generate_v4(),
  look_id    uuid not null references looks on delete cascade,
  product_id uuid not null references products on delete cascade,
  position   int not null default 0,               -- pin number / row order
  pin_left   numeric(5,2) not null,                -- % across the figure
  pin_top    numeric(5,2) not null,                -- % down the figure
  tag_label  text,                                 -- e.g. "New"
  unique (look_id, product_id)
);
create index on look_products (look_id, position);

-- ------------------------------------------------------------------
-- 4. HOME PAGE BUILDER
--    Admin reorders / toggles the sections the storefront renders.
-- ------------------------------------------------------------------
create type section_type as enum
  ('runway', 'hero', 'featured_products', 'category_grid', 'banner', 'editorial', 'newsletter');

create table home_sections (
  id         uuid primary key default uuid_generate_v4(),
  type       section_type not null,
  title      text,
  subtitle   text,
  image_url  text,
  link_url   text,
  cta_label  text,
  config     jsonb not null default '{}'::jsonb,   -- per-type extras
  position   int not null default 0,
  is_active  boolean not null default true
);

-- ------------------------------------------------------------------
-- 5. CART
-- ------------------------------------------------------------------
create table carts (
  id            uuid primary key default uuid_generate_v4(),
  user_id       uuid references profiles on delete cascade,
  session_token text unique,                        -- guest carts
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table cart_items (
  id           uuid primary key default uuid_generate_v4(),
  cart_id      uuid not null references carts on delete cascade,
  variant_id   uuid not null references product_variants on delete cascade,
  quantity     int not null check (quantity > 0 and quantity <= 20),
  added_at     timestamptz not null default now(),
  unique (cart_id, variant_id)
);

create table wishlist_items (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references profiles on delete cascade,
  product_id uuid not null references products on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, product_id)
);

-- ------------------------------------------------------------------
-- 6. DISCOUNTS
-- ------------------------------------------------------------------
create type coupon_type as enum ('percent', 'fixed', 'free_shipping');

create table coupons (
  id                   uuid primary key default uuid_generate_v4(),
  code                 text not null unique,
  type                 coupon_type not null,
  value                numeric(10,2) not null default 0,
  min_order_amount     numeric(10,2) not null default 0,
  max_discount_amount  numeric(10,2),
  usage_limit          int,
  usage_limit_per_user int not null default 1,
  used_count           int not null default 0,
  starts_at            timestamptz,
  ends_at              timestamptz,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now()
);

-- ------------------------------------------------------------------
-- 7. SHIPPING & TAX
-- ------------------------------------------------------------------
create table shipping_zones (
  id        uuid primary key default uuid_generate_v4(),
  name      text not null,
  countries text[] not null default array['IN'],
  states    text[],
  is_active boolean not null default true
);

create table shipping_rates (
  id             uuid primary key default uuid_generate_v4(),
  zone_id        uuid not null references shipping_zones on delete cascade,
  name           text not null,                    -- "Standard", "Express"
  price          numeric(10,2) not null default 0,
  free_above     numeric(10,2),                    -- free shipping threshold
  min_days       int,
  max_days       int,
  is_active      boolean not null default true,
  position       int not null default 0
);

-- ------------------------------------------------------------------
-- 8. ORDERS
-- ------------------------------------------------------------------
create type order_status as enum
  ('pending','confirmed','packed','shipped','delivered','cancelled','returned');
create type payment_status as enum
  ('pending','paid','failed','refunded','partially_refunded');

create table orders (
  id                 uuid primary key default uuid_generate_v4(),
  order_number       text not null unique,          -- PRS-2026-00001
  user_id            uuid references profiles on delete set null,
  email              text not null,
  phone              text,
  status             order_status not null default 'pending',
  payment_status     payment_status not null default 'pending',

  subtotal           numeric(10,2) not null default 0,
  discount_total     numeric(10,2) not null default 0,
  shipping_total     numeric(10,2) not null default 0,
  tax_total          numeric(10,2) not null default 0,
  grand_total        numeric(10,2) not null default 0,
  currency           text not null default 'INR',

  coupon_code        text,
  shipping_address   jsonb not null,                -- snapshot, not a FK
  billing_address    jsonb,
  customer_note      text,
  internal_note      text,

  placed_at          timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index on orders (user_id);
create index on orders (status);
create index on orders (created_at desc);

-- Line items snapshot the product so later edits never rewrite history.
create table order_items (
  id            uuid primary key default uuid_generate_v4(),
  order_id      uuid not null references orders on delete cascade,
  variant_id    uuid references product_variants on delete set null,
  product_title text not null,
  variant_title text,
  sku           text,
  image_url     text,
  unit_price    numeric(10,2) not null,
  quantity      int not null check (quantity > 0),
  line_total    numeric(10,2) not null
);
create index on order_items (order_id);

create table order_events (
  id         uuid primary key default uuid_generate_v4(),
  order_id   uuid not null references orders on delete cascade,
  status     text not null,
  note       text,
  created_by uuid references profiles on delete set null,
  created_at timestamptz not null default now()
);

create table shipments (
  id              uuid primary key default uuid_generate_v4(),
  order_id        uuid not null references orders on delete cascade,
  carrier         text,
  tracking_number text,
  tracking_url    text,
  shipped_at      timestamptz,
  delivered_at    timestamptz
);

-- ------------------------------------------------------------------
-- 9. PAYMENTS (Razorpay)
--    Secrets never live here — only in Edge Function env vars.
-- ------------------------------------------------------------------
create table payments (
  id                  uuid primary key default uuid_generate_v4(),
  order_id            uuid not null references orders on delete cascade,
  provider            text not null default 'razorpay',
  provider_order_id   text,                         -- razorpay_order_id
  provider_payment_id text,                         -- razorpay_payment_id
  amount              numeric(10,2) not null,
  currency            text not null default 'INR',
  status              text not null,
  method              text,                         -- card / upi / netbanking
  raw_payload         jsonb,
  created_at          timestamptz not null default now()
);
create index on payments (order_id);
create unique index on payments (provider_payment_id) where provider_payment_id is not null;

create table refunds (
  id                 uuid primary key default uuid_generate_v4(),
  order_id           uuid not null references orders on delete cascade,
  payment_id         uuid references payments on delete set null,
  provider_refund_id text,
  amount             numeric(10,2) not null,
  reason             text,
  status             text not null default 'pending',
  created_by         uuid references profiles on delete set null,
  created_at         timestamptz not null default now()
);

-- Idempotency for Razorpay webhooks — replays are ignored.
create table webhook_events (
  id           uuid primary key default uuid_generate_v4(),
  provider     text not null default 'razorpay',
  event_id     text not null,
  event_type   text not null,
  payload      jsonb not null,
  processed_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (provider, event_id)
);

-- ------------------------------------------------------------------
-- 10. INVENTORY AUDIT
--     Stock only moves through here, so it is always explainable.
-- ------------------------------------------------------------------
create type inventory_reason as enum
  ('order','restock','adjustment','return','cancellation');

create table inventory_movements (
  id           uuid primary key default uuid_generate_v4(),
  variant_id   uuid not null references product_variants on delete cascade,
  delta        int not null,
  reason       inventory_reason not null,
  reference_id uuid,
  note         text,
  created_by   uuid references profiles on delete set null,
  created_at   timestamptz not null default now()
);
create index on inventory_movements (variant_id, created_at desc);

-- ------------------------------------------------------------------
-- 11. REVIEWS
-- ------------------------------------------------------------------
create type review_status as enum ('pending','approved','rejected');

create table reviews (
  id         uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products on delete cascade,
  user_id    uuid references profiles on delete set null,
  order_id   uuid references orders on delete set null,
  rating     int not null check (rating between 1 and 5),
  title      text,
  body       text,
  status     review_status not null default 'pending',
  created_at timestamptz not null default now()
);
create index on reviews (product_id, status);

-- ------------------------------------------------------------------
-- 12. CONTENT & SETTINGS
--     `pages` holds the policy pages Razorpay checks before live keys.
-- ------------------------------------------------------------------
create table pages (
  id              uuid primary key default uuid_generate_v4(),
  slug            text not null unique,
  title           text not null,
  body_html       text,
  is_published    boolean not null default true,
  seo_title       text,
  seo_description text,
  updated_at      timestamptz not null default now()
);

create table settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create table newsletter_subscribers (
  id         uuid primary key default uuid_generate_v4(),
  email      text not null unique,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- ===================================================================
-- SEED — the six launch categories
-- ===================================================================
insert into categories (slug, name, position) values
  ('sweatshirt',        'Sweatshirt',        1),
  ('hoodie',            'Hoodie',            2),
  ('embroidery-jacket', 'Embroidery Jacket', 3),
  ('denim-jacket',      'Denim Jacket',      4),
  ('embroidery-jeans',  'Embroidery Jeans',  5),
  ('accessories',       'Accessories',       6);

insert into pages (slug, title) values
  ('terms',          'Terms & Conditions'),
  ('privacy',        'Privacy Policy'),
  ('refund',         'Cancellation & Refund Policy'),
  ('shipping',       'Shipping Policy'),
  ('contact',        'Contact Us'),
  ('about',          'About Us'),
  ('size-guide',     'Size Guide');

insert into settings (key, value) values
  ('store',    '{"name":"Purestance","currency":"INR","email":"","phone":"","gstin":""}'::jsonb),
  ('shipping', '{"free_above":2000,"flat_rate":99}'::jsonb),
  ('payment',  '{"provider":"razorpay","mode":"test"}'::jsonb);

-- ===================================================================
-- ROW LEVEL SECURITY
-- Storefront reads published catalog; customers see only their own
-- orders; admins do everything through the service role.
-- ===================================================================
alter table profiles            enable row level security;
alter table addresses           enable row level security;
alter table orders              enable row level security;
alter table order_items         enable row level security;
alter table carts               enable row level security;
alter table cart_items          enable row level security;
alter table wishlist_items      enable row level security;
alter table reviews             enable row level security;
alter table products            enable row level security;
alter table product_variants    enable row level security;
alter table categories          enable row level security;
alter table looks               enable row level security;
alter table look_products       enable row level security;
alter table home_sections       enable row level security;

create or replace function is_admin() returns boolean language sql stable as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin','staff')
  );
$$;

-- Public catalog: anyone may read what is published.
create policy "public reads active products" on products
  for select using (status = 'active' or is_admin());
create policy "public reads variants" on product_variants
  for select using (is_active or is_admin());
create policy "public reads categories" on categories
  for select using (is_active or is_admin());
create policy "public reads published looks" on looks
  for select using (is_published or is_admin());
create policy "public reads look products" on look_products
  for select using (true);
create policy "public reads home sections" on home_sections
  for select using (is_active or is_admin());
create policy "public reads approved reviews" on reviews
  for select using (status = 'approved' or user_id = auth.uid() or is_admin());

-- Own data only.
create policy "own profile" on profiles
  for all using (id = auth.uid() or is_admin()) with check (id = auth.uid() or is_admin());
create policy "own addresses" on addresses
  for all using (user_id = auth.uid() or is_admin()) with check (user_id = auth.uid());
create policy "own orders" on orders
  for select using (user_id = auth.uid() or is_admin());
create policy "own order items" on order_items
  for select using (exists (
    select 1 from orders o where o.id = order_id and (o.user_id = auth.uid() or is_admin())
  ));
create policy "own cart" on carts
  for all using (user_id = auth.uid() or is_admin()) with check (user_id = auth.uid());
create policy "own cart items" on cart_items
  for all using (exists (
    select 1 from carts c where c.id = cart_id and c.user_id = auth.uid()
  ));
create policy "own wishlist" on wishlist_items
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "write own review" on reviews
  for insert with check (user_id = auth.uid());

-- Note: orders are INSERTed by the Edge Function using the service role,
-- never by the browser, so stock and totals cannot be tampered with.

-- ===================================================================
-- TRIGGERS
-- ===================================================================

-- Every auth.users signup gets a matching profiles row, so RLS policies
-- that join on profiles always find one. Without this, a new customer
-- can authenticate but has no role and no profile.
create or replace function handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.phone, new.raw_user_meta_data->>'phone')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- Keep updated_at honest everywhere it exists.
create or replace function touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','categories','products','looks','carts','orders','pages','settings'
  ] loop
    execute format(
      'drop trigger if exists touch_%1$s on %1$I;
       create trigger touch_%1$s before update on %1$I
       for each row execute function touch_updated_at();', t);
  end loop;
end $$;

-- Sequential, human-readable order numbers: PRS-2026-00001
create sequence if not exists order_number_seq start 1;

create or replace function next_order_number()
returns text language sql as $$
  select 'PRS-' || to_char(now(), 'YYYY') || '-' ||
         lpad(nextval('order_number_seq')::text, 5, '0');
$$;

-- ===================================================================
-- STORAGE BUCKETS
-- Public read (images are shown to shoppers), admin-only write.
-- ===================================================================
insert into storage.buckets (id, name, public)
values ('products','products',true), ('looks','looks',true), ('content','content',true)
on conflict (id) do nothing;

create policy "public reads product images" on storage.objects
  for select using (bucket_id in ('products','looks','content'));

create policy "admins write images" on storage.objects
  for insert with check (bucket_id in ('products','looks','content') and is_admin());

create policy "admins update images" on storage.objects
  for update using (bucket_id in ('products','looks','content') and is_admin());

create policy "admins delete images" on storage.objects
  for delete using (bucket_id in ('products','looks','content') and is_admin());
