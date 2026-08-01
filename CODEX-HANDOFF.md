# CODEX-HANDOFF.md — WordPress Manager

**Single operational source of truth for the next engineering agent (OpenAI Codex).**
Written 2026-08-01. Every fact below was verified against the **current repository state** (Git + code), not conversation history. Where a fact is time-sensitive it is tagged **[current]**, **[historical]**, or **[pending]**.

> **Golden rule:** the **current code always wins** over stale documentation. Where code, Git history, and audit docs disagree, the discrepancy is recorded in [§0](#0-authority--known-discrepancies) with the authoritative source named. A passing unit suite is **not** WooCommerce-E2E proof; E2E proof is **not** production-deployment proof.

---

## 0. Authority & known discrepancies

| # | Discrepancy | Authoritative source | Notes |
|---|-------------|----------------------|-------|
| D1 | `docs/product-audit/EXECUTIVE-SUMMARY.md` is dated **2026-07-28 @ `ab2f729`** and predates the reliability work — it still says "no background worker", "393/393 tests", "26 migrations", "P1 = 17". | **Current code** + this handoff. | The worker now exists (F-P1-16), the suite is **462/462**, there are **29 migrations** (through `0028`), and reset email can fail closed until SMTP is installed. Treat the audit docs' older mandatory-SMTP/count statements as historical enabled-mode evidence. |
| D2 | `docs/PRODUCT_OVERVIEW.md` / `docs/product-overview.html` (untracked) claim **"v1.0.0 · feature-complete, pilot-ready"**. | **Audit** (`EXECUTIVE-SUMMARY.md`): verdict **ALPHA**, ~45% core complete, **not** pilot-ready; **0** WooCommerce round-trips were verified in the original audit (later closed by the repo-owned E2E harness, RV-15/16). | The overview is a product-vision document; its status line is aspirational/inflated. Do not rely on it for engineering status. |
| D3 | `FUNCTIONAL-FINDINGS.md` still lists **F-P1-09** ("refund idempotency key is optional → double-refund window") in the P1 table. | **Current code**: `apps/api/src/modules/orders/orders.schemas.ts` now makes the refund `idempotencyKey` **required** (part of F-P1-19). | F-P1-09 is **resolved by F-P1-19**; treat it as closed. |
| D4 | EXECUTIVE-SUMMARY top-10 says **P1 = 17**. | **FUNCTIONAL-FINDINGS.md "Counts"** (current): open **P1 = 16**. | Net of F-P1-16 done, F-P1-18/19 fixed, and two new findings from the closure re-trace. |
| D5 | Several root-level status docs (`release-candidate-report.md`, `production-readiness-report.md`, `deployment-checklist.md`) predate the reliability work. | Current code + `docs/product-audit/*` (updated). | Do not trust their counts/claims; verify against code. |

---

## 1. Project Mission

**WordPress Manager** is a **multi-tenant SaaS** that lets a store operator run a WooCommerce store **day-to-day from a modern, Arabic-first dashboard**, without living inside `wp-admin`.

**Promised core surface** (from `PROJECT-BRIEF.md`):

- **Catalog** — products (create/edit/publish), taxonomies
- **Orders** — view, status changes, notes
- **Refunds** — money-safe, idempotent, record-only or gateway
- **Coupons** — create/edit
- **Customers** — view, internal notes
- **Reviews** — moderate, reply
- **Store configuration** — general / inventory / tax / shipping / payments (toggles)
- **Digital-code fulfilment** — import, assign, deliver, customer reveal
- **Customer self-service portal** — token-scoped access to codes/orders

**Architecture:** the **SaaS API is the brain**; the **WordPress plugin (`saas-connector`, v1.0.1) is a thin connector** — it detects/normalizes/sends, executes named commands, and enforces HMAC + idempotency + compare-and-set. Business logic, tenancy, persistence, and orchestration live in the SaaS.

**"wp-admin replacement" means:** an operator can complete the **promised-core daily workflows** from the dashboard. It is measured by the *escape rate* — how often the operator is forced back into wp-admin/DB/CLI for in-scope tasks (see `ESCAPE-AUDIT.md`).

**Explicitly out of scope** (do **not** score against these): installing plugins/themes, WP core updates, page/post content, theme editor, WP users & passwords, Elementor/widgets/cron, **payment-gateway secret credentials** (they must never leave WordPress), and WooCommerce Subscriptions/Bookings.

---

## 2. Non-Negotiable Engineering Invariants

**These are load-bearing. Never weaken them. Every PR must preserve all of them.**

### Tenancy & auth
- `storeId` comes **only** from authenticated JWT (dashboard) or connector-key context (webhooks). **Never** from the client body/query/params.
- **Every** tenant query filters by the authenticated `storeId`.
- All mutating boundaries validate with **Zod** before touching the DB.

### Serialization & leakage
- **No raw DB rows or internal payloads** in HTTP responses — always go through a serializer.
- **Never leak**: key material, token hashes, idempotency keys, **request fingerprints**, connector payloads, gateway credentials, PII values. (`request_fingerprint` is redacted in logs via `apps/api/src/lib/logger.ts` and omitted from the wp-command serializer.)

### Secrets & config
- Secrets come **only** from **validated environment variables** (`apps/api/src/config/env.ts`, Zod schema; boot fails on missing/invalid).
- Secrets are **separated by purpose** (distinct keys for JWT access/refresh, connector encryption, digital-code encryption/hash, customer-token hash, password-reset hash).

### Money
- Money stays **Postgres `numeric` / validated decimal strings**, parsed/compared/formatted via **integer cents** (`apps/api/src/lib/money.ts`). **Never** a JavaScript `float` (`Number`/`parseFloat`/`toFixed`/`+epsilon`). Enforced end-to-end for refunds (F-P1-18).

### Immutability
- Inputs are treated as **immutable**; produce new objects, never mutate arguments.

### Connector (PHP / WordPress)
- All DB access uses **`$wpdb->prepare()`**.
- WordPress admin actions require **capability + nonce**.
- **Gateway credentials never leave WordPress** — stripped at the connector and again at the SaaS.

### Queue / worker
- Queue jobs carry **trusted identifiers only** — the wp-command job payload is **`{ commandId }`** and nothing else.
- Redis jobs **never** contain connector secrets, signatures, raw command payloads, or customer data. Tenant is re-derived from the **persisted row**, never from the job payload.

### Connector authentication / HMAC model (exact)
- **Transport:** connector holds a per-store **API key** (bearer-style shared secret, encrypted at rest via `CONNECTOR_ENCRYPTION_KEY`).
- **Signature:** HMAC-SHA256 over the message **`"{timestamp}.{body}"`** using the shared secret, compared with `hash_equals` (constant-time). Implemented in `plugins/wordpress-connector/includes/class-saas-connector-signature.php` (`MAX_TIMESTAMP_SKEW = 300`).
- **Freshness/replay:** timestamps outside a **±300 s** window are rejected. Replay *within* 300 s is accepted **by design** at the signature layer; duplicate **side-effects** are blocked by the idempotency layer.
- **Headers:**

| Header | Direction | Purpose |
|--------|-----------|---------|
| `X-Saas-Signature` | both | HMAC-SHA256 of `{timestamp}.{body}` |
| `X-Saas-Timestamp` | both | Unix seconds; ±300 s freshness |
| `X-Saas-Command-Id` | SaaS→WP | echo suppression (webhook recognizes its own change) |
| `X-Saas-Idempotency-Key` | SaaS→WP | connector replays stored 2xx for a repeated key (7-day TTL) |
| `X-Saas-Expected-Version` | SaaS→WP | compare-and-set (entity `date_modified` the SaaS last saw) → 409 on mismatch |

- HMAC is **enforced and negative-tested both directions** (missing / tampered / stale / body-modified-after-signing → 401). Verdict `ENFORCED_AND_NEGATIVE_TESTED` (RV-16).

---

## 3. Repository Map

Monorepo (npm workspaces). Counts below were generated from the current tree with the command shown; **do not hardcode them elsewhere — regenerate**.

| Area | Path | Responsibility | Key modules / entry | Runtime command (from) |
|------|------|----------------|---------------------|------------------------|
| **API** | `apps/api` | The brain: Express + TS + Drizzle + Postgres; all tenancy, auth, orchestration, command outbox | entry `src/index.ts` (`app.ts`); `src/modules/*`; `src/config/env.ts`; `src/db/` | `npm run dev` / `npm start` (`apps/api`) |
| **Worker** | `apps/api/src/worker.ts` | Background executor: auto-retry + sweeper for SaaS→WP commands | `worker.ts`, `src/queue/wp-command.worker.ts`, `src/modules/wp-commands/wp-commands.executor.ts`, `wp-commands.retry.ts` | `npm run worker` (dev) / `npm run worker:start` (prod) (`apps/api`) |
| **Dashboard** | `apps/dashboard` | React + Vite SPA, Arabic-first RTL; wired to real endpoints | `src/main.tsx`, `src/App.tsx`, `src/pages/*`, `src/lib/*` | `npm run dev` / `npm run build` (`apps/dashboard`) |
| **Connector** | `plugins/wordpress-connector` | Thin WP plugin v1.0.1: detect→normalize→send, named commands, HMAC, idempotency, CAS | `saas-connector.php`, `includes/class-saas-connector-*.php` | installed into WordPress |
| **Migrations** | `apps/api/drizzle/*.sql` + `meta/_journal.json` | Drizzle SQL migrations | latest `0028_wp_command_request_fingerprint.sql` | `npm run db:migrate` (`apps/api`) |
| **Schema** | `apps/api/src/db/schema/*.ts` | Drizzle table definitions | `wp-commands.ts`, etc. | — |
| **E2E harness** | `tests/e2e/woocommerce/` | Disposable WP+WC+API+worker Docker stack; all flows + negative HMAC | `run.sh`, `docker-compose.yml`, `wc.php` | `npm run test:e2e:woocommerce` (`apps/api`) or `bash tests/e2e/woocommerce/run.sh` (repo root) |
| **CI** | `.github/workflows/` | `deploy.yml` (build + audit gate), `e2e-woocommerce.yml` (connector/API PRs, nightly, manual) | — | GitHub Actions |
| **Deploy config** | `deploy/systemd/`, `scripts/`, `.github/workflows/deploy.yml` | Repository-owned API + worker systemd units; install → migrate once → restart/check worker then API; executable failure-gate tests | — | GitHub Actions → SSH/rsync VPS |
| **Audit docs** | `docs/product-audit/` | The 11 audit deliverables + evidence ledger | see §0 for staleness | — |
| **Shared pkg** | `packages/shared` | README-only scaffold **[current]** | — | — |
| **Workers app** | `apps/workers` | README-only scaffold; the real worker lives in `apps/api/src/worker.ts` **[current]** | — | — |

**Generated counts [current]** (command in brackets):

- API modules: **29** `[ls -d apps/api/src/modules/*/]`
- Migrations: **29** (`0000`–`0028`) `[ls apps/api/drizzle/*.sql]`
- API route files: **28** `[find apps/api/src -name '*.routes.ts']`
- API test files: **72** `[find apps/api/src -name '*.test.ts']`
- Dashboard page files: **40** `[find apps/dashboard/src/pages -type f]`
- Dashboard test files: **2** `[find apps/dashboard/src -name '*.test.ts*']`
- Connector PHP files: **24** `[find plugins/wordpress-connector -name '*.php']`
- Drizzle schema files: **40** `[ls apps/api/src/db/schema/*.ts]`

---

## 4. Current Verified State

### Git [current — verified via Git]

| Item | Value |
|------|-------|
| Local branch (checked out) | `codex/b1-sync-page-limit` (no upstream configured) |
| HEAD SHA | `ea80156db215aa473837ccc886b00c7d8811fcc3` (`ea80156`) |
| B1 status | committed and verified; do not amend, squash, or expand it |
| Current handoff worktree | dashboard coupon-edit blocker fix + regression, `RELEASE-HANDOFF.md`, and this status refresh; not committed yet |
| Unrelated untracked file | `render.yaml` only; remains untouched |

**Commits `main..HEAD`:**

```
3c378a9 fix(deps): clear API production audit gate
6d040fd fix(dashboard): synchronize dependency lockfile
1ab337d chore(deploy): run WordPress command worker
122d8ca feat(auth): allow password reset email to be disabled
ea80156 fix(sync): fail closed on oversized pulls
```

> The three reliability commits match the candidates from the last session (`245156e`, `f67a411`, `4a7db76`) — **verified from Git**, not assumed. They are ordered by dependency: refunds → worker (migration `0027` + executor) → commands (migration `0028` + fingerprint), so migration `0027` precedes `0028` and each commit's imports resolve.

**Independent typecheck [current — verified this session via isolated `git worktree` checkouts + `tsc --noEmit`]:** each of the three commits typechecks in isolation (`245156e` PASS, `f67a411` PASS, `4a7db76` PASS). Migration journal per commit: `245156e`→`0026`, `f67a411`→`0027`, `4a7db76`→`0028`.

### Status ladder

| Bucket | Items |
|--------|-------|
| **Implemented** | worker + executor + retry classifier + sweeper; request fingerprint + 409; reload-persistent idempotency keys (7 surfaces); decimal-string refunds; password reset; the full audited product surface (catalog/orders/coupons/customers/reviews/digital/portal) |
| **Runtime-verified (local)** | API boot + `/health` + `/health/live`; migrations from empty DB through `0028`; RBAC seed; **API 462/462** against disposable PostgreSQL/Redis; **Dashboard 20/20** after the coupon regression; production dashboard registration/login via browser; worker boot + graceful SIGTERM (exit 0); enabled password reset via Mailpit + browser (RV-13/14); disabled reset-email gate has no lookup/token/mail side effects |
| **E2E-verified (disposable WooCommerce)** | **69/69** flows incl. E2E-15 (decimal refund), E2E-17 (automatic worker recovery, no duplicate action), E2E-21 (reload-resubmit dedup + 409 + new-key second action), and E2E-22 (oversized sync fails closed on both trigger paths); HMAC `ENFORCED_AND_NEGATIVE_TESTED`; cleanup 0/0/0 |
| **Repository deployment-ready** | ✅ **DONE** — tracked systemd API/worker units, direct service restart/state checks, migrate-once gate, rollback/install docs, automated failure tests. |
| **Real staging / production-deployed** | No real staging target exists. The operator reports the preceding reliability/production-deployment phase completed successfully; it was not independently queried in this release-handoff task. B1 and the current coupon/handoff work were not deployed here. |
| **Still unverified** | live-gateway money movement; customer/review/shipping/tax/gateway config **writes** against a real store; variations; media sideload; deletion propagation; successful large-sync completion at scale (**over-cap is now explicitly unsupported and fails closed**) |

### Latest real results [current — verified from files/commands this session]

| Metric | Value | Source |
|--------|-------|--------|
| API tests | **462 / 462** pass, 0 fail | `npm run test` (`apps/api`) |
| Dashboard tests | **20 / 20** pass | `npm run test` (`apps/dashboard`, vitest) |
| E2E assertions | **69 / 69** pass, 0 fail, 0 skip | `tests/e2e/woocommerce/run.sh` |
| HMAC verdict | `ENFORCED_AND_NEGATIVE_TESTED` | E2E harness |
| Migrations | **29** total; latest `0028_wp_command_request_fingerprint` | `apps/api/drizzle/` |
| E2E stack versions | WordPress **7.0.2** / WooCommerce **10.9.4** / connector **1.0.1** | WOOCOMMERCE-E2E-RESULTS.md |
| Worker boot/shutdown | started → SIGTERM → "Worker shutdown complete" → **exit 0** | boot test from `f67a411` |
| Password reset | ✅ DONE, RUNTIME_VERIFIED (RV-13/14) | EVIDENCE-LEDGER |
| Password-reset email feature gate | ✅ DONE — `PASSWORD_RESET_EMAIL_ENABLED=false` fails closed with identical typed 503 before lookup/token/mail; production reset HMAC key remains mandatory; SMTP required only when enabled | API config/auth tests + Dashboard tests |
| Refund decimal money | ✅ DONE (F-P1-18 / RV-18) | integer-cents end-to-end |
| Idempotency / fingerprint | ✅ data-integrity DONE (F-P1-19 / RV-19) | fingerprint + 409 + reload-persistent keys |
| Automatic command recovery | ✅ DONE for WP-command path (F-P1-16 / RV-17) | E2E-17 |

> **Do not cite superseded counts** (380/380, 393/393, 405/405, 414/435/441/444, 42/42, 46/46, 453/9/56, 462/11/69, 462/12/69). Current is **462 API · 20 Dashboard · 69 E2E**.

---

## 5. Completed Work

Every DONE item cites a test/E2E/commit. Statuses are honest — partial UX coverage is stated as PARTIAL.

| Area | What was implemented | Evidence | Commit | Status | Remaining limitation |
|------|----------------------|----------|--------|--------|----------------------|
| Secure forgot/reset password | atomic token claim + password change + session revoke; dedicated key always required; email disabled fail-closed or enabled with mandatory SMTP | RV-13/14; API suite | `e6b4e91` + current feature-gate commit | ✅ DONE | enabled delivery remains best-effort fire-and-forget |
| Real SMTP verification | Mailpit catcher + full browser forgot→reset→login | RV-13/14 | `e6b4e91` | ✅ DONE | verified in disposable env only |
| Reusable WooCommerce E2E harness | disposable WP+WC+API+worker Docker stack, fail-closed, trap teardown | RV-15/16; 69/69 | `14e9330` + current B1 worktree | ✅ DONE | not part of per-commit unit run (CI: connector/API PRs, nightly, manual) |
| Inbound/outbound negative HMAC tests | missing/tampered/stale/modified-body → 401 both directions | RV-16 | `14e9330` | ✅ DONE | replay within 300 s accepted by design (idempotency stops side-effects) |
| Exact decimal-string refunds | `lib/money.ts` integer cents; string boundary; no float/epsilon | RV-18; E2E-15; API suite | `245156e` | ✅ DONE | — |
| WordPress command worker | bootable `worker.ts`; shared executor; graceful SIGTERM | RV-17; worker boot exit 0 | `f67a411` | ✅ DONE | production deployment reported complete by the operator; not independently queried in this task (§6) |
| VPS worker deployment readiness | separate systemd API/worker units; worker auto-restart; shared validated env; install→migrate once→worker/API restart+state gates | `remote-deploy.test.sh`; §6; `DEPLOYMENT_GUIDE.md` | `chore(deploy): run WordPress command worker` | ✅ **REPOSITORY DONE** | production deployment reported complete by the operator; real staging smoke remains pending |
| Retry classifier / backoff | transient (net/timeout/408/429/502/503/504) → bounded exp backoff + jitter; permanent + 409 never retried | `wp-commands.retry.test.ts` (21/21) | `f67a411` | ✅ DONE | — |
| Stale-command sweeper | BullMQ Job Scheduler; due retries + stale in-flight re-claimed | RV-17; executor tests | `f67a411` | ✅ DONE | covers `wp_commands` only, **not** `sync_jobs` (F-P1-04) |
| Oversized sync fail-closed guard | first parsed connector page is checked before entity upsert; over-cap returns typed `SYNC_PAGE_LIMIT_EXCEEDED`, persists `failed`, preserves prior full-sync entity counts, and does not advance `lastSyncAt` | sync service unit/integration + route-contract tests; E2E-22 (both `/sync/products` and `/wp/sync`) | current B1 worktree | ✅ DONE (B1 guard) | stores above `SYNC_MAX_PAGES` remain unsupported until resumable asynchronous sync; not large-store completion support |
| Coupon edit spend-limit preservation | dashboard edit form hydrates existing `minimumAmount`/`maximumAmount` restrictions instead of sending `null` and clearing them | `CouponFormDialog.test.tsx`; Dashboard 20/20 | current release-handoff worktree | ✅ RELEASE BLOCKER FIXED, pending commit | other restriction-list editing remains API-only |
| Automatic offline recovery | WP down → failed+scheduled → WP up → auto-`succeeded`, note applied once | E2E-17 | `f67a411` | ✅ DONE | — |
| Stable operation idempotency keys | reload-persistent sessionStorage store; bounded + TTL; all 7 create surfaces; refund key required | Dashboard suite; E2E-21 | `4a7db76` | ✅ DONE (all 7) | keys are per store+operation+target/draft |
| Canonical request fingerprints | SHA-256 via `fast-json-stable-stringify`; store-scoped; redacted/omitted | API suite; `request-fingerprint.test.ts` | `4a7db76` | ✅ DONE | — |
| Same-key/different-payload 409 | typed `IDEMPOTENCY_KEY_REUSE` | `wp-commands.idempotency.test.ts`; E2E-21 | `4a7db76` | ✅ DONE | — |
| Reload-persistent Dashboard operation keys | survive retries/remount/reload; clear on terminal/cancel/new-action | Dashboard suite; E2E-21 | `4a7db76` | ✅ DONE | — |
| Recovery UX coverage | "scheduled for automatic retry" + `nextAttemptAt` + resubmit disabled + warned new-action | DOM recovery test | `4a7db76` | 🟡 **PARTIAL (1 / 7)** | ships on **`OrderWpNotesCard` only**; the other 6 surfaces (refund, coupon, review reply, variation, taxonomy, product publish) are **duplicate-proof but silent** — see TASK-A6 |

**Recovery-UX coverage (exact) [current — verified by grep of each component]:**

| Surface | Component | Reload-persistent key | Visible recovery UX |
|---------|-----------|:---------------------:|:-------------------:|
| Order note | `OrderWpNotesCard` | ✅ | ✅ |
| Refund | `OrderRefundsCard` | ✅ | ❌ |
| Coupon create | `CouponFormDialog` | ✅ | ❌ |
| Review reply | `ReviewReplyDialog` | ✅ | ❌ |
| Variation create | `ProductVariationsSection` | ✅ | ❌ |
| Taxonomy create | `CatalogPage` (taxonomy) | ✅ | ❌ |
| Product publish | `ProductDetailsPage` | ✅ | ❌ |

---

## 6. Current Release and Deployment Status

| Question | Answer [current] |
|----------|------------------|
| Works locally? | Yes — production-style API boots, both health endpoints, 462/462, dashboard 20/20 plus browser registration/login, worker boots + graceful SIGTERM. |
| Works in disposable E2E? | Yes — 69/69, HMAC enforced, cleanup 0/0/0. |
| Repository deployment readiness? | ✅ **DONE** — tracked systemd API/worker units, migrate-once fail gate, service-state checks, install/rollback docs, executable deploy tests. |
| Pushed? | Current `codex/b1-sync-page-limit` has no upstream; B1 is local at `ea80156`. |
| Merged? | B1 and current handoff work are not on local `main` or `origin/main`. |
| Real staging smoke? | **PENDING** — no separate staging VPS or staging store is available. Disposable E2E is not staging proof. |
| Production-deployed? | The operator reports the prior reliability deployment completed successfully. This task did not inspect or change production; B1 and current release-handoff changes remain undeployed. |

**Production evidence boundary [2026-08-01]:** the prior deployment status is an
operator statement, not a production query performed by this task. No push,
merge, deployment, migration, supervisor edit, environment/secret change, or
other production action occurred during release-candidate verification.

**Verified deployment platform:** GitHub Actions builds and deploys over SSH/rsync
to a self-managed Linux VPS under `/var/www/wordpress-manager`. A push to `main`
automatically enters the production deployment steps. Render is not the active
tracked platform; the local `render.yaml` remains untracked and unmodified.

| Component | Repository-owned configuration | Reported runtime status (not independently queried in this task) |
|-----------|--------------------------------|---------------------------------------------------------------|
| API | `wordpress-manager-api.service` → `node dist/index.js`; SIGTERM drain; journald + `service=api` | prior reliability deployment reported complete by the operator; B1 and the coupon fix remain undeployed |
| Worker | `wordpress-manager-worker.service` → `node dist/worker.js`; no HTTP port; `Restart=on-failure`; SIGTERM drain; journald + `service=worker` | prior reliability deployment reported complete by the operator; B1 and the coupon fix remain undeployed |
| Redis/PostgreSQL | external shared URLs from the same server-side `.env` | not provisioned by Git |
| Migrations | `remote-deploy.sh`: install → `node -r dotenv/config dist/db/migrate.js` exactly once → restart/check worker → restart/check API | `0027`/`0028` production application reported complete by the operator; no B1/coupon migration exists |

**Fail-safe behavior:** `set -euo pipefail` stops on install or migration error;
a failed migration restarts neither process. A worker restart/active-state failure
fails the deployment before the API restart. The previous untracked
`/usr/local/bin/restart-manager-api` helper is no longer a dependency; operators
must explicitly install the reviewed units and narrowly scoped systemctl sudoers
rules before any merge to `main`.

Both services read `/var/www/wordpress-manager/api/.env`, so the worker receives
the same validated `DATABASE_URL`, `REDIS_URL`, JWT settings,
`CONNECTOR_ENCRYPTION_KEY`, production config guards, and common timeouts as the
API. Worker `WP_COMMAND_*` values retain validated defaults. `PORT` may be in the
shared env but worker code never starts an HTTP listener.

> Repository deployment readiness is DONE and the operator reports the prior
> reliability deployment complete. Real staging smoke remains pending; B1 and
> the coupon fix remain undeployed. The disposable E2E harness is automated
> pre-deployment evidence only.

---

## 7. Remaining Work — Prioritized Backlog

Dependency-ordered. Findings reconciled against **current** code (not blindly copied). Complexity S/M/L/XL.

### Phase A — Finish and ship current reliability work

#### TASK-A1 — Get PR #4 through CI and merge
- **Priority:** P0 · **Area:** release
- **Current behavior:** PR #4 open and green before the deployment-readiness commit; not merged. Reconfirm the rerun after every push.
- **User impact:** reliability work not on `main`.
- **Evidence:** §4 Git table.
- **Files:** none (review/merge).
- **API/Dashboard/Worker/Connector work:** none.
- **Migration/env/deploy:** none.
- **Security/data-integrity:** none.
- **Tests:** ensure `e2e-woocommerce.yml` + build gate green on the PR.
- **E2E changes:** none.
- **Acceptance:** CI green; PR reviewed; merged to `main` (only when the user approves — do not self-merge).
- **Dependencies:** none. · **Complexity:** S.
- **DoD:** `main` contains `245156e`, `f67a411`, `4a7db76`.
- **Non-goals:** do not squash away the dependency ordering; do not deploy.

#### TASK-A2 — Deploy the worker as a separate process
- **Priority:** P0 · **Area:** ops/reliability
- **Current behavior:** ✅ **REPOSITORY READINESS DONE; PRODUCTION DEPLOYMENT OPERATOR-REPORTED COMPLETE** — explicit systemd API/worker units, worker auto-restart/SIGTERM, shared env, migrate-once gate, state checks, tests, install/rollback documentation (§6). This task did not query production independently.
- **User impact:** the tracked worker deploy path supports automatic command recovery; production verification remains bounded by the operator report.
- **Evidence:** `bash scripts/remote-deploy.test.sh`; full automated suite; `docs/DEPLOYMENT_GUIDE.md`.
- **Remaining runtime work:** real staging smoke remains pending; no staging target currently exists.
- **Migration:** `0027` then `0028` before restarts. **Env:** shared API env + `WP_COMMAND_*` defaults. **Security:** queue payload remains `{ commandId }` only.
- **Tests:** repository gate DONE; disposable E2E evidence DONE; real staging smoke remains TASK-A4.
- **Acceptance:** repository portion met and production deployment operator-reported complete. Independent runtime acceptance still requires staging API + worker and automatic recovery proof.
- **Dependencies:** TASK-A1. · **Complexity:** M.
- **DoD:** worker process is part of the tracked deploy path and documented.
- **Non-goals:** do not move webhooks/sync/fulfilment onto the worker here (that's Phase B/G).

#### TASK-A3 — Complete/replace `render.yaml` (or the chosen platform config) with a worker service + full env
- **Priority:** P1 · **Area:** ops
- **Current behavior:** ✅ **PLATFORM DECISION DONE** — real tracked deployment is an SSH/rsync Linux VPS, so repository-owned systemd units are the platform config. The incomplete local `render.yaml` is not authoritative and remains untracked/unmodified.
- **Files:** `deploy/systemd/*.service`, `docs/DEPLOYMENT_GUIDE.md`.
- **Migration/env:** full shared validated env documented; secrets remain server-side.
- **Acceptance:** tracked config declares separate API + worker processes; real staging boot remains PENDING.
- **Dependencies:** TASK-A2. · **Complexity:** S–M.
- **DoD:** a reviewed, complete deployment config exists on `main`.
- **Non-goals:** never commit real secret values.

#### TASK-A4 — Staging automatic-recovery smoke + monitoring
- **Priority:** P1 · **Area:** ops
- **Current behavior:** no monitoring for worker liveness or `failed`/`dead` command counts.
- **Acceptance:** an alert fires when the worker is down or `dead`-command count grows; a staging run reproduces E2E-17 against a real store.
- **Worker work:** expose/scrape queue + command-status metrics.
- **Dependencies:** TASK-A2. · **Complexity:** M.
- **DoD:** dashboards/alerts exist; staging smoke documented.
- **Non-goals:** full observability stack (Phase G).

#### TASK-A5 — (verification) Confirm final verification is complete
- **Priority:** P1 · Latest: migrations through `0028`, RBAC seed, API 462/462 against disposable PostgreSQL/Redis, Dashboard 20/20 plus browser registration/login, WooCommerce E2E 69/69 on the current release-candidate worktree, worker boot+SIGTERM, cleanup clean. Re-run affected checks on the final commit. · **Complexity:** S.

#### TASK-A6 — Recovery-UX parity via a shared hook (non-blocking)
- **Priority:** P2 (product follow-up; **does not block** the branch)
- **Current behavior:** visible "scheduled for automatic retry" UX exists only on `OrderWpNotesCard`; 6 other surfaces dedup silently (§5).
- **User impact:** on those 6, a user who hits a 503 sees a generic error and may (harmlessly, thanks to server dedup) resubmit; they are not told recovery is scheduled.
- **Dashboard work:** extract a shared `useCommandRecovery` hook (parse `recoveryScheduled`/`nextAttemptAt` from the 503, own the reused-key lifecycle, expose a scheduled-retry banner + disabled-resubmit affordance). Adopt on `OrderRefundsCard`, `CouponFormDialog`, `ReviewReplyDialog`, `ProductVariationsSection`, `CatalogPage` (taxonomy), `ProductDetailsPage`. Dialog surfaces need a small UX decision for where the banner lives when the dialog closes.
- **Files:** the 6 components above + a new `apps/dashboard/src/hooks/useCommandRecovery.ts`.
- **Tests:** extend `apps/dashboard/src/**/*.test.tsx` (vitest + happy-dom) per surface.
- **Acceptance:** all 7 surfaces show scheduled-retry state + disable resubmit; data-integrity behavior unchanged.
- **Dependencies:** none. · **Complexity:** M.
- **DoD:** coverage table in §5 is all-✅; docs updated. **Non-goals:** no server changes.

### Phase B — Sync and data integrity

#### TASK-B1 — Oversized-sync fail-closed guard (F-P1-03)
- **P1 · Sync · ✅ DONE (guard only).** Current: after parsing the first connector page, sync rejects `totalPages > SYNC_MAX_PAGES` before that entity's upsert with typed `SYNC_PAGE_LIMIT_EXCEEDED`; the job is `failed`, prior completed-entity counts survive on a full sync, and `lastSyncAt` does not advance. The connect handshake itself does **not** auto-sync; the harness's "initial sync" is the explicit connector request `Saas_Connector_Api_Client::sync` → `POST /wp/sync` → `wpTriggerSyncHandler` → `runFullSync|runEntitySync`. Dashboard `POST /sync/all|products` → `syncAllHandler|syncProductsHandler` reaches the same service. Evidence: API unit/integration tests + E2E-22, 69/69. Migration: none. Remaining limitation: stores above the configured cap are explicitly unsupported; successful large-store sync requires later resumable asynchronous/checkpoint work (B3/G8). Non-goals completed here: no BullMQ sync, checkpoint, stale-job, webhook, deletion, deployment, or production changes.

#### TASK-B2 — Crashed sync jobs stuck forever (F-P1-04)
- **P1 · Sync.** Current: a crash mid-sync leaves a permanent `running`/`sending` zombie; future syncs blocked. Impact: store sync wedged. Approach: extend the **stale-state sweeper pattern** (already built for `wp_commands`) to `sync_jobs`. Files: `sync.service.ts`, sweeper. Acceptance: stale jobs past timeout are failed/resumed; syncs never wedge. Complexity: M. Dependencies: worker deployed (Phase A). DoD: E2E/integration proves recovery.

#### TASK-B3 — Resumable sync / checkpoints (F-P2-07)
- **P2 · Sync.** Current: every sync is a full re-pull; no incremental cursor. Impact: cost + scale. Migration: cursor/high-watermark column. Complexity: L. DoD: incremental sync verified against a live store.

#### TASK-B4 — Deletion propagation (F-P1-05)
- **P1 · Sync.** Current: only coupon deletions propagate WP→SaaS; products/orders/customers/refunds don't. Connector work + SaaS handlers. Complexity: L. DoD: deletes reconcile both directions.

#### TASK-B5 — Lost webhook recovery + retry (F-P1-13)
- **P1 · Sync.** Current: connector webhook failures are only `error_log`'d under `WP_DEBUG`, never recorded SaaS-side; a lost webhook is lost until a full re-sync. Connector + SaaS. Complexity: L. DoD: webhook delivery has retry + SaaS-side visibility.

#### TASK-B6 — Reconciliation depth / self-healing (F-P1-13)
- **P1 · Sync.** Current: reconciliation is count-only, mis-counts archived rows (phantom drift), never heals. Complexity: L. DoD: reconciliation detects and repairs divergence.

#### TASK-B7 — Compare-and-set actually engaged (F-P1-12)
- **P1 · Sync.** Current: the connector enforces CAS (E2E-18) and the SaaS sends mirrored versions for order-status, coupon-update, and customer-update commands. Coverage is incomplete: product publish/update, variations, taxonomies, reviews, and other writers omit `expectedVersion`, so those paths remain last-write-wins against concurrent wp-admin edits. Preserve a single-writer operating rule until every eligible update carries its mirror version. Complexity: M. DoD: all eligible writers surface a connector 409 on conflict.

#### TASK-B8 — Progress + failure visibility
- **P2 · Sync/UX.** Surface sync progress, partial/failed state, and Command-Center `failed`/`dead` counts in the dashboard. Complexity: M.

### Phase C — Product editor MVP (F-P1-11, F-P2-01/02/08/12)

> Inspect `apps/dashboard/src/components/products/ProductForm.tsx` (currently ~7 fields) and the connector `class-saas-connector-products.php` before implementing; add only genuinely-missing fields.

#### TASK-C1 — Core product fields
- **P1 · Products.** Add: **SKU**, product **type**, **categories/tags assignment**, **sale price + schedule**, **stock/backorders**, **tax class/status**, **weight/dimensions**, **shipping class**, **virtual/downloadable** flags. Files: `ProductForm.tsx` + product schemas/services + connector normalize/products. Migration: none expected (WP is source of truth). Complexity: L. DoD: an operator can create/edit a realistic simple product without wp-admin.

#### TASK-C2 — Images / gallery (F-P2-12)
- **P1 · Products.** Current: featured image on publish stored as **meta, not sideloaded**. Sideload to the WP media library; support gallery. Connector work. Complexity: M.

#### TASK-C3 — Variable products / attributes (F-P2-01/08)
- **P2 · Products.** Current: variations **write-blind** (no list/read/edit; parent attributes not declared; line items lack `variation_id`). API + connector + dashboard. Complexity: XL. DoD: create/read/edit variations; storefront renders.

#### TASK-C4 — Trash/restore/duplicate/bulk/import/export (F-P2-02)
- **P2 · Products.** Bulk update is API-only; no bulk delete, no CSV import/export. Add where required by daily ops. Complexity: L.

### Phase D — Shipping, taxes and configuration (F-P1-10, F-P2-03/11, F-P3-04)

#### TASK-D1 — Shipping zones + locations + methods (F-P1-10)
- **P1 · Shipping.** Current: **unusable** — zone locations and method costs can't be set; the enable toggle is a **no-op**. Full CRUD for zones, zone locations, methods, method config/cost, enable/disable, shipping classes. API + connector + dashboard. Complexity: XL. DoD: an operator configures shipping end-to-end from the dashboard.

#### TASK-D2 — Tax rates CRUD (F-P2-03)
- **P2 · Taxes.** Current: postcode/city silently dropped; no geo-scoped rates. Full tax-rate CRUD incl. geo fields. Complexity: L.

#### TASK-D3 — Store config gaps (F-P2-11, F-P3-04)
- **P2/P3 · Store cfg.** Selling/shipping locations, enable-coupons toggle, inventory thresholds; Emails/Accounts/Advanced where in scope. Complexity: M.

### Phase E — Order operations (F-P2-04)

#### TASK-E1 — Manual order creation + editing
- **P2 · Orders.** Current: no manual order creation, no billing/shipping **address editing**, no **line-item CRUD**, quantities, fees/shipping lines, **recalculation**, resend email, download permissions, export/bulk. Add the daily-workflow subset. API + connector + dashboard. Complexity: XL. DoD: an operator handles a phone order + line-item refund from the dashboard.

### Phase F — Multi-store and team management (F-P1-07/08)

#### TASK-F1 — Team invite / roles (F-P1-07)
- **P1 · Team.** Current: RBAC **enforcement** is strong (guards + seed verified) but there is **no invite / accept / remove / role-assignment** UI → single-operator (a second user needs a DB edit). Build invite flow, accept-invitation, remove-member, role assignment, permission-aware UI, owner/last-admin protection. API + dashboard. Complexity: L. DoD: a second teammate is added entirely from the dashboard.

#### TASK-F2 — Multi-store switcher (F-P1-08)
- **P1 · Multi-store.** Current: JWT bound to one store; no switcher/create-store UI despite the multi-tenant pitch. Add store switcher + create-store + store-scoped permissions. API (token/store scoping) + dashboard. Complexity: L. DoD: an operator manages ≥2 stores from one login.

### Phase G — Operational readiness and beta

- **TASK-G1** — Alerts/monitoring + **queue observability** (worker liveness, `failed`/`dead` counts, sweep lag). P1. (Builds on TASK-A4.)
- **TASK-G2** — DB backup/rollback gates + migration-failure handling in the deploy path. P1.
- **TASK-G3** — CI **dependency audit gate** made blocking (today `npm audit` warns for dev tooling). P2.
- **TASK-G4** — Top-level **ErrorBoundary** (F-P1-14): any render error currently white-screens the SPA. `apps/dashboard/src/App.tsx` + new `ErrorBoundary.tsx`. P1, S.
- **TASK-G5** — **CSP / security headers** in production. P2.
- **TASK-G6** — Durable **notifications/email** (F-P1-06/2-10): move email onto a durable queue; add connector-offline/refund notification types. P1, L.
- **TASK-G7** — **AI `/ai` quota/rate limit** (F-P1-15): unbounded per-tenant OpenAI cost. P1, S.
- **TASK-G8** — Move **webhooks / sync / fulfilment / email** onto the worker + schedule the periodic automations (F-P1-17 remainder): today only the WP-command path is worker-backed. P1, L.
- **TASK-G9** — Load/soak tests; staging + real-store pilot process; **wp-admin escape tracking** against `ESCAPE-AUDIT.md` (16 escapes; 5 critical). P1.
- **TASK-G10** — Digital fulfilment reliability: **expired codes still sellable** (F-P1-02), over-assignment race on concurrent same-order webhooks (F-P2-06). P1/P2.
- **TASK-G11** — Coupon-edit data loss (F-P1-01): editing a coupon silently wipes min/max cart-spend. **P1, S — high-value quick win.** `coupons` schema/service + dashboard form.

---

## 8. Critical Path to Internal Beta

```
PR #4 CI green + merge (A1)
   → deploy worker as its own process + apply 0027/0028 (A2, A3)
   → staging automatic-recovery smoke + worker/dead-command monitoring (A4, G1)
   → sync integrity: stale-sync sweeper + CAS engaged + truncation guard (B2, B7, B1)
   → product editor MVP: core fields + categories + images (C1, C2)
   → shipping/tax essentials: zones+locations+methods, tax CRUD (D1, D2)
   → multi-store + team essentials: invite/roles + store switcher (F1, F2)
   → real-store pilot (G9)
```

**Minimum exit criteria per stage:**

| Stage | Exit criteria |
|-------|---------------|
| A1 | reliability commits on `main`, CI green |
| A2/A3 | staging runs API **and** worker; `0027`/`0028` applied; config has both services + all prod env |
| A4/G1 | worker-down + `dead`-count alerts; staging reproduces E2E-17 on a real store |
| B2/B7/B1 | no wedged syncs; concurrent wp-admin edit → 409; no silent truncation |
| C1/C2 | a realistic simple product created/edited from the dashboard, image in WP media |
| D1/D2 | shipping configured + tax rates set from the dashboard |
| F1/F2 | second teammate added + second store managed from the dashboard |
| G9 | one real store runs a day of ops without a critical escape |

> **Not on the critical path:** AI features, WhatsApp, advanced analytics, i18n framework, cosmetic UX. Current evidence does **not** show they block daily store operations. Do not promote them unless a pilot proves otherwise.

---

## 9. Known Risks and Gotchas

Each with the exact file(s) to respect.

| Gotcha | File(s) |
|--------|---------|
| **Never use JS floats for money** — integer cents only | `apps/api/src/lib/money.ts`, `apps/api/src/modules/orders/orders.schemas.ts`, `orders.wp.service.ts`, `apps/dashboard/src/components/orders/OrderRefundsCard.tsx` |
| **BullMQ custom job IDs cannot contain `:`** — per-attempt id uses `-` (`commandId-attempts`) | `apps/api/src/queue/wp-command.queue.ts`, `wp-command.worker.ts` |
| **Queue payload must stay `{ commandId }` only** — no secrets/payloads; tenant from the persisted row | `apps/api/src/queue/wp-command.*.ts`, `wp-commands.executor.ts` |
| **Request fingerprint must stay canonical + scoped** — `fast-json-stable-stringify`, store-scoped, never the key/id/timestamps/secrets | `apps/api/src/lib/request-fingerprint.ts` |
| **Same key + different fingerprint must stay a typed 409** | `apps/api/src/modules/wp-commands/wp-commands.service.ts` (`insertCommand`), `apps/api/src/lib/errors.ts` (`IdempotencyKeyReuseError`) |
| **Automatic retry must NOT retry 409/auth/signature/permission/validation** — only transient statuses | `apps/api/src/modules/wp-commands/wp-commands.retry.ts` |
| **Succeeded/conflict commands must never replay** | `wp-commands.service.ts` (`runWpCommand` enqueue-idempotency guard) |
| **Refunds must preserve the in-flight DB guard + connector atomic claim** | migration `0025_refund_in_flight_guard.sql`, `orders.wp.service.ts`, `class-saas-connector-orders.php` |
| **Operation keys must survive reload but expire** (bounded + TTL) | `apps/dashboard/src/lib/idempotency-store.ts` |
| **Successful E2E or an operator deployment report ≠ an independent production query** | §6 |
| **WordPress Docker networking accommodations are test-only** (SSRF hostname passthrough + a test-only `wp_http_validate_url` allow-filter) — never ship them | `tests/e2e/woocommerce/` |
| **Do not run whole-repo format commands** that rewrite unrelated files (`prettier --write .`); format only touched files | repo-wide |
| **Do not touch the pre-existing untracked file** without explicit user approval | `render.yaml` |
| `storeId` is **never** client-supplied | all `*.service.ts` tenant queries |
| Connector DB access uses `$wpdb->prepare()`; admin actions need capability + nonce | `plugins/wordpress-connector/includes/*.php` |

---

## 10. Verification Commands

Distinguish the working directory. **Do not** assume repo-root works for app commands.

**Prereqs (repo root):** Docker (Postgres + Redis + the E2E stack). No secrets are committed; generate throwaway ones.

```bash
# ── install (repo root; npm workspaces) ──
npm ci

# ── secrets (apps/api) → write to a file OUTSIDE the repo, never commit ──
cd apps/api && npm run secrets:generate   # prints env; redirect to a temp file outside the repo

# ── local Postgres + Redis (repo root) ──
docker compose -f apps/api/docker-compose.yml up -d   # ports 5432/6379 (map alternates if busy)

# ── migrate (apps/api) — from an EMPTY db, applies 0027 then 0028 in order ──
cd apps/api && npm run db:migrate
# ── seed RBAC (apps/api) ──
cd apps/api && npm run db:seed

# ── API checks (apps/api) ──
cd apps/api && npm run typecheck
cd apps/api && npm run lint
cd apps/api && npm run test            # expect 462/462

# ── Dashboard checks (apps/dashboard) ──
cd apps/dashboard && npm run lint
cd apps/dashboard && npm run build
cd apps/dashboard && npm run test      # expect 20/20 (vitest)

# ── Worker boot + graceful shutdown (apps/api; needs DB + Redis + env) ──
cd apps/api && npm run worker          # logs "WP command worker started"; SIGTERM → "Worker shutdown complete", exit 0

# ── PHP lint (repo root) ──
find plugins/wordpress-connector -name '*.php' -print0 | xargs -0 -n1 php -l

# ── WooCommerce E2E (repo root or apps/api) — self-manages its Docker stack ──
bash tests/e2e/woocommerce/run.sh                      # repo root
# or:
cd apps/api && npm run test:e2e:woocommerce            # expect 69/69, HMAC ENFORCED_AND_NEGATIVE_TESTED, cleanup 0/0/0

# ── Git cleanliness (repo root) ──
git diff HEAD --check
git status --short                                     # after intended commits, expect only render.yaml

# ── Docker cleanup verification (repo root) — after E2E ──
docker ps -a --format '{{.Names}}' | grep -E 'wpm-' || echo "zero wpm-* containers"
```

> Requires a running Docker daemon. If it is down, the E2E aborts with `ABORT: docker daemon not running` (this happened once when the host slept mid-run; restart Docker and re-run).

---

## 11. Environment Variable Inventory

Full schema: `apps/api/src/config/env.ts` (Zod; boot fails on missing/invalid). **Never put real values in any tracked file.** Key variables:

| Variable | Process | Req dev | Req prod | Purpose | Secret | Default | Added by |
|----------|---------|:------:|:-------:|---------|:------:|---------|----------|
| `DATABASE_URL` | API+Worker | ✅ | ✅ | Postgres connection | ✅ | — | base |
| `REDIS_URL` | API+Worker | ✅ | ✅ | BullMQ/queue + rate-limit | ✅ | — | base |
| `JWT_ACCESS_SECRET` | API | ✅ | ✅ | access token signing (≥32) | ✅ | — | base |
| `JWT_REFRESH_SECRET` | API | ✅ | ✅ | refresh token signing (≥32) | ✅ | — | base |
| `CONNECTOR_ENCRYPTION_KEY` | API+**Worker** | ✅ | ✅ | encrypt/decrypt connector key (AES-256) — worker needs it to sign | ✅ | — | base |
| `DIGITAL_CODE_ENCRYPTION_KEY` | API | ✅ | ✅ | encrypt digital codes | ✅ | — | base |
| `DIGITAL_CODE_HASH_KEY` | API | ✅ | ✅ | hash digital codes | ✅ | — | base |
| `CUSTOMER_TOKEN_HASH_KEY` | API | ✅ | ✅ | hash customer portal tokens | ✅ | — | base |
| `PASSWORD_RESET_HASH_KEY` | API | optional | **✅ (prod-mandatory)** | fingerprint reset tokens (`env.ts:290` throws in prod if unset) | ✅ | — | password-reset (`e6b4e91`) |
| `PASSWORD_RESET_EMAIL_ENABLED` | API | optional | ✅ | fail-closed reset-email capability; false returns identical typed 503 before account/token/mail work | ❌ | `false` | password-reset email gate |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | API | ✅ | ✅ | reset token TTL | ❌ | — | password-reset |
| `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASSWORD`/`SMTP_FROM`/`SMTP_SECURE` | API | conditional | **required only when reset email is enabled** | email transport; user/password remain paired | `SMTP_PASSWORD` ✅ | — | password-reset/SMTP |
| `PUBLIC_APP_URL` | API | optional | ✅ | links in emails (reset/portal) | ❌ | — | password-reset |
| `CORS_ORIGIN` | API | ✅ | ✅ | allowed dashboard origin | ❌ | — | base |
| `NODE_ENV` / `PORT` / `HOST` / `LOG_LEVEL` | API+Worker | ✅ | ✅ | runtime | ❌ | `development`/`4000`/... | base |
| `WP_COMMAND_QUEUE_CONCURRENCY` | Worker | — | optional | parallel command execution | ❌ | `5` | worker (`f67a411`) |
| `WP_COMMAND_MAX_ATTEMPTS` | Worker | — | optional | attempts before `dead` | ❌ | `10` | worker |
| `WP_COMMAND_RETRY_BASE_MS` | Worker | — | optional | backoff base | ❌ | `5000` | worker |
| `WP_COMMAND_RETRY_MAX_MS` | Worker | — | optional | backoff cap | ❌ | `300000` | worker |
| `WP_COMMAND_RETRY_JITTER_RATIO` | Worker | — | optional | backoff jitter | ❌ | `0.2` | worker |
| `WP_COMMAND_SWEEP_INTERVAL_MS` | Worker | — | optional | sweeper cadence | ❌ | `30000` | worker |
| `WP_COMMAND_STALE_SENDING_MS` | Worker | — | optional | stale in-flight threshold (must be > `WP_HTTP_TIMEOUT_MS`) | ❌ | `120000` | worker |
| `WP_COMMAND_SWEEP_BATCH` | Worker | — | optional | rows per sweep | ❌ | `100` | worker |
| `WP_HTTP_TIMEOUT_MS` | API+Worker | — | optional | connector HTTP timeout | ❌ | `20000` | base |
| `SYNC_PAGE_SIZE` / `SYNC_MAX_PAGES` | API | — | optional | sync paging (≈10k cap) | ❌ | `50`/`200` | base |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | API | optional | optional | AI features | key ✅ | — | base |

Additional rate-limit / digital / customer-link / dashboard-cache variables exist — see `env.ts`. The **worker inherits the API env**; the only worker-specific additions are the `WP_COMMAND_*` group.

---

## 12. Database Migration Inventory

- **Latest:** `0028_wp_command_request_fingerprint` · **Total:** 29 (`0000`–`0028`). Journal: `apps/api/drizzle/meta/_journal.json`.
- **Apply order = numeric order.** Fresh-DB apply through `0028` **verified this session** (columns `next_attempt_at` and `request_fingerprint` present after migrate).

| Migration | Purpose | Introduced by | Required by app version |
|-----------|---------|---------------|-------------------------|
| `0025_refund_in_flight_guard` | Unique in-flight guard blocking a 2nd concurrent refund (money safety) | pre-existing | refund path |
| `0026_magenta_spitfire` | schema adjustment (pre-reliability baseline) | pre-existing | baseline |
| `0027_wp_command_retry_recovery` | `wp_commands.next_attempt_at` + recovery indexes (`recovery`, `stale_sending`) | **`f67a411` (worker)** | worker/executor/sweeper |
| `0028_wp_command_request_fingerprint` | `wp_commands.request_fingerprint` (nullable) | **`4a7db76` (commands)** | fingerprint dedup / 409 |

- **Deployment order:** `0027` **before** `0028` (encoded in commit order and the journal).
- **Rollback/compatibility:** both `0027` and `0028` are **additive** (new column + indexes; new nullable column) — forward-safe; no destructive down-migrations authored. Rolling code back while leaving the columns is safe.
- **Version→migration:** the worker commit (`f67a411`) requires `0027`; the commands commit (`4a7db76`) requires `0028`. The API at `4a7db76` reads both columns.

---

## 13. Recommended First Codex Task

**State [current]:** B1 is committed at `ea80156` on
`codex/b1-sync-page-limit`. Release-candidate verification found and fixed one
dashboard-only coupon-edit release blocker; that fix and `RELEASE-HANDOFF.md`
are pending review/commit. No real staging VPS/store exists. The operator reports
the prior reliability deployment completed; this task made no production change.

⇒ **Recommended next task: review and commit the release-blocker fix and handoff
documents, then run CI on the exact commits.** Do not start another backlog task
or deploy without separate approval.

- **Prerequisite:** review the current diff and preserve `ea80156` unchanged.
- **Procedure:** commit the coupon fix separately from the handoff docs, push,
  require both configured CI workflows, and record the final SHA.
- **Acceptance:** no unreviewed file is committed; API 462/462, Dashboard 20/20,
  WooCommerce E2E 69/69, build/audit/migration gates green for the final commits.
- **Production:** merging to `main` auto-deploys; merge/deploy only after the
  backup and explicit operator approval in `RELEASE-HANDOFF.md`.
- **Non-goals:** no product/sync backlog work, no B1 rewrite, and no production-as-staging shortcut.

> Disposable WooCommerce E2E is pre-deployment evidence, not real staging proof.

---

## 14. Codex Operating Instructions

1. **Read this file first**, then `PROJECT-BRIEF.md` and `AUDIT-FINDINGS.md`.
2. **Verify Git + current code before trusting any status text** (run `git status`, `git log`, read the code). Current code wins over docs (§0).
3. **Work on one task at a time** (start with §13).
4. **Show a concise plan before editing.**
5. **Use minimal diffs**; preserve each module's existing conventions and file layout.
6. **Never weaken** tenancy/auth/HMAC/idempotency/refund/money invariants (§2, §9).
7. **Run the required tests** for the area you touched (§10); do not treat a green unit suite as E2E proof, nor E2E as deployment proof.
8. **Update `CODEX-HANDOFF.md` after every completed task** (status tables, backlog, discrepancies).
9. **Do not silently mark findings DONE** — cite a test/E2E/commit.
10. **Do not modify unrelated files**; never run whole-repo format/codemod commands.
11. **Do not touch the pre-existing untracked `render.yaml`** without explicit user approval.
12. **Do not commit unless requested**; **do not push/merge/deploy** unless explicitly asked.
13. **Stop after the requested task** — do not roll into the next backlog item.

---

## 15. Copy-Paste Codex Starter Prompt

```
You are continuing the WordPress Manager project. Before doing anything:

1. Read CODEX-HANDOFF.md at the repo root in full.
2. Verify current Git state (git status --short, git log --oneline -6, git rev-parse HEAD,
   git rev-parse origin/main) and trust the code over any status prose.
3. Execute ONLY the "Recommended First Codex Task" (§13). Do not start any other backlog task.

Rules:
- Present a concise plan BEFORE editing anything, and wait for my go-ahead.
- Preserve every invariant in §2 and §9 (tenancy, storeId-from-auth-only, Zod boundaries,
  serializers, no secret/fingerprint/key leakage, integer-cents money, queue payload = {commandId},
  HMAC model, connector prepare()/capability+nonce).
- Use minimal diffs; do not modify unrelated files; never run whole-repo format/codemod commands.
- Do NOT modify the pre-existing untracked `render.yaml` without my approval.
- Run the acceptance tests listed for the task (§10). A green unit suite is not E2E proof;
  E2E is not deployment proof.
- After finishing, update CODEX-HANDOFF.md (status + backlog + discrepancies).
- Do NOT commit, push, merge, or deploy unless I explicitly ask.

When done, print: changed files, tests run + results, migration/env/deployment impact,
and any remaining limitation. Then STOP — do not begin the next backlog task.
```

---

*End of CODEX-HANDOFF.md — keep this file current: update it after every completed task.*
