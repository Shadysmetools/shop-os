-- T-CON-4: "Who owes me" (PRD 03, CON-3): the active contacts whose balance
-- is above 0, to list the biggest debt first.
--
-- A function for the same reason as search_contacts (T-CON-3): with RLS,
-- Postgres asks is_member again for every ledger line of the shop.
-- SECURITY DEFINER skips RLS, so it asks is_member itself, once, for the one
-- shop it reads. Not a member = no rows.
-- The caller picks the order and the page. p_pattern is an ILIKE pattern on
-- contacts.search_text; '%' = everyone.
create function public.contacts_owing(p_shop_id uuid, p_pattern text)
returns table (id uuid, name text, phone text, type text, balance bigint)
language sql
stable
security definer
set search_path = ''
-- Postgres can't guess how many contacts owe money. When it guessed "few",
-- it re-read all of them for each contact: seconds in a big shop. Without
-- nested loops it's always about 15 ms.
set enable_nestloop = off
as $$
  select c.id, c.name, c.phone, c.type, b.balance
  from (
    select l.contact_id, sum(l.amount)::bigint as balance
    from public.contact_ledger l
    where l.shop_id = p_shop_id
    group by l.contact_id
    having sum(l.amount) > 0
  ) b
  join public.contacts c on c.shop_id = p_shop_id and c.id = b.contact_id
  where (select private.is_member(p_shop_id))
    and c.is_active
    and c.search_text ilike p_pattern
$$;

revoke execute on function public.contacts_owing(uuid, text) from public, anon;
grant execute on function public.contacts_owing(uuid, text) to authenticated;
