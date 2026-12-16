# ADR 0002: Multi-tenancy with shop_id and Row Level Security

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-11-17 |
| Milestone | SO-M1 Accounts and Shops |

## Context

Shop OS serves many shops from one app and one database. Each shop is a **tenant**. Ahmed's mobile shop must never see Mona's cosmetics shop, not its sales, not its customers, not even its product count.

A data leak between shops would end the business. Trust is our product.

There are three common ways to separate tenants:

| Option | How | Fit for us |
|---|---|---|
| Database per tenant | Each shop gets its own database | Strong, but costly and hard to migrate 100 databases. No. |
| Schema per tenant | Each shop gets its own Postgres schema | Medium. Migrations get complex. No. |
| **Shared tables + `shop_id` + RLS** | All shops in the same tables, every row has `shop_id`, the database filters | Cheap, simple, strong if done right. **Yes.** |

## Decision

1. **Every business table has `shop_id uuid not null references shops(id)`.** No exceptions. Lookup tables that are global (like `plans`) are read-only for users.
2. **RLS is enabled on every table that has `shop_id`.** A table without RLS fails CI.
3. **One helper decides the current shop:** a Postgres function `current_shop_id()` that returns the user's active shop, after checking they are a member in `shop_members`.
4. **Policies use the helper:**
   - Select: `using (shop_id = current_shop_id())`
   - Insert / update: `with check (shop_id = current_shop_id())`
   - Role rules use a second helper `has_role(array['owner','manager'])`.
   - Cashier rules (D4): sales policies add `and (has_role(array['owner','manager']) or created_by = auth.uid())`.
5. **The `service_role` key is server only** and used in a short, named list of places (invite accept, Paymob webhook, Telegram webhook, cron jobs). Every such place sets the shop explicitly and is reviewed.
6. **Automated cross-tenant tests run in CI.** For every table with `shop_id`, a test logs in as a user of shop A and checks it cannot read, insert, update or delete shop B rows.
7. **Storage** uses paths that start with `<shop_id>/`, with storage policies that check the first folder.

## Example

```sql
create or replace function current_shop_id() returns uuid
language sql stable security definer as $$
  select p.last_shop_id
  from profiles p
  join shop_members m on m.shop_id = p.last_shop_id and m.user_id = p.user_id
  where p.user_id = auth.uid()
$$;

alter table products enable row level security;

create policy products_select on products
  for select using (shop_id = current_shop_id());
```

This is a starting point, not final code. Write tests before you trust it.

## The policy pattern (T-ACC-2)

Built in `supabase/migrations/20261130160932_create_shops_and_members.sql` and tested in `src/lib/shops-rls.db.test.ts`.

**Two helpers, two questions:**

| Helper | Question it answers | Used by |
|---|---|---|
| `private.is_member(shop_id)` | "Does the logged-in user belong to this shop?" | `shops` and `shop_members`. A user in two shops must see both (shop switcher, ACC-7). |
| `current_shop_id()` (later, with `profiles`) | "Which shop is the user working in right now?" | Business tables (products, sales...), so you only see the shop you picked. |

**`is_member` is written like this, and every rule matters:**

```sql
create function private.is_member(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.shop_members m
    where m.shop_id = p_shop_id and m.user_id = (select auth.uid())
  );
$$;
```

- `security definer`: its own read of `shop_members` skips RLS. Without it, the `shop_members` policy calls `is_member`, which reads `shop_members`, which runs the policy again. We saw the result: `stack depth limit exceeded`. It is safe because it only checks the current user (`auth.uid()`).
- `private` schema: the API only exposes `public`, so nobody can call it over HTTP. Execute is granted to `authenticated` only.
- `search_path = ''` and full names (`public.shop_members`): a look-alike table in another schema can't be used instead.
- `(select auth.uid())`: evaluated once per query, not once per row.

**Every tenant table then gets:**

```sql
alter table <t> enable row level security;
revoke all on <t> from anon;                                   -- no anonymous reading
revoke truncate, references, trigger on <t> from authenticated; -- TRUNCATE ignores RLS
create policy <t>_select_if_member on <t>
  for select to authenticated using (private.is_member(shop_id));
```

**Writes start closed.** With RLS, no policy means nobody can write. Each ticket adds only the write it needs, with its role check (`has_role`, T-ACC-5). Creating a shop and its owner membership happens in one `security definer` trigger on `auth.users`, `private.handle_new_user()` (T-ACC-3). It runs in the same transaction as the new user, so a failure leaves no user, shop or membership. It takes the owner from `new.id`, never from the request, and replaces constraint errors with a plain message so table names never reach the browser.

**Roles (T-ACC-5).** `private.has_role(shop_id, roles text[])` is `is_member` plus a role check, with the same safety rules. Write policies use it, for example `shop_members` update and delete: `using (private.has_role(shop_id, '{owner}'))`. Column grants limit what an update may touch (on `shop_members`, only `role`). A `before update or delete` trigger keeps at least one owner per shop. The app reads the same rules from one map, `can(role, action)` in `src/lib/permissions.ts`: it hides menu items and refuses on the server, and the database is the final check.

**Storage (T-ACC-7, decision 7).** Logos live in the private bucket `shop-logos` at `<shop_id>/logo`. Storage has its own RLS on `storage.objects`, and the policies use the same helpers on the path's first folder: `private.is_member(private.shop_id_from_path(name))` to read, `private.has_role(..., '{owner}')` to add, replace or remove. `shop_id_from_path` returns null for anything that isn't a shop id, which no policy accepts. The bucket itself refuses files over 2 MB and anything but PNG, JPG and WebP. Shop settings follow the usual pattern: an owner-only update policy, with column grants so `plan` and `id` can't change.

**Shared invoices (T-SAL-7).** PDFs live in the private bucket `invoice-pdfs` at `<shop_id>/<invoice_id>.pdf`. The policies ask `private.sees_invoice_of_path(name)`: the path must match an invoice that the user may see under the RLS of `sales_documents`, so a cashier reaches only their own (D4). Customers have no account: they get a signed link, which works for 7 days for whoever has it. The bucket takes only PDFs, up to 5 MB. The files stay after the link ends: nothing deletes them yet.

**Invites (T-ACC-6).** `invites` follows the same pattern: owner-only select, insert and delete through `has_role(shop_id, '{owner}')`, and no updates. Joining a shop is the one write a non-member may do, so it goes through a `security definer` function, `public.accept_invite(token)`. It hashes the token, locks the invite row, checks it is unused, unexpired and **for the logged-in email**, then adds the membership and marks the invite used, all in one transaction. The token itself is never stored, only its SHA-256 hash.

**Proof the tests bite:** with the policies changed to `using (true)`, 7 of the 12 RLS tests fail (every read test). Anonymous and write tests stay green because separate locks (revoked grants, no write policies) still hold.

## Consequences

**Good**
- Even if app code forgets a `where shop_id = ...`, the database still filters.
- One schema and one set of migrations for all shops.
- Cheap: one Supabase project serves hundreds of shops.

**Bad, and how we live with it**
- RLS adds a little cost to each query. Mitigation: index `shop_id` (usually as the first column of composite indexes).
- RLS bugs are silent (you just see fewer rows). Mitigation: the cross-tenant test suite, and a CI check that lists tables without RLS.
- Code that uses `service_role` skips RLS. Mitigation: a short allow list, a lint rule or grep in CI that flags new uses, and review.
- A noisy shop can slow others. Fine at our size. Revisit at 500+ shops.

## Rules for reviewers

A PR that adds a table must show: the `shop_id` column, `enable row level security`, the policies, demo rows for **both** demo shops in `supabase/seed.sql`, and the table appearing in the `pnpm test:rls` output.

**How the tests enforce this (T-ACC-4):** `supabase/tests/rls_enabled.test.sql` fails and names any `public` table without RLS. `supabase/tests/cross_tenant.test.sql` finds every table with a `shop_id` column by itself and, logged in as the demo owner of shop A (role `authenticated` + his id in `request.jwt.claims`, never the service role), checks that he sees his own rows, sees none of shop B's, and cannot insert, update or delete shop B's rows. It also fails if a table has no seed rows for both shops, because a read test on an empty table proves nothing. Both run in CI on every PR.
