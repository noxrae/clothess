-- ==================================================================
-- 019 · The two functions that turn a pending order into a real one.
--
-- Three faults, all of which only show themselves with money on the
-- table, which is why they survived until a QA pass went looking.
--
-- 1. (PS-23) confirm_order_payment ended with
--
--      on conflict (provider_payment_id) do nothing
--
--    but the only unique index on that column is partial:
--
--      create unique index on payments (provider_payment_id)
--        where provider_payment_id is not null;      -- schema.sql:367
--
--    Postgres will not match a bare conflict target to a partial
--    index. It does not fall back or warn; it raises 42P10, and since
--    that happens inside the function the whole confirmation is rolled
--    back. The order stays pending and the stock is never taken. The
--    moment Razorpay is switched on, EVERY payment would be captured
--    and then fail to complete, and the webhook -- which calls the same
--    function -- could not recover it either. The inference needs the
--    index's own predicate repeated.
--
-- 2. (PS-24) Both functions decremented stock and then looked at the
--    result:
--
--      update product_variants set stock_quantity = stock_quantity - n
--        returning stock_quantity into v_left;
--      if v_left < 0 then raise ... P0002
--
--    stock_quantity carries `check (stock_quantity >= 0)`
--    (schema.sql:139), so on the last item the UPDATE itself aborts
--    with 23514 and the friendly P0002 below it never runs. The caller
--    gets a raw constraint violation, reports it as a 500 "problem on
--    our side", and a shopper who has already paid gets no sold-out
--    message and nothing marks the payment for refund.
--
--    011_returns_exchanges.sql:802 already does this correctly for
--    exchanges -- read the row FOR UPDATE, decide, then write. The same
--    shape is used here, which also closes the window between two
--    shoppers taking the last piece: the lock is held from the check to
--    the decrement, so the second one waits and then sees the truth.
--
-- 3. (PS-25) The coupon counter was incremented unconditionally at
--    confirmation while the limit was only ever checked at creation, so
--    a code capped at 5 could be redeemed many times over. The
--    increment is now conditional on the limit in the same statement,
--    which is what actually makes it atomic -- a re-read followed by a
--    write would still race.
--
--    What to do when it HAS run out differs by who is holding the
--    money, and that difference is deliberate:
--      - cash on delivery: nothing has been charged, so refuse.
--      - online: the payment is already captured. Failing here would
--        roll back the order the customer has paid for and leave them
--        with a charge and no order, which is a worse outcome than a
--        coupon overshooting. The order is confirmed and the fact is
--        written to order_events for the shop to see.
--
-- Nothing else in either function changes.
-- ==================================================================

-- ------------------------------------------------------------------
-- 1. Online payment confirmation.
-- ------------------------------------------------------------------
/* The parameter names and their order repeat 004_checkout.sql exactly.
   Postgres refuses to rename an argument through CREATE OR REPLACE, so
   a mismatch here does not silently take effect -- but the order of the
   two provider ids matters beyond that: swapping them would file every
   Razorpay payment id in the order id's column. */
create or replace function confirm_order_payment(
  p_order_id            uuid,
  p_provider_payment_id text,
  p_provider_order_id   text,
  p_method              text default null,
  p_raw                 jsonb default null
)
returns table (ok boolean, already boolean, order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order  orders%rowtype;
  v_item   order_items%rowtype;
  v_left   int;
  v_coupon coupons%rowtype;
  v_taken  int;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;

  if v_order.payment_status = 'paid' then
    return query select true, true, v_order.order_number;   -- already done
    return;
  end if;

  for v_item in select * from order_items where order_id = p_order_id loop
    if v_item.variant_id is null then continue; end if;

    /* Look under the row lock and decide before writing, so the
       >= 0 check constraint is never the thing that reports a sold-out
       piece. The lock is held until this transaction ends, so a second
       shopper confirming at the same moment queues behind it. */
    select stock_quantity into v_left
      from product_variants where id = v_item.variant_id for update;

    if coalesce(v_left, 0) < v_item.quantity then
      raise exception 'Sold out while payment was in progress: %', v_item.product_title
        using errcode = 'P0002';
    end if;

    update product_variants
       set stock_quantity = stock_quantity - v_item.quantity
     where id = v_item.variant_id;

    insert into inventory_movements (variant_id, delta, reason, reference_id, note)
    values (v_item.variant_id, -v_item.quantity, 'order', p_order_id,
            'Order ' || v_order.order_number);
  end loop;

  update orders
     set payment_status = 'paid',
         status         = 'confirmed',
         placed_at      = now()
   where id = p_order_id;

  insert into payments (
    order_id, provider, provider_order_id, provider_payment_id,
    amount, currency, status, method, raw_payload
  ) values (
    p_order_id, 'razorpay', p_provider_order_id, p_provider_payment_id,
    v_order.grand_total, v_order.currency, 'captured', p_method, p_raw
  )
  /* The predicate repeats the partial index exactly; without it this
     statement cannot be planned at all. */
  on conflict (provider_payment_id) where provider_payment_id is not null
  do nothing;

  if v_order.coupon_code is not null then
    select * into v_coupon from coupons
     where upper(code) = upper(v_order.coupon_code) for update;

    if found then
      update coupons
         set used_count = used_count + 1
       where id = v_coupon.id
         and (usage_limit is null or used_count < usage_limit);
      get diagnostics v_taken = row_count;

      if v_taken = 0 then
        /* Out of redemptions, but the money is already captured. Keep
           the order and leave a trail rather than rolling back a paid
           order. */
        insert into order_events (order_id, status, note)
        values (p_order_id, 'confirmed',
                'Coupon ' || v_order.coupon_code ||
                ' was already fully redeemed; discount honoured on this order.');
      else
        insert into coupon_redemptions (coupon_id, order_id, user_id, amount)
        values (v_coupon.id, p_order_id, v_order.user_id, v_order.discount_total)
        on conflict do nothing;
      end if;
    end if;
  end if;

  insert into order_events (order_id, status, note)
  values (p_order_id, 'confirmed', 'Payment verified');

  return query select true, false, v_order.order_number;
end $$;

revoke execute on function confirm_order_payment(uuid, text, text, text, jsonb)
  from anon, authenticated, public;

-- ------------------------------------------------------------------
-- 2. Cash on delivery confirmation.
-- ------------------------------------------------------------------
create or replace function confirm_cod_order(p_order_id uuid)
returns table (ok boolean, already boolean, order_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order  orders%rowtype;
  v_item   order_items%rowtype;
  v_left   int;
  v_coupon coupons%rowtype;
  v_taken  int;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'cod' then
    raise exception 'That order is not a cash on delivery order.' using errcode = 'P0001';
  end if;

  if v_order.placed_at is not null then
    return query select true, true, v_order.order_number;
    return;
  end if;

  for v_item in select * from order_items where order_id = p_order_id loop
    if v_item.variant_id is null then continue; end if;

    select stock_quantity into v_left
      from product_variants where id = v_item.variant_id for update;

    if coalesce(v_left, 0) < v_item.quantity then
      raise exception 'Sold out while the order was being placed: %', v_item.product_title
        using errcode = 'P0002';
    end if;

    update product_variants
       set stock_quantity = stock_quantity - v_item.quantity
     where id = v_item.variant_id;

    insert into inventory_movements (variant_id, delta, reason, reference_id, note)
    values (v_item.variant_id, -v_item.quantity, 'order', p_order_id,
            'COD order ' || v_order.order_number);
  end loop;

  update orders
     set status    = 'confirmed',
         placed_at = now()
   where id = p_order_id;

  if v_order.coupon_code is not null then
    select * into v_coupon from coupons
     where upper(code) = upper(v_order.coupon_code) for update;

    if found then
      update coupons
         set used_count = used_count + 1
       where id = v_coupon.id
         and (usage_limit is null or used_count < usage_limit);
      get diagnostics v_taken = row_count;

      /* Nothing has been charged yet, so the honest answer is to
         refuse rather than honour a code that has run out. */
      if v_taken = 0 then
        raise exception 'That discount code has been fully redeemed. Please remove it and try again.'
          using errcode = 'P0002';
      end if;

      insert into coupon_redemptions (coupon_id, order_id, user_id, amount)
      values (v_coupon.id, p_order_id, v_order.user_id, v_order.discount_total)
      on conflict do nothing;
    end if;
  end if;

  insert into order_events (order_id, status, note)
  values (p_order_id, 'confirmed', 'Cash on delivery order confirmed');

  return query select true, false, v_order.order_number;
end $$;

revoke execute on function confirm_cod_order(uuid) from anon, authenticated, public;
