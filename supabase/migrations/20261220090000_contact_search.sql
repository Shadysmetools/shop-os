-- T-CON-3: find a contact by part of their name or phone.
--
-- 1. contact_search_text() and contacts.search_text: the name in search form (T-INV-9: أحمد -> احمد)
--    and the phone in both ways people type it (+2010... and 010...).
-- 2. A trigram index on it, so "contains" doesn't read every contact.
-- 3. search_contacts(): the search itself.

-- The same rules are in contactSearchText() (src/lib/contacts/
-- contact-search.ts); a DB test checks they agree. From the inside out:
-- 1. invisible marks removed (they come along when a name is pasted from
--    WhatsApp): U+061C, U+200B-200F, U+202A-202E, U+2060-2069, U+FEFF;
-- 2. spaces of every kind, one or more -> one plain space: tab to return,
--    U+00A0, U+2000-200A, U+202F, U+205F, U+3000;
-- 3. normalize_search (T-INV-9);
-- 4. Arabic (٠-٩) and Persian (۰-۹) digits -> 0-9: "24" finds "محل ٢٤".
-- Written as chr(code point), because most of them can't be seen.
create function public.contact_search_text(p_name text, p_phone text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select translate(
    public.normalize_search(
      regexp_replace(
        regexp_replace(
          p_name,
          '[' || chr(1564) || chr(8203) || '-' || chr(8207)
            || chr(8234) || '-' || chr(8238) || chr(8288) || '-' || chr(8297)
            || chr(65279) || ']',
          '', 'g'
        ),
        '[' || chr(9) || '-' || chr(13) || ' ' || chr(160)
          || chr(8192) || '-' || chr(8202) || chr(8239) || chr(8287)
          || chr(12288) || ']+',
        ' ', 'g'
      )
    ),
    '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
    '01234567890123456789'
  ) || ' ' || p_phone || ' ' || regexp_replace(p_phone, '^\+20', '0')
$$;

comment on function public.contact_search_text(text, text) is
  'T-CON-3: what a contact can be found by. Same rules as contactSearchText() in src/lib/contacts/contact-search.ts.';

-- Generated: the database fills it in on every insert and update, and for
-- the contacts that exist now. Nobody can write it. Changing a rule later:
-- drop and re-add this column in the same migration ("create or replace"
-- doesn't redo the stored rows).
alter table public.contacts
  add column search_text text not null
  generated always as (
    public.contact_search_text(name, phone)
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
-- The columns are listed one by one: a new column on contacts is not shown
-- here until someone adds it on purpose (column grants don't apply inside).
-- It returns all the active matches; the caller picks the tab, the order
-- and the page.
create function public.search_contacts(p_shop_id uuid, p_pattern text)
returns table (
  id uuid, shop_id uuid, type text, name text, phone text, email text,
  address text, tax_id text, credit_limit bigint, is_active boolean,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.shop_id, c.type, c.name, c.phone, c.email, c.address,
    c.tax_id, c.credit_limit, c.is_active, c.created_at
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
