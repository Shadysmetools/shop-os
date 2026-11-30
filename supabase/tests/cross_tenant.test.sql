-- T-ACC-4: shop A's user can never read or write shop B's rows, in EVERY
-- table that has a shop_id. The tables are found automatically (PRD 01 hint
-- 4), so each new table in M2-M7 is tested without writing a new test.
--
-- Shop A = "Ahmed Mobile", shop B = "Mona Beauty": the demo shops in
-- supabase/seed.sql. A table with a shop_id must have seed rows for BOTH
-- shops, or this test fails: a read test on an empty table proves nothing.
--
-- "Logged in as Ahmed" is done the way the API does it for a real user:
-- role `authenticated` + his user id in request.jwt.claims, so auth.uid()
-- and RLS behave as in production. Never the service role (it skips RLS).
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select * from no_plan();

create function pg_temp.check_every_tenant_table()
returns setof text
language plpgsql
as $$
declare
  -- Demo ids from supabase/seed.sql.
  v_user_a constant uuid := 'a0000000-0000-4000-8000-000000000001';
  v_shop_a constant uuid := '5a000000-0000-4000-8000-00000000000a';
  v_shop_b constant uuid := '5b000000-0000-4000-8000-00000000000b';
  v_table text;
  v_key text; -- the column that says which shop a row belongs to
  v_seed_a bigint;
  v_seed_b bigint;
  v_seen_a bigint;
  v_seen_b bigint;
  v_insert text;
  v_updated bigint;
  v_deleted bigint;
begin
  for v_table, v_key in
    -- shops itself (its id IS the shop_id) ...
    select 'shops', 'id'
    union all
    -- ... and every table in public with a shop_id column.
    select c.table_name::text, 'shop_id'
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public'
      and c.column_name = 'shop_id'
      and t.table_type = 'BASE TABLE'
    order by 1
  loop
    -- 1. As the database owner (no RLS): the seed has rows for both shops.
    execute format('select count(*) from public.%I where %I = $1', v_table, v_key)
      into v_seed_a using v_shop_a;
    execute format('select count(*) from public.%I where %I = $1', v_table, v_key)
      into v_seed_b using v_shop_b;

    -- 2. Logged in as Ahmed (shop A).
    execute 'set local role authenticated';
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', v_user_a, 'role', 'authenticated')::text,
      true
    );

    execute format('select count(*) from public.%I where %I = $1', v_table, v_key)
      into v_seen_a using v_shop_a;
    execute format('select count(*) from public.%I where %I = $1', v_table, v_key)
      into v_seen_b using v_shop_b;

    -- Try to write a row for shop B. Only the error code is kept.
    v_insert := 'no error';
    begin
      if v_table = 'shops' then
        -- For shops, "a row of shop B" means creating a shop at all.
        execute 'insert into public.shops (name) values ($1)' using 'Cross-tenant probe';
      else
        execute format('insert into public.%I (shop_id) values ($1)', v_table)
          using v_shop_b;
      end if;
    exception when others then
      v_insert := sqlstate;
    end;

    -- Try to change and delete shop B's rows (ADR 0002, decision 6). RLS
    -- hides them, so 0 rows are touched; a permission error also counts as 0.
    begin
      execute format('update public.%I set %I = %I where %I = $1', v_table, v_key, v_key, v_key)
        using v_shop_b;
      get diagnostics v_updated = row_count;
    exception when insufficient_privilege then
      v_updated := 0;
    end;
    begin
      execute format('delete from public.%I where %I = $1', v_table, v_key)
        using v_shop_b;
      get diagnostics v_deleted = row_count;
    exception when insufficient_privilege then
      v_deleted := 0;
    end;

    -- 3. Back to the database owner before reporting.
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);

    return next ok(
      v_seed_a > 0 and v_seed_b > 0,
      format('%s: seed.sql has rows for shop A and shop B (add them if not)', v_table)
    );
    return next ok(
      v_seen_a > 0,
      format('%s: Ahmed sees his own shop''s rows (so the login really worked)', v_table)
    );
    return next is(
      v_seen_b, 0::bigint,
      format('%s: Ahmed sees none of shop B''s rows', v_table)
    );
    return next is(
      v_insert, '42501',
      format('%s: Ahmed cannot insert a row for shop B (42501 = permission denied by RLS)', v_table)
    );
    return next is(
      v_updated, 0::bigint,
      format('%s: Ahmed cannot update shop B''s rows', v_table)
    );
    return next is(
      v_deleted, 0::bigint,
      format('%s: Ahmed cannot delete shop B''s rows', v_table)
    );
  end loop;
end;
$$;

select * from pg_temp.check_every_tenant_table();

select * from finish();
rollback;
