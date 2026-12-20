---
name: deployment
description: Use whenever changes in this repo are ready to be committed and/or deployed — "deploy", "push this live", "ship it", or any request to commit+push. Keeps the two git remotes (origin and kathakaala) in sync and triggers the Cloudflare Worker auto-deploy that actually serves kathakaala.com. Always invoke before pushing, even if the user only says "deploy".
---

# Deploying katha-and-kala

This repo has **two git remotes that must always stay in sync**:

| Remote | URL | Role |
|---|---|---|
| `origin` | https://github.com/SuniketSolutions/KalaaandKathaa.git | Primary working repo. |
| `kathakaala` | https://github.com/KathaKaala26/webpageCode.git | Client-owned repo — push access only, no admin/web access to it. Carries the same workflow file. |

Both repos carry valid secrets for the same Vercel project (`katha-and-kala`) as of 2026-11-08, so both deploy the same commit on every push — no `if:` guard anymore.

**Every commit must be pushed to both remotes, every time** — not just `kathakaala`. Never push to only one. But never push to both *at once* either — see step 4 below; push one, wait for its deploy to finish, then push the other.

## ✅ Cutover complete: Cloudflare Workers is production

`.github/workflows/deploy.yml` runs **two** jobs on every push to `main`: `deploy-cloudflare` (deploys to a Cloudflare Worker via `@opennextjs/cloudflare` + `wrangler deploy`) and `deploy-vercel` (the original path, kept as a rollback safety net). As of 2026-11-20, `kathakaala.com` / `www.kathakaala.com` are confirmed pointed at the **Cloudflare Worker** — verify with `curl -sI https://kathakaala.com` and look for `Server: cloudflare` / `x-opennext: 1`. **`deploy-cloudflare` is the job that matters for "is this live yet" — a green `deploy-vercel` run proves nothing about what users actually see.** Both jobs need their own secrets on **both** `origin` and `kathakaala` — `deploy-cloudflare` additionally needs `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and the app secrets listed in the migration plan's env-var table (`C:\Users\Subhasis\.claude\plans\eventual-strolling-nygaard.md`). Do not remove `deploy-vercel` without explicit instruction — it's the rollback path if Cloudflare ever needs to be backed out.

### ⚠️ Known flaky failure: Postgres connection-pool exhaustion

`deploy-cloudflare`'s build step statically prerenders pages (home, shop/[slug], puja-essentials, books, more-about-us, sitemap) against a **direct** Postgres connection (`DIRECT_URL`), whose pool is capped at 15 clients. This intermittently fails with:
```
ConnectorError ... (EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15
```
**If you see this, do not immediately rerun the job** — a build that dies mid-way leaks its Postgres connections (the process exits before Prisma disconnects), so an immediate retry has even less pool headroom and tends to fail *faster* than the last attempt (observed: first failure died on a shop page, an immediate retry died on `/` itself). And **never rerun the same commit's `deploy-cloudflare` job on both remotes at the same time** — that doubles the concurrent connection load and is what caused this in the first place.

Recovery: wait several minutes (so Postgres/Supabase can time out the orphaned sessions) or have someone terminate stale sessions in the Supabase/Postgres dashboard, then retry **one remote at a time**, waiting for each to finish before touching the other.

## Procedure

1. Make and commit your changes on `main` as usual (see repo's own commit conventions — new commits, not amends, unless told otherwise).
2. **Before pushing**, fetch both remotes and check for divergence — another session or a teammate may have committed directly to either repo:
   ```
   git fetch origin main
   git fetch kathakaala main
   git merge-base --is-ancestor origin/main main && echo "origin OK" || echo "origin DIVERGED"
   git merge-base --is-ancestor kathakaala/main main && echo "kathakaala OK" || echo "kathakaala DIVERGED"
   ```
3. If either shows **DIVERGED**, do not force-push. Inspect what's different first:
   ```
   git log --oneline main..<remote>/main
   ```
   Merge the remote's unique commits into local `main` (`git merge <remote>/main --no-edit`), resolve any conflicts, re-run `npm run typecheck`, and only then proceed. This has happened before (a price edit was made directly on `kathakaala` outside of this workflow) — treat any divergent commit as real work to preserve, not noise to discard.
4. **Push to the two remotes one at a time, never together** — pushing both in quick succession starts two concurrent `deploy-cloudflare` builds against the same Supabase project, and together they can exceed its 15-client pool cap (see the warning above; this is the #1 cause of the flaky failure, not bad luck). Push to `origin` first:
   ```
   git push origin main
   ```
   This triggers `.github/workflows/deploy.yml` on `origin`, running both `deploy-cloudflare` (`wrangler deploy` — the job that actually serves `kathakaala.com`) and `deploy-vercel` (rollback safety net). No separate deploy step is needed — the push *is* the deploy.
5. **Wait for `origin`'s `deploy-cloudflare` job to reach a terminal state before touching `kathakaala`:**
   ```
   gh auth status                           # gh IS installed and authenticated in this environment
   gh run list --repo SuniketSolutions/KalaaandKathaa --branch main --limit 1
   gh run view <run-id> --repo SuniketSolutions/KalaaandKathaa --json jobs \
     -q '.jobs[] | select(.name=="deploy-cloudflare") | "\(.status) \(.conclusion)"'
   ```
   Poll (e.g. via Monitor, not a hand-rolled sleep loop) until `status` is `completed`. Only then push to `kathakaala`:
   ```
   git push kathakaala main
   ```
   and repeat the same wait-for-`deploy-cloudflare` check against `KathaKaala26/webpageCode` — both repos run their own independent copy of the workflow, so each needs its own check. If `origin`'s build failed on the pool-exhaustion error, do not immediately push to `kathakaala` either — wait a few minutes first so the leaked connections from the failed build can time out (see the warning above), then push.
6. Once both remotes report `deploy-cloudflare` success, confirm the deploy actually reached the live site:
   ```
   curl -sI https://kathakaala.com        # expect Server: cloudflare, x-opennext: 1
   curl -s https://kathakaala.com/<path> | grep -o '<marker text from the change>'
   ```
   `vercel ls` / `vercel inspect <url>` (CLI installed and authenticated) still works for checking the Vercel safety-net deploy, but a green Vercel deploy does **not** mean the change is live — see the warning above.

## Why this matters

Without step 2–3, a push can silently overwrite a commit made directly on one remote (e.g. a quick price fix pushed straight to `kathakaala`), permanently losing it. Without pushing to both remotes in step 4, the two repos drift apart again and a future session will hit the same divergence this skill was created to prevent.
