-- ===================================================================
-- Purestance — migration 006
-- Customers could see an order but never its progress.
--
-- `orders` and `order_items` carry "own ..." select policies, but
-- `order_events` and `shipments` were left with only "admin full
-- access". So a customer's order page could show what they bought and
-- never where it had got to, and a tracking number entered by the
-- admin was visible to nobody but the admin.
--
-- The obvious fix — a select policy on order_events — would be a
-- mistake. That table carries `note`, which is where staff write
-- internal remarks via set_order_status(p_note), and `created_by`,
-- which names the staff member. Both would land straight on the
-- customer's order page, which already renders the note field.
--
-- So the timeline is exposed through a function that returns only the
-- status and when it happened, and shipments — whose every column is
-- written to be read by the customer — gets an ordinary policy.
--
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. Order timeline, without the internal note or the staff id.
-- ------------------------------------------------------------------
create or replace function get_order_timeline(p_order_id uuid)
returns table (status text, happened_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select e.status, e.created_at
    from order_events e
    join orders o on o.id = e.order_id
   where e.order_id = p_order_id
     -- ownership is checked here, inside the definer, so the caller
     -- cannot widen it; is_admin() keeps the admin screens working.
     and (o.user_id = auth.uid() or is_admin())
   order by e.created_at asc;
$$;

-- A guest order has user_id null and is read through get_order_receipt
-- with the email as proof, so there is nothing for anon to do here.
revoke execute on function get_order_timeline(uuid) from anon, public;
grant execute on function get_order_timeline(uuid) to authenticated;

-- ------------------------------------------------------------------
-- 2. Shipments. carrier, tracking_number, tracking_url, shipped_at
--    and delivered_at exist to be shown to the customer.
--    "admin full access" is a separate permissive policy; multiple
--    permissive policies OR together, so admins are unaffected.
-- ------------------------------------------------------------------
drop policy if exists "own shipments" on shipments;
create policy "own shipments" on shipments
  for select using (
    exists (
      select 1 from orders o
       where o.id = shipments.order_id
         and o.user_id = auth.uid()
    )
  );
