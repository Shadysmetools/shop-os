-- T-INV-9 (#114): Arabic-friendly search and case-insensitive categories.
--
-- 1. normalize_search(text): one way to write Arabic for search, the same
--    rules as src/lib/products/normalize-search.ts (a DB test checks both
--    give the same answers).
-- 2. products.search_text: names, SKU and barcode, normalised, filled in by
--    the database itself, with a trigram index so "contains" searches stay
--    fast.
-- 3. categories: "chargers" can't sit next to "Chargers" (unique on
--    shop_id + lower(name), decided by Shady 2026-12-08). Existing
--    duplicates are renamed first, never deleted.

-- pg_trgm: indexes on 3-letter pieces of text, so ILIKE '%...%' can use an
-- index instead of reading every product.
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. normalize_search
-- ---------------------------------------------------------------------------
-- Lower case; tashkeel (U+064B to U+065F), the small alef above (U+0670)
-- and tatweel (U+0640) removed; أ إ آ ٱ -> ا, ى -> ي, ة -> ه.
-- The letters are written as chr(code point): most of them are invisible
-- marks, impossible to read or check as typed characters.
-- immutable: the same text always gives the same answer, which a
-- generated column and an index need.
create function public.normalize_search(p_text text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select lower(
    translate(
      regexp_replace(
        p_text,
        '[' || chr(1611) || '-' || chr(1631) || chr(1648) || chr(1600) || ']',
        '',
        'g'
      ),
      -- أ (1571) إ (1573) آ (1570) ٱ (1649) ى (1609) ة (1577)
      chr(1571) || chr(1573) || chr(1570) || chr(1649) || chr(1609) || chr(1577),
      -- ا (1575) x4, ي (1610), ه (1607)
      chr(1575) || chr(1575) || chr(1575) || chr(1575) || chr(1610) || chr(1607)
    )
  )
$$;

-- Changing a rule later: change normalizeSearch() too, and in the same
-- migration recompute products.search_text (for example drop and re-add
-- the column). "create or replace" alone does NOT redo the stored rows,
-- so old products would no longer be found.
comment on function public.normalize_search(text) is
  'T-INV-9: search form of a text. Same rules as normalizeSearch() in src/lib/products/normalize-search.ts.';

-- ---------------------------------------------------------------------------
-- 2. products.search_text + trigram index
-- ---------------------------------------------------------------------------
-- Generated: the database computes it on every insert and update (also for
-- the CSV import and every existing product, now). Nobody can write it.
-- || with coalesce (not concat_ws, which isn't immutable).
alter table public.products
  add column search_text text not null
  generated always as (
    public.normalize_search(
      coalesce(name_ar, '') || ' ' || coalesce(name_en, '') || ' ' ||
      coalesce(sku, '') || ' ' || coalesce(barcode, '')
    )
  ) stored;

create index products_search_text_trgm_idx
  on public.products using gin (search_text extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- 3. categories: unique on (shop_id, lower(name))
-- ---------------------------------------------------------------------------
-- Existing duplicates ("Chargers" and "chargers" in one shop): the oldest
-- keeps its name, each later one gets " (2)", " (3)"... Nothing is deleted
-- and every product keeps its category; the owner can tidy up by hand.
do $$
declare
  dup record;
  n integer;
  candidate text;
begin
  for dup in
    select id, shop_id, name
    from (
      select
        id,
        shop_id,
        name,
        row_number() over (
          partition by shop_id, lower(name) order by created_at, id
        ) as copy_number
      from public.categories
    ) numbered
    where copy_number > 1
    order by shop_id, lower(name), copy_number
  loop
    n := 2;
    loop
      -- left(..., 90): the name stays within the 100-letter limit.
      candidate := left(dup.name, 90) || ' (' || n || ')';
      exit when not exists (
        select 1
        from public.categories c
        where c.shop_id = dup.shop_id and lower(c.name) = lower(candidate)
      );
      n := n + 1;
    end loop;
    update public.categories set name = candidate where id = dup.id;
  end loop;
end;
$$;

alter table public.categories drop constraint categories_shop_id_name_key;
create unique index categories_shop_id_lower_name_key
  on public.categories (shop_id, lower(name));
