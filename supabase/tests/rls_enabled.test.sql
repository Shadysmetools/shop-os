-- T-ACC-4 gate: every table in the public schema has Row Level Security on.
-- A table without RLS is open to every logged-in user through the API, so
-- this turns "remember RLS" into a CI failure that names the table.
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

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

select * from finish();
rollback;
