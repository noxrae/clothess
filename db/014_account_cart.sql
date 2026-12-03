-- ------------------------------------------------------------------
-- 014  Wire the bag to the account.
--
-- schema.sql has carried `carts` and `cart_items` from the start, but
-- nothing ever wrote to them: the styling bag lived only in
-- localStorage. That makes it a property of one browser on one phone --
-- sign out and back in, or pick the shop up on a laptop, and it is
-- gone. The storefront now keeps the two in step, which needs two
-- things the original tables did not have.
--
-- Safe to run twice. No table is created or dropped here.
-- ------------------------------------------------------------------

-- 1. One cart per signed-in shopper.
--    carts.user_id was never unique, so "find or create my cart" could
--    leave a second row behind and split a bag in half. Accounts on
--    this database already have duplicates, so merge them before the
--    index can be added. Guest carts keep user_id null and are left
--    alone.
--
--    Keep the newest cart per account, move every item onto it, and add
--    the quantities where the same variant sits in both -- nothing a
--    shopper put in is thrown away.
with ranked as (
  select id, user_id,
         row_number() over (partition by user_id
                            order by updated_at desc, created_at desc, id) as rn
    from carts
   where user_id is not null
),
keeper as (select id, user_id from ranked where rn = 1),
doomed as (select id, user_id from ranked where rn > 1),
moved as (
  select k.id as cart_id, ci.variant_id,
         least(20, sum(ci.quantity)) as quantity
    from cart_items ci
    join doomed d on d.id = ci.cart_id
    join keeper k on k.user_id = d.user_id
   group by k.id, ci.variant_id
)
insert into cart_items (cart_id, variant_id, quantity)
select cart_id, variant_id, quantity from moved
on conflict (cart_id, variant_id)
do update set quantity = least(20, cart_items.quantity + excluded.quantity);

delete from carts c
 where c.user_id is not null
   and c.id <> (
     select id from carts c2
      where c2.user_id = c.user_id
      order by c2.updated_at desc, c2.created_at desc, c2.id
      limit 1
   );

create unique index if not exists carts_one_per_user
  on carts (user_id) where user_id is not null;

-- 2. Say explicitly what may be written, not only what may be read.
--    "own cart items" gave USING but no WITH CHECK. For a FOR ALL
--    policy Postgres then reuses USING for writes, so this was not a
--    hole -- but a later edit to one half and not the other would open
--    one, and the write rule is worth stating where it can be seen.
drop policy if exists "own cart items" on cart_items;
create policy "own cart items" on cart_items
  for all
  using (exists (
    select 1 from carts c where c.id = cart_id and c.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from carts c where c.id = cart_id and c.user_id = auth.uid()
  ));

-- 3. Keep carts.updated_at honest, so the newer of two devices is
--    identifiable if that is ever needed.
create or replace function touch_cart()
returns trigger
language plpgsql
as $$
begin
  update carts set updated_at = now()
   where id = coalesce(new.cart_id, old.cart_id);
  return null;
end;
$$;

drop trigger if exists cart_items_touch on cart_items;
create trigger cart_items_touch
  after insert or update or delete on cart_items
  for each row execute function touch_cart();
