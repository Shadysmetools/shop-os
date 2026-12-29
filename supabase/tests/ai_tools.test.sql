-- T-AI-3: the assistant's tools can only read (PRD 07 AI-3 "no tool performs
-- insert, update or delete"). Every ai_* function, also ones added later:
-- STABLE (Postgres refuses insert/update/delete in it), security definer
-- with an empty search_path, and callable with the secret key only.
-- Run with `pnpm test:rls`. Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

select is(
  (select count(*)::int from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_%'),
  6,
  'six ai_ functions (ai_shop + the five tools); update this test with the list'
);

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_%'
     and (p.provolatile <> 's' or not p.prosecdef
          or not ('search_path=""' = any (p.proconfig)))),
  null,
  'every ai_ function is STABLE, security definer, search_path empty'
);

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_%'
     and (has_function_privilege('anon', p.oid, 'execute')
          or has_function_privilege('authenticated', p.oid, 'execute')
          or not has_function_privilege('service_role', p.oid, 'execute'))),
  null,
  'every ai_ function: secret key only (not anon, not authenticated)'
);

select is(
  (select provolatile::text from pg_proc
   where oid = 'private.ai_act_as(bigint)'::regprocedure),
  's',
  'private.ai_act_as is STABLE too'
);

-- Ahmed (owner of Ahmed Mobile) linked to a made-up Telegram user.
insert into public.telegram_links (shop_id, user_id, telegram_user_id, chat_id)
values ('5a000000-0000-4000-8000-00000000000a',
        'a0000000-0000-4000-8000-000000000001', 990000001, 990000001);

-- The webhook's way in: the secret key, in a read-only transaction (a GET).
set local role service_role;
set local transaction_read_only = on;

select is(
  (select name from public.ai_shop(990000001)),
  'Ahmed Mobile',
  'a read-only transaction can run the tools; the shop comes from the link'
);

select throws_ok(
  $$ select * from public.ai_low_stock(990000002) $$,
  'P0001', 'ai_not_linked',
  'a Telegram user with no link gets ai_not_linked'
);

select lives_ok(
  $$ select * from public.ai_sales_summary(990000001, current_date - 7, current_date, 'day') $$,
  'sales_summary runs read only'
);

select * from finish();
rollback;
