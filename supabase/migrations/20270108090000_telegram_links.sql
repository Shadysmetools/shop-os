-- T-AI-2: link a shop to Telegram with a one-time code (PRD 07, ADR 0003).
--
-- 1. The owner asks for a code in Settings (create_telegram_link_code): 6
--    digits, valid 10 minutes. Only its SHA-256 hash is stored (like invites).
-- 2. They send `/link 123456` (or tap the bot link: `/start 123456`) to the
--    bot. The webhook calls link_telegram_chat with the secret key; it uses
--    the code up and saves the link: this Telegram user -> this shop + owner.
-- 3. 5 wrong or expired codes from one chat: that chat can't try for 1 hour
--    (telegram_link_guard). Without that, 1,000,000 codes are guessable. A
--    successful link does not reset the count (else: 4 guesses + your own
--    shop's code, again and again).
-- 4. telegram_link_for(telegram user) is how the bot finds the shop, and only
--    while the person is still the shop's owner. unlink_telegram ends it.
--
-- Only owners link in v1 (PRD 07 "Questions from staff" is out of scope).
-- Nobody reads or writes these tables directly except through the functions;
-- an owner may read their own codes and links (Settings shows the link).

create table public.telegram_link_codes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
-- Two shops can never hold the same unused code: the bot finds a code by
-- its digits alone. (Old unused codes are deleted when a new one is made.)
create unique index telegram_link_codes_unused_idx
  on public.telegram_link_codes (code_hash) where used_at is null;
create index telegram_link_codes_shop_user_idx
  on public.telegram_link_codes (shop_id, user_id);

create table public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  telegram_user_id bigint not null,
  chat_id bigint not null,
  -- Shown in Settings ("linked as @name"); Telegram users may have none.
  telegram_username text check (char_length(telegram_username) <= 64),
  code_id uuid references public.telegram_link_codes (id) on delete set null,
  linked_at timestamptz not null default now(),
  revoked_at timestamptz
);
-- One active link per Telegram user (PRD 07), and per owner of a shop.
create unique index telegram_links_active_tg_idx
  on public.telegram_links (telegram_user_id) where revoked_at is null;
create unique index telegram_links_active_owner_idx
  on public.telegram_links (shop_id, user_id) where revoked_at is null;

-- Per chat, not per shop: an unlinked chat has no shop yet.
create table public.telegram_link_guard (
  chat_id bigint primary key,
  failures int not null default 0,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz
);

alter table public.telegram_link_codes enable row level security;
alter table public.telegram_links enable row level security;
alter table public.telegram_link_guard enable row level security;

-- Read only, your own rows, while you're the shop's owner. No write grants:
-- every change goes through the functions below.
create policy "owners read their own link codes"
  on public.telegram_link_codes for select to authenticated
  using (user_id = (select auth.uid()) and private.has_role(shop_id, array['owner']));
create policy "owners read their own telegram links"
  on public.telegram_links for select to authenticated
  using (user_id = (select auth.uid()) and private.has_role(shop_id, array['owner']));

-- Supabase grants everything on a new table by default: take it back first.
revoke all on public.telegram_link_codes, public.telegram_links,
  public.telegram_link_guard from anon, authenticated;
grant select (id, shop_id, user_id, expires_at, used_at, created_at)
  on public.telegram_link_codes to authenticated;
grant select (id, shop_id, user_id, telegram_username, linked_at, revoked_at)
  on public.telegram_links to authenticated;

-- ---------------------------------------------------------------------------
-- create_telegram_link_code(shop): a new code for me, the shop's owner.
-- Returns the digits once; the database keeps only the hash.
create function public.create_telegram_link_code(p_shop_id uuid)
returns table (code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_code text;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if v_user is null or not private.has_role(p_shop_id, array['owner']) then
    raise exception 'only the owner can link Telegram' using errcode = '42501';
  end if;

  -- One at a time per owner and shop, so two quick clicks can't leave two
  -- live codes.
  perform pg_advisory_xact_lock(hashtextextended(p_shop_id::text || v_user::text, 0));

  -- My older codes for this shop stop working, and expired ones go away
  -- (so their digits can be given out again).
  delete from public.telegram_link_codes c
  where c.used_at is null
    and ((c.shop_id = p_shop_id and c.user_id = v_user) or c.expires_at < now());

  loop
    -- 4 random bytes -> 0..999999 (the bias is below 1 in 4,000).
    v_code := lpad(
      ((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint
        & 4294967295) % 1000000)::text,
      6, '0');
    begin
      insert into public.telegram_link_codes (shop_id, user_id, code_hash, expires_at)
      values (p_shop_id, v_user,
              encode(extensions.digest(v_code, 'sha256'), 'hex'), v_expires);
      exit;
    exception when unique_violation then
      -- Another shop holds these digits right now: draw again.
    end;
  end loop;

  return query select v_code, v_expires;
end;
$$;

revoke execute on function public.create_telegram_link_code(uuid) from public, anon;
grant execute on function public.create_telegram_link_code(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- link_telegram_chat: the bot got `/link <code>`. Secret key only (the
-- webhook): a visitor could otherwise try codes from made-up chat ids.
-- status: 'linked' (with the shop's name), 'invalid' or 'blocked'.
create function public.link_telegram_chat(
  p_code text,
  p_telegram_user_id bigint,
  p_chat_id bigint,
  p_username text
)
returns table (status text, shop_name text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_guard public.telegram_link_guard;
  v_code public.telegram_link_codes;
  v_hash text := encode(extensions.digest(coalesce(p_code, ''), 'sha256'), 'hex');
  v_shop text;
begin
  insert into public.telegram_link_guard (chat_id) values (p_chat_id)
  on conflict (chat_id) do nothing;
  select * into v_guard from public.telegram_link_guard g
  where g.chat_id = p_chat_id for update;

  if v_guard.blocked_until > now() then
    return query select 'blocked'::text, null::text;
    return;
  end if;

  -- Telegram sent the same message again (we answered too slowly): the code
  -- is already used, by this same person. Say "linked" again, no failure.
  if exists (
    select 1 from public.telegram_links l
    join public.telegram_link_codes c on c.id = l.code_id
    where c.code_hash = v_hash and l.telegram_user_id = p_telegram_user_id
      and l.revoked_at is null and c.used_at > now() - interval '10 minutes'
      and exists (
        select 1 from public.shop_members m
        where m.shop_id = l.shop_id and m.user_id = l.user_id and m.role = 'owner'
      )
  ) then
    return query
      select 'linked'::text, s.name from public.telegram_links l
      join public.shops s on s.id = l.shop_id
      where l.telegram_user_id = p_telegram_user_id and l.revoked_at is null;
    return;
  end if;

  select c.* into v_code from public.telegram_link_codes c
  where c.code_hash = v_hash and c.used_at is null and c.expires_at > now()
    -- still the owner (a removed owner's code does nothing)
    and exists (
      select 1 from public.shop_members m
      where m.shop_id = c.shop_id and m.user_id = c.user_id and m.role = 'owner'
    )
  for update;

  if v_code.id is null or p_code !~ '^[0-9]{6}$' then
    update public.telegram_link_guard g set
      failures = case when g.window_started_at < now() - interval '1 hour'
                      then 1 else g.failures + 1 end,
      window_started_at = case when g.window_started_at < now() - interval '1 hour'
                               then now() else g.window_started_at end
    where g.chat_id = p_chat_id
    returning * into v_guard;
    if v_guard.failures >= 5 then
      update public.telegram_link_guard g
      set blocked_until = now() + interval '1 hour', failures = 0, window_started_at = now()
      where g.chat_id = p_chat_id;
      return query select 'blocked'::text, null::text;
      return;
    end if;
    return query select 'invalid'::text, null::text;
    return;
  end if;

  update public.telegram_link_codes c set used_at = now() where c.id = v_code.id;
  -- One active link per Telegram user and per owner: older ones end.
  update public.telegram_links l set revoked_at = now()
  where l.revoked_at is null
    and (l.telegram_user_id = p_telegram_user_id
         or (l.shop_id = v_code.shop_id and l.user_id = v_code.user_id));
  insert into public.telegram_links
    (shop_id, user_id, telegram_user_id, chat_id, telegram_username, code_id)
  values (v_code.shop_id, v_code.user_id, p_telegram_user_id, p_chat_id,
          left(nullif(p_username, ''), 64), v_code.id);
  -- The wrong tries are NOT wiped here: anyone can own a shop, and linking
  -- their own code between guesses would otherwise reset the count forever.
  -- They expire on their own, an hour after the first one.

  select s.name into v_shop from public.shops s where s.id = v_code.shop_id;
  return query select 'linked'::text, v_shop;
end;
$$;

revoke execute on function public.link_telegram_chat(text, bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function public.link_telegram_chat(text, bigint, bigint, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- telegram_link_for: which shop a Telegram user speaks for. Secret key only.
-- No row = not linked (or no longer the owner): the bot explains how to link.
create function public.telegram_link_for(p_telegram_user_id bigint)
returns table (shop_id uuid, user_id uuid, shop_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.shop_id, l.user_id, s.name
  from public.telegram_links l
  join public.shops s on s.id = l.shop_id
  join public.shop_members m
    on m.shop_id = l.shop_id and m.user_id = l.user_id and m.role = 'owner'
  where l.telegram_user_id = p_telegram_user_id and l.revoked_at is null;
$$;

revoke execute on function public.telegram_link_for(bigint) from public, anon, authenticated;
grant execute on function public.telegram_link_for(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- unlink_telegram(shop): I, the owner, end my link. True if there was one.
create function public.unlink_telegram(p_shop_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.has_role(p_shop_id, array['owner']) then
    raise exception 'only the owner can unlink Telegram' using errcode = '42501';
  end if;
  -- A code I made but didn't use stops working too (it may have leaked).
  delete from public.telegram_link_codes c
  where c.shop_id = p_shop_id and c.user_id = (select auth.uid()) and c.used_at is null;
  update public.telegram_links l set revoked_at = now()
  where l.shop_id = p_shop_id and l.user_id = (select auth.uid())
    and l.revoked_at is null;
  return found;
end;
$$;

revoke execute on function public.unlink_telegram(uuid) from public, anon;
grant execute on function public.unlink_telegram(uuid) to authenticated;
