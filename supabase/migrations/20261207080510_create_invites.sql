-- T-ACC-6: owners invite staff by email; the invitee joins with one click.
--
-- The link in the email carries a random token. The database stores only its
-- SHA-256 hash (like a password), so a leaked table can't be turned into
-- working links. Accepting hashes the token again to find the invite.

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  -- Staff only: a shop's owner is whoever created it (T-ACC-3).
  role text not null check (role in ('manager', 'cashier')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  invited_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index invites_shop_id_idx on public.invites (shop_id);

-- ---------------------------------------------------------------------------
-- RLS: only an owner of the shop creates, sees and cancels its invites
-- (PRD 01 Roles: "Invite and remove staff: owner only", staff.manage).
-- ---------------------------------------------------------------------------
alter table public.invites enable row level security;
revoke all on public.invites from anon;
revoke truncate, references, trigger on public.invites from authenticated;
-- Invites are never edited, only created, read, cancelled (deleted) or
-- accepted (by the function below).
revoke update on public.invites from authenticated;
-- When creating, an owner fills in only these four. Expiry (7 days),
-- invited_by and accepted_at always come from the defaults, so nobody can
-- make a 10-year invite or one that's already "accepted".
revoke insert on public.invites from authenticated;
grant insert (shop_id, email, role, token_hash) on public.invites to authenticated;

create policy invites_select_by_owner on public.invites
  for select to authenticated
  using (private.has_role(shop_id, '{owner}'));

create policy invites_insert_by_owner on public.invites
  for insert to authenticated
  with check (
    private.has_role(shop_id, '{owner}')
    and invited_by = (select auth.uid())
    and accepted_at is null
  );

create policy invites_delete_by_owner on public.invites
  for delete to authenticated
  using (private.has_role(shop_id, '{owner}'));

-- ---------------------------------------------------------------------------
-- get_invite(token): what the invitee sees before joining. Whoever holds the
-- token may see the shop's name and the role, nothing else. Logged-in users
-- only (the email link logs the invitee in first).
-- ---------------------------------------------------------------------------
create function public.get_invite(p_token text)
returns table (shop_name text, role text, email text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.name,
    i.role,
    i.email,
    case
      when i.accepted_at is not null then 'used'
      when i.expires_at < now() then 'expired'
      else 'valid'
    end
  from public.invites i
  join public.shops s on s.id = i.shop_id
  where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

-- ---------------------------------------------------------------------------
-- accept_invite(token): join the shop with the invite's role. Every check
-- and the insert happen in one transaction: on any error nothing changes.
-- ---------------------------------------------------------------------------
create function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
  v_email text := lower((select auth.jwt()) ->> 'email');
begin
  if (select auth.uid()) is null then
    raise exception 'Log in to accept this invite' using errcode = '42501';
  end if;

  -- for update: two clicks at once can't both use the same invite.
  select * into v_invite
  from public.invites i
  where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  for update;

  if not found then
    raise exception 'Invite not found' using errcode = 'P0002';
  end if;
  if v_invite.accepted_at is not null then
    raise exception 'This invite has already been used' using errcode = 'P0001';
  end if;
  if v_invite.expires_at < now() then
    raise exception 'This invite has expired' using errcode = 'P0001';
  end if;
  -- A forwarded link can't be used by someone else.
  if v_email is distinct from v_invite.email then
    raise exception 'This invite is for another email' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.shop_members m
    where m.shop_id = v_invite.shop_id and m.user_id = (select auth.uid())
  ) then
    raise exception 'You are already a member of this shop' using errcode = 'P0001';
  end if;

  insert into public.shop_members (shop_id, user_id, role)
  values (v_invite.shop_id, (select auth.uid()), v_invite.role);

  update public.invites set accepted_at = now() where id = v_invite.id;

  return v_invite.shop_id;
end;
$$;

-- In the public schema on purpose (the app calls them over the API), so
-- execute is limited to logged-in users.
revoke execute on function public.get_invite(text) from public, anon;
revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.get_invite(text) to authenticated;
grant execute on function public.accept_invite(text) to authenticated;
