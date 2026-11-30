-- T-ACC-5: roles (owner, manager, cashier) enforced by the database.
-- The app hides buttons with can(role, action) (src/lib/permissions.ts),
-- but hiding a button is not security: these policies are.

-- ---------------------------------------------------------------------------
-- has_role: "is the logged-in user a member of this shop with one of these
-- roles?" Every future table uses it in its write policies, for example
--   products update: using (private.has_role(shop_id, '{owner,manager}'))
-- Same safety rules as is_member (T-ACC-2): security definer so its own read
-- of shop_members skips RLS (no recursion), only ever the current user,
-- empty search_path, private schema (not callable over the API).
-- ---------------------------------------------------------------------------
create function private.has_role(p_shop_id uuid, p_roles text[])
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
      and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
  );
$$;

revoke execute on function private.has_role(uuid, text[]) from public;
grant execute on function private.has_role(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- shop_members: only an OWNER of the shop may change roles or remove staff
-- (PRD 01 Roles: "Invite and remove staff: owner only"). Adding members is
-- the invite flow (T-ACC-6), still closed.
-- ---------------------------------------------------------------------------

-- An owner may change the ROLE only. Without this, an owner could move a
-- membership to another shop or hand it to another user.
revoke update on public.shop_members from authenticated;
grant update (role) on public.shop_members to authenticated;

create policy shop_members_update_by_owner on public.shop_members
  for update to authenticated
  using (private.has_role(shop_id, '{owner}'))
  with check (private.has_role(shop_id, '{owner}'));

create policy shop_members_delete_by_owner on public.shop_members
  for delete to authenticated
  using (private.has_role(shop_id, '{owner}'));

-- ---------------------------------------------------------------------------
-- A shop always keeps at least one owner (PRD 01, ACC-4).
-- ---------------------------------------------------------------------------
create function private.keep_one_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only matters when an owner is demoted or removed.
  if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner') then
    return coalesce(new, old);
  end if;

  -- The whole shop is being deleted (cascade): nothing to protect.
  if not exists (select 1 from public.shops s where s.id = old.shop_id) then
    return old;
  end if;

  -- Lock this shop's owner rows first: if two owners demote each other at the
  -- same moment, the second waits and then sees the first change, instead of
  -- both passing and leaving the shop with no owner.
  perform 1
  from public.shop_members m
  where m.shop_id = old.shop_id and m.role = 'owner'
  for update;

  if not exists (
    select 1
    from public.shop_members m
    where m.shop_id = old.shop_id
      and m.role = 'owner'
      and m.id <> old.id
  ) then
    raise exception 'A shop needs at least one owner' using errcode = 'P0001';
  end if;

  return coalesce(new, old);
end;
$$;

revoke execute on function private.keep_one_owner() from public;

create trigger shop_members_keep_one_owner
  before update or delete on public.shop_members
  for each row execute function private.keep_one_owner();
