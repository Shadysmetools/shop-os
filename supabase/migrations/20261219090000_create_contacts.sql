-- T-CON-1: contacts, the shop's customers and suppliers (PRD 03).
--
-- One table with a type, not two: the same person is often both (a mechanic
-- who buys parts and sells used ones), and must have one phone, one balance
-- and one page.
--
-- Everyone in the shop reads, adds and edits contacts (a cashier adds a
-- customer at the counter). Only an owner or manager sets a credit limit or
-- archives. Nobody deletes: invoices and balances will point here, so a
-- contact is archived (is_active = false) instead.
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  type text not null default 'customer'
    check (type in ('customer', 'supplier', 'both')),
  name text not null
    check (name = btrim(name, E' \t\r\n') and length(name) between 1 and 200),
  -- Always +20 format, like +201001234567 (or +another country). The app
  -- writes it with normalizePhone() (src/lib/contacts/normalize-phone.ts);
  -- this check is the same rule, so no other code can save "010..." next to
  -- "+2010..." and get the same person twice. Change both together.
  phone text not null
    constraint contacts_phone_check check (
      phone ~ '^\+[1-9][0-9]{7,14}$'
      -- Egyptian numbers with a 0 too many or too few would look like these:
      -- +1 (USA, Canada) has 10 digits, the first 2 to 9; +210, +214, +215,
      -- +217 and +219 are no country.
      and (phone !~ '^\+1' or phone ~ '^\+1[2-9][0-9]{9}$')
      and phone !~ '^\+21[04579]'
      and (
        phone !~ '^\+20'
        or phone ~ '^\+20(1[0125][0-9]{8}|2[0-9]{8}|3[0-9]{7}|13[0-9]{7}|[4-9][0-9]{8})$'
      )
    ),
  email text
    check (email = btrim(email, E' \t\r\n') and length(email) between 1 and 254),
  address text
    check (address = btrim(address, E' \t\r\n') and length(address) between 1 and 200),
  tax_id text
    check (tax_id = btrim(tax_id, E' \t\r\n') and length(tax_id) between 1 and 50),
  -- Piastres (500000 = 5,000 EGP). null = no limit set, 0 = no credit.
  credit_limit bigint check (credit_limit >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  -- "Phone already used", archived contacts too. Also the index for
  -- "who has this number?". Another shop may have the same person.
  constraint contacts_shop_id_phone_key unique (shop_id, phone),
  -- Lets later tables (ledger, notes, invoices) point at (shop_id, id), so
  -- they can only use a contact of their own shop.
  unique (shop_id, id)
);

-- ---------------------------------------------------------------------------
-- RLS (ADR 0002): read, add, edit = members; delete = nobody.
-- ---------------------------------------------------------------------------
alter table public.contacts enable row level security;
revoke all on public.contacts from anon, authenticated;
grant select on public.contacts to authenticated;
-- id and created_at come from the defaults; shop_id can't be changed later.
grant insert (
  shop_id, type, name, phone, email, address, tax_id, credit_limit, is_active
) on public.contacts to authenticated;
grant update (
  type, name, phone, email, address, tax_id, credit_limit, is_active
) on public.contacts to authenticated;

create policy contacts_select_if_member on public.contacts
  for select to authenticated
  using (private.is_member(shop_id));

create policy contacts_insert_if_member on public.contacts
  for insert to authenticated
  with check (private.is_member(shop_id));

create policy contacts_update_if_member on public.contacts
  for update to authenticated
  using (private.is_member(shop_id))
  with check (private.is_member(shop_id));

-- ---------------------------------------------------------------------------
-- Credit limit and archiving: owner or manager only. RLS decides per row,
-- not per column, so a trigger compares the old and new values.
-- Security invoker on purpose: current_user is then who is really writing,
-- and only people using the app (authenticated) are checked here. So a
-- future SECURITY DEFINER function that writes contacts (an import, the
-- Telegram bot) must check private.has_role itself.
-- ---------------------------------------------------------------------------
create function private.guard_contact_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_limit bigint; -- a new contact starts with no limit ...
  v_old_active boolean := true; -- ... and active
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    v_old_limit := old.credit_limit;
    v_old_active := old.is_active;
  end if;
  if (new.credit_limit is distinct from v_old_limit
      or new.is_active is distinct from v_old_active)
    and not private.has_role(new.shop_id, '{owner,manager}') then
    raise exception 'contact_manager_only' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_contact_fields() from public;

create trigger contacts_guard_fields
  before insert or update on public.contacts
  for each row execute function private.guard_contact_fields();
