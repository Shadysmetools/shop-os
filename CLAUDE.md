# CLAUDE.md

Instructions for Claude Code in the Shop OS repo. Keep this file short. Update it when a command, folder or rule changes.

## What this is

Shop OS is a multi-tenant SaaS for small shops in Egypt and MENA: inventory, quick sales, invoices, customers, suppliers, purchasing, reports, and an AI assistant on Telegram. Arabic (RTL) and English from day 1. Read `README.md` and `docs/prd/` before building a feature.

## Stack

- Next.js (App Router) + TypeScript, Tailwind CSS, shadcn/ui, next-intl
- Supabase: Postgres, Auth, Storage, Row Level Security
- Vercel hosting (preview deploy per PR), GitHub Actions CI
- Vitest (unit), Playwright (e2e), Sentry (errors)
- Claude API + Telegram for the AI assistant
- Package manager: pnpm

Reasons are in `docs/adr/0001-tech-stack.md`.

## Commands

Use pnpm, never npm or yarn.

```bash
pnpm install          # install dependencies
pnpm dev              # run the app at http://localhost:3000
pnpm lint             # ESLint
pnpm typecheck        # next typegen (route types) + tsc --noEmit
pnpm test             # Vitest unit tests, run once
pnpm test:watch       # Vitest in watch mode
pnpm test:db          # database tests (*.db.test.ts), need pnpm db:start
pnpm test:rls         # pgTAP: every public table has RLS + shop A cannot touch shop B (supabase/tests)
pnpm test:e2e         # Playwright e2e tests (starts the app; needs pnpm db:start)
pnpm perf:seed        # T-REP-5: a big fake shop (50k invoices) in the LOCAL database (supabase/perf/big-shop.sql)
pnpm perf:check       # speed budgets + "no full scan of a big table" for every report function (needs perf:seed)
E2E_BASE_URL=<url> pnpm exec playwright test smoke health   # smoke tests against a deployed site
pnpm build            # production build
pnpm format           # Prettier on src/
pnpm dlx shadcn@latest add <component>   # add a shadcn/ui component
pnpm db:start         # local Supabase in Docker (API :54321, DB :54322, Studio :54323)
pnpm db:reset         # rebuild the local database from all migrations + seed
pnpm db:status        # local URLs and keys
pnpm exec supabase migration new <name>   # create a new migration file
node scripts/board.mjs show T-FND-1   # read a ticket (needs SHOP_OS_BOARD_KEY)
```

## Folder map

```
src/app/              Next.js routes and pages (App Router). Keep them thin.
src/components/ui/    shadcn/ui components (generated, RTL-safe)
src/components/       Our own shared components (e.g. language-switcher.tsx)
src/i18n/             Languages: config.ts (pickLocale: your cookie, else your shop's language, else ar), request.ts, actions.ts (switch)
src/lib/              Plain TypeScript logic: repositories, pricing, patterns. Not in pages.
src/lib/supabase/     Supabase client for server code (publishable key + the user's cookies, RLS applies)
src/lib/auth.ts       Data Access Layer: getUser, requireUser (use on every /app page AND first in every /app Server Action: src/proxy.ts doesn't stop actions; add new ones to login-ended.test.ts; unconfirmed email -> /verify-email), getMyMemberships (all my shops), getMyMembership (the OPEN shop, T-ACC-15: filter every query by its id, RLS alone lets a 2-shop user read both). Both THROW when the database can't answer (never "no shop"): pages show src/app/error.tsx, a form action with a message does `.catch(() => "failed" as const)` and returns generic. A page without an open shop shows NoOpenShop (NotAllowed does it for you)
src/lib/auth-actions.ts  Server Actions: sign up, log in, log out, forgot password, set a new password
src/lib/permissions.ts  Roles: can(role, action), the one map of who may do what (PRD 01 Roles). DB side: private.has_role
src/lib/validation/   zod schemas, shared by forms and Server Actions; messages are keys in messages/*.json
src/proxy.ts          Next 16 proxy: refreshes the login cookie, early redirects (rules in src/lib/proxy-route.ts)
src/components/auth/  Sign-up, log-in, forgot-password, reset-password and email-code (/verify-email) forms
src/lib/verify-email/ T-ACC-12: the 6-digit code check, error keys, the http-only "pending email" cookie, the resend countdown
src/lib/verify-email-actions.ts  Server Actions: check the code, send a new one
src/lib/signup-guard.ts  T-ACC-13: a repeat sign-up with another password blanks the old one (DB wipe_unconfirmed_password, secret key); after a sign-up confirmation, an unvouched or missing password -> choose one (own session, my_password_is_set)
src/lib/proxy-route.ts  Where the proxy sends people (logged out -> /login, waiting for the code -> /verify-email, in -> /app)
src/lib/navigation.ts  T-UX-3: the phone tab bar (Home, Products, Stock, More) and the More page links, by role. Phones (< md) get TabBar at the bottom + /app/more (language, Log out); desktop keeps AppNav at the top
src/components/app/   /app menu (filtered by can()), the Not allowed view, NoShop (no shop any more), ChooseShop + ShopSwitcher (2+ shops, T-ACC-15)
src/components/app/page.tsx  `Page`: put every /app page in it. Width and spacing, plus SameShop (same-shop.tsx): refreshes, and blocks the page meanwhile, when the kept header is for another shop than the page
src/lib/shop/active-shop.ts  T-ACC-15: the active_shop cookie and pickMembership (the cookie only chooses among shops I'm in now); src/lib/shop-actions.ts sets it
src/components/settings/  Shop settings form (T-ACC-7)
src/lib/settings-actions.ts  Server Action: save settings + upload the logo to Storage (<shop_id>/logo)
src/lib/format-money.ts  formatMoney(minorUnits, currency, locale): DISPLAY only, Western digits; math stays in pricing.ts
src/components/staff/ Invite form and accept-invite button (T-ACC-6), member row: change role, remove with a confirm step (T-ACC-14)
src/lib/members/      T-ACC-14: MemberRepository (list via shop_member_list, owner only; change role and remove through RLS + the keep_one_owner trigger), fake, contract tests
src/lib/member-actions.ts  Server Actions: change a member's role (manager/cashier only), remove a member
src/lib/invites.ts    Invite tokens: random token in the email link, only its SHA-256 hash in the DB
src/lib/invite-actions.ts  Server Actions: send, cancel, accept an invite; send again (expired), fresh link (old email link) (T-ACC-16)
src/lib/invite-email.ts  T-ACC-16: sends every invite email (DB invite_email() says what it says; 20 a day per shop, DB trigger)
src/lib/oauth.ts      T-ACC-9: "Continue with Google" rules (providers list, enabledProviders: hidden unless GOOGLE_SIGN_IN_ENABLED=true, from, error keys, passwordUnproven: the pre-account-takeover check after a first link). src/lib/oauth-actions.ts: the button + /welcome (create_my_shop). src/app/auth/callback/: the way back from Google (no shop -> /welcome). README "Sign in with Google" has the hosted setup
src/app/auth/confirm/ Email links land here: verifyOtp logs the person in on their own device, then safeNext()
supabase/templates/   Supabase Auth email templates: confirmation (sign-up), magic link (staff invite), recovery (forgot password). Links go to /auth/confirm; README "Email" has the hosted setup
src/lib/products/     ProductRepository (interface), the Supabase one (the ONLY code that queries products), an in-memory fake, shared contract tests both must pass, ProductService (T-INV-1). Cost price is NOT on products: it lives in `product_costs` (owner and manager only, T-INV-8); `costPrice` is null for a cashier
src/lib/products/import/  T-INV-5: parse-import.ts (CSV text -> rows with errors; same zod rules as the form; UTF-8/BOM or Windows-1256). src/lib/import-actions.ts previews, then imports the good rows in one DB call (import_products: products, costs, opening stock, one transaction). Templates in public/templates/
src/lib/products/product-service.ts  T-INV-7: findByBarcode (exact, archived too, index (shop_id, barcode)) + looksLikeBarcode. A scan in the products search opens the product; an unknown one offers /app/products/new?barcode=. Reuse it for the quick sale (SAL-3), but it finds archived products too: check isActive before selling
src/lib/products/normalize-search.ts  T-INV-9: Arabic search form (أ/إ/آ/ٱ->ا, ى->ي, ة->ه, no tashkeel, lower case). The DB twin public.normalize_search fills products.search_text; product search is ILIKE on search_text. Change both together (arabic-search.db.test.ts checks they agree), and recompute search_text in the same migration (stored rows are not redone). Categories: unique on (shop_id, lower(name))
src/components/app/save-bar.tsx  T-UX-4: a form's Save on a phone, sticky above the tab bar; while a field has focus the tab bar steps aside (--tabbar-h, globals.css; 0.3 s delay back so a tap on Save lands). Product create = DB create_product (security invoker): product + cost + opening stock in one transaction
src/components/app/use-send-once.ts  #171: useSendOnce(state), one tap = one save. Use it in every form that adds something (`pending` alone lets a quick second tap through), and empty the form in a useLayoutEffect
src/components/app/or-no-answer.ts  T-SAL-1: orNoAnswer(action, lost): a dropped connection keeps the form on screen instead of the error page. The action may have worked: if sending again could save twice, the message must say "check first" (#175). useSafeActionState (use-safe-action-state.ts) is the same for a form with action={...} that also works before the page is ready. Use one of them in every /app form
src/lib/stock/        StockRepository: the insert-only stock ledger (T-INV-3). Who did it: created_by_name is copied on insert (trigger, survives a deleted account); stock_history gives a cashier first names only and no emails (T-UX-3). Users can't select created_by_name directly (column grants): a NEW stock_movements column needs `grant select (col) ... to authenticated`, and never `select=*` on it. The one-time created_by_name backfill in 20261217090000 is the only update ever run on stock lines (qty/type untouched): not a precedent for rule 5. Writes only via the adjust_stock DB function (locks the product, never below zero)
src/lib/stock-actions.ts  Server Action: the "Adjust stock" form on the product page (/app/products/[id]). T-UX-4: Add/Remove first, then reasons that fit (reasonsForDirection in validation/stock.ts; a reason that doesn't fit is refused server-side)
src/lib/stock/*alert*  T-INV-4: StockAlertRepository (one open alert while on hand <= min stock > 0; writes only via the sync_stock_alert DB function)
src/lib/stock/low-stock-observer.ts  T-INV-4: listens to stock.changed / product.saved and syncs the product's alert
src/app/app/low-stock/ T-INV-4: the Low stock page (owner, manager), from the DB function open_stock_alerts (today's on hand); the menu badge counts open alerts in app/layout.tsx
src/lib/home/         T-UX-2: the /app home cards. T-REP-2: owner and manager (sales.viewAll) also get the dashboard above them: src/lib/reports/dashboard.ts (loadDashboard: 6 report calls at once, today in shops.timezone) and src/components/home/dashboard.tsx (cards are <details>: a click opens the list behind the number; empty states instead of zeros) + week-chart.tsx (plain bars, no chart library; follows the page direction, so RTL reads right to left). T-REP-3: a cashier gets their own (loadDashboard { mine }: "My sales today", no profit, no receivables). ShopSummaryRepository (one SQL function shop_home_summary: product count, low-stock count, stock value at cost for owner/manager only) + homeCards() rules. The products list gets on hand from stock_on_hand_many (one query)
src/lib/contacts/     T-CON-1: customers and suppliers, one `contacts` table with a type. normalize-phone.ts: every phone is +20 format, use it on save and to look up a whole number (not for part of one); the table's contacts_phone_check is the same rule (change both together). Any member adds and edits; credit limit and archiving are owner/manager only (DB trigger). ContactRepository (interface), the Supabase one (the ONLY code that queries contacts), a fake, shared contract tests. contact-form.ts (T-CON-2): the add/edit form -> repository, also used in the browser. Screens: src/app/app/contacts/, every role sees everything (the credit limit too, PRD 03); only owner/manager get the box to set it. An edit saves only the fields that changed. contact-search.ts (T-CON-3): search by part of a name or phone; its SQL twin is the generated column contacts.search_text (change both, recompute the column). The search goes through the DB function search_contacts (security definer, checks is_member once): under RLS Postgres can't use a trigram index for ILIKE
src/lib/contacts/ledger/  T-CON-4: who owes whom. ContactLedgerRepository (interface, Supabase, fake, contract) over the insert-only `contact_ledger`. SIGN RULE: plus = they owe us, minus = we owe them; balance = SUM(amount) (view contact_balances). The "Who owes me" tab reads the DB function contacts_owing (security definer, checks is_member once). Writes only through database functions: set_contact_opening_balance today (adds the difference, so a fix is a new line); SAL-4's are the sales functions (invoice, payment, cancel); PUR-4 adds its own. Like stock_movements: created_by_name is not selectable, a NEW column needs its own grant, never `select=*`. Credit limit check: overCreditLimitBy in pricing.ts. Screens: the contact's page (balance, statement, every role) and /app/contacts/[id]/opening-balance (opening-form.ts, owner/manager)
src/lib/contacts/notes/  T-CON-5: notes on a contact, ContactNoteRepository (interface, Supabase, fake, contract). RLS: every member reads and adds, you delete your own, owner/manager any (contacts.deleteAnyNote), nobody edits. Who and when come from the database; read through contact_notes_list (first names for a cashier). A NEW column needs its own grant
src/lib/sales/        T-SAL-1: quotation → order → invoice, SalesRepository (interface, Supabase, fake, contract). sales-status.ts: the allowed status changes + transition(); its SQL twin is private.sales_move_allowed (change both). Writes only through database functions (save_quotation, confirm_quotation, create_sales_invoice, decide_discount, quick_sale, add_invoice_payment, return_sale, cancel_sale). T-SAL-2: an order holds its products (stock_reservations, released_at null) exactly while its status is 'confirmed'; confirming checks available = on hand - reserved, invoicing checks on hand. T-SAL-3: quick_sale posts an invoice at once (no source_id; a customer only if one is named); it gets the total the cashier saw and refuses if a price changed. T-SAL-4: `payments` is insert-only (cancelling an invoice adds "out" rows; a NEW column needs its own grant). "On account" is not a payment: an invoice with a customer adds +total to contact_ledger and each payment -amount, so what's left is what they owe; no customer = everything is paid at once. Over the credit limit (CON-6) only an owner/manager can go on (overLimitOk, checked in the database). Read levels with StockRepository.levels (DB function stock_levels, every member). Anything new that sells must lock the products and check available; triggers refuse any other status move, any edit of a non-draft and any delete (except with the whole shop), even with the secret key. Lock order: document, then counter or products (by id, `for no key update`). The price comes from the product, never from the browser. A cashier sees only their own (D4, RLS; supabase/tests/sales_own_only.test.sql checks every table that follows a sale: add a new one there). A cashier returns only their own invoices; another seller's goes to the owner or a manager (T-REP-3, PRD 01). unit_cost on an invoice's lines is not selectable; a NEW sales_lines column needs its own grant. Screens: src/app/app/sales/ (list with tabs, document page, quotation form). quotation-form.ts reads the form (browser and action); src/lib/sales-actions.ts saves, moves (and publishes stock.changed per product) and has the two searches of components/sales/search-picker.tsx (pick a match, or scan a barcode)
src/components/sales/quick-sale.tsx  T-SAL-3: the counter screen (/app/quick-sale), then /app/sales/[id]/receipt (quick sales only; on paper 72 mm wide for an 80 mm printer, `print:` classes + @page margin 0). The cart is in the browser until Pay: src/lib/sales/cart.ts (pure, tested). Keys: F2 scan box, F9 pay, Enter cash; typing while the payment is open goes to the scan box, or a scanner's Enter would take the cash. After a lost answer the cart is locked until "Try again" gets one
src/lib/sales/payment-methods.ts  T-SAL-4: one strategy per way to pay (cash, card, on account) and planPayment() (split, change, what's left). A new method = one class + the map + its name in messages. payment-fields.tsx shows them in the quick sale and on an invoice (take-payment.tsx). Enter in an amount box never takes money (a scanner sends Enter)
src/lib/sales/discount-policy.ts  T-SAL-5 (D1): over 20% only the owner. SQL twin: private.discount_over_limit. Discounts are a % (2 decimals) on a line and/or the whole sale; biggestDiscount() in pricing.ts combines them PER LINE (a free case in a big sale is 100%). Anybody else's order becomes `pending`: no stock held, no invoice, until decide_discount (yes: confirmed; no: cancelled, and its quotation is a draft again). quick_sale refuses over 20% unless it's the owner's. `approvals` keeps who and when; its names are not selectable (use sale_approval: first names for a cashier), a NEW column needs its own grant. Screens: discount boxes in the quotation form and the quick sale (discount-box.tsx), readDiscount() reads them; over 20% by staff the quick sale shows "Ask the owner" instead of Pay (askOwnerAction: quotation + confirm in one go, safe to resend); /app/approvals (owner only, margin before and after) and the order page have Approve / Reject (decide-discount.tsx). The menu badge: src/lib/sales/pending-count.ts
src/lib/sales/returns.ts  T-SAL-6 (D2): returns of a posted invoice. The DB function return_sale (whoever sees the sale) adds "returned" stock movements and insert-only sales_returns + sales_return_lines; the invoice itself never changes. The items' worth comes off the customer's balance; what was already paid for them goes out as a payment, or stays on their account (a walk-in has none). planReturn() works out both; returnedValue() in pricing.ts has an SQL twin, private.returned_value (change both). Left to pay = leftToPay(), never total - paid. An invoice with a return can't be cancelled. Screens: /app/sales/[id]/return (return-form.tsx: what it sent stays the same until an answer comes), the Returns part of the invoice page (sale-returns.tsx) and the receipt
src/lib/invoice-pdf/  T-SAL-7: the A4 invoice PDF (react-pdf, Cairo font in fonts/, the logo through sharp), in the language of the screen. load-invoice-pdf.ts checks who asks; /app/sales/[id]/pdf downloads it; /app/sales/[id]/share (share-invoice.ts) saves it in the private bucket invoice-pdfs (<shop_id>/<invoice_id>.pdf; policies: whoever sees the invoice) and goes to WhatsApp with a signed link that works for 7 days. No Tailwind there: left/right follow `rtl`. A typed name goes through Typed (own direction, drops signs the font doesn't have). src/lib/sales/payment-rows.ts: the lines under the total, shared with the receipt. Another route that makes a PDF must be added to outputFileTracingIncludes (next.config.ts), or the fonts are missing on Vercel
src/lib/reports/      T-REP-1: ReportsRepository over the report functions (report_sales_summary, report_top_products, report_receivables; migration 20270106090000 explains every formula). Every report number comes from them: the dashboard, the exports and the AI tools. Security definer (unit_cost is not selectable): each checks member, role and D4 itself; a cashier gets own sales and null cost/profit. Days are YYYY-MM-DD in shops.timezone (report-dates.ts). The math is tested against hand-worked numbers in supabase/tests/reports.test.sql. T-REP-4: /app/reports (the sales report) + /app/reports/csv and /pdf, all through load-sales-report.ts (same numbers everywhere); sales-report.ts (the URL's range and grouping, the CSV: BOM, formula guard) and sales-report-pdf.tsx (the invoice's PDF parts). Shared e2e setup: e2e/shop-fixtures.ts
src/lib/messaging/    T-AI-1: MessagingChannel (receive: check the secret, read the message; send) and TelegramAdapter (Adapter, ADR 0004); webhook.ts handles a request for any channel (401 without the secret, else always 200 so Telegram doesn't resend); assistant.ts makes the answer (texts in messages/*.json "Telegram", Arabic unless the sender's app is English; private chats only). T-AI-2: src/lib/telegram/telegram-links.ts links a chat with /link <code> through the DB functions link_telegram_chat + telegram_link_for (secret key, migration 20270108090000; owner only, 5 wrong codes = 1 hour block); an unlinked chat gets no data. The shop always comes from telegram_link_for, never from the message. Settings → Telegram (/app/settings/telegram, owner): src/lib/telegram-actions.ts (create_telegram_link_code, unlink_telegram, the owner's own session) + components/settings/telegram-link.tsx; TELEGRAM_BOT_USERNAME (optional) adds the t.me link. Route: src/app/api/telegram/webhook (not behind the login). Setup: README "Telegram bot"; scripts/telegram-webhook.mjs calls setWebhook. The bot token is server-only and never in an error or log
src/lib/ai/           T-AI-3: tools.ts, the assistant's read-only tools (schemas from zod, PRD 07 "Tools"). runTool(name, input, { telegramUserId, db }): no shop ever comes in; the DB functions ai_* (migration 20270109090000, secret key only, STABLE so PostgREST runs them read only; called with POST, never GET: the words would be read as URL filters) find the linked owner's shop and run the REP-1 function as them (private.ai_act_as). Results under 2 KB. A new tool = an ai_* function + an entry here + the PRD table; supabase/tests/ai_tools.test.sql counts them
src/lib/ai/answer.ts  T-AI-4: createAsk, the Claude loop (official SDK; call -> run tools -> send results, at most 3 tool rounds, then tool_choice none). model-choice.ts is the Strategy (Haiku; Sonnet for month/quarter/year). The system prompt is src/lib/ai/prompts/assistant.md (first line `version: N`: raise it on every change; shipped to the route by next.config.ts). One "AI usage" log line per question (shop, model, tokens, never the words). The webhook answers after the 200 (after(), webhook.ts Later)
src/lib/events/       T-INV-4: event-bus.ts (Observer, ADR 0004), app-events.ts (the event names), request-events.ts (one bus per request, every listener signed up)
src/lib/pricing.ts    The only place for money math (from SO-M4)
src/**/*.test.ts      Vitest unit tests, next to the code they test
src/**/*.db.test.ts   Tests against the local database (pnpm test:db)
src/test/             Test helpers: local-supabase.ts (create users, call the API as a user)
messages/ar.json      Arabic UI text (next-intl). Same keys as en.json, a unit test checks it.
messages/en.json      English UI text
e2e/                  Playwright tests. sales-flow.spec.ts (T-SAL-8) runs the whole sale (quotation, approval, order, invoice, payment, return) and checks stock, reservation, balance and statuses in the database after every step: update it when a step changes
supabase/migrations/  Every database change, as SQL files. Never edit one that already ran on staging.
supabase/seed.sql     Local sample data, loaded by db:reset (never staging or prod). Two demo shops; every shop_id table needs rows for both
supabase/tests/       pgTAP tests (pnpm test:rls): RLS gate, cross-tenant loop over every shop_id table
supabase/perf/        T-REP-5: big-shop.sql, the 50k-invoice fake shop (local only). A function that reads a big table under RLS checks is_member per row: make it security definer and check once (shop_home_summary, open_stock_alerts, contacts_owing), join by shop_id too, and give every table an index that starts with shop_id. The seed adds 300 small neighbour shops so Postgres plans like production. Run pnpm perf:check after changing a report or a sales/stock table
supabase/config.toml  Local Supabase settings (ports, auth)
docs/prd/             What to build, per milestone
docs/adr/             Why we decided things
scripts/board.mjs     Ticket board CLI
.claude/skills/       Claude skills for this repo (board)
```

## Hard rules

1. **Every business table has `shop_id uuid not null references shops(id)` and RLS enabled.** `shops` and `shop_members` use `private.is_member(shop_id)` ("do I belong to this shop?"). Business tables (products, sales...) use `current_shop_id()` ("the shop I'm working in now") once `profiles` exists. Writes start closed. `pnpm test:rls` checks every table automatically: add seed rows for both demo shops (Ahmed Mobile, Mona Beauty) in `supabase/seed.sql`. See `docs/adr/0002-multi-tenancy-rls.md`.
2. **Never commit secrets.** No API keys, Supabase keys, Telegram tokens or Paymob keys in code, commits, logs or screenshots. Secrets live in `.env.local` (git-ignored), Vercel settings and GitHub Actions secrets. `.env.example` has names only, no values.
3. **No `service_role` key in browser code.** It skips RLS. Use it only in the reviewed server-side allow list (invite accept, sign-up takeover guard `src/lib/signup-guard.ts` (T-ACC-13), Paymob webhook, Telegram webhook, cron jobs).
4. **Money is an integer in piastres** (12.50 EGP = 1250). All money math lives in `src/lib/pricing.ts`. Never compute totals in two places.
5. **Stock is an insert-only ledger.** Never update or delete a stock movement. Fix a mistake with a new opposite movement. On hand = `SUM(qty)`.
6. **Schema changes only through migrations** in `supabase/migrations/`. Never change the schema by clicking in the Supabase dashboard.
7. **RTL-safe styling.** Use logical Tailwind classes (`ms-4`, `pe-2`, `text-start`), never `ml-`, `pr-`, `text-left`. Every UI string goes in both `messages/ar.json` and `messages/en.json`.
8. **Build only what the ticket asks.** If it is not in the ticket or PRD, do not add it.

## How we work

- One ticket = one branch = one PR **into `staging`** (never into `main`; the mentor promotes staging → main). Branch names: `feat/<issue>-slug`, `fix/<issue>-slug`, `docs/<issue>-slug`, `chore/<issue>-slug`.
- Conventional commits: `feat(sales): reserve stock on order confirm`.
- PRs stay small (under about 400 lines), say `Closes #<issue>` (or `Part of #<issue>` if the ticket isn't finished yet), and need green CI.
- CI (`.github/workflows/ci.yml`) runs `pnpm lint`, `format:check`, `typecheck`, `test` and `build` on Node from `.nvmrc`, plus `test:db` and `test:e2e` against local Supabase. Run them locally before pushing.
- Hosted databases change only through `.github/workflows/deploy-db.yml` (a merge to `staging` migrates the staging DB; promoting `staging` to `main` migrates production once the mentor approves). Migrations must work with the code already running. Environments are in the README.
- Write tests first for business rules. Never commit to `staging` or `main` directly.
- Khaled must be able to explain every line. Explain what you write; do not hide changes.
- Only the mentor moves a ticket to Done. Details in `CONTRIBUTING.md`.
