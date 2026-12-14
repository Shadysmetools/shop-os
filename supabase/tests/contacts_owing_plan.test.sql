-- T-CON-4: "Who owes me" stays fast in a big shop. With fresh rows and no
-- statistics yet, Postgres guessed wrong and re-read every debtor for each
-- contact (a nested loop: seconds instead of 20 ms). The function forbids
-- that plan; this checks nobody drops the setting.
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

select ok(
  'enable_nestloop=off' = any (proconfig),
  'contacts_owing forbids nested loops'
)
from pg_proc where oid = 'public.contacts_owing(uuid, text)'::regprocedure;

insert into public.contacts (shop_id, name, phone)
select '5a000000-0000-4000-8000-00000000000a', 'Big ' || n,
  '+2010' || lpad((90000000 + n)::text, 8, '0')
from generate_series(1, 2000) n;
insert into public.contact_ledger (shop_id, contact_id, amount, entry_type)
select c.shop_id, c.id, 100, 'invoice'
from public.contacts c, generate_series(1, 20)
where c.name like 'Big %';

select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true
);
set local role authenticated;
select performs_ok(
  $$select * from public.contacts_owing('5a000000-0000-4000-8000-00000000000a', '%')$$,
  1000,
  '2,000 debtors, 40,000 lines: well under a second'
);
reset role;

select * from finish();
rollback;
