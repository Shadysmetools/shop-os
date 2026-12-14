-- T-CON-3: find a contact by part of their name or phone.
--
-- 1. contacts.search_text: the name in search form (T-INV-9: أحمد -> احمد)
--    and the phone in both ways people type it (+2010... and 010...).
-- 2. A trigram index on it, so "contains" doesn't read every contact.
-- 3. search_contacts(): the search itself.

-- Generated: the database fills it in on every insert and update, and for
-- the contacts that exist now. Nobody can write it. The same rules are in
-- contactSearchText() (src/lib/contacts/contact-search.ts); a DB test checks
-- they agree. Changing a rule: change both, and drop and re-add this column
-- in the same migration (stored rows are not redone).
-- translate: Arabic (٠-٩) and Persian (۰-۹) digits -> 0-9, so "24" finds
-- "محل ٢٤".
alter table public.contacts
  add column search_text text not null
  generated always as (
    translate(public.normalize_search(name), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
    || ' ' || phone || ' ' || regexp_replace(phone, '^\+20', '0')
  ) stored;

-- fastupdate off: new contacts go straight into the index. Otherwise they
-- wait in a list that every search must read first, and Postgres then often
-- skips the index. Contacts are added one at a time, so this costs nothing
-- you'd notice.
create index contacts_search_text_trgm_idx
  on public.contacts using gin (search_text extensions.gin_trgm_ops)
  with (fastupdate = off);

-- Why a function and not a plain query on the table: with RLS, Postgres
-- checks is_member on each row BEFORE the ILIKE (so a filter can't leak
-- hidden rows), and then it can't use the index.
-- SECURITY DEFINER skips RLS, so the function asks is_member itself, once,
-- for the one shop it reads. Not a member = no rows.
-- It returns all the active matches; the caller picks the tab, the order
-- and the page.
create function public.search_contacts(p_shop_id uuid, p_pattern text)
returns setof public.contacts
language sql
stable
security definer
set search_path = ''
as $$
  select c.*
  from public.contacts c
  where (select private.is_member(p_shop_id))
    and c.shop_id = p_shop_id
    and c.is_active
    and c.search_text ilike p_pattern
$$;

comment on function public.search_contacts(uuid, text) is
  'T-CON-3: active contacts of my shop whose search_text matches an ILIKE pattern.';

revoke execute on function public.search_contacts(uuid, text) from public, anon;
grant execute on function public.search_contacts(uuid, text) to authenticated;
