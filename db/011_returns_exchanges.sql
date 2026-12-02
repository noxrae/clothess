-- ===================================================================
-- Purestance — migration 011
-- Returns, exchanges, and refunds the admin can record.
--
-- Clothing is bought without being tried on, so a size that does not
-- fit is the normal case, not the exception. A shop that cannot take a
-- garment back cannot sell clothing twice to the same person.
--
-- Three things live here because they are one story:
--
--   1. The customer asks for a return or an exchange.
--   2. The admin approves it, receives the parcel, and puts the stock
--      back on the shelf.
--   3. The money goes back, and that is written down.
--
-- Shape of the thing:
--
--   return_requests   one request against one order
--   return_items      which lines, how many, and (for an exchange)
--                     which size they want instead
--
-- Who may do what:
--
--   A customer proves ownership the same way they do on the tracking
--   page — order number TOGETHER WITH the email the order was placed
--   with. They cannot insert into these tables directly; every write
--   goes through a function that checks the pair. They can read their
--   own requests once signed in, and nothing of the admin_note.
--
--   An admin does the rest. Every admin function checks is_admin()
--   INSIDE the definer, so granting it to `authenticated` does not let
--   a customer approve their own refund.
--
-- Money:
--
--   Nothing here moves money. Recording a refund writes a row in
--   refunds and corrects the order's payment_status; the actual payout
--   happens in the Razorpay dashboard for a card order, or by UPI or
--   bank transfer for a COD order, and the reference goes in the same
--   row. That is honest about what this software does, and it means a
--   refund is never silently assumed to have been paid.
--
-- Returns are OFF by default. Nothing changes until the admin turns
-- them on in Settings.
--
-- Safe to re-run.
-- ===================================================================

-- ------------------------------------------------------------------
-- 1. The rules, in one place the admin can edit.
-- ------------------------------------------------------------------
insert into settings (key, value)
values ('returns', jsonb_build_object(
  'enabled',          false,
  'window_days',      7,
  'exchange_enabled', true,
  'pickup_note',      ''
))
on conflict (key) do update
  set value = settings.value
            || (case when settings.value ? 'enabled'          then '{}'::jsonb
                     else jsonb_build_object('enabled', false) end)
            || (case when settings.value ? 'window_days'      then '{}'::jsonb
                     else jsonb_build_object('window_days', 7) end)
            || (case when settings.value ? 'exchange_enabled' then '{}'::jsonb
                     else jsonb_build_object('exchange_enabled', true) end)
            || (case when settings.value ? 'pickup_note'      then '{}'::jsonb
                     else jsonb_build_object('pickup_note', '') end);

-- ------------------------------------------------------------------
-- 2. Request numbers, in their own sequence.
--    RET-2026-00001 — visibly not an order number, so a customer on
--    the phone cannot read one out in place of the other.
-- ------------------------------------------------------------------
create sequence if not exists return_number_seq start 1;

create or replace function next_return_number()
returns text language sql as $$
  select 'RET-' || to_char(now(), 'YYYY') || '-' ||
         lpad(nextval('return_number_seq')::text, 5, '0');
$$;

-- ------------------------------------------------------------------
-- 3. The tables.
-- ------------------------------------------------------------------
create table if not exists return_requests (
  id               uuid primary key default uuid_generate_v4(),
  rr_number        text not null unique,
  order_id         uuid not null references orders on delete cascade,
  user_id          uuid references profiles on delete set null,
  email            text not null,

  kind             text not null default 'return'
                   check (kind in ('return','exchange')),
  status           text not null default 'requested'
                   check (status in ('requested','approved','rejected',
                                     'received','completed','cancelled')),

  reason           text not null,
  comment          text,                 -- the customer's own words
  pickup_address   jsonb,                -- snapshot of where to collect

  refund_amount    numeric(10,2) not null default 0,
  refund_method    text,                 -- original / upi / bank
  refund_reference text,                 -- UTR, Razorpay refund id, …

  admin_note       text,                 -- internal; never shown to the customer
  decided_at       timestamptz,
  decided_by       uuid references profiles on delete set null,
  received_at      timestamptz,
  completed_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists return_requests_order_idx  on return_requests (order_id);
create index if not exists return_requests_user_idx   on return_requests (user_id);
create index if not exists return_requests_status_idx on return_requests (status);
create index if not exists return_requests_made_idx   on return_requests (created_at desc);

create table if not exists return_items (
  id                     uuid primary key default uuid_generate_v4(),
  request_id             uuid not null references return_requests on delete cascade,
  order_item_id          uuid references order_items on delete set null,
  variant_id             uuid references product_variants on delete set null,
  product_title          text not null,
  variant_title          text,
  quantity               int not null check (quantity > 0),
  unit_price             numeric(10,2) not null default 0,
  line_total             numeric(10,2) not null default 0,
  exchange_variant_id    uuid references product_variants on delete set null,
  exchange_variant_title text
);
create index if not exists return_items_request_idx on return_items (request_id);

-- A refund has to say how the money actually left, or the admin cannot
-- answer "did you pay me?" six weeks later.
alter table refunds add column if not exists method    text;
alter table refunds add column if not exists reference text;
alter table refunds add column if not exists request_id uuid
  references return_requests on delete set null;

-- ------------------------------------------------------------------
-- 4. Row level security.
--    No direct INSERT or UPDATE for anyone but an admin: a customer's
--    request is created by request_return(), which checks the order
--    number and email pair first.
-- ------------------------------------------------------------------
alter table return_requests enable row level security;
alter table return_items    enable row level security;

drop policy if exists "admins manage returns" on return_requests;
create policy "admins manage returns" on return_requests
  for all using (is_admin()) with check (is_admin());

drop policy if exists "customers read their returns" on return_requests;
create policy "customers read their returns" on return_requests
  for select using (user_id is not null and user_id = auth.uid());

drop policy if exists "admins manage return items" on return_items;
create policy "admins manage return items" on return_items
  for all using (is_admin()) with check (is_admin());

drop policy if exists "customers read their return items" on return_items;
create policy "customers read their return items" on return_items
  for select using (exists (
    select 1 from return_requests r
     where r.id = return_items.request_id
       and r.user_id is not null
       and r.user_id = auth.uid()
  ));

/* Supabase grants these by default to new tables in public, but a
   migration that says so cannot be caught out by a project where that
   default was changed. RLS above is what actually decides who sees
   what; a grant without a policy shows nobody anything. */
grant select, insert, update, delete on return_requests to authenticated;
grant select, insert, update, delete on return_items    to authenticated;

-- ------------------------------------------------------------------
-- 5. The public facts.
--    The storefront needs to know whether to show the button at all,
--    and how many days it may promise. It must not be able to read the
--    rest of the settings table to find out.
-- ------------------------------------------------------------------
create or replace function returns_policy()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'enabled',          coalesce((value->>'enabled')::boolean, false),
    'window_days',      greatest(0, coalesce((value->>'window_days')::int, 7)),
    'exchange_enabled', coalesce((value->>'exchange_enabled')::boolean, true),
    'pickup_note',      coalesce(value->>'pickup_note', '')
  )
  from settings where key = 'returns';
$$;

revoke execute on function returns_policy() from public;
grant execute on function returns_policy() to anon, authenticated;

-- ------------------------------------------------------------------
-- 6. When was it delivered?
--    The window runs from the day the parcel arrived, not the day it
--    was ordered. Three places might know, in descending order of how
--    much they are to be trusted.
-- ------------------------------------------------------------------
/* A variant has no name of its own: "M" is a value of the Size option.
   Several places below need that label, so it is written once. */
create or replace function variant_label(p_variant_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select string_agg(ov.value, ' / ' order by ov.position, ov.value)
    from variant_option_values vov
    join product_option_values ov on ov.id = vov.option_value_id
   where vov.variant_id = p_variant_id;
$$;

revoke execute on function variant_label(uuid) from public;
grant execute on function variant_label(uuid) to anon, authenticated;

create or replace function order_delivered_at(p_order_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select max(s.delivered_at) from shipments s
      where s.order_id = p_order_id and s.delivered_at is not null),
    (select max(e.created_at) from order_events e
      where e.order_id = p_order_id and e.status = 'delivered'),
    (select o.placed_at from orders o where o.id = p_order_id)
  );
$$;

revoke execute on function order_delivered_at(uuid) from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 7. What can still be sent back, and until when.
--
--    Answers with null for a wrong number, a wrong email and an order
--    that does not exist, exactly as track_order does, so this cannot
--    be used to discover which addresses have shopped here.
-- ------------------------------------------------------------------
create or replace function returnable_order(p_order_number text, p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_order   orders%rowtype;
  v_policy  jsonb;
  v_delivered timestamptz;
  v_deadline  timestamptz;
  v_items   jsonb;
  v_reason  text := null;
begin
  if p_order_number is null or p_email is null then return null; end if;

  select * into v_order
    from orders
   where upper(order_number) = upper(trim(p_order_number))
     and lower(email) = lower(trim(p_email));
  if not found then return null; end if;

  v_policy := returns_policy();
  v_delivered := order_delivered_at(v_order.id);
  v_deadline := v_delivered
              + ((v_policy->>'window_days')::int || ' days')::interval;

  if not coalesce((v_policy->>'enabled')::boolean, false) then
    v_reason := 'Returns are not open at the moment.';
  elsif v_order.status <> 'delivered' then
    v_reason := 'You can ask for a return once the order has been delivered.';
  elsif v_delivered is null then
    v_reason := 'We cannot tell when this order was delivered. Please write to us.';
  elsif now() > v_deadline then
    v_reason := 'The return window for this order has closed.';
  end if;

  /* Quantity still returnable = ordered, minus everything already
     asked for on a request that has not been rejected or cancelled. */
  select coalesce(jsonb_agg(x order by x->>'product_title'), '[]'::jsonb)
    into v_items
  from (
    select jsonb_build_object(
      'order_item_id',  oi.id,
      'variant_id',     oi.variant_id,
      'product_title',  oi.product_title,
      'variant_title',  oi.variant_title,
      'image_url',      oi.image_url,
      'unit_price',     oi.unit_price,
      'quantity',       oi.quantity,
      'returnable',     greatest(0, oi.quantity - coalesce(used.q, 0)),
      'sizes',          coalesce(sizes.list, '[]'::jsonb)
    ) as x
    from order_items oi
    left join lateral (
      select sum(ri.quantity) as q
        from return_items ri
        join return_requests rr on rr.id = ri.request_id
       where ri.order_item_id = oi.id
         and rr.status not in ('rejected','cancelled')
    ) used on true
    left join lateral (
      /* Other sizes of the same garment, for an exchange. Only sizes
         that are actually on the shelf are offered. */
      select jsonb_agg(jsonb_build_object(
               'id', v2.id,
               'title', coalesce(variant_label(v2.id), ''),
               'stock', v2.stock_quantity)
             order by v2.position, v2.id) as list
        from product_variants v1
        join product_variants v2 on v2.product_id = v1.product_id
       where v1.id = oi.variant_id
         and v2.stock_quantity > 0
         and v2.is_active
    ) sizes on true
    where oi.order_id = v_order.id
  ) s;

  return jsonb_build_object(
    'order_number',  v_order.order_number,
    'status',        v_order.status,
    'placed_at',     v_order.placed_at,
    'delivered_at',  v_delivered,
    'deadline',      v_deadline,
    'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status,
    'currency',      v_order.currency,
    'policy',        v_policy,
    'can_request',   (v_reason is null),
    'blocked_reason', v_reason,
    'items',         v_items
  );
end $$;

revoke execute on function returnable_order(text, text) from public;
grant execute on function returnable_order(text, text) to anon, authenticated;

-- ------------------------------------------------------------------
-- 8. The customer asks.
--
--    p_items is [{ "order_item_id": uuid,
--                  "quantity": 1,
--                  "exchange_variant_id": uuid or null }, …]
-- ------------------------------------------------------------------
create or replace function request_return(
  p_order_number text,
  p_email        text,
  p_kind         text,
  p_reason       text,
  p_comment      text,
  p_items        jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order    orders%rowtype;
  v_check    jsonb;
  v_policy   jsonb;
  v_kind     text := lower(coalesce(p_kind, 'return'));
  v_req      return_requests%rowtype;
  v_el       jsonb;
  v_oi       order_items%rowtype;
  v_qty      int;
  v_exid     uuid;
  v_ex       product_variants%rowtype;
  v_allowed  int;
  v_count    int := 0;
begin
  if v_kind not in ('return','exchange') then
    raise exception 'Unknown request type.' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Please tell us why you are sending it back.' using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose at least one piece to send back.' using errcode = 'P0001';
  end if;

  select * into v_order
    from orders
   where upper(order_number) = upper(trim(p_order_number))
     and lower(email) = lower(trim(p_email))
   for update;
  if not found then
    raise exception 'We could not find that order.' using errcode = 'P0001';
  end if;

  v_check := returnable_order(p_order_number, p_email);
  if not coalesce((v_check->>'can_request')::boolean, false) then
    raise exception '%', coalesce(v_check->>'blocked_reason',
                                  'This order cannot be returned.')
      using errcode = 'P0001';
  end if;

  v_policy := v_check->'policy';
  if v_kind = 'exchange'
     and not coalesce((v_policy->>'exchange_enabled')::boolean, true) then
    raise exception 'Exchanges are not open at the moment.' using errcode = 'P0001';
  end if;

  insert into return_requests
    (rr_number, order_id, user_id, email, kind, reason, comment, pickup_address)
  values
    (next_return_number(), v_order.id, v_order.user_id, v_order.email,
     v_kind, trim(p_reason), nullif(trim(coalesce(p_comment, '')), ''),
     v_order.shipping_address)
  returning * into v_req;

  for v_el in select jsonb_array_elements(p_items) loop
    v_qty := greatest(0, coalesce((v_el->>'quantity')::int, 0));
    if v_qty = 0 then continue; end if;

    select * into v_oi from order_items
     where id = (v_el->>'order_item_id')::uuid
       and order_id = v_order.id;
    if not found then
      raise exception 'That piece is not part of this order.' using errcode = 'P0001';
    end if;

    /* How many of this line are still returnable, counting the rows we
       have just written for this same request. */
    select v_oi.quantity - coalesce(sum(ri.quantity), 0) into v_allowed
      from return_items ri
      join return_requests rr on rr.id = ri.request_id
     where ri.order_item_id = v_oi.id
       and rr.status not in ('rejected','cancelled');

    if v_qty > v_allowed then
      raise exception 'You have already asked to send back as many of % as you ordered.',
        v_oi.product_title using errcode = 'P0001';
    end if;

    v_exid := nullif(v_el->>'exchange_variant_id', '')::uuid;
    if v_kind = 'exchange' then
      if v_exid is null then
        raise exception 'Choose the size you would like instead.' using errcode = 'P0001';
      end if;
      select * into v_ex from product_variants where id = v_exid;
      if not found or not v_ex.is_active or v_ex.stock_quantity < v_qty then
        raise exception 'That size is no longer available. Please choose another.'
          using errcode = 'P0001';
      end if;
      /* It must be another size of the SAME garment: an exchange is not
         a way to swap a shirt for a coat without paying the difference. */
      if v_oi.variant_id is not null and not exists (
        select 1 from product_variants a, product_variants b
         where a.id = v_oi.variant_id and b.id = v_exid
           and a.product_id = b.product_id
      ) then
        raise exception 'An exchange can only be for another size of the same piece.'
          using errcode = 'P0001';
      end if;
    else
      v_exid := null;
    end if;

    insert into return_items
      (request_id, order_item_id, variant_id, product_title, variant_title,
       quantity, unit_price, line_total, exchange_variant_id, exchange_variant_title)
    values
      (v_req.id, v_oi.id, v_oi.variant_id, v_oi.product_title, v_oi.variant_title,
       v_qty, v_oi.unit_price, round(v_oi.unit_price * v_qty, 2),
       v_exid, case when v_exid is null then null else variant_label(v_exid) end);

    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'Choose at least one piece to send back.' using errcode = 'P0001';
  end if;

  insert into order_events (order_id, status, note)
  values (v_order.id,
          case when v_kind = 'exchange' then 'exchange_requested'
               else 'return_requested' end,
          v_req.rr_number);

  return jsonb_build_object(
    'rr_number', v_req.rr_number,
    'kind',      v_req.kind,
    'status',    v_req.status
  );
end $$;

revoke execute on function request_return(text, text, text, text, text, jsonb) from public;
grant execute on function request_return(text, text, text, text, text, jsonb)
  to anon, authenticated;

-- ------------------------------------------------------------------
-- 9. "Where has my return got to?"
--    Same proof as track_order; admin_note is never in the answer.
-- ------------------------------------------------------------------
create or replace function my_return(p_rr_number text, p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_r return_requests%rowtype;
begin
  if p_rr_number is null or p_email is null then return null; end if;

  select * into v_r from return_requests
   where upper(rr_number) = upper(trim(p_rr_number))
     and lower(email) = lower(trim(p_email));
  if not found then return null; end if;

  return jsonb_build_object(
    'rr_number',     v_r.rr_number,
    'kind',          v_r.kind,
    'status',        v_r.status,
    'reason',        v_r.reason,
    'comment',       v_r.comment,
    'refund_amount', v_r.refund_amount,
    'created_at',    v_r.created_at,
    'decided_at',    v_r.decided_at,
    'received_at',   v_r.received_at,
    'completed_at',  v_r.completed_at,
    'order_number',  (select order_number from orders where id = v_r.order_id),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'product_title', ri.product_title,
               'variant_title', ri.variant_title,
               'quantity', ri.quantity,
               'exchange_variant_title', ri.exchange_variant_title)), '[]'::jsonb)
        from return_items ri where ri.request_id = v_r.id)
  );
end $$;

revoke execute on function my_return(text, text) from public;
grant execute on function my_return(text, text) to anon, authenticated;

-- ------------------------------------------------------------------
-- 10. The admin decides.
-- ------------------------------------------------------------------
create or replace function decide_return(
  p_request_id uuid,
  p_approve    boolean,
  p_note       text default null
)
returns return_requests
language plpgsql
security definer
set search_path = public
as $$
declare v_r return_requests%rowtype;
begin
  if not is_admin() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;

  select * into v_r from return_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found.' using errcode = 'P0001';
  end if;
  if v_r.status <> 'requested' then
    raise exception 'That request has already been decided.' using errcode = 'P0001';
  end if;

  update return_requests
     set status     = case when p_approve then 'approved' else 'rejected' end,
         admin_note = coalesce(nullif(trim(coalesce(p_note, '')), ''), admin_note),
         decided_at = now(),
         decided_by = auth.uid(),
         updated_at = now()
   where id = p_request_id
  returning * into v_r;

  insert into order_events (order_id, status, note, created_by)
  values (v_r.order_id,
          case when p_approve then 'return_approved' else 'return_rejected' end,
          v_r.rr_number || coalesce(' — ' || nullif(trim(coalesce(p_note, '')), ''), ''),
          auth.uid());

  return v_r;
end $$;

revoke execute on function decide_return(uuid, boolean, text) from anon, public;
grant execute on function decide_return(uuid, boolean, text) to authenticated;

-- ------------------------------------------------------------------
-- 11. The parcel comes back, and the stock goes on the shelf.
--
--     Only what is actually sellable again. The admin says how many of
--     each line to restock, so a stained or torn piece can come back
--     without being sold to the next person.
--
--     p_restock is [{ "return_item_id": uuid, "quantity": 0..n }, …]
--     Leaving it null restocks everything.
-- ------------------------------------------------------------------
create or replace function receive_return(
  p_request_id uuid,
  p_restock    jsonb default null,
  p_note       text default null
)
returns return_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r   return_requests%rowtype;
  v_ri  return_items%rowtype;
  v_qty int;
begin
  if not is_admin() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;

  select * into v_r from return_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found.' using errcode = 'P0001';
  end if;
  if v_r.status <> 'approved' then
    raise exception 'Approve the request before marking the parcel received.'
      using errcode = 'P0001';
  end if;

  for v_ri in select * from return_items where request_id = p_request_id loop
    if p_restock is null then
      v_qty := v_ri.quantity;
    else
      select greatest(0, least(v_ri.quantity, coalesce((el->>'quantity')::int, 0)))
        into v_qty
        from jsonb_array_elements(p_restock) el
       where (el->>'return_item_id')::uuid = v_ri.id
       limit 1;
      v_qty := coalesce(v_qty, 0);
    end if;

    if v_qty > 0 and v_ri.variant_id is not null then
      update product_variants
         set stock_quantity = stock_quantity + v_qty
       where id = v_ri.variant_id;

      insert into inventory_movements (variant_id, delta, reason, reference_id, note, created_by)
      values (v_ri.variant_id, v_qty, 'return', v_r.order_id,
              'Returned on ' || v_r.rr_number, auth.uid());
    end if;
  end loop;

  update return_requests
     set status      = 'received',
         received_at = now(),
         admin_note  = coalesce(nullif(trim(coalesce(p_note, '')), ''), admin_note),
         updated_at  = now()
   where id = p_request_id
  returning * into v_r;

  insert into order_events (order_id, status, note, created_by)
  values (v_r.order_id, 'return_received', v_r.rr_number, auth.uid());

  return v_r;
end $$;

revoke execute on function receive_return(uuid, jsonb, text) from anon, public;
grant execute on function receive_return(uuid, jsonb, text) to authenticated;

-- ------------------------------------------------------------------
-- 12. Recording a refund.
--
--     This does NOT move money. It writes down that money was moved,
--     and corrects the order so the admin's own screens stop claiming
--     the customer has paid in full.
-- ------------------------------------------------------------------
create or replace function record_refund(
  p_order_id   uuid,
  p_amount     numeric,
  p_reason     text default null,
  p_method     text default null,
  p_reference  text default null,
  p_request_id uuid default null
)
returns refunds
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   orders%rowtype;
  v_already numeric;
  v_ref     refunds%rowtype;
  v_pay     payments%rowtype;
begin
  if not is_admin() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;

  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'A refund has to be more than zero.' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_already
    from refunds where order_id = p_order_id and status <> 'failed';

  if v_already + p_amount > v_order.grand_total + 0.005 then
    raise exception 'That is more than is left to refund on this order (% already refunded of %).',
      v_already, v_order.grand_total using errcode = 'P0001';
  end if;

  select * into v_pay from payments
   where order_id = p_order_id and status in ('captured','paid','authorized')
   order by created_at desc limit 1;

  insert into refunds (order_id, payment_id, amount, reason, status,
                       method, reference, request_id, created_by)
  values (p_order_id, v_pay.id, round(p_amount, 2),
          nullif(trim(coalesce(p_reason, '')), ''), 'completed',
          nullif(trim(coalesce(p_method, '')), ''),
          nullif(trim(coalesce(p_reference, '')), ''),
          p_request_id, auth.uid())
  returning * into v_ref;

  /* The cast is not decoration: a CASE whose branches are both bare
     literals resolves to text, and Postgres will not assign text to an
     enum column. */
  update orders
     set payment_status = (case
           when v_already + p_amount >= v_order.grand_total - 0.005 then 'refunded'
           else 'partially_refunded' end)::payment_status,
         updated_at = now()
   where id = p_order_id;

  insert into order_events (order_id, status, note, created_by)
  values (p_order_id, 'refunded',
          'Refunded ' || to_char(round(p_amount, 2), 'FM999999990.00')
          || coalesce(' via ' || nullif(trim(coalesce(p_method, '')), ''), '')
          || coalesce(' — ' || nullif(trim(coalesce(p_reference, '')), ''), ''),
          auth.uid());

  return v_ref;
end $$;

revoke execute on function record_refund(uuid, numeric, text, text, text, uuid) from anon, public;
grant execute on function record_refund(uuid, numeric, text, text, text, uuid) to authenticated;

-- ------------------------------------------------------------------
-- 13. Finishing a request.
--
--     A return finishes with money going back. An exchange finishes
--     with a different size leaving the shelf — so that size is
--     committed here, and the admin posts it.
-- ------------------------------------------------------------------
create or replace function complete_return(
  p_request_id uuid,
  p_amount     numeric default null,
  p_method     text default null,
  p_reference  text default null,
  p_note       text default null
)
returns return_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r     return_requests%rowtype;
  v_ri    return_items%rowtype;
  v_left  int;
  v_total int;
  v_back  int;
begin
  if not is_admin() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;

  select * into v_r from return_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found.' using errcode = 'P0001';
  end if;
  if v_r.status <> 'received' then
    raise exception 'Mark the parcel received before finishing the request.'
      using errcode = 'P0001';
  end if;

  if v_r.kind = 'exchange' then
    for v_ri in select * from return_items where request_id = p_request_id loop
      if v_ri.exchange_variant_id is null then continue; end if;

      /* stock_quantity carries a >= 0 check constraint, so an
         over-decrement would fail with Postgres's own wording. Look
         first, under the same row lock, and say something useful. */
      select stock_quantity into v_left
        from product_variants where id = v_ri.exchange_variant_id for update;

      if coalesce(v_left, 0) < v_ri.quantity then
        raise exception 'The size they asked for has sold out. Refund the order instead, or choose another size.'
          using errcode = 'P0002';
      end if;

      update product_variants
         set stock_quantity = stock_quantity - v_ri.quantity
       where id = v_ri.exchange_variant_id;

      insert into inventory_movements (variant_id, delta, reason, reference_id, note, created_by)
      values (v_ri.exchange_variant_id, -v_ri.quantity, 'order', v_r.order_id,
              'Exchange sent on ' || v_r.rr_number, auth.uid());
    end loop;
  elsif coalesce(p_amount, 0) > 0 then
    perform record_refund(v_r.order_id, p_amount,
                          'Return ' || v_r.rr_number, p_method, p_reference, v_r.id);
  end if;

  /* If every piece on the order has come back, the order itself is a
     return, and the status should say so. */
  select coalesce(sum(oi.quantity), 0) into v_total
    from order_items oi where oi.order_id = v_r.order_id;
  select coalesce(sum(ri.quantity), 0) into v_back
    from return_items ri
    join return_requests rr on rr.id = ri.request_id
   where rr.order_id = v_r.order_id
     and rr.status in ('received','completed');

  update return_requests
     set status        = 'completed',
         refund_amount = case when v_r.kind = 'exchange' then 0
                              else round(coalesce(p_amount, 0), 2) end,
         refund_method = nullif(trim(coalesce(p_method, '')), ''),
         refund_reference = nullif(trim(coalesce(p_reference, '')), ''),
         admin_note    = coalesce(nullif(trim(coalesce(p_note, '')), ''), admin_note),
         completed_at  = now(),
         updated_at    = now()
   where id = p_request_id
  returning * into v_r;

  if v_r.kind = 'return' and v_back >= v_total and v_total > 0 then
    update orders set status = 'returned', updated_at = now()
     where id = v_r.order_id and status <> 'returned';
  end if;

  insert into order_events (order_id, status, note, created_by)
  values (v_r.order_id,
          case when v_r.kind = 'exchange' then 'exchange_sent' else 'return_completed' end,
          v_r.rr_number, auth.uid());

  return v_r;
end $$;

revoke execute on function complete_return(uuid, numeric, text, text, text) from anon, public;
grant execute on function complete_return(uuid, numeric, text, text, text) to authenticated;

-- ------------------------------------------------------------------
-- 14. Per-product size charts.
--
--     The single biggest cause of a return is a size that does not fit,
--     so the cheapest return is the one that never happens. A chart
--     lives on the product because a shirt and a pair of trousers are
--     not measured the same way; a shop-wide default covers everything
--     the admin has not filled in yet.
--
--     Shape:
--       { "unit": "in",
--         "columns": ["Size","Chest","Length"],
--         "rows": [["S","38","27"], ["M","40","28"]],
--         "note": "Measured flat, in inches." }
-- ------------------------------------------------------------------
alter table products add column if not exists size_chart jsonb;

insert into settings (key, value)
values ('size_chart_default', jsonb_build_object(
  'unit', 'in', 'columns', jsonb_build_array(), 'rows', jsonb_build_array(), 'note', ''
))
on conflict (key) do nothing;

create or replace function default_size_chart()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select value from settings where key = 'size_chart_default';
$$;

revoke execute on function default_size_chart() from public;
grant execute on function default_size_chart() to anon, authenticated;

-- ===================================================================
-- Done.
-- ===================================================================
