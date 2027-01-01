# Shop OS

[![CI](https://github.com/Shadysmetools/shop-os/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Shadysmetools/shop-os/actions/workflows/ci.yml)

**نظام محلك في مكان واحد** (Your shop's system, in one place)

Shop OS is a multi-tenant SaaS for small shops, distributors and wholesalers in Egypt and MENA with 1 to 20 staff. It replaces paper, Excel and WhatsApp with one simple system for:

- Inventory (products, barcodes, stock movements, low-stock alerts)
- Quick sales, quotations, orders, invoices and Arabic receipts
- Customers and suppliers (balances, who owes what)
- Purchasing (purchase orders, receiving goods)
- Reports and an owner dashboard
- An **AI assistant on Telegram**. The owner asks "what sold today?" or "مين عليه فلوس؟" and gets an answer from his own shop's data.

It works in Arabic (RTL) and English from day 1. The default currency is EGP and each shop can change it.

## Who it is for

Shop owners who pay a monthly subscription. Typical customers: a mobile accessories shop, a cosmetics shop, a stationery shop, a spare-parts shop and a small food distributor. See the personas in [the product vision](docs/prd/00-product-vision.md#3-target-customers).

| Plan | Price | Users | Products | AI assistant |
|---|---|---|---|---|
| Free | 0 EGP | 1 | 100 | No |
| Basic | 299 EGP / month | 3 | Unlimited | No |
| Pro | 699 EGP / month | 10 | Unlimited | Yes, plus daily Telegram summary |

Yearly plans get 2 months free.

## Docs

| Doc | What is inside |
|---|---|
| [Product vision (master PRD)](docs/prd/00-product-vision.md) | Problem, customers, competitors, pricing, go-to-market, metrics, release plan |
| [Requirements and scenarios](docs/requirements-and-scenarios.md) | Accounts and tools you need, plus end-to-end shop stories you can use as an e2e test plan |
| [SO-M0 Foundation](docs/prd/00b-foundation.md) | Repo, CI, environments, branch flow |
| [SO-M1 Accounts and Shops](docs/prd/01-accounts-and-shops.md) | Sign up, shops, staff, roles, RLS |
| [SO-M2 Products and Inventory](docs/prd/02-products-and-inventory.md) | Catalog, stock ledger, low stock, CSV import |
| [SO-M3 Customers and Suppliers](docs/prd/03-customers-and-suppliers.md) | Contacts, balances, notes |
| [SO-M4 Sales and Invoices](docs/prd/04-sales-and-invoices.md) | Quick sale, quotes, orders, invoices, payments, returns |
| [SO-M5 Purchasing](docs/prd/05-purchasing.md) | Purchase orders, receiving, cost updates |
| [SO-M6 Reports and Dashboard](docs/prd/06-reports-and-dashboard.md) | Owner dashboard, reports, exports |
| [SO-M7 AI Assistant](docs/prd/07-ai-assistant.md) | Telegram bot, tools, daily summary, guardrails, evals |
| [SO-M8 Launch and Sell](docs/prd/08-launch-and-sell.md) | Plans, billing, landing page, pilot, demo day |
| [ADR 0001 Tech stack](docs/adr/0001-tech-stack.md) | Why Next.js + TypeScript + Supabase |
| [ADR 0002 Multi-tenancy with RLS](docs/adr/0002-multi-tenancy-rls.md) | How one shop never sees another shop's data |
| [ADR 0003 AI assistant architecture](docs/adr/0003-ai-assistant-architecture.md) | Telegram webhook, Claude, read-only tools, audit log |
| [ADR 0004 Design patterns](docs/adr/0004-design-patterns.md) | Repository, Strategy, Observer, Adapter, Factory |
| [Skills map](docs/skills-map.md) | Where each Week 1 topic is used in Shop OS |
| [Contributing](CONTRIBUTING.md) | Branches, commits, PRs, stand-up, Definition of Done |

## Milestones

| Milestone | Goal | Story IDs |
|---|---|---|
| SO-M0 Foundation | Repo, CI, dev/staging/prod, Supabase + Vercel, ADRs, CLAUDE.md | FND-1 to FND-6 |
| SO-M1 Accounts and Shops | Sign up creates a shop, invite staff, roles, RLS, settings | ACC-1 to ACC-7 |
| SO-M2 Products and Inventory | Catalog, barcode, stock ledger, low stock, CSV import | INV-1 to INV-8 |
| SO-M3 Customers and Suppliers | Contacts, balances, search, notes | CON-1 to CON-6 |
| SO-M4 Sales and Invoices | Quick sale, quote to invoice, payments, PDF, approvals, returns | SAL-1 to SAL-10 |
| SO-M5 Purchasing | POs, receiving, supplier balances, cost updates | PUR-1 to PUR-6 |
| SO-M6 Reports and Dashboard | Owner dashboard, rep view, exports | REP-1 to REP-6 |
| SO-M7 AI Assistant | Telegram link, Q&A tools, daily summary, alerts, evals | AI-1 to AI-8 |
| SO-M8 Launch and Sell | Plans, Paymob, landing page, onboarding, pilot, demo day | LCH-1 to LCH-9 |

## How to run

You need Node.js LTS, pnpm (`npm install -g pnpm`) and [Docker Desktop](https://www.docker.com/products/docker-desktop/) running. The Supabase CLI comes with `pnpm install`.

```bash
pnpm install                 # install dependencies (includes the Supabase CLI)
pnpm db:start                # start the local database in Docker (first run downloads images, ~5 min)
cp .env.example .env.local   # then paste API_URL, PUBLISHABLE_KEY and SECRET_KEY from db:start
pnpm dev                     # open http://localhost:3000
```

Local database:

| Command | What it does |
|---|---|
| `pnpm db:start` / `pnpm db:stop` | Start / stop the local Supabase containers |
| `pnpm db:status` | Show the local URLs and keys again |
| `pnpm db:reset` | Delete the local database and rebuild it from every migration, then load `supabase/seed.sql` |
| `pnpm exec supabase migration new <name>` | Create a new migration file in `supabase/migrations/` |

Supabase Studio (a web view of the local database) is at http://127.0.0.1:54323.

`pnpm db:reset` also loads two demo shops (local only, never staging or production). In Studio's Table editor, "impersonate user" one of them to see RLS at work: each owner sees only their own shop.

| Demo login | Password | Shop |
|---|---|---|
| `ahmed@demo.shop-os.test` | `demo-password-ahmed` | Ahmed Mobile |
| `mona@demo.shop-os.test` | `demo-password-mona` | Mona Beauty |

Emails (staff invites, confirmations) don't leave your laptop: open **Mailpit** at http://127.0.0.1:54324 to read them.

Checks:

```bash
pnpm lint          # ESLint
pnpm typecheck     # TypeScript check
pnpm test          # Vitest unit tests
pnpm test:db       # database tests (needs pnpm db:start)
pnpm test:rls      # RLS gate + cross-tenant SQL tests, supabase/tests (needs pnpm db:start)
pnpm test:e2e      # Playwright e2e tests (starts the app; needs pnpm db:start)
pnpm build         # production build
```

## Environments

Every PR goes to the `staging` branch; the mentor promotes `staging` to `main` (see [CONTRIBUTING.md](CONTRIBUTING.md#branch-flow-and-environments)). Vercel (Hobby plan, owned by the mentor):

| Name | URL | Database | `APP_ENV` | Who deploys |
|---|---|---|---|---|
| Local | http://localhost:3000 | Supabase in Docker (`pnpm db:start`) | (empty, shows `development`) | You, on your laptop |
| Preview | Vercel preview link on each PR | `shop-os-staging` | `staging` | Vercel, on every push to a PR |
| Staging | https://shop-os-staging.vercel.app (the `staging` branch) | `shop-os-staging` | `staging` | Vercel, when you merge your PR into `staging` |
| Production | https://shop-os-five.vercel.app (the `main` branch) | `shop-os-prod` | `production` | Vercel, when the mentor promotes `staging` to `main` |

Check any deploy at `/api/health`. It answers `{ "status": "ok", "env": "staging", "commit": "abc1234" }`.

### Smoke test after a staging deploy

After every merge into `staging`, the **Smoke test staging** workflow (`.github/workflows/smoke-staging.yml`) waits until the staging `/api/health` shows the merged commit, then runs the smoke tests (`e2e/smoke.spec.ts`, `e2e/health.spec.ts`, `e2e/telegram-webhook-smoke.spec.ts`) against https://shop-os-staging.vercel.app. A red run means staging is down, stuck on an old commit, or not marked `staging`. The smoke tests never log in or write data.

Run them yourself against any deploy:

```bash
E2E_BASE_URL=https://shop-os-staging.vercel.app E2E_EXPECT_ENV=staging pnpm exec playwright test smoke health
```

### Database migrations

Migrations reach hosted databases only through the **Deploy database** workflow (`.github/workflows/deploy-db.yml`), never by hand:

1. A merge into `staging` that adds a migration migrates `shop-os-staging` automatically.
2. Promoting `staging` to `main` migrates `shop-os-prod`, after the mentor's approval in the Actions tab.

To re-run one database by hand: Actions → Deploy database → Run workflow, on **`staging`** for the staging database or on **`main`** for production. On any other branch the jobs are skipped (shown grey), so nothing was deployed.

Vercel puts the new code live at the same time, so a migration must work with the code that is already running: add a column first, use it in a later PR, remove old things last. A PR that adds a migration is tested against local Supabase in CI; its preview only sees the new tables after the merge.

Setup (repo admin): GitHub environments `staging` and `production`, each with the secret `SUPABASE_DB_URL`, **deployment branches limited** (`staging` environment: the `staging` branch; `production` environment: `main`), otherwise a workflow on any branch could read it,, and a required reviewer on `production`.

`SUPABASE_DB_URL` is that project's **Session pooler** connection string (Supabase dashboard → Connect → Session pooler), with the database password filled in (URL-encode special characters). Why the pooler: GitHub runners only have IPv4, and the direct database address is IPv6 only. Different value per environment, never in chat or code.

To rotate it (if it leaks, or someone leaves): reset the database password in Supabase (Project Settings → Database), then update `SUPABASE_DB_URL` in that GitHub environment and re-run **Deploy database** on that environment's branch (`staging` or `main`) to check it.

### Vercel environment variables

Names from `.env.example`:

| Variable | Preview | Production | Browser can see it? |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `shop-os-staging` URL | `shop-os-prod` URL | Yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `shop-os-staging` publishable key | `shop-os-prod` publishable key | Yes (RLS protects the data) |
| `SUPABASE_SECRET_KEY` | `shop-os-staging` secret key | `shop-os-prod` secret key | **No**, server only, never `NEXT_PUBLIC_` |
| `APP_ENV` | `staging` | `production` | No |
| `GOOGLE_SIGN_IN_ENABLED` | `true` once Google is on in Supabase, else leave it out | same | No |
| `TELEGRAM_BOT_TOKEN` | the **staging** bot's token | the **production** bot's token | **No**, server only |
| `TELEGRAM_WEBHOOK_SECRET` | a random secret for staging | a different one for production | **No**, server only |
| `TELEGRAM_BOT_USERNAME` | the staging bot's name, without @ (optional) | the production bot's name | No (it's public anyway) |
| `ANTHROPIC_API_KEY` | a Claude API key for staging | a different key for production | **No**, server only |

## How to work

1. Pick the top ticket in **To do** on the [🗂 Board](https://khaled-quest.vercel.app/#board) on your dashboard and move it to **In progress**.
2. Create a branch for that ticket only, from the latest `staging`: `feat/<issue>-short-slug` (for example `feat/12-product-list`).
3. Write the code and the tests. Commit small, with conventional commit messages.
4. Open a pull request **into `staging`**. Put `Closes #<issue>` (or `Part of #<issue>` if the ticket isn't finished) in the description. If it touches auth, RLS, migrations or Server Actions, add the security-audit summary. Never put Supabase project refs or keys in it.
5. Wait for CI to be green (lint, typecheck, unit tests, e2e, build), then squash-merge it into `staging` yourself.
6. Move the ticket to **Staging**, test it on https://shop-os-staging.vercel.app (the new feature and the old flows, desktop and phone), post screenshots and the checklist in the Telegram "Shop OS" topic, then move it to **In review**.
7. The mentor reviews and promotes `staging` to `main`, which closes the issues, and moves the ticket to **Done**.

Board columns: **To do → In progress → Blocked → Staging → In review → Done**. Details in [CONTRIBUTING.md](CONTRIBUTING.md); the board API for agents is in [docs/board-api.md](docs/board-api.md).

### Email (Supabase Auth)

Shop OS sends three kinds of email, all through Supabase Auth:

| Email | When | Template (kept in the repo) |
|---|---|---|
| Confirm signup | A new owner signs up: a 6-digit code to type on `/verify-email` (T-ACC-12), plus a backup link. When an invite goes to a brand-new email, the same template becomes the invite email instead (T-ACC-16) | `supabase/templates/confirmation.html` |
| Magic link | An owner invites staff who already have an account (T-ACC-6): "{owner} invited you to {shop} as {role}" (T-ACC-16) | `supabase/templates/magic_link.html` |
| Reset password | Someone uses "Forgot password" (T-ACC-8) | `supabase/templates/recovery.html` |

**Invite emails (T-ACC-16):** Supabase templates can only read the person's account (`{{ .Data }}`). Someone who already has an account gets "{owner} invited you to {shop} as {role}": just before the email, the database function `invite_email` puts `invite_by`, `invite_shop`, `invite_role_en` and `invite_role_ar` on their account. A brand-new email gets a short "You've been invited to a shop on Shop OS" (plus the sign-up code): anyone can sign up through Supabase's public API with any account details, so that email never prints them; the invite page shows the real shop and role. One invite sends at most one email a minute and 5 in all. The email links last 10 minutes and the invite 7 days: an older link lands on the invite page, which offers "Send me a fresh link". A shop can send 20 invites a day (database trigger).

All three links go to our `/auth/confirm` page with a one-time `token_hash`, so the email logs the person in **on their own device** and opens the right page. Subjects are in `supabase/config.toml`. A unit test (`src/lib/email-templates.test.ts`) checks every template keeps that link and speaks Arabic and English.

**Locally:** nothing leaves your laptop. Read emails in Mailpit at http://127.0.0.1:54324. Email confirmation is on locally too (like hosted): after signing up in the browser, copy the code from Mailpit. Test helpers (`src/test/local-supabase.ts`) confirm their users through the admin API.

**Hosted (repo admin), in both Supabase projects:**

1. **Templates:** Authentication → Emails → **Confirm signup**, **Magic link** and **Reset password**: paste the body of each template file and its subject from `config.toml`. **Re-paste Confirm signup and Magic link after T-ACC-16** (they became invite emails). Without that, invites still work but read like a plain sign-in email.
2. **Site URL:** Authentication → URL Configuration. The templates' `{{ .SiteURL }}` comes from here, so it must be that environment's address, never `localhost`.
3. **Custom SMTP (Resend):** Supabase's built-in sender allows only a few emails per hour (sign-ups failed with `over_email_send_rate_limit` on Dec 1). Authentication → SMTP Settings → enable custom SMTP:
   - Host `smtp.resend.com`, port `465`, user `resend`, password = a Resend **API key** (created in Resend, sending access only, one per environment)
   - Sender: a Shop OS address on the domain verified in Resend (SPF + DKIM)
4. **Rate limit:** after SMTP is on, raise Authentication → Rate Limits → emails per hour (for example 100).
5. **Sign-up code (T-ACC-12):** Authentication → Providers → Email: **Confirm email** on, **Email OTP expiration** `600` seconds (10 minutes), **Email OTP length** `6`.
6. **Secret key in Vercel (T-ACC-13):** `SUPABASE_SECRET_KEY` must be set for staging and production (server-only, never `NEXT_PUBLIC_`). Sign-up uses it to blank the password of an unconfirmed account that someone else started. Without it, sign-up still works but logs `signup-guard: SUPABASE_SECRET_KEY is not set`.

The SMTP password lives **only** in Supabase's settings: never in the repo, `.env` files, chat or screenshots.

### Telegram bot (T-AI-1)

Telegram sends every message to the bot to `POST /api/telegram/webhook`. The route checks the `X-Telegram-Bot-Api-Secret-Token` header (401 without the right one). The owner links their chat to the shop with a one-time code (T-AI-2); an unlinked chat is told how to link and sees no data. The code talks to a `MessagingChannel` (`src/lib/messaging/`), so WhatsApp later is one more adapter.

One bot per environment, so a test message never reaches a real shop. For each one (staging, then production):

1. In Telegram, talk to **@BotFather**: `/newbot`, for example "Shop OS Staging". It gives you the bot token. Never paste it in a PR, an issue, a chat or a screenshot.
2. Make a secret: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
3. In Vercel (Settings → Environment Variables), set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` for that environment only (Preview = staging, Production = production), then redeploy.
4. Put the same two in a file `.env.telegram` on your laptop (git-ignored, like every `.env*`) and tell Telegram where to send updates:
   ```bash
   node --env-file=.env.telegram scripts/telegram-webhook.mjs set https://shop-os-staging.vercel.app
   node --env-file=.env.telegram scripts/telegram-webhook.mjs info   # bot name, URL, last error
   ```
   `set` also drops messages Telegram is still holding for the bot (so old ones don't arrive at once); run it when nobody is writing to the bot, for example after changing the secret.
5. Send the bot any message: it says how to link. As the shop's owner, open **Settings → Telegram**, tap **Link Telegram** and send the bot `/link` and the code (T-AI-2). Delete `.env.telegram` afterwards if you like; Vercel keeps the values.

**Answers (T-AI-4).** A linked owner's question goes to Claude (`claude-haiku-5-5`; `claude-sonnet-5-5` for a month, quarter or year) with the read-only tools of T-AI-3. Set `ANTHROPIC_API_KEY` in Vercel for that environment: a key from the Claude Console (console.anthropic.com → API keys), one per environment, never in a PR or a screenshot. Without it the bot answers "try again in a minute". Telegram gets its 200 at once and the answer follows. Each answer logs one `AI usage` line in Vercel's logs (shop, model, tokens; never the words).

A Vercel preview link of a PR uses the Preview values too, but Telegram only calls the one URL you set, so the staging bot always talks to https://shop-os-staging.vercel.app.

### Sign in with Google (T-ACC-9)

"Continue with Google" on `/login` and `/signup` goes through Supabase Auth and comes back to `/auth/callback`. A first Google sign-in has no shop, so it is asked for the shop name once on `/welcome` (database function `create_my_shop`). Facebook and Apple come next, the same way.

**Locally** the Google provider is off (`supabase/config.toml`): the button and the way back are tested without Google (`e2e/google-sign-in.spec.ts`). The button is hidden unless `GOOGLE_SIGN_IN_ENABLED=true` (in `.env.local`; the e2e tests set it themselves). To try it for real on your laptop, set it and `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`, set `enabled = true` under `[auth.external.google]`, and restart (`supabase stop`, `pnpm db:start`). Don't commit that change.

**Hosted (repo admin), once per environment:**

1. **Google Cloud console:** APIs & Services → Credentials → Create OAuth client ID → *Web application*. Under **Authorized redirect URIs**, add the **Callback URL** that Supabase shows in step 2 (it ends in `/auth/v1/callback`). On the OAuth consent screen, use the app name Shop OS and the scopes `email`, `profile` and `openid` only.
2. **Supabase:** Authentication → Sign In / Providers → **Google** → enable, then paste the Client ID and Client Secret.
3. **Supabase:** Authentication → URL Configuration → **Redirect URLs**: add `https://<this environment's site>/auth/callback**`. Add `https://*-<team>.vercel.app/auth/callback**` too if you want Google sign-in on PR previews. Keep the `**` at the end: the app adds `?from=login` or `?from=signup`, and without `**` Supabase rejects that address and sends the person to the Site URL instead, where the sign-in silently fails.
4. **Vercel:** only now, Settings → Environment Variables → `GOOGLE_SIGN_IN_ENABLED` = `true` for this environment, then redeploy. For staging, limit the variable to the `staging` branch: PR previews share the Preview variables, and Google only works there if you also added their redirect URL in step 3. Until then the button is hidden, because Supabase would answer it with a raw error page. To switch Google off again, remove it and redeploy.
5. Test: on the site, press "Continue with Google", pick an account, and you should land on `/welcome` (new account) or `/app`.

The Client Secret lives **only** in Supabase: never in the repo, `.env` files, chat or screenshots.

**Rotating the SMTP key** (if it leaks, or someone with access leaves):

1. In Resend, create a new API key (sending access).
2. In each Supabase project, Authentication → SMTP Settings → paste the new key as the password → Save.
3. Send a test (sign up with a test address on staging) and check it arrives.
4. Delete the old key in Resend.
