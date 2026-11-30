-- T-ACC-3: signing up with a shop name creates the shop and makes the new user
-- its owner, in the SAME transaction that creates the user. If anything fails,
-- Postgres undoes all of it: no user, no shop, no membership (no orphans).
--
-- shops and shop_members have no write policies (T-ACC-2), so this trusted
-- function is the only way in. See docs/adr/0002-multi-tenancy-rls.md.

-- security definer: runs with the owner's rights, so its inserts are not
-- blocked by RLS. It only ever does one thing: one shop + the NEW user as its
-- owner. The owner is always new.id (the user being created), never a value
-- from the request. search_path = '' and full names block look-alike tables.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop_name text := btrim(new.raw_user_meta_data ->> 'shop_name');
  v_shop_id uuid;
begin
  -- No shop name: a user who will join an existing shop by invite (T-ACC-6).
  if v_shop_name is null or v_shop_name = '' then
    return new;
  end if;

  insert into public.shops (name)
  values (v_shop_name)
  returning id into v_shop_id;

  insert into public.shop_members (shop_id, user_id, role)
  values (v_shop_id, new.id, 'owner');

  return new;
exception
  -- The shops checks (name 1-100 chars) are the last line of defence; the app
  -- checks first with zod. Raise a plain message so table and constraint
  -- names never reach the browser. Raising also undoes the whole sign-up.
  when check_violation or not_null_violation then
    raise exception 'Invalid sign-up details' using errcode = '22023';
end;
$$;

-- Private functions start closed (T-ACC-2 default). A trigger needs no grant:
-- Postgres runs it as part of the insert, not as a call from a user.
revoke execute on function private.handle_new_user() from public;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();
