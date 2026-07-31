# RUNTIME VERIFICATION

What was actually executed on this machine, verbatim results, and what could not be run (with the reason and prepared test cases). **No source file was modified.** `git status --short` was captured before and after the runtime pass and was byte-identical (only the four pre-existing untracked files: `apps/dashboard/vercel.json`, `docs/PRODUCT_OVERVIEW.md`, `docs/product-overview.html`, `render.yaml`).

## Environment (assumptions & facts)
- OS: macOS (darwin 25.1). Shell: zsh.
- Toolchain discovered: **node v25.9.0**, **npm 11.12.1**, **php 8.5.4**, **PostgreSQL client/server 16.13** (native, already running on :5432), **Docker 29.2.1 / compose v5.0.2** (daemon did not start during the *initial* pass, but **came up in the correction pass** — Redis was then run as an isolated container, see RV-09), **Redis not installed natively** (`redis-server`/`redis-cli` absent; host :6379 is occupied by the user's own CRM stack, so the audit's Redis container ran on :6380).
- Filesystem-safety protocol (per audit plan): used `npm ci` (never `npm install`); wrote throwaway env to `/tmp/wordpress-manager-audit.env` (never touched any repo `.env`); DB work targeted an isolated throwaway database `wpm_audit` created for the audit — the user's existing databases (`albasit-crm`, `moraqmen`, `albasit_test`, `rassco_test`, `postgres`) were never opened or modified.

## Commands run and results

| # | Command | Result |
|---|---------|--------|
| 1 | `npm ci --prefix apps/api` | **PASS** (exit 0). No `package-lock.json` drift. |
| 2 | `npm ci --prefix apps/dashboard` | **PASS** (exit 0). |
| 3 | `npm --prefix apps/api run typecheck` → `tsc --noEmit` | **PASS** — clean, no type errors. |
| 4 | `npm --prefix apps/api run lint` → `eslint .` | **PASS** — clean. |
| 5 | `npm --prefix apps/dashboard run build` → `tsc -b && vite build` | **PASS** — built in 2.04s. Largest gzipped chunks: `vendor-react` 53.5 KB, `index` 50.6 KB, `vendor-form` 23.5 KB; per-page lazy chunks 1–9 KB gz. Within the app-page JS budget. |
| 6 | `php -l` over `plugins/wordpress-connector/**` (24 files) | **PASS** — 24/24, 0 syntax errors. |
| 7 | `npm run secrets:generate` | **PASS** — produced JWT + AES/HMAC keys (written only to `/tmp` env, never committed). |
| 8 | `npm run db:migrate` on empty `wpm_audit` | **PASS** — "Database migrations complete." **26 migrations applied**, producing **38 tables**. The `CREATE INDEX CONCURRENTLY` / transaction caveat flagged in `docs/TROUBLESHOOTING.md` did **not** break the standard Drizzle migrator on a fresh DB. |
| 9 | `npm run db:seed` | **PASS** — "Seed complete: 55 permissions, 8 system roles." Post-seed DB counts: `roles=8`, `permissions=55`, `role_permissions=168`. Per-role permission counts: owner 55, manager 46, product-manager 16, order-employee 14, customer-support 14, marketer 8, accountant 7, viewer 8. |
| 10 | `cd apps/api && npm test` (`tsx --test "src/**/*.test.ts"`) | **PASS** (exit 0) — **393 tests, 393 pass, 0 fail, 0 skipped, duration 3.31s.** See the correction note below. |
| 11 | `git status --short` (before & after) | **Identical** — no tracked file modified during the pass. |

**Test-suite correction (full transparency).** The test suite was **not** run in the first pass of this audit — an omission the correction pass fixed. The first `npm test` invocation reported **7 failures**; investigation showed the cause was **an audit-side environment mistake, not a product defect**: the throwaway env set `BCRYPT_ROUNDS=4`, but `apps/api/src/config/env.ts` validates `BCRYPT_ROUNDS >= 10`, so the exactly-7 test files that import `config/env.ts` threw "Invalid environment variables" at module load. Re-running with `BCRYPT_ROUNDS=12` yields **393/393 passing, 0 failures**. (Note: `docs/status.md` claims "380/380"; the suite has since grown to **393** — a documentation drift, not a regression.) These are unit/integration tests running against the migrated throwaway DB; per this audit's rules they establish `TEST_ONLY` confidence and are **not** treated as proof of any WooCommerce round-trip.

### Inventory generated from the repository (not assumed)
`ls apps/api/src/modules` → **29 modules**. `ls apps/api/drizzle/*.sql` → **26 migrations** (latest `0025_refund_in_flight_guard.sql`). `find apps/api/src -name '*.routes.ts'` → **28**. `find apps/api/src -name '*.test.ts'` → **64**. `find apps/dashboard/src/pages -name '*.tsx'` → **39** page files. `find plugins/wordpress-connector -name '*.php'` → **24** (21 in `includes/`).

## API boot (initially blocked, executed in the correction pass) + what still cannot run

### RV-09 — API HTTP boot + health endpoints + onboarding smoke test → **EXECUTED (correction pass)** ✅
Originally blocked by Redis being unavailable (the API `process.exit(1)`s in `verifyDependencies()` if Redis is unreachable). In the correction pass the Docker daemon came up, so Redis was provided as an **isolated container** (`redis:7-alpine`, host port **6380** — the user's own CRM stack / `albasit-redis` already held 6379), with PostgreSQL still the native throwaway `wpm_audit` DB. The API booted on port 4025 (`npm run dev`), `verifyDependencies()` passed, and the full onboarding smoke (TC-1) ran green:

| Step | Request | Result |
|------|---------|--------|
| Liveness | `GET /health/live` | **200** (helmet security headers present) |
| Readiness | `GET /health` | **200** — `database: up (6ms)`, `redis: up (2ms)`, `queue: up (2ms)` |
| Register | `POST /api/v1/auth/register` | **201** — `{user, store, accessToken, refreshToken}`; no password-hash/secret leakage; store auto-created |
| Session | `GET /api/v1/auth/me` | **200** — user + store + **55 permissions** (owner — matches the seed) |
| Connector key | `POST /api/v1/stores/current/api-key` | **201** — 64-char plaintext key returned once + `apiKeyPrefix/status/generatedAt` |
| Login | `POST /api/v1/auth/login` | **200** — token pair returned |
| Wrong password | `POST /api/v1/auth/login` (bad pw) | **401** (uniform error) |
| DB side-effects | psql on `wpm_audit` | `users=1, stores=1, store_users=1, user_roles=1, owner_role_assigned=true` — register atomically creates user + store + membership + owner role |

**Result:** the API HTTP boot, both health endpoints, and the SaaS-local onboarding chain (register → login → me → api-key) are now **`RUNTIME_VERIFIED`** — upgrading SA1-01/02/05/11/13 from static to runtime-confirmed. **Scope guard:** this proves the SaaS-side onboarding, RBAC, and key-issuance at runtime; it does **not** touch WooCommerce, so every WP round-trip remains `NEEDS_RUNTIME_VERIFICATION` (RV-10).

### RV-10 — SaaS↔WooCommerce round-trips → **EXECUTED for the core flows (RV-15, 2026-07-28)** ✅
Originally NOT EXECUTABLE (no live store). A disposable, fully isolated local WooCommerce E2E stack was later built — **WordPress 7.0.2 + WooCommerce 10.9.4 + connector plugin 1.0.1 + the SaaS API**, all in Docker on a private network — and **20/20 core connector flows passed**. See [WOOCOMMERCE-E2E-RESULTS.md](WOOCOMMERCE-E2E-RESULTS.md) for the per-flow detail.

**Now runtime-verified (RV-15):** the connect/verify handshake, initial pull sync, product create (SaaS→WP), product/order/coupon updates (WC→SaaS webhooks), order status change + note (SaaS→WP), a record-only refund, disconnect/reconnect, an offline-command 503 + Command-Center manual retry, a compare-and-set 409, echo suppression, and idempotency dedup — all over signed HMAC requests in both directions and verified in both WooCommerce and the SaaS database. **HMAC enforcement itself is established by negative tests, not by the happy path — see RV-16.**

**Still `NEEDS_RUNTIME_VERIFICATION`** (not exercised in this run): live payment-gateway money movement, customer/review writes, shipping/tax/gateway config writes, product variations, media sideload, and WP→SaaS deletion propagation.

**Environment note:** two private-network HTTP accommodations were used — the SaaS SSRF guard passes hostnames (docker service name) as documented, and a **test-only WP mu-plugin** added only the `http_request_host_is_external` filter for the single E2E hostname so `wp_http_validate_url` would resolve the SaaS on a WordPress-approved port (**8080**, not a non-standard port). Neither weakens the connector's HMAC, authentication, or validation; the mu-plugin lives strictly in the harness (`tests/e2e/woocommerce/mu-plugins/`), is scoped to the exact E2E host, is **never packaged or deployed with the connector plugin**, and is not needed in production (public HTTPS:443). No source code was modified for the E2E run.

### RV-16 — Reproducible connector E2E harness + negative-path HMAC verification → **RUNTIME_VERIFIED** ✅

The one-off RV-15 walkthrough is now a **repository-owned, disposable harness** at `tests/e2e/woocommerce/`, run with a single command:

```bash
npm --prefix apps/api run test:e2e:woocommerce   # from repo root
# (from apps/api:  npm run test:e2e:woocommerce   |  direct:  bash tests/e2e/woocommerce/run.sh)
```

It builds the isolated Docker stack (unique project/container/volume/network names, all secrets generated at runtime — **none committed**), refuses to run if any `wpm-woo-e2e-*` container or its ports already exist (never touches existing containers/DBs/volumes/ports), runs every RV-15 flow **plus explicit negative-path HMAC tests in both directions**, writes `report.json`/`report.txt`, and **always tears down via a trap** — verified to leave `containers=0 volumes=0 networks=0`. It is **fail-closed**: any assertion failure yields a non-zero exit. Wired into CI (`.github/workflows/e2e-woocommerce.yml`) on connector/API PRs, nightly, and manual dispatch — **not** the per-commit unit run.

**Latest run: 56/56 PASS · 0 fail · 0 skip · `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`** (42 → 46 when E2E-17 gained automatic worker recovery — RV-17; → 56 when **E2E-21** added the F-P1-19 reload-resubmit scenario — RV-19).

HMAC signature verification is **enforced and negative-tested**, not merely happy-path-observed:

| Direction | Valid | Missing sig | Tampered sig | Stale ts (>300s) | Body modified after signing |
|-----------|-------|-------------|--------------|-------------------|------------------------------|
| **SaaS→WP** (connector rejects) | accepted **201** | **401** | **401** | **401** | **401** |
| **WP→SaaS** (SaaS rejects) | accepted **200** | **401** | **401** | **401** | **401** |

**Replay:** a valid request replayed **within** the 300s window is accepted at the signature layer **by design** — the signature is a bounded-freshness check, **not** single-use replay prevention; duplicate *side-effects* are stopped by the idempotency layer (E2E-20), asserted separately. A successful signed happy-path request alone is **not** treated as proof of enforcement.

### RV-17 — Background worker + automatic SaaS→WP command recovery (F-P1-16) → **RUNTIME_VERIFIED** ✅

A real background worker (`apps/api/src/worker.ts`, run with `npm --prefix apps/api run worker`) now executes and **automatically retries** SaaS→WordPress commands, with a scheduled recovery **sweeper** — so a temporary WordPress/network failure recovers on its own instead of waiting for a manual Command Center retry. Execution keeps the synchronous first attempt (happy-path callers unchanged); a **transient** failure (network/timeout/408/429/502/503/504) schedules an automatic retry with bounded exponential backoff + jitter and a max-attempt ceiling. An **atomic DB claim** guarantees no two workers run the same command; the sweeper (a BullMQ **Job Scheduler**) re-enqueues due retries and stale in-flight commands. HMAC/idempotency/echo/CAS and the refund in-flight guard are preserved via the shared executor. Migration `0027` adds `next_attempt_at` + recovery indexes.

**Static/unit/integration gates:** `npm run typecheck` clean, `eslint` clean on the changed files, **`npm test` → 435/435, 0 fail** (was 414; +21 new tests: retry classifier, atomic claim/concurrency, stale recovery, sweeper, refund guards).

**E2E-17 (live, in the harness with a worker container) — automatic recovery, no duplicate action:**
| Step | Result |
|------|--------|
| Worker container running | **yes** |
| WordPress stopped, operator submits an order-note command | inline attempt fails → **HTTP 503** (unchanged operator experience) |
| Command state right after | **`failed`**, `next_attempt_at` **set** (automatic retry scheduled) |
| WordPress restarted, **no manual retry issued** | worker auto-retries in the background |
| Final command state | **`succeeded`** — recovered automatically |
| Attempts | **increased** (it genuinely retried) |
| WooCommerce note | applied **exactly once** (idempotency held across retries of THIS command — **no duplicate action**) |

**Scope of "no duplicate action":** E2E-17 proves idempotency across retries of a **single** command row. The separate **user re-submit** path (a second command with a fresh key) was finding **F-P1-19** — **now ✅ FIXED (2026-07-29):** every non-idempotent create carries a **client-supplied idempotency key** (body, or `Idempotency-Key` header for the body-less publish), so a re-submit reuses the command row; the refund key is required; and the Command Center DTO surfaces `recoveryScheduled`. Verified by 444/444 API tests + the E2E.

**Money-safety note (F-P1-18) — ✅ FIXED 2026-07-29 (see RV-18):** the closure re-trace found the refund amount **originated** as a JS `number` (pre-existing). It is now an **exact decimal string end-to-end** — new `lib/money.ts` (integer cents), a string boundary in `orders.schemas.ts`, integer-cents comparison in `orders.wp.service.ts` (no `Number`/`toFixed`/`+0.005` epsilon), and dashboard/E2E send strings. Verified: 441/441 API tests (incl. `lib/money.test.ts`) + E2E-15 refund green with `"10.00"`.

**Verification battery re-run on the final cleaned tree (2026-07-29):** fresh migration through **`0028`** ✓ · `npm run typecheck` ✓ · **full `npm run lint` (`eslint .`) ✓, modified no files** · **`npm test` 453/453, 0 fail** (money + request-fingerprint + idempotency-reuse + header + serializer-recovery tests) · **`apps/dashboard` lint + build ✓** · **`apps/dashboard` vitest 9/9** (sessionStorage store reload/TTL/clear/no-leak + a real-DOM recovery-UX test in happy-dom) · worker boots (PostgreSQL + Redis + BullMQ deps verified) ✓ · **SIGTERM → graceful shutdown → exit 0** ✓ · **E2E 56/56 (was 46 — +10 for the E2E-21 reload-resubmit scenario), `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`** ✓ · `git diff --check` clean ✓.

**Deployment status — separated (do not conflate):**
- **Implementation: DONE** — worker runtime + auto-retry + sweeper exist and typecheck/lint/tests pass.
- **Runtime verification: DONE** — RV-17 / E2E-17 prove automatic recovery in the disposable stack.
- **Production deployment: PENDING** — **no tracked deploy config starts the worker.** `.github/workflows/deploy.yml` only builds; `scripts/remote-deploy.sh` runs the migration then an external `restart-manager-api` that starts the API only; `docs/DEPLOYMENT_GUIDE.md` documents `node dist/index.js` alone. **F-P1-16 must NOT be called production-complete until a real deployment runs BOTH the API and a worker process.** (The pre-existing untracked `render.yaml` is deliberately left unmodified.)
- **Production worker command:** build once (`npm --prefix apps/api run build`), then run the worker as its own long-lived process alongside the API: `node dist/worker.js` (or `npm --prefix apps/api run worker:start`).
- **Required shared environment (same values as the API):** `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CONNECTOR_ENCRYPTION_KEY` (needed to decrypt the connector key for signing), and optionally the `WP_COMMAND_*` tunables (all have safe defaults). No exposed port.

**Environment note:** the E2E stack gained a `wpm-woo-e2e-worker` service (same image/source/env as the API, no exposed ports) that waits for the API's migrations then runs `npm run worker`; fast recovery timings are set via `WP_COMMAND_*` env for a deterministic test. Root-cause fixed during verification: BullMQ rejects a `:` in a custom job id — the per-attempt job id now uses `-`. Cleanup verified **containers=0 volumes=0 networks=0**; the user's own containers were never touched.

## RV-13 / RV-14 — F-P0-01 Password reset (implemented + hardened) → **RUNTIME_VERIFIED** ✅

Executed against a full local stack: API + native PostgreSQL + Redis (Docker, :6380) + Vite dashboard + an isolated **Mailpit** SMTP catcher (Docker, SMTP :1025 / API :8025). Throwaway DB `wpm_audit`; all containers isolated and removed after; the user's own containers/databases were untouched. No source changed during verification.

**Static/test gates (RV-14):**
| Check | Result |
|---|---|
| Fresh migration incl. `0026_magenta_spitfire.sql` | ✅ 27 migrations apply on an empty DB |
| API typecheck / lint | ✅ PASS / PASS |
| API tests | ✅ **414/414, 0 fail, 0 skipped** (adds 8 boot-config tests + an atomic-rollback integration test) |
| Dashboard lint / build | ✅ PASS / PASS (2.18s) |

**Boot-config hardening (RV-14):** `collectConfigErrors` is unit-tested — production now **refuses to boot** without `SMTP_HOST`+`SMTP_FROM` (no silent no-delivery fallback) and without `PASSWORD_RESET_HASH_KEY`; `SMTP_USER`/`SMTP_PASSWORD` must be paired; jsonTransport is dev/test-only.

**Transactional integrity (RV-14):** an integration test wraps the real `db.transaction` to force a mid-transaction failure and proves **full rollback** — token stays unused, password unchanged (old password still logs in, new one does not), pre-existing session not revoked. Token claim + password change + session revocation are one atomic transaction.

**Real email delivery via Mailpit (RV-14):** `POST /auth/forgot-password` for an existing user produced **exactly one** email — recipient correct, `From: no-reply@woomanager.test`, subject `إعادة تعيين كلمة المرور`, body containing the reset link on `PUBLIC_APP_URL` (`http://localhost:5173/reset-password?token=…`) with a URL-safe 256-bit token. Resetting with the **emailed** token → 200; old-password login **401**, new-password login **200**; token replay **400**. An **unknown** email → identical **200** response and **zero** emails sent (Mailpit total 0).

**Browser forgot→reset→login flow (RV-13):** in the in-app browser against the dashboard — `/forgot-password` submitted → `POST /auth/forgot-password` **200** + generic success card; opened the emailed reset link → `/reset-password?token=…` rendered the form (token read from query) → submitted a new password → `POST /auth/reset-password` **200** + success card; logged in with the new password → `POST /auth/login` **200** and the authenticated dashboard rendered. **No console errors** across the flow; CORS preflights clean.

**Delivery-reliability classification (explicit):** email is dispatched **fire-and-forget** (best-effort) so response timing never reveals whether an account exists; the rejection is always handled (no unhandled rejection) and logged structurally with a correlation id and no sensitive fields. There is **no retry or durable queue** — that reduces to the missing background worker (F-P1-16). The feature is functionally complete and runtime-verified; **durable delivery is a documented reliability limitation**, not part of this P0.

## Prepared, runnable test cases (execute when Redis + a live WooCommerce store exist)

### TC-1 — Onboarding smoke (needs Redis only) — **✅ EXECUTED in the correction pass, all green (see RV-09)**
Boot: `set -a; source /tmp/…env; set +a; npm --prefix apps/api run dev`. Then:
1. `GET /health/live` → **200** `{status:"ok"}`; `GET /health` → **200** with `db`/`redis`/`queue` all healthy. Forbidden: any dependency error text in the body (see AUDIT-FINDINGS #12).
2. `POST /api/v1/auth/register {email,password,fullName,storeName}` → **201**; body MUST contain `accessToken`, `refreshToken`, `user`, `store`. Assert: exactly one `stores` row + one `store_users` membership + owner `user_roles` row created (a store IS auto-created at register). Forbidden fields: password hash, JWT secrets.
3. `GET /api/v1/auth/me` with the access token → **200** returning `user`, `store`, `permissions` (55 for owner). Reload/refresh: a 401 then `POST /auth/refresh` with the refresh token → new token pair; the old refresh jti must be revoked (reuse → all sessions killed).
4. `POST /api/v1/stores/current/api-key` → **200/201** returning the plaintext key **once**; DB stores only a hash + `api_key_id`; connection status → `pending`.
5. Empty-state reads: `GET /products|orders|customers` → **200** with empty arrays and correct pagination envelope.
Acceptance = every status code, every required/forbidden field, and every DB side-effect above holds. "Returned JSON and didn't crash" is NOT a pass.

### TC-2..TC-N — Live-WooCommerce round-trips (need Redis + a store with the connector installed)
Trace targets are enumerated per domain in SYNC-AUDIT.md and USER-JOURNEYS.md. Highest-priority live checks: product publish → appears in Woo (TC for SA2-24); partial + gateway refund idempotent-on-retry, no double charge (SA3-26/30/31, SA6-03); compare-and-set 409 on a concurrent wp-admin edit (SA6-04); large-catalog sync past 10k rows (SA6-12); wp-admin delete propagation (SA6-13); digital auto-assign/deliver on a paid-order webhook and expired-code exclusion (SA5-10/32).

## Bottom line
The SaaS-local layer is **green**: install, typecheck, lint, dashboard build, PHP syntax, a clean 26-migration schema, a correct RBAC seed, the **full unit/integration test suite (393/393, and 414/414 with the F-P0-01 additions)**, and the **API HTTP boot + health + onboarding chain** (register→login→me→api-key with verified DB side-effects). And, in the E2E pass (RV-15), a disposable local WordPress 7.0.2 + WooCommerce 10.9.4 + connector 1.0.1 stack proved **20/20 core SaaS↔WooCommerce round-trips** — connect, sync, product/order/coupon round-trips, record-only refund, echo suppression, compare-and-set 409, idempotency, and offline-command failure + manual retry (see [WOOCOMMERCE-E2E-RESULTS.md](WOOCOMMERCE-E2E-RESULTS.md)). What **remains unproven** is now narrower: **live payment-gateway money movement**, customer/review writes, shipping/tax/gateway config writes, variations, media sideload, deletion propagation, and large-catalog scale. No functional claim in this audit rests on unit tests passing alone.
