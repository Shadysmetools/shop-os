-- T-ACC-2: shops (the tenants) and shop_members (who belongs to which shop),
-- locked with Row Level Security so a user only sees shops they belong to.
-- Pattern explained in docs/adr/0002-multi-tenancy-rls.md.

-- ---------------------------------------------------------------------------
-- Tables. Rules that must always be true live here as constraints.
-- ---------------------------------------------------------------------------

-- One row per shop. Its id is the shop_id used by every other business table.
create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  logo_url text,
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  language text not null default 'ar' check (language in ('ar', 'en')),
  phone text check (length(phone) <= 20),
  address text check (length(address) <= 200),
  plan text not null default 'free' check (plan in ('free', 'basic', 'pro')),
  created_at timestamptz not null default now()
);

-- Who belongs to which shop, and with which role. One user can be in several
-- shops (PRD 01, ACC-7), but only once per shop.
create table public.shop_members (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'cashier')),
  created_at timestamptz not null default now(),
  unique (shop_id, user_id)
);

-- The unique (shop_id, user_id) index above already starts with shop_id.
-- This one answers "which shops is this user in?", which every policy asks.
create index shop_members_user_id_idx on public.shop_members (user_id);

-- ---------------------------------------------------------------------------
-- The helper every policy uses: "does the logged-in user belong to this shop?"
-- ---------------------------------------------------------------------------

-- In a schema the API does not expose (only "public" is), so nobody can call
-- it over HTTP to probe shops.
create schema if not exists private;
-- Postgres lets everyone (PUBLIC) run new functions by default. In this schema
-- every future helper starts closed and needs its own explicit grant.
alter default privileges in schema private revoke execute on functions from public;

-- security definer: runs with the owner's rights, so its own read of
-- shop_members skips RLS. Without it, the shop_members policy below would call
-- is_member, which reads shop_members, which runs the policy again: endless
-- recursion. It is safe because it only ever checks the current user
-- (auth.uid()). search_path = '' and full names (public.shop_members) stop a
-- look-alike table in another schema from being used instead.
create function private.is_member(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.shop_members m
    where m.shop_id = p_shop_id
      -- (select ...) runs auth.uid() once per query, not once per row.
      and m.user_id = (select auth.uid())
  );
$$;

-- Only logged-in users need this one, and only inside policies. (The revoke
-- is also explicit here, in case the default above is ever changed.)
revoke execute on function private.is_member(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.shops enable row level security;
alter table public.shop_members enable row level security;

-- No anonymous reading at all (not even through a future policy mistake).
revoke all on public.shops, public.shop_members from anon;
-- TRUNCATE ignores RLS. Logged-in users never need it (nor REFERENCES/TRIGGER).
revoke truncate, references, trigger on public.shops, public.shop_members
  from authenticated;

-- Read: you see a shop only if you are one of its members.
create policy shops_select_if_member on public.shops
  for select to authenticated
  using (private.is_member(id));

-- Read: you see the members of your own shops (your colleagues), never the
-- staff of another shop.
create policy shop_members_select_same_shop on public.shop_members
  for select to authenticated
  using (private.is_member(shop_id));

-- Write: no insert, update or delete policies on purpose. With RLS, no policy
-- means nobody can write. Later tickets open one door each:
--   T-ACC-3 create a shop + owner (one security definer function at sign-up)
--   T-ACC-5 change roles, T-ACC-6 invites, T-ACC-7 shop settings.
