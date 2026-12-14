# Releasing Shop OS to production

From 14 Dec 2026 Khaled approves and merges the promotion PRs (staging -> main) and approves the production database deploy. This page is the whole process. Follow it every time.

## The path of a change

feat branch -> PR into `staging` -> test on staging -> promotion PR (staging -> main) -> production

## The 5 gates

Each gate must pass before the next one. If one fails, stop and fix it on staging.

| # | Gate | Who | Pass means |
|---|------|-----|------------|
| 1 | PR into staging | You | CI is green (docs, Lint/typecheck/test/build, E2E). The `code-reviewer` agent says PASS. Then you merge it. Board: Staging. |
| 2 | Test on staging | You | You tested it on https://shop-os-staging.vercel.app as owner, manager, cashier and other-owner, and you posted screenshots in Telegram. Board: In review. |
| 3 | Release check | Mentor | The mentor runs a review and a regression on everything in staging, then opens the promotion PR from Shady's account with the results in it. |
| 4 | Promotion PR | You | Read the PR, check all checks are green and the release check says PASS, then approve and merge with **Create a merge commit** (never squash). |
| 5 | Production | You | If the PR has migrations, approve the **Deploy database** run (Actions -> the run -> Review deployments -> production -> Approve). Then `/api/health` on https://shop-os-five.vercel.app shows the new commit, and a quick click-through works. Post "live" in Telegram. The mentor moves the cards to Done. |

## Stop and ask first (Telegram)

- Any check is red, or a review says BLOCK.
- A migration drops or renames a column or table, or changes RLS policies on existing tables.
- The PR changes `.github/` (CI, branch rules, CODEOWNERS). Only Shady approves those.
- Production looks wrong after the deploy.

## Never

- Push straight to `main`, or merge a PR into `main` that you opened yourself.
- Approve a database deploy you have not read.
- Edit an old migration. Fix forward with a new one.
- Put keys, passwords or customer data in a PR, an issue, Telegram or a screenshot.

## If production breaks

1. Tell the mentor in Telegram straight away, with a screenshot.
2. Revert the PR into `staging` (GitHub "Revert" button), test it, and promote again through the same gates.
3. Database: never roll back by hand. Write a new migration that fixes it, through the same gates.

## Your agents (in `.claude/agents/`)

| Agent | When | What it does |
|-------|------|--------------|
| `code-reviewer` | Gate 1, on every PR | Reads the diff for bugs, security, RLS and missing tests. PASS, PASS WITH NOTES or BLOCK. |
| `staging-tester` | Gate 2 | Clicks through staging as the 4 test accounts with Playwright and saves screenshots. |
| `release-checker` | Gate 4, before you approve | Checks the promotion PR: CI, migrations, what changed, the health endpoint after deploy. Says GO or STOP. |

Ask Claude: "use the release-checker agent on PR #N".
