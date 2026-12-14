-- T-CON-3: a contact search uses the trigram index, also with 5,000
-- contacts. The query below is the one inside search_contacts() (EXPLAIN
-- can't look inside a security definer function): change both together.
-- Run with `pnpm test:rls` (supabase test db). Rolled back: leaves no trace.

begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

insert into public.contacts (shop_id, name, phone)
select s.id,
  case when n = 2500 then 'أشرف' else 'محمود ' || n end,
  '+2010' || lpad((50000 + n)::text, 8, '0')
from public.shops s, generate_series(1, 5000) n
where s.name = 'Ahmed Mobile';
analyze public.contacts;

create function pg_temp.plan_of(query text) returns text
language plpgsql as $fn$
declare
  line record;
  plan text := '';
begin
  for line in execute 'explain ' || query loop
    plan := plan || line."QUERY PLAN" || E'\n';
  end loop;
  return plan;
end;
$fn$;
select matches(
  pg_temp.plan_of($$
    select c.id from public.contacts c
    where c.shop_id = '5a000000-0000-4000-8000-00000000000a'
      and c.is_active
      and c.search_text ilike '%اشر%'
  $$),
  'contacts_search_text_trgm_idx',
  '3 letters of a name use contacts_search_text_trgm_idx'
);

select ok(
  (select prosecdef from pg_proc where oid = 'public.search_contacts(uuid, text)'::regprocedure),
  'search_contacts skips RLS (it checks is_member itself), or it could not use the index'
);

select * from finish();
rollback;
