-- ===================================================================
-- Purestance — migration 010
-- "Where is my order?" without an account.
--
-- Most first purchases are made as a guest. Those customers have no
-- account to sign into, so the only way they could see their order was
-- the confirmation link in their email. Lose that email and there was
-- nothing — which turns every delivery question into a phone call.
--
-- Proof of ownership is the order number TOGETHER WITH the email the
-- order was placed with. Order numbers run in sequence and are easy to
-- guess, so the number alone proves nothing; the pair is the same
-- standard a courier or a bank uses on the phone.
--
-- What is returned is deliberately narrower than what the admin sees:
--   - order_events.note is NOT included. That column holds internal
--     staff remarks written through set_order_status(p_note).
--   - order_events.created_by is NOT included. It names a staff member.
--   - internal_note is NOT included.
--   - the billing address, the customer's phone and the user_id are
--     not included either: none of them help answer "where is it?",
--     and a lookup that only needs an email should not hand back more
--     personal data than the question requires.
--
-- Safe to re-run.
-- ===================================================================

create or replace function track_order(p_order_number text, p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_order    orders%rowtype;
  v_items    jsonb;
  v_timeline jsonb;
  v_shipment jsonb;
begin
  if p_order_number is null or p_email is null then
    return null;
  end if;

  select * into v_order
    from orders
   where upper(trim(order_number)) = upper(trim(p_order_number))
     and lower(email) = lower(trim(p_email));

  -- One answer for "no such order", "wrong email" and "wrong number",
  -- so this cannot be used to discover which addresses have shopped here.
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'product_title', oi.product_title,
           'variant_title', oi.variant_title,
           'quantity',      oi.quantity,
           'unit_price',    oi.unit_price,
           'line_total',    oi.line_total,
           'image_url',     oi.image_url
         ) order by oi.id), '[]'::jsonb)
    into v_items
    from order_items oi
   where oi.order_id = v_order.id;

  -- Status and when it happened. The note and the staff member are
  -- left behind on purpose; see the header.
  select coalesce(jsonb_agg(jsonb_build_object(
           'status',      e.status,
           'happened_at', e.created_at
         ) order by e.created_at), '[]'::jsonb)
    into v_timeline
    from order_events e
   where e.order_id = v_order.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'carrier',         s.carrier,
           'tracking_number', s.tracking_number,
           'tracking_url',    s.tracking_url,
           'shipped_at',      s.shipped_at,
           'delivered_at',    s.delivered_at
         ) order by s.created_at), '[]'::jsonb)
    into v_shipment
    from shipments s
   where s.order_id = v_order.id;

  return jsonb_build_object(
    'order_number',   v_order.order_number,
    'status',         v_order.status,
    'payment_status', v_order.payment_status,
    'payment_method', v_order.payment_method,
    'placed_at',      coalesce(v_order.placed_at, v_order.created_at),
    'subtotal',       v_order.subtotal,
    'discount_total', v_order.discount_total,
    'shipping_total', v_order.shipping_total,
    'cod_fee',        v_order.cod_fee,
    'grand_total',    v_order.grand_total,
    'currency',       v_order.currency,
    'shipping_address', v_order.shipping_address,
    'items',          v_items,
    'timeline',       v_timeline,
    'shipments',      v_shipment
  );
end $$;

-- A guest has no session, so anon must be able to call this. The email
-- is the proof, and it is checked inside the definer where the caller
-- cannot widen it.
grant execute on function track_order(text, text) to anon, authenticated;
