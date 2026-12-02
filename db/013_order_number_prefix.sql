-- ===================================================================
-- Purestance — migration 013
-- Order numbers carry the shop's name, and the shop's name changed.
--
-- next_order_number() produced SNJ-2026-00001, an abbreviation of the
-- old name. New orders now read PRS-2026-00001.
--
-- Orders already placed KEEP their old numbers, and that is correct:
-- an order number is a historical record, printed on an invoice and
-- quoted by a customer on the phone. Rewriting one would break the
-- tracking and returns pages for anybody holding the old number.
-- Lookup is by exact number, so the two forms coexist without any
-- special handling.
--
-- The sequence is untouched, so numbering continues rather than
-- restarting and colliding with an existing row.
--
-- Run this BEFORE the shop takes real orders. Afterwards it is still
-- safe, but customers will hold a mixture of prefixes.
--
-- Safe to re-run.
-- ===================================================================

create or replace function next_order_number()
returns text language sql as $$
  select 'PRS-' || to_char(now(), 'YYYY') || '-' ||
         lpad(nextval('order_number_seq')::text, 5, '0');
$$;

-- The shop name shown on invoices and in emails lives in settings and
-- is editable in Admin -> Settings, so it is only corrected here if it
-- is still the old default -- never overwriting a name already chosen.
update settings
   set value = jsonb_set(value, '{name}', '"Purestance"'::jsonb)
 where key = 'store'
   and coalesce(value->>'name', '') in ('', 'SANJU', 'Sanju');

-- ===================================================================
-- Done.
-- ===================================================================
