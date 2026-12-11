-- db/019: turning a pending order into a paid one.
--
-- Three faults that only appear with money on the table, so none of
-- them could be caught by clicking around the shop:
--
--   PS-23  confirm_order_payment inferred ON CONFLICT on a bare
--          provider_payment_id while the only unique index on that
--          column is partial. Postgres cannot match the two and raises
--          42P10, rolling the whole confirmation back -- so with
--          Razorpay live, every payment would be captured and then
--          fail to complete, and the webhook could not recover it.
--
--   PS-24  stock was decremented and then inspected. The >= 0 check
--          constraint fires first, so the friendly P0002 never ran and
--          a shopper who had already paid got a raw 23514 reported as
--          "a problem on our side".
--
--   PS-25  the coupon counter was incremented with no regard for its
--          own limit, so a code capped at 5 could be redeemed forever.
--
--   psql -d purestance -f tests/checkout-integrity.sql

\set ON_ERROR_STOP on
\pset pager off

begin;

create or replace function t(label text, got anyelement, want anyelement)
returns void language plpgsql as $$
begin
  if got is not distinct from want then raise notice 'ok    % (%)', label, got;
  else raise notice 'FAIL  % -- got %, wanted %', label, got, want; end if;
end $$;

insert into categories (id, name, slug)
values ('eeee0000-0000-0000-0000-000000000001', 'Test', 'test-cat-019');
insert into products (id, category_id, slug, title, base_price, status, tax_rate)
values ('eeee0000-0000-0000-0000-000000000002', 'eeee0000-0000-0000-0000-000000000001',
        'test-tee-019', 'Test Tee', 1000, 'active', 0);
insert into product_variants (id, product_id, sku, price, stock_quantity, is_active, position)
values ('eeee0000-0000-0000-0000-000000000003', 'eeee0000-0000-0000-0000-000000000002',
        'TEST-019-M', 1000, 3, true, 1);
insert into coupons (id, code, type, value, is_active, usage_limit, used_count)
values ('eeee0000-0000-0000-0000-000000000004', 'LIMIT2', 'fixed', 100, true, 2, 0);

create or replace function mk(p_id uuid, p_qty int, p_coupon text default null,
                              p_method text default 'online')
returns void language plpgsql as $$
begin
  insert into orders (id, order_number, email, status, payment_status, subtotal,
                      grand_total, currency, shipping_address, payment_method,
                      coupon_code, discount_total)
  values (p_id, 'PRS-019-'||replace(p_id::text,'-',''), 'a@b.com', 'pending', 'pending',
          1000, 1000, 'INR', '{}'::jsonb, p_method, p_coupon, 0);
  insert into order_items (order_id, variant_id, product_title, quantity, unit_price, line_total)
  values (p_id, 'eeee0000-0000-0000-0000-000000000003', 'Test Tee', p_qty, 1000, 1000*p_qty);
end $$;

-- Run a confirmation and report the SQLSTATE rather than aborting, so
-- one refusal does not end the file.
create or replace function try_pay(p_id uuid, p_tag text)
returns text language plpgsql as $$
begin
  perform * from confirm_order_payment(p_id, 'pay_'||p_tag, 'order_'||p_tag, 'card', '{}'::jsonb);
  return 'OK';
exception when others then return sqlstate;
end $$;

create or replace function try_cod(p_id uuid)
returns text language plpgsql as $$
begin
  perform * from confirm_cod_order(p_id);
  return 'OK';
exception when others then return sqlstate;
end $$;

-- ============ PS-23: the confirmation can complete at all ============
select mk('eeee1111-0000-0000-0000-000000000001'::uuid, 1);
select t('an online payment confirms (PS-23: was 42P10)',
         try_pay('eeee1111-0000-0000-0000-000000000001'::uuid, 'a'), 'OK');
select t('  the order is marked paid',
         (select payment_status::text from orders where id='eeee1111-0000-0000-0000-000000000001'), 'paid');
select t('  stock came down 3 -> 2',
         (select stock_quantity from product_variants where id='eeee0000-0000-0000-0000-000000000003'), 2);
select t('  the payment is filed under its own id, not the order id',
         (select provider_payment_id from payments where order_id='eeee1111-0000-0000-0000-000000000001'), 'pay_a');

-- A webhook retry must not take the stock twice.
select t('a second call is a no-op (webhooks retry)',
         try_pay('eeee1111-0000-0000-0000-000000000001'::uuid, 'a'), 'OK');
select t('  stock is still 2',
         (select stock_quantity from product_variants where id='eeee0000-0000-0000-0000-000000000003'), 2);

-- ============ PS-24: sold out speaks for itself ============
select mk('eeee1111-0000-0000-0000-000000000002'::uuid, 5);
select t('oversell is refused as P0002, not a raw 23514 (PS-24)',
         try_pay('eeee1111-0000-0000-0000-000000000002'::uuid, 'b'), 'P0002');
select t('  and nothing was taken on the way out',
         (select stock_quantity from product_variants where id='eeee0000-0000-0000-0000-000000000003'), 2);

update product_variants set stock_quantity = 2
 where id = 'eeee0000-0000-0000-0000-000000000003';
select mk('eeee1111-0000-0000-0000-000000000003'::uuid, 9, null, 'cod');
select t('the same holds for cash on delivery',
         try_cod('eeee1111-0000-0000-0000-000000000003'::uuid), 'P0002');

-- ============ PS-25: a coupon stops at its limit ============
update product_variants set stock_quantity = 50
 where id = 'eeee0000-0000-0000-0000-000000000003';

select mk('eeee2222-0000-0000-0000-000000000001'::uuid, 1, 'LIMIT2');
select mk('eeee2222-0000-0000-0000-000000000002'::uuid, 1, 'LIMIT2');
select mk('eeee2222-0000-0000-0000-000000000003'::uuid, 1, 'LIMIT2');
select mk('eeee2222-0000-0000-0000-000000000004'::uuid, 1, 'LIMIT2');
select try_pay('eeee2222-0000-0000-0000-000000000001'::uuid, 'c1');
select try_pay('eeee2222-0000-0000-0000-000000000002'::uuid, 'c2');
select try_pay('eeee2222-0000-0000-0000-000000000003'::uuid, 'c3');
select try_pay('eeee2222-0000-0000-0000-000000000004'::uuid, 'c4');

select t('a coupon capped at 2 counts 2, not 4 (PS-25)',
         (select used_count from coupons where code='LIMIT2'), 2);
select t('  and files exactly 2 redemptions',
         (select count(*)::int from coupon_redemptions
           where coupon_id='eeee0000-0000-0000-0000-000000000004'), 2);
/* The money was already captured on all four. Rolling an order back
   because a coupon ran out would leave a shopper charged with no
   order, so they are kept and the overshoot is written down instead. */
select t('  paid orders are still honoured rather than stranded',
         (select count(*)::int from orders where coupon_code='LIMIT2' and status='confirmed'), 4);
select t('  and the overshoot is recorded for the shop to see',
         (select count(*)::int from order_events where note like '%fully redeemed%'), 2);

-- Cash on delivery has taken nothing yet, so there it is refused.
select mk('eeee2222-0000-0000-0000-000000000005'::uuid, 1, 'LIMIT2', 'cod');
select t('an exhausted coupon is refused before any money changes hands',
         try_cod('eeee2222-0000-0000-0000-000000000005'::uuid), 'P0002');

rollback;
