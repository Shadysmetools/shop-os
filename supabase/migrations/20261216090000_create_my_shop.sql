-- T-ACC-9 (#76): someone who signs in with Google (later Facebook, Apple)
-- for the first time has no shop: Google sends no shop name, so the
-- sign-up trigger (create_shop_on_signup) created none. /welcome asks for
-- the name once and calls this function.
--
-- Same rules as private.handle_new_user: one shop + the CALLER as its
-- owner, in one transaction (all or nothing). shops and shop_members have
-- no insert policies, so a security definer function is the only way in.
-- The owner is always auth.uid(), never a value from the request.

create function public.create_my_shop(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(p_name);
  v_shop_id uuid;
begin
  if v_user is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;

  -- One caller at a time: two taps on "Create my shop" can't both see
  -- "no shop yet" and make two shops. Released at the end of the call.
  perform pg_advisory_xact_lock(hashtextextended('create_my_shop:' || v_user, 0));

  -- Only for someone with no shop yet: this is the first-sign-in step, not
  -- a way to open more shops.
  if exists (select 1 from public.shop_members m where m.user_id = v_user) then
    raise exception 'You already have a shop' using errcode = 'P0001';
  end if;

  if v_name is null or v_name = '' or length(v_name) > 100 then
    raise exception 'Invalid shop name' using errcode = '22023';
  end if;

  insert into public.shops (name)
  values (v_name)
  returning id into v_shop_id;

  insert into public.shop_members (shop_id, user_id, role)
  values (v_shop_id, v_user, 'owner');

  return v_shop_id;
end;
$$;

-- Logged-in users only: anon has no account to own a shop.
revoke execute on function public.create_my_shop(text) from public, anon;
grant execute on function public.create_my_shop(text) to authenticated;
