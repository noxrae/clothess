-- ===================================================================
-- Purestance — migration 005
-- Gaps found while building the admin and storefront.
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. profiles had no email, so the customers screen could only show
--    an address for people who had already ordered. auth.users holds
--    it, but that table is not readable through the API.
--    Mirror it onto profiles instead.
-- ------------------------------------------------------------------
alter table profiles add column if not exists email text;

-- backfill everyone who already signed up
update profiles p
   set email = u.email
  from auth.users u
 where u.id = p.id and p.email is distinct from u.email;

create index if not exists profiles_email_idx on profiles (lower(email));

-- keep it in step from now on
create or replace function handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, phone)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.phone, new.raw_user_meta_data->>'phone')
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- an email change in auth must not leave profiles stale
create or replace function sync_profile_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_email_change on auth.users;
create trigger on_auth_user_email_change
  after update of email on auth.users
  for each row execute function sync_profile_email();

-- A customer must not be able to rewrite their own email column and
-- impersonate another account; auth.users is the source of truth.
create or replace function guard_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role then
    if auth.uid() is null then
      return new;                                  -- SQL editor / service role
    end if;
    if not is_admin() then
      raise exception 'Only an administrator may change an account role'
        using errcode = '42501';
    end if;
  end if;

  if new.email is distinct from old.email and auth.uid() is not null and not is_admin() then
    new.email := old.email;                        -- silently ignore, do not fail the save
  end if;

  return new;
end $$;

-- ------------------------------------------------------------------
-- 2. The inventory screen was doing one query per product to get SKUs,
--    sizes and thresholds (N+1). This view returns the lot in one go.
-- ------------------------------------------------------------------
create or replace view variant_rows as
select
  v.id              as variant_id,
  v.sku,
  v.price,
  v.stock_quantity,
  v.low_stock_threshold,
  v.is_active,
  v.position,
  p.id              as product_id,
  p.title           as product_title,
  p.slug            as product_slug,
  p.status          as product_status,
  c.name            as category_name,
  (
    select pov.value
      from variant_option_values vov
      join product_option_values pov on pov.id = vov.option_value_id
     where vov.variant_id = v.id
     limit 1
  )                 as option_value,
  (
    select pi.url
      from product_images pi
     where pi.product_id = p.id
     order by pi.is_primary desc, pi.position asc
     limit 1
  )                 as image_url
from product_variants v
join products p on p.id = v.product_id
left join categories c on c.id = p.category_id;

-- A view runs with the privileges of its owner, so it would bypass RLS
-- and expose draft products. Make it respect the caller instead.
alter view variant_rows set (security_invoker = on);

grant select on variant_rows to anon, authenticated;

-- ------------------------------------------------------------------
-- 3. Order status changes were two statements with the second one's
--    failure ignored, so an order could move to "shipped" with no
--    timeline entry explaining it. One transaction now.
-- ------------------------------------------------------------------
create or replace function set_order_status(
  p_order_id uuid,
  p_status   order_status,
  p_note     text default null
)
returns orders
language plpgsql
security definer
set search_path = public
as $$
declare v_order orders%rowtype;
begin
  if not is_admin() then
    raise exception 'Not authorised to change an order' using errcode = '42501';
  end if;

  update orders set status = p_status where id = p_order_id
  returning * into v_order;

  if not found then
    raise exception 'Order not found' using errcode = 'P0001';
  end if;

  insert into order_events (order_id, status, note, created_by)
  values (p_order_id, p_status::text, p_note, auth.uid());

  return v_order;
end $$;

revoke execute on function set_order_status(uuid, order_status, text) from anon, public;
grant execute on function set_order_status(uuid, order_status, text) to authenticated;
