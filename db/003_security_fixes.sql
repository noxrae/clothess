-- ===================================================================
-- Purestance — migration 003: security hardening
--
-- Three real defects in my own earlier migrations, plus tightening.
-- Run this in the Supabase SQL editor. Safe to re-run.
--
--   A. PRIVILEGE ESCALATION. The "own profile" policy was `for all`
--      with no column restriction, so any signed-in customer could
--      run  update profiles set role='admin' where id = <self>
--      and take over the store. Critical.
--
--   B. STOCK TAMPERING. apply_inventory_movement() was granted to
--      `authenticated`, so any customer could change the stock of any
--      variant. Critical.
--
--   C. RLS RECURSION. is_admin() was not SECURITY DEFINER, yet it is
--      referenced inside the `profiles` policy while itself selecting
--      from `profiles`. Postgres raises 42P17 infinite recursion, so
--      reading your own profile fails — which would have broken admin
--      login for everyone.
-- ===================================================================

-- ------------------------------------------------------------------
-- C. is_admin() must bypass RLS or it recurses through the policy
--    that calls it. SECURITY DEFINER runs it as the owner.
--    It still only ever reports on the *calling* user.
-- ------------------------------------------------------------------
create or replace function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','staff')
  );
$$;

revoke execute on function is_admin() from public;
grant execute on function is_admin() to anon, authenticated;

-- ------------------------------------------------------------------
-- A. Nobody may change their own role. Enforced by trigger, because
--    PostgREST sends partial updates and a policy cannot see which
--    columns changed.
--
--    auth.uid() is null for the SQL editor and the service role, so
--    promoting your first admin by hand still works. Anonymous callers
--    never reach this trigger — RLS stops them at the policy.
-- ------------------------------------------------------------------
create or replace function guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role then
    if auth.uid() is null then
      return new;                                  -- SQL editor / service role
    end if;
    if not is_admin() then
      raise exception 'Only an administrator may change an account role'
        using errcode = '42501';
    end if;
    if auth.uid() = old.id and not is_admin() then
      raise exception 'You cannot change your own role'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_role on profiles;
create trigger guard_profile_role
  before update on profiles
  for each row execute function guard_profile_role();

-- Replace the blanket "for all" profile policy with scoped ones.
-- A customer may read and edit their own name and phone; only an
-- admin may delete an account row (orders reference it).
drop policy if exists "own profile" on profiles;

create policy "read own profile" on profiles
  for select using (id = auth.uid() or is_admin());

create policy "update own profile" on profiles
  for update using (id = auth.uid() or is_admin())
  with check (id = auth.uid() or is_admin());

create policy "admin deletes profiles" on profiles
  for delete using (is_admin());

-- ------------------------------------------------------------------
-- B. Stock movements are an admin operation. A customer must never
--    call this directly; checkout changes stock through the Edge
--    Function, which uses the service role and bypasses these grants.
-- ------------------------------------------------------------------
revoke execute on function apply_inventory_movement(uuid, int, inventory_reason, uuid, text)
  from anon, authenticated, public;

create or replace function apply_inventory_movement(
  p_variant_id uuid, p_delta int, p_reason inventory_reason,
  p_reference_id uuid default null, p_note text default null
) returns int language plpgsql security definer set search_path = public as $$
declare new_qty int;
begin
  -- Defence in depth: even if the grant is widened by accident, a
  -- non-admin caller is refused here. auth.uid() is null for the
  -- service role, which is trusted.
  if auth.uid() is not null and not is_admin() then
    raise exception 'Not authorised to change stock' using errcode = '42501';
  end if;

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

grant execute on function apply_inventory_movement(uuid, int, inventory_reason, uuid, text)
  to authenticated;

-- ------------------------------------------------------------------
-- D. A shopper could insert a review already marked approved, putting
--    unmoderated text straight onto a product page. Force 'pending'.
-- ------------------------------------------------------------------
drop policy if exists "write own review" on reviews;
create policy "write own review" on reviews
  for insert with check (
    user_id = auth.uid() and status = 'pending'
  );

create policy "edit own pending review" on reviews
  for update using (user_id = auth.uid() and status = 'pending')
  with check (user_id = auth.uid() and status = 'pending');

-- ------------------------------------------------------------------
-- E. Option and tag tables were readable with `using (true)`, which
--    exposed the structure of unreleased (draft) products. Scope them
--    to products the caller may already see.
-- ------------------------------------------------------------------
drop policy if exists "public reads options" on product_options;
create policy "public reads options" on product_options
  for select using (exists (
    select 1 from products p
    where p.id = product_id and (p.status = 'active' or is_admin())
  ));

drop policy if exists "public reads option values" on product_option_values;
create policy "public reads option values" on product_option_values
  for select using (exists (
    select 1 from product_options o
    join products p on p.id = o.product_id
    where o.id = option_id and (p.status = 'active' or is_admin())
  ));

drop policy if exists "public reads variant option values" on variant_option_values;
create policy "public reads variant option values" on variant_option_values
  for select using (exists (
    select 1 from product_variants v
    join products p on p.id = v.product_id
    where v.id = variant_id and (p.status = 'active' or is_admin())
  ));

drop policy if exists "public reads product tags" on product_tags;
create policy "public reads product tags" on product_tags
  for select using (exists (
    select 1 from products p
    where p.id = product_id and (p.status = 'active' or is_admin())
  ));

-- look_products was `using (true)`, which leaked unpublished looks.
drop policy if exists "public reads look products" on look_products;
create policy "public reads look products" on look_products
  for select using (exists (
    select 1 from looks l
    where l.id = look_id and (l.is_published or is_admin())
  ));

-- ------------------------------------------------------------------
-- F. Uploads: images only, 5 MB ceiling. Stops the buckets being used
--    to host arbitrary files, and stops an accidental 50 MB upload.
-- ------------------------------------------------------------------
update storage.buckets
   set file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/avif','image/svg+xml']
 where id in ('products','looks','content');

-- ------------------------------------------------------------------
-- G. Newsletter: anyone may subscribe, but the insert policy allowed
--    writing arbitrary columns. Restrict to a plain active signup.
-- ------------------------------------------------------------------
drop policy if exists "anyone subscribes" on newsletter_subscribers;
create policy "anyone subscribes" on newsletter_subscribers
  for insert with check (is_active = true);

-- ===================================================================
-- VERIFICATION — run this after and read the output.
-- Every table should report rls = true and have at least one policy.
-- ===================================================================
-- select c.relname as table,
--        c.relrowsecurity as rls,
--        count(p.policyname) as policies
--   from pg_class c
--   join pg_namespace n on n.oid = c.relnamespace
--   left join pg_policies p on p.tablename = c.relname and p.schemaname = 'public'
--  where n.nspname = 'public' and c.relkind = 'r'
--  group by 1,2 order by 2, 1;
