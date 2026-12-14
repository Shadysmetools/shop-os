-- T-CON-4: who owes whom (PRD 03). The stock ledger's idea, for money.
--
-- THE SIGN RULE, the same everywhere (TypeScript: contact-ledger-repository.ts):
--   PLUS  (+) = they owe the shop more: an invoice on credit (+500),
--               a payment we make to a supplier.
--   MINUS (-) = the shop owes them more: a payment they make (-200),
--               a supplier's bill.
-- Balance = SUM(amount). Above 0: they owe us. Below 0: we owe them.
--
-- Lines are only ever added. A mistake is fixed with a new, opposite line,
-- so any type may have either sign. Nobody writes to the table directly:
-- today only set_contact_opening_balance does; sales (SAL-4) and purchasing
-- (PUR-4) will add their own functions.
create table public.contact_ledger (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  contact_id uuid not null,
  -- The order lines were added. Lines saved together (an invoice and its
  -- payment) have the same created_at.
  seq bigint generated always as identity,
  -- Piastres (50000 = 500 EGP), CLAUDE.md rule 4. At most 20 billion EGP
  -- (fixing an opening balance from + to - 10 billion), so a balance is
  -- still exact in JavaScript.
  amount bigint not null
    check (amount <> 0 and amount between -2000000000000 and 2000000000000),
  entry_type text not null check (entry_type in (
    'opening', 'invoice', 'payment', 'bill', 'supplier_payment', 'return'
  )),
  -- What caused it, for SAL and PUR: which invoice, payment, bill or return.
  ref_type text check (ref_type in ('invoice', 'payment', 'bill', 'return')),
  ref_id uuid,
  -- Who did it. The name is a copy: it stays if the account is deleted.
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  constraint contact_ledger_ref_check check ((ref_type is null) = (ref_id is null)),
  -- Only a contact of its own shop. No "on delete": a contact with lines
  -- can't be deleted.
  foreign key (shop_id, contact_id) references public.contacts (shop_id, id)
);

-- One contact's lines, newest first; and the sum per contact.
create index contact_ledger_shop_contact_created_idx
  on public.contact_ledger (shop_id, contact_id, created_at);

-- Fills created_by_name from the account, whatever the insert says. The
-- function (T-UX-3) only uses created_by, so both ledgers share it.
comment on function private.stock_movement_name() is
  'Shared by stock_movements and contact_ledger (T-CON-4): use only created_by and created_by_name here.';
create trigger contact_ledger_name
  before insert on public.contact_ledger
  for each row execute function private.stock_movement_name();

-- ---------------------------------------------------------------------------
-- RLS: everyone in the shop reads (PRD 03). Nobody adds, changes or deletes.
-- created_by_name is left out of what users may read, as on stock_movements:
-- a cashier may only see first names (contact_statement below). So a NEW
-- column here needs its own "grant select (column)".
-- ---------------------------------------------------------------------------
alter table public.contact_ledger enable row level security;
revoke all on public.contact_ledger from anon, authenticated;
grant select (
  id, shop_id, contact_id, amount, entry_type, ref_type, ref_id,
  created_by, created_at
) on public.contact_ledger to authenticated;

create policy contact_ledger_select_if_member on public.contact_ledger
  for select to authenticated
  using (private.is_member(shop_id));

-- ---------------------------------------------------------------------------
-- The balance of each contact that has lines. security_invoker: RLS of the
-- person asking applies (a view skips it otherwise).
-- ---------------------------------------------------------------------------
create view public.contact_balances
with (security_invoker = true) as
select
  shop_id,
  contact_id,
  sum(amount) as balance,
  -- What their balance was before Shop OS. null = never set.
  sum(amount) filter (where entry_type = 'opening') as opening
from public.contact_ledger
group by shop_id, contact_id;

revoke all on public.contact_balances from anon, authenticated;
grant select on public.contact_balances to authenticated;

-- ---------------------------------------------------------------------------
-- set_contact_opening_balance: "before Shop OS, they owed us X" (or minus X:
-- we owed them). Owner or manager. It adds the DIFFERENCE with what was set
-- before, so a typing mistake is fixed by a new line, and the same amount
-- twice (a double tap) adds nothing.
-- Errors are message keys the app turns into a friendly sentence.
-- ---------------------------------------------------------------------------
create function public.set_contact_opening_balance(
  p_shop_id uuid,
  p_contact_id uuid,
  p_amount bigint
)
returns void
language plpgsql
-- Runs as its owner, because the caller has no insert right on the table.
-- So it checks everything itself.
security definer
set search_path = ''
as $$
declare
  v_opening bigint;
begin
  -- 10 billion EGP: more is a typing mistake, and the sums stay exact in
  -- JavaScript.
  if p_amount is null or abs(p_amount) > 1000000000000 then
    raise exception 'contact_amount_invalid' using errcode = '22023';
  end if;
  -- Another shop looks exactly like a contact that doesn't exist.
  if not private.is_member(p_shop_id) then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;
  if not private.has_role(p_shop_id, '{owner,manager}') then
    raise exception 'contact_manager_only' using errcode = '42501';
  end if;

  -- Lock the contact: two people doing this at once go one after the other,
  -- so the second sees the first one's line.
  perform 1 from public.contacts
  where shop_id = p_shop_id and id = p_contact_id
  for no key update;
  if not found then
    raise exception 'contact_not_found' using errcode = 'PT404';
  end if;

  select coalesce(sum(amount), 0) into v_opening
  from public.contact_ledger
  where shop_id = p_shop_id and contact_id = p_contact_id
    and entry_type = 'opening';

  if p_amount <> v_opening then
    insert into public.contact_ledger
      (shop_id, contact_id, amount, entry_type, created_by)
    values
      (p_shop_id, p_contact_id, p_amount - v_opening, 'opening', auth.uid());
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- contact_statement: a contact's lines, newest first, with who made each.
-- The names follow stock_history (decided by Shady 2026-12-08): a cashier
-- gets first names only and never an email.
-- ---------------------------------------------------------------------------
create function public.contact_statement(
  p_shop_id uuid,
  p_contact_id uuid,
  p_limit int default 50
)
returns table (
  id uuid,
  entry_type text,
  amount bigint,
  created_at timestamptz,
  ref_type text,
  ref_id uuid,
  user_name text,      -- cashier: first name only
  user_email text,     -- null for a cashier, and once the account is deleted
  user_deleted boolean -- the account is gone (the name is the copy)
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id, l.entry_type, l.amount, l.created_at, l.ref_type, l.ref_id,
    case
      when me.manages then l.created_by_name
      -- First word, splitting on ANY space (no-break, zero-width and
      -- ideographic too), as in stock_history.
      else nullif(
        (regexp_split_to_array(
          btrim(regexp_replace(
            l.created_by_name,
            '[[:space:]' || chr(160) || chr(8203) || chr(12288) || ']+',
            ' ',
            'g'
          )),
          ' '
        ))[1],
        ''
      )
    end,
    case when me.manages then u.email::text end,
    l.created_by is null and l.created_by_name is not null
  from public.contact_ledger l
  cross join (
    select private.has_role(p_shop_id, '{owner,manager}') as manages
  ) me
  left join auth.users u on u.id = l.created_by
  where (select private.is_member(p_shop_id))
    and l.shop_id = p_shop_id
    and l.contact_id = p_contact_id
  order by l.created_at desc, l.seq desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- Logged-in users only (Supabase grants new functions to everyone).
revoke execute on function public.set_contact_opening_balance(uuid, uuid, bigint) from public, anon;
revoke execute on function public.contact_statement(uuid, uuid, int) from public, anon;
grant execute on function public.set_contact_opening_balance(uuid, uuid, bigint) to authenticated;
grant execute on function public.contact_statement(uuid, uuid, int) to authenticated;
