-- T-ACC-7: shop settings (name, logo, currency, language, phone, address)
-- and the logo in Supabase Storage. Owner only (PRD 01 Roles:
-- "Shop settings, billing"), checked by the database.

-- ---------------------------------------------------------------------------
-- 1. Saving settings: only an owner of the shop, and only these columns.
--    plan (billing, SO-M8) and id can never be changed by a user.
-- ---------------------------------------------------------------------------
revoke update on public.shops from authenticated;
grant update (name, logo_url, currency, language, phone, address)
  on public.shops to authenticated;

create policy shops_update_by_owner on public.shops
  for update to authenticated
  using (private.has_role(id, '{owner}'))
  with check (private.has_role(id, '{owner}'));

-- The app offers this list (src/lib/format-money.ts). The old check only
-- asked for 3 capital letters.
alter table public.shops drop constraint shops_currency_check;
alter table public.shops add constraint shops_currency_check
  check (currency in ('EGP', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'USD', 'EUR'));

-- A logo, if any, lives in the shop's own Storage folder.
alter table public.shops add constraint shops_logo_url_check
  check (logo_url is null or logo_url = id::text || '/logo');

-- ---------------------------------------------------------------------------
-- 2. The logo bucket. Private (no public links): it's shown with short-lived
--    signed URLs. Storage itself refuses files over 2 MB and anything that
--    isn't PNG, JPG or WebP (PRD 01).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'shop-logos', 'shop-logos', false, 2097152,
  array['image/png', 'image/jpeg', 'image/webp']
);

-- The shop that a Storage path belongs to: its first folder, e.g.
-- "5a00…0a/logo" -> 5a00…0a. Not a shop id (bad or missing folder) -> null,
-- which no policy accepts.
create function private.shop_id_from_path(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1]
         ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then ((storage.foldername(p_name))[1])::uuid
  end;
$$;

revoke execute on function private.shop_id_from_path(text) from public;
grant execute on function private.shop_id_from_path(text) to authenticated;

-- Storage has its own RLS on storage.objects. Same rules as the tables:
-- members of the shop may see its logo; only an owner may add, replace or
-- remove it. Another shop's folder is out of reach.
create policy shop_logos_select_if_member on storage.objects
  for select to authenticated
  using (
    bucket_id = 'shop-logos'
    and private.is_member(private.shop_id_from_path(name))
  );

create policy shop_logos_insert_by_owner on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'shop-logos'
    and private.has_role(private.shop_id_from_path(name), '{owner}')
  );

create policy shop_logos_update_by_owner on storage.objects
  for update to authenticated
  using (
    bucket_id = 'shop-logos'
    and private.has_role(private.shop_id_from_path(name), '{owner}')
  )
  with check (
    bucket_id = 'shop-logos'
    and private.has_role(private.shop_id_from_path(name), '{owner}')
  );

create policy shop_logos_delete_by_owner on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'shop-logos'
    and private.has_role(private.shop_id_from_path(name), '{owner}')
  );
