-- T-ACC-4 gate: every table in the public schema has Row Level Security on.
-- A table without RLS is open to every logged-in user through the API, so
-- this turns "remember RLS" into a CI failure that names the table.
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

-- pg_class.relrowsecurity is true when `enable row level security` ran.
-- relkind 'r' = table, 'p' = partitioned table.
select is_empty(
  $$
    select c.relname::text
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
    order by 1
  $$,
  'every table in public has row level security enabled (the failure lists the tables without it)'
);

-- A view runs with its creator's rights by default, so it skips RLS on the
-- tables it reads. Views in public must be created with
-- `with (security_invoker = true)` so the caller's RLS applies.
select is_empty(
  $$
    select c.relname::text
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'v'
      and not coalesce(c.reloptions @> array['security_invoker=true'], false)
    order by 1
  $$,
  'every view in public uses security_invoker (the failure lists the views that skip RLS)'
);

-- cross_tenant.test.sql finds the tables to check by their shop_id column.
-- A table without one would be skipped without a word, so every table in
-- public must have it (T-PUR-5). shops is the one exception: its id is the
-- shop_id, and cross_tenant checks it by name.
select is_empty(
  $$
    select c.relname::text
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and c.relname <> 'shops'
      and not exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'shop_id' and not a.attisdropped
      )
    order by 1
  $$,
  'every table in public has a shop_id, so cross_tenant checks it (the failure lists the tables without one)'
);

select * from finish();
rollback;
