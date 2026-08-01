# EVIDENCE LEDGER — WordPress-Manager Product Audit

**Purpose.** Single source of truth for every status claim in this audit. No other document may assert an Implementation Status or Verification Level without a corresponding `EV`/`RV`/`SA` row here. Rows were produced by seven parallel domain-trace passes (SA1–SA7) plus a runtime pass (RV). Where two passes disagreed, the row here is the reconciled entry.

**Audit date:** 2026-07-28 · **Repo HEAD:** `ab2f729` · **Method:** static full-stack trace (no live WordPress/WooCommerce available) + local runtime boot pass.

## Legend
- **Implementation Status:** `COMPLETE` · `PARTIAL` · `BACKEND_ONLY` (API/plugin present, no usable dashboard flow) · `UI_ONLY` (screen present, backend absent/no-op) · `BROKEN` (present but defective) · `PLACEHOLDER` · `MISSING` · `UNKNOWN`.
- **Verification Level:** `RUNTIME_VERIFIED` (executed here) · `STATIC_TRACED` (proven from source) · `TEST_ONLY` (a unit test covers it, not executed E2E) · `NEEDS_RUNTIME_VERIFICATION` (`NRV` — crosses the SaaS↔WordPress boundary and was NOT exercised against a live WooCommerce; correctness cannot be asserted regardless of code completeness).
- **Scope Class:** `PROMISED_CORE` · `REQUIRED_FOR_DAILY_OPERATIONS` (`REQ_DAILY`) · `OPTIONAL_EXTENSION` (`OPT`) · `EXPLICITLY_OUT_OF_SCOPE` (`OOS`) · `UNDEFINED_SCOPE` (`UNDEF`).
- **Confidence:** `Confirmed` · `Highly likely` (`HL`) · `NRV`.

> **Governing rule applied throughout:** every capability that writes to or reads from WooCommerce and was not run against a live store is `NEEDS_RUNTIME_VERIFICATION`, even when the code is `COMPLETE`. In this environment **zero** SaaS↔WP round-trips were runtime-verified.

---

## RV — Runtime pass (executed on this machine)

Environment: macOS (darwin 25.1), node v25.9.0, npm 11.12.1, php 8.5.4, native PostgreSQL 16.13. Redis unavailable (no `redis-server`; Docker daemon did not start). DB steps ran against an isolated throwaway database `wpm_audit`; the user's existing databases were never touched. `git status --short` identical before and after → no tracked file modified.

| EV | Claim | Command / Location | Impl | Verification | Result |
|----|-------|--------------------|------|--------------|--------|
| RV-01 | API deps install | `npm ci --prefix apps/api` | — | RUNTIME_VERIFIED | PASS (exit 0, no lockfile drift) |
| RV-02 | Dashboard deps install | `npm ci --prefix apps/dashboard` | — | RUNTIME_VERIFIED | PASS (exit 0) |
| RV-03 | API typecheck | `npm run typecheck` (`tsc --noEmit`) | COMPLETE | RUNTIME_VERIFIED | PASS (clean) |
| RV-04 | API lint | `npm run lint` (`eslint .`) | COMPLETE | RUNTIME_VERIFIED | PASS (clean) |
| RV-05 | Dashboard production build | `npm run build` (`tsc -b && vite build`) | COMPLETE | RUNTIME_VERIFIED | PASS (2.04s; largest gz chunks 53.5/50.6/23.5 KB) |
| RV-06 | Connector PHP syntax | `php -l` over 24 files | COMPLETE | RUNTIME_VERIFIED | PASS (24/24, 0 errors) |
| RV-07 | Migrations on empty DB | `npm run db:migrate` on empty `wpm_audit` | COMPLETE | RUNTIME_VERIFIED | PASS — 26 migrations applied → 38 tables (no CONCURRENTLY/txn failure) |
| RV-08 | RBAC seed | `npm run db:seed` | COMPLETE | RUNTIME_VERIFIED | PASS — 8 roles, 55 permissions, 168 role_permission grants (owner=55…viewer=8) |
| RV-12 | Unit/integration test suite | `cd apps/api && npm test` (`tsx --test "src/**/*.test.ts"`) | COMPLETE | RUNTIME_VERIFIED | PASS — **393/393, 0 fail, 3.31s** (an initial 7 "failures" were an audit-side `BCRYPT_ROUNDS=4` env error, not a defect). `TEST_ONLY` confidence — not proof of any WooCommerce round-trip. |
| RV-13 | Password reset (F-P0-01) — forgot→reset→login end-to-end | migration `0026` + `npm test` + HTTP smoke + **browser flow** (Redis:6380, native PG) | COMPLETE | RUNTIME_VERIFIED | **PASS** — migration clean; HTTP smoke: forgot-password 200 **byte-identical** known/unknown, reset 200, old-login **401**, new-login **200**, replay/invalid/short-pw **400**, pre-reset session revoked. **Browser** forgot→reset→login through the dashboard UI: all POSTs 200, success cards, dashboard renders, **no console errors**. |
| RV-14 | Password reset (F-P0-01) — hardening (prod-SMTP guard, atomicity, real email, correlation-log) | `npm test` (414/414) + boot-config tests + atomic-rollback test + **Mailpit** real delivery | COMPLETE | RUNTIME_VERIFIED | **PASS** — **414/414 tests, 0 fail** (+8 boot-config, +1 atomic-rollback integration). Prod boot now **fails without SMTP**/reset-key (no silent fallback); reset is **one atomic transaction** (rollback proven). **Mailpit**: exactly 1 real email (correct recipient/From/Arabic subject/`PUBLIC_APP_URL` reset link/256-bit token), reset via emailed token works, unknown email → 0 emails. Delivery is best-effort fire-and-forget (reliability limitation → F-P1-16). SaaS-side only. |
| RV-09 | API HTTP boot + health + onboarding smoke (register/login/me/api-key) | `npm run dev` + curl (Redis via Docker on :6380, native PG) | COMPLETE | RUNTIME_VERIFIED | **PASS (correction pass)** — `/health` 200 (db/redis/queue all up); register→201 `{user,store,tokens}`, me→200 (55 owner perms), api-key→201 (64-char plaintext once), login→200, bad-pw→401; DB side-effects users/stores/store_users/user_roles=1 + owner assigned. Upgrades SA1-01/02/05/11/13. **SaaS-local only — no WooCommerce round-trip (still RV-10).** |
| RV-10 | Any SaaS↔WooCommerce round-trip | — | varies | RUNTIME_VERIFIED (core flows) | **SUPERSEDED by RV-15 (2026-07-28).** A disposable local WordPress 7.0.2 + WooCommerce 10.9.4 + connector 1.0.1 stack was stood up and **20/20 core flows passed** (see WOOCOMMERCE-E2E-RESULTS.md). The NRV rows the E2E exercised — connect/verify, pull sync, product/order/coupon round-trips, record-only refund, echo suppression, compare-and-set 409, idempotency, offline-command 503 + manual retry — are now RUNTIME_VERIFIED. Rows NOT exercised (live-gateway money movement, customer/review writes, shipping/tax/gateway config writes, variations, media, deletion propagation) remain NRV. |
| RV-15 | WooCommerce connector live E2E — 20 core flows | disposable `wpm-e2e` Docker stack (WP 7.0.2, WC 10.9.4, connector 1.0.1, SaaS@HEAD; native source unchanged) | COMPLETE | RUNTIME_VERIFIED | **PASS 20/20, 0 fail, 0 blocked** — connect handshake, verify, initial sync (completed 2/2), product create SaaS→WP (wpProductId 11, exact data), product update WC→SaaS, order create WC→SaaS, order status→completed + note SaaS→WP, coupon both directions, safe record-only refund (WC total_refunded=10, no gateway), disconnect/reconnect, offline-command **503 SERVICE_UNAVAILABLE** + Command-Center **manual retry→succeeded**, compare-and-set **409**, echo suppression (echo events ignored), idempotency dedup (1 note per 2 identical requests). Two documented private-network HTTP accommodations (SSRF hostname passthrough; a test-only WP `wp_http_validate_url` allow-filter) — no protocol/HMAC/auth weakening. |
| RV-16 | Reproducible connector E2E harness + **negative-path HMAC** verification | repo-owned harness `tests/e2e/woocommerce/` → `npm --prefix apps/api run test:e2e:woocommerce` (isolated Docker: WP 7.0.2, WC 10.9.4, connector 1.0.1; runtime-generated secrets, none committed; trap cleanup) | COMPLETE | RUNTIME_VERIFIED | **PASS 42/42, 0 fail, 0 skip; `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`.** Codifies every RV-15 flow **plus** explicit HMAC negative tests both directions: **SaaS→WP** connector — valid **201**; missing / tampered / stale(>300s) / body-modified-after-signing all **401**. **WP→SaaS** SaaS — valid **200**; missing / tampered / stale / modified-body all **401**. Replay within the 300s window accepted **by design** (bounded-freshness, not single-use; duplicate side-effects blocked by idempotency, E2E-20). Fail-closed (non-zero exit on any failure); trap teardown verified **containers=0 volumes=0 networks=0**. mu-plugin scoped to the exact E2E host on WP-approved port 8080, never packaged with the connector. CI: `.github/workflows/e2e-woocommerce.yml` (connector/API PRs, nightly, manual). A happy-path signed request alone is **not** treated as proof of enforcement. |
| RV-17 | **Background worker + automatic command recovery** (F-P1-16; F-P1-17 sweeper) | `apps/api/src/worker.ts` (`npm run worker`) + `wp-commands.executor.ts` + migration `0027`; unit/integration tests + E2E-17 (worker container in the harness) | COMPLETE (WP-command path) | RUNTIME_VERIFIED | **PASS.** New worker executes/auto-retries SaaS→WP commands and runs a sweeper. **Unit/integration: 435/435 API tests, 0 fail** — retry classifier (transient vs permanent HTTP statuses, max-attempt ceiling, bounded backoff w/ jitter), queue payload = `{commandId}` only (no secrets), **atomic claim** (two concurrent claims → exactly one wins), **stale in-flight recovery** (fresh in-flight protected), succeeded/conflict/dead never re-claimed, sweeper selects due retries + stale only, and refund guards (in-flight unique index blocks a 2nd concurrent refund; same idempotency key never creates a 2nd refund command; the stored payload amount is a decimal **string** and the worker retry path re-sends it verbatim with **no arithmetic**). **⚠ Correction (2026-07-29):** the earlier "no JS float" wording was an over-claim — the refund amount **originates** as a JS `number` at the Zod boundary and is processed with `Number()`/`toFixed`/float comparison in `orders.wp.service.ts` (**pre-existing violation, finding F-P1-18**). The worker/retry path was always float-free; the boundary is **now FIXED — see RV-18**. **E2E-17 (46/46 harness, `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`):** WordPress stopped → command `failed` + retry scheduled (operator still sees 503) → WordPress restarted → **worker auto-recovers to `succeeded` with NO manual retry**, attempts increased, WooCommerce note applied **exactly once** (no duplicate action). Root-cause fix during verification: BullMQ forbids `:` in a custom job id (jobId now `commandId-attempts`). HMAC/idempotency/echo/CAS/refund-guard all preserved; no cross-tenant execution (tenant derived from the persisted row, not the queue payload). |
| RV-18 | **Refund money-safety: exact decimal-string amount, float-free** (F-P1-18) | new `lib/money.ts` (integer-cents) + `orders.schemas.ts` (string boundary) + `orders.wp.service.ts` (cents comparison) + dashboard + E2E | COMPLETE | RUNTIME_VERIFIED | **PASS.** The refund amount is now an exact decimal **string** end-to-end with **no `Number`/`parseFloat`/`toFixed`/float arithmetic and no `+0.005` epsilon** — parsed/compared/formatted via integer cents (exact for all supported amounts). Boundary rejects JS numbers, `0`, negatives, >2 dp, malformed. **441/441 API tests** (incl. `lib/money.test.ts`, which parses the `0.1 + 0.2` trap exactly in cents, and the rewritten refund schema tests) and **E2E-15 refund green** with `"10.00"`. Corrects the RV-17 over-claim; refund money-safety is now proven at the boundary. Double-refund guards (idempotency key, atomic claim, in-flight index) unchanged. |
| RV-19 | **Duplicate user-retry eliminated: request-fingerprint dedup + reload-persistent keys + recovery UX** (F-P1-19) | server: `lib/request-fingerprint.ts` (fast-json-stable-stringify), migration `0028`, `IDEMPOTENCY_KEY_REUSE` 409; dashboard: `lib/idempotency-store.ts` (sessionStorage) + `Idempotency-Key` header; UX: `OrderWpNotesCard.tsx`; tests + E2E-21 | COMPLETE | RUNTIME_VERIFIED | **PASS.** **(A)** Every command stores a SHA-256 **request fingerprint** over store-scope + command type + target + route + expected-version + canonical payload (never the key/id/timestamps/secrets; redacted in logs, omitted from the serializer). Same key + same fp → existing command; same key + **different** fp → typed **409**; new key + identical payload → a new action; `storeId` is always the auth scope. **(B)** A bounded, TTL'd **sessionStorage** key store makes client keys **survive reload/remount/retry**, scoped by store+operation+target (or a persisted draft id); wired into all 7 create surfaces; refund key now **required**. **(C) — recovery UX PARTIAL (1/7).** Only the **order-note composer** (`OrderWpNotesCard`) renders the real **"retry scheduled"** state (503 body `recoveryScheduled`+`nextAttemptAt`), disables resubmit, and offers an explicit warned "new action" — browser-tested in a real DOM. The other six surfaces (refund, coupon, review reply, variation, taxonomy, product publish) are **duplicate-proof but silent** (reused key + server dedup/409, no visible scheduled-retry state). A shared `useCommandRecovery` hook to cover them is documented follow-up. **Net status: data-integrity protection DONE (all 7); recovery UX PARTIAL (1/7). Verified: 453/453 API tests, 9/9 dashboard tests, the DOM recovery test (order-note surface), and E2E-21** — stop WP → create with key K → recovery scheduled → **reload → re-submit K → exactly ONE command + ONE WooCommerce action** → changed payload on K → **409** → new key → **a second action** (E2E grew 46→56). No fingerprint/key leakage into serializers, logs, Redis jobs, or API responses. |
| RV-11 | Repository inventory (counts generated at audit time) | `ls`/`find` | — | RUNTIME_VERIFIED | 29 API modules · 26 migrations (…`0025`) · 28 `*.routes.ts` · 64 `*.test.ts` · 39 dashboard page files · 24 PHP files (21 in `includes/`) |

---

## SA1 — Auth / Onboarding / Connection  (agent: SA1)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA1-01 | Register (atomic account+store+owner+tokens) | auth/auth.service.ts:74-113 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA1-02 | Login (scope to first store) | auth.service.ts:115-141,58-68 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA1-03 | Logout | auth.service.ts:171-182 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-04 | Refresh + rotation + reuse-detect | token.service.ts:49-102; lib/http.ts:122-161 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-05 | /auth/me hydrate | auth.service.ts:184-205; AuthProvider.tsx:52-80 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA1-06 | Forgot password | ForgotPasswordPage.tsx + auth `POST /forgot-password` | COMPLETE | RUNTIME_VERIFIED | PROMISED_CORE | Confirmed | ✅ Implemented (F-P0-01, RV-13): real endpoint, enumeration-safe generic response, rate-limited. |
| SA1-07 | Reset password | ResetPasswordPage.tsx (reads `?token=`) + `POST /reset-password` | COMPLETE | RUNTIME_VERIFIED | PROMISED_CORE | Confirmed | ✅ Implemented (F-P0-01, RV-13): 256-bit single-use token, revokes sessions. |
| SA1-08 | Email verification | db/schema/users.ts:11-30 | MISSING | STATIC_TRACED | UNDEF | Confirmed |
| SA1-09 | Tenant(store) creation | stores.service.ts:43-82 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA1-11 | RBAC seed prerequisite | db/seed.ts:14-99 | COMPLETE | RUNTIME_VERIFIED (RV-08) | PROMISED_CORE | Confirmed |
| SA1-12 | Add additional store | stores.controller.ts:11-20 | BACKEND_ONLY | STATIC_TRACED | OPT | Confirmed |
| SA1-13 | Generate connector key | connections.service.ts:63-94 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA1-14 | Rotate key | connections.service.ts:74-93; ApiKeyCard.tsx | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-15 | Disconnect (dashboard) | connections.service.ts:208-238 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-16 | Connect WordPress handshake | connections.controller.ts:118-147 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA1-17 | Verify connection / health | connections.controller.ts:153-170 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA1-18 | Connection status + live health refresh | connections.service.ts:164-192 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA1-21 | Auto initial sync on connect | connections.controller.ts:118-147 | MISSING | STATIC_TRACED | UNDEF | Confirmed |
| SA1-22 | Manual sync trigger | sync.service.ts:211-277 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA1-23 | Multi-store switching | auth.service.ts:58-68; AuthProvider.tsx | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA1-24 | Invalid URL guard (+SSRF) | wp-client.ts:95-120 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-25 | Offline WordPress handling | wp-client.ts:201-214 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA1-27 | Invalid connector key | middleware/authenticate-connector.ts:43-83 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA1-29 | WooCommerce-inactive handling | connector signature.php:38-45 | PARTIAL | NRV | REQ_DAILY | NRV |

## SA2 — Products & Catalog  (agent: SA2)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA2-01 | Simple product publish | products.serializer.ts:50-78 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-02 | Variable product | connector catalog.php:40-52,123-153 | PARTIAL | NRV | PROMISED_CORE | NRV |
| SA2-03 | Grouped product | — | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA2-04 | External/affiliate product | — | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA2-05 | Virtual/downloadable type | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-09 | Status/visibility (featured missing) | products.serializer.ts:39-43,73 | PARTIAL | NRV | PROMISED_CORE | NRV |
| SA2-10 | SKU | db/schema/products.ts:24-73 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-11 | Regular price | products.serializer.ts:69 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-12 | Sale price + schedule | products.schemas.ts:14-22 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-13 | Tax status/class | products.schemas.ts:14-22 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-14 | Manage stock/qty | products.serializer.ts:74-75 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-15 | Backorders/low-stock/sold-individually | products.schemas.ts:14-22 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-16 | Weight/dimensions/shipping class | products.schemas.ts:14-22 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-17 | Category/tag assignment on product | products.serializer.ts:50-78; connector products.php:125-168 | MISSING | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA2-18 | Attributes (parent decl missing) | connector catalog.php:319-347,146-152 | PARTIAL | NRV | PROMISED_CORE | NRV |
| SA2-19 | Featured image on publish (meta only) | connector products.php:159-167 | PARTIAL | NRV | PROMISED_CORE | NRV |
| SA2-20 | Gallery (write-only, no read) | sync/products.sync.ts:67-83 | PARTIAL | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-23 | Create (local mirror only) | products.service.ts:78-100 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA2-24 | Publish to WooCommerce | products.service.ts:184-233 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-25 | Update (local + on publish) | products.service.ts:103-133,206-214 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-26 | Delete/trash/archive | products.service.ts:139-153; product-write.service.ts:271-296 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-27 | Taxonomy CRUD (terms, not linkable) | catalog.service.ts:169-264 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-28 | Variation create/delete (no list/read) | product-write.service.ts:82-146 | PARTIAL | NRV | PROMISED_CORE | NRV |
| SA2-29 | Variation update (never called) | catalog-api.ts:200-209 | BACKEND_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-30 | Media sideload (URL only) | product-write.service.ts:155-200 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-31 | Bulk update (no UI) | product-write.service.ts:219-259; catalog-api.ts:181-188 | BACKEND_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-32 | Bulk delete | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-33 | Duplicate product | — | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA2-34 | Search/filter/pagination | products.service.ts:29-62 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA2-35 | Import/export | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA2-36 | WP→SaaS pull sync | sync/products.sync.ts:47-88 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-37 | WP→SaaS product webhook | webhooks.service.ts:229-239 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA2-38 | /wp/products/sync orphan endpoint | products.controller.ts:149-158 | PLACEHOLDER | STATIC_TRACED | UNDEF | Confirmed |
| SA2-39 | Scheduled publishing | — | MISSING | STATIC_TRACED | OPT | Confirmed |

## SA3 — Orders / Refunds / Customers / Coupons / Reviews  (agent: SA3)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA3-01 | Orders list | orders.service.ts:53-107 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-02 | Order details + items | orders.service.ts:116-136 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-03 | Order search | orders.service.ts:62-71 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-04 | Status/date filter | orders.service.ts:59-77 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-06 | Pagination | orders.service.ts:80-93 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-07 | Status change → WP | orders.wp.service.ts:138-192 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-08 | Bulk status update | OrdersListPage.tsx:197-207 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-09 | Order billing/shipping addr view+edit | db/schema/orders.ts:62-146 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-11 | Line-item edit | wp-commands.routes-map.ts:100-117 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-13 | Totals/currency/payment view | orders.serializer.ts:90-112 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-15 | Transaction id | orders.serializer.ts:36-53 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-16 | WP order notes list (live GET) | orders.wp.service.ts:195-229 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA3-17 | Add WP note | orders.wp.service.ts:232-254 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA3-18 | Internal dashboard notes | orders.service.ts:143-169 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-20 | Manual order creation | orders.routes.ts:27-104 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-21 | Full refund → WP | orders.wp.service.ts:270-413 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-22 | Partial refund by amount | orders.wp.service.ts:278-284 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-23 | Line-item-specific refund | connector orders.php:326-334 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-25 | Restock refunded (whole-order only) | OrderRefundsCard.tsx:292-298 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA3-26 | Gateway money movement | orders.wp.controller.ts:104-113; connector:504-527 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-29 | Double-refund DB guard | db/schema/wp-commands.ts:112-116 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-30 | Refund idempotency (retry) | orders.wp.service.ts:316-338; idempotency.php:204-247 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-31 | Gateway-fail rollback | connector orders.php:349-362,450-468 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-32 | Conflict from wp-admin (status) | orders.wp.service.ts:160; versioning.php:85-88 | COMPLETE | NRV | REQ_DAILY | NRV |
| SA3-33 | Write while disconnected → 503 | wp-commands.service.ts:85-95 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-34 | wp-admin refund mirroring | orders.sync.ts:141-186 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-40 | Customers list/search | customers.service.ts:48-84 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-41 | Customer profile + metrics | customers.service.ts:104-146 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-42 | Customer addresses view | CustomerDetailsPage.tsx:70-103 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-43 | Customer addr/name/phone edit → WP | customers.wp.service.ts:64-113 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-45 | Customer create | customers.routes.ts:19-56 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-46 | Customer delete | customers.routes.ts:19-56 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-47 | Pw/role/username/login-email change | connector people.php:4-13 | MISSING | STATIC_TRACED | OOS | Confirmed |
| SA3-48 | Guest customers blocked from WP edit | customers.wp.service.ts:26-31 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-50 | Customer import/export | customers.routes.ts:19-56 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-51 | Customer sync both directions | webhooks.service.ts:273-279 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-60 | Coupon create (full model) | coupons.service.ts:219-238 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-61 | Coupon edit wipes min/max spend | components/coupons/CouponFormDialog.tsx:121-122,170-171 | BROKEN | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-62 | Coupon delete | coupons.service.ts:273-294 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-63 | Discount types | coupons.schemas.ts:24 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA3-64 | Free-ship/expiry/usage/individual/exclude-sale | CouponFormDialog:269-353 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-66 | Product/category/email restrictions (no UI) | coupons.schemas.ts:36-40; dialog:159-160 | BACKEND_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA3-67 | Usage count (read-only) | coupons-api.ts:39 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-68 | Coupon search/pagination | coupons.service.ts:26-54 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-69 | Coupon bulk ops | coupons.routes.ts:20-62 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-70 | Coupon sync both directions | webhooks.service.ts:285-320 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-80 | Reviews list | reviews.service.ts:24-55 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-81 | Review status filter | reviews.service.ts:29 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA3-82 | Approve/spam/trash → WP | reviews.service.ts:87-111 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-83 | Reply as store → WP | reviews.service.ts:113-136 | COMPLETE | NRV | PROMISED_CORE | NRV |
| SA3-84 | Edit review content | reviews.routes.ts:18-44 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-85 | Delete review (hard) | reviews.routes.ts:18-44 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-87 | Verified-owner flag | connector people.php:335-350 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA3-89 | Review sync from WP | webhooks.service.ts:326-359 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |

## SA4 — Store Configuration  (agent: SA4)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA4-01 | /store-config write path inline via outbox | wp-commands.service.ts:339-352 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA4-03 | GET read-backs cache-busted | wp-client.ts:142-187 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-04 | General: store address | store-config.schemas.ts:17-28; config.php:28-39 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-05 | General: currency/position/separators | schemas.ts:23-27; config.php:154-167 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-06 | Selling locations | not in allowlist | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-07 | Shipping locations | not in allowlist | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-09 | Enable-coupons toggle | not in allowlist | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-10 | Inventory: manage_stock/low-stock/hide-OOS | schemas.ts:29-36; config.php:40-47 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-11 | Hold-stock minutes | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-12 | Out-of-stock threshold | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-15 | Products display: reviews toggle, units | schemas.ts:29-36 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-18 | Tax settings (calc/incl-excl/display) | schemas.ts:37-43; config.php:48-54 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-19 | Shipping tax class/rounding/suffix | — | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-20 | Additional tax classes (locked to 3) | config.php:377; schemas.ts:106 | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA4-21 | Tax rate CRUD | controller:112-135; config.php:406-466 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-22 | Tax rate postcode/city silently dropped | schemas.ts:99-100; config.php:454-466; TaxesTab.tsx:275-295 | BROKEN | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-24 | Shipping zone CRUD | controller:68-91; config.php:232-289 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-25 | Zone locations not editable from UI | ShippingTab.tsx:355-361 vs config.php:297-307 | BACKEND_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-26 | Add shipping method | controller:93-100; config.php:315-350 | PARTIAL | NRV | PROMISED_CORE | HL |
| SA4-27 | Method cost/formula not settable from UI | ShippingTab.tsx:466-484 vs config.php:332-343 | BACKEND_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-28 | Method enabled toggle no-op at connector | config.php:315-350; ShippingTab.tsx:471-475 | UI_ONLY | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-29 | Delete shipping method | controller:102-108; config.php:358-367 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-30 | Shipping classes CRUD | — | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA4-31 | Gateway list (safe fields) | config.php:476-496; service.ts:129-137 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-32 | Gateway enable/disable + title/desc | controller:139-159; config.php:505-547 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA4-33 | Gateway secret handling (excluded by design) | service.ts:244-260; config.php:8-12 | COMPLETE(excluded) | TEST_ONLY | OOS | Confirmed |
| SA4-34 | Gateway ordering/testmode/per-gateway config | not writable | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA4-35 | Emails (all) | none | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA4-36 | Accounts & Privacy (all) | none | MISSING | STATIC_TRACED | OPT | Confirmed |
| SA4-37 | Advanced (pages/REST/webhooks/HPOS) | none | MISSING | STATIC_TRACED | OOS | Confirmed |
| SA4-38 | SaaS-local `settings` module (Postgres prefs) | settings/settings.service.ts:73-106 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |

## SA5 — Digital Fulfillment & Customer Portal  (agent: SA5)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA5-01 | Per-product digital config | schema/digital-product-settings.ts:76-156 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-02 | AES-256-GCM + keyed HMAC dedupe | lib/digital-code-crypto.ts:119-194 | COMPLETE | TEST_ONLY | PROMISED_CORE | Confirmed |
| SA5-03 | Code lifecycle states (reserved unused) | schema/digital-codes.ts:25-35 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-04 | Bulk/manual import + dedupe | digital-inventory.import.ts:37-227 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-05 | Duplicate-import DB guard | schema/digital-codes.ts:125-128 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-06 | Assignment engine FOR UPDATE SKIP LOCKED | digital-delivery.engine.ts:158-408 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-07 | Double-sell guard (active-assignment unique) | schema/code-assignments.ts:120-122 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-08 | Over-assignment race (concurrent same order) | digital-delivery.engine.ts:247-266 | PARTIAL | NRV | PROMISED_CORE | HL |
| SA5-10 | Auto-assign on paid order (webhook) | webhooks.service.ts:244-268 | BACKEND_ONLY | NRV | PROMISED_CORE | NRV |
| SA5-12 | Cancelled/refunded → release codes | manual.service.ts:735-798 | BACKEND_ONLY | NRV | PROMISED_CORE | NRV |
| SA5-13 | Release rule (delivered never restocked) | transitions.ts:111-145 | COMPLETE | TEST_ONLY | PROMISED_CORE | Confirmed |
| SA5-14 | Delivery engine (masked, idempotent) | delivery.service.ts:225-447 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-15 | Channels: dashboard/woo-note REAL; email/whatsapp PLACEHOLDER | delivery.channels.ts:46-120 | PARTIAL | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-16 | No email infrastructure anywhere | apps/api/src (repo-wide) | MISSING | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-17 | Auto-deliver forces channel=dashboard | delivery.service.ts:469-521 | COMPLETE(dashboard) | NRV | PROMISED_CORE | Confirmed |
| SA5-18 | Customer access token (256-bit, HMAC-only) | customer-link.service.ts:39-123 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-19 | Link gen does NOT notify customer | customer-link.controller.ts:27-63 | PARTIAL | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-20 | Portal lookup + reveal (atomic use-consume) | customer-access.service.ts:102-235 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-21 | Token policy (expired/revoked/max-uses) | customer-access.policy.ts:25-45 | COMPLETE | TEST_ONLY | PROMISED_CORE | Confirmed |
| SA5-22 | Portal UI (RTL/Arabic/states/copy) | pages/public/DigitalOrderPage.tsx:29-257 | COMPLETE | NRV | PROMISED_CORE | HL |
| SA5-24 | Resend to customer (email broken) | manual.service.ts:576-614 | BROKEN(email)/COMPLETE(dash) | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-25 | Manual replacement | manual.service.ts:257-454 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-26 | Manual assign/mark-invalid | manual.service.ts:104-241 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-27 | Staff full-code reveal (audited) | digital-inventory.service.ts:301-329 | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |
| SA5-28 | Supplier tracking CRUD | suppliers/suppliers.service.ts:28-512 | COMPLETE | STATIC_TRACED | OPT | Confirmed |
| SA5-29 | Reports (profit/inventory/delivery/stock) | digital-reports.service.ts:93-762 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-30 | Low-stock alert on import (import-time only) | digital-inventory.import.ts:234-294 | COMPLETE | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-31 | Periodic digital alerts never auto-run | scripts/run-automation.ts:63-78; queue/queues.ts:52-81 | BACKEND_ONLY | NRV | REQ_DAILY | Confirmed |
| SA5-32 | Auto-expiry — expired codes are SELLABLE | engine pool filter status-only:398-406 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-33 | Order↔code reconciliation | reconciliation.service.ts:27-32 | MISSING | STATIC_TRACED | REQ_DAILY | Confirmed |
| SA5-34 | Audit trail (never raw codes) | digital-delivery/* + audit-logs | COMPLETE | STATIC_TRACED | PROMISED_CORE | Confirmed |

## SA6 — Sync & Connector Reliability / Data Integrity / Scale  (agent: SA6)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA6-01 | Command outbox lifecycle | wp-commands.service.ts:195-310 | COMPLETE | STATIC_TRACED | reliability | Confirmed |
| SA6-02 | Per-store idempotency key | wp-commands.service.ts:101-138 | COMPLETE | STATIC_TRACED | reliability | Confirmed |
| SA6-03 | Refund key OPTIONAL → double-refund window | orders.schemas.ts:77; schema/wp-commands.ts:112-116 | PARTIAL | NRV | PROMISED_CORE | HL |
| SA6-04 | Compare-and-set wired but UNUSED | wp-commands.service.ts:214-264; products.service.ts:207 | PARTIAL | NRV | reliability | Confirmed |
| SA6-05 | Echo suppression | webhooks.service.ts:102-115; echo.php | COMPLETE | NRV | reliability | HL |
| SA6-06 | Webhook dedup (external_event_id) | webhooks.service.ts:151-176 | COMPLETE | STATIC_TRACED | reliability | Confirmed |
| SA6-07 | Retry: 5 attempts, manual only, no worker | wp-commands.service.ts:43,382-411 | COMPLETE | STATIC_TRACED | reliability | Confirmed |
| SA6-08 | INLINE execution — no BullMQ consumer | queue/queues.ts:8-14,121-181 | PLACEHOLDER | STATIC_TRACED | scale | Confirmed |
| SA6-09 | Full sync order; coupons/reviews absent | sync.service.ts:244-277 | COMPLETE | NRV | sync | HL |
| SA6-10 | Crash mid-op → permanent zombie/lockout | sync.service.ts:130-141; wp-commands.service.ts:326-331 | MISSING | STATIC_TRACED | reliability | Confirmed |
| SA6-12 | Silent truncation past SYNC_MAX_PAGES (~10k) | sync.service.ts:94-118 | BROKEN(lossy) | STATIC_TRACED | scale | Confirmed |
| SA6-13 | Deletions don't propagate WP→SaaS | webhooks.php:85-89; webhooks.service.ts:366-385 | PARTIAL | STATIC_TRACED | integrity | Confirmed |
| SA6-14 | Reconciliation not self-healing (docstring lies) | reconciliation.service.ts:21,104-166 | PARTIAL | STATIC_TRACED | integrity | Confirmed |
| SA6-15 | Reconciliation miscounts archived → phantom drift | reconciliation.service.ts:60-77 | BROKEN | STATIC_TRACED | integrity | Confirmed |
| SA6-16 | Coupon/review no initial backfill | sync.service.ts:45-61 | MISSING | STATIC_TRACED | sync | Confirmed |
| SA6-17 | Offline/WC-inactive handling | wp-client.ts:201-244; signature.php:39-45 | COMPLETE | STATIC_TRACED | resilience | Confirmed |
| SA6-19 | Money precision (line unit price derived) | schema numeric(12,2); normalize.php:101 | COMPLETE | STATIC_TRACED | integrity | Confirmed |
| SA6-20 | SaaS↔WP id mapping (product/order/customer only) | external-mappings.service.ts:51-75 | COMPLETE | STATIC_TRACED | integrity | Confirmed |
| SA6-21 | Variation-parent under-mirrored | normalize.php:89-104 | MISSING | STATIC_TRACED | integrity | Confirmed |
| SA6-22 | Order/refund totals mirrored | orders.sync.ts:38-50 | COMPLETE | NRV | integrity | HL |
| SA6-23 | Stock null vs 0 ambiguity | products.sync.ts:27-39 | COMPLETE | NRV | integrity | HL |
| SA6-24 | No sync cursor — full re-pull every time | sync.service.ts:84-121 | MISSING | STATIC_TRACED | scale | Confirmed |
| SA6-25 | Failed command notify (conflict doesn't notify) | wp-commands.service.ts:168-188,286-310 | COMPLETE | STATIC_TRACED | reliability | Confirmed |
| SA6-26 | Connector webhook delivery lossy (no retry) | webhooks.php:354-391 | PARTIAL | STATIC_TRACED | reliability | Confirmed |
| SA6-27 | SSRF egress guard | wp-client.ts:95-120 | COMPLETE | TEST_ONLY | security | Confirmed |
| SA6-28 | Connector idempotency durability | idempotency.php:92-180 | COMPLETE | NRV | integrity | HL |

## SA7 — Dashboard UX / Permissions / Automations / AI / Notifications  (agent: SA7)

| EV | Claim | Location | Impl | Verify | Scope | Conf |
|----|-------|----------|------|--------|-------|------|
| SA7-01 | Top-level ErrorBoundary | dashboard/src/App.tsx:7-19 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-02 | Loading/Empty/Error/Retry primitives | components/shared/DataTable.tsx:50-60 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-03 | Confirm-destructive + disabled | components/shared/ConfirmDialog.tsx:49-62 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-04 | Double-submit prevention | components/settings/SettingsForm.tsx:106,309 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-05 | Success feedback (no global toast) | SettingsForm.tsx:121 | PARTIAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-06 | Pagination | ProductsListPage.tsx:43-46 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-07 | Search debounce | hooks/useDebounce.ts; ProductsListPage:50-57 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-09 | User-controlled column sorting | components/shared/DataTable.tsx:15-23 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-11 | 404 page | AppRoutes.tsx:241 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-12 | Dark/light mode | index.html:21-35 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-13 | RTL | App.tsx:9; index.html:2 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-14 | i18n / English fallback (Arabic hardcoded) | src (all) | PARTIAL | STATIC_TRACED | SCOPE_BOUNDARY | Confirmed |
| SA7-15 | Breadcrumbs | src | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-16 | Unsaved-changes guard | SettingsForm.tsx:309 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-17 | Permission-gated nav | lib/navigation.ts:44-160 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-18 | Central route-level permission guard | components/auth/ProtectedRoute.tsx:6-22 | PARTIAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-19 | Per-page permission-denied state | pages/team/TeamPage.tsx:16,43-57 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-20 | Backend permission enforcement (122 guards) | middleware/authorize.ts:11-40; rbac.service.ts:13-25 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-21 | Team: invite member | lib/roles-api.ts; roles.routes.ts | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-22 | Team: create/edit/delete roles | roles.routes.ts:9-15 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-24 | Multi-store switcher/create UI | components/layout/Topbar.tsx:23,55-58 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-25 | Automations execution engine (manual CLI only) | automations.routes.ts; scripts/run-automation.ts | STUB/MANUAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-26 | Automations scheduler/worker | queue/queues.ts:8-13; apps/workers | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-27 | Auto-assign/deliver codes on paid order | automations.service.ts:1255,1405 | STUB/MANUAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-28 | WhatsApp order message | automations.service.ts:603,671,696 | PLACEHOLDER | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-29 | Automations config/enable/logs UI | components/automations/AutomationCard.tsx:81,94-97 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-30 | AI OpenAI + mock fallback | ai/provider/index.ts:20-24 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-31 | AI business value (suggestions only) | ai/ai.service.ts:54-58 | PARTIAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-32 | AI usage limits/quota | ai/ai.routes.ts:21-48; app.ts | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-33 | Notifications in-app read/unread | notifications.service.ts:64-146 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-34 | Notifications email delivery | apps/api/src | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-35 | Notification types (missing connector_offline/refund) | schema/notifications.ts:17-29 | PARTIAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-36 | Notification producers (order/stock not real-time) | modules/*/*.service.ts | PARTIAL | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-38 | Password reset (forgot/reset) | pages/auth/*; auth.routes.ts (`/forgot-password`, `/reset-password`) | COMPLETE | RUNTIME_VERIFIED | IN_SCOPE | Confirmed | ✅ Implemented end-to-end (F-P0-01, RV-13); no longer a stub. |
| SA7-39 | Password change / profile edit | auth.routes.ts:14-31 | MISSING | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-40 | PlaceholderPage dead file | pages/PlaceholderPage.tsx:14-25 | DEAD_CODE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-41 | Charts real/data-driven (no fake data) | pages/DashboardPage.tsx:182-191 | COMPLETE | STATIC_TRACED | IN_SCOPE | Confirmed |
| SA7-42 | Disconnected-store UX (no gate/alert) | pages/ConnectionPage.tsx:27-88 | PARTIAL | NRV | IN_SCOPE | HL |

---

### Reconciliation notes (conflicts resolved to one entry)
- SA5-31 (digital alerts) and SA7-25/26/27 (automations engine) describe the **same** root cause — no scheduler/worker; the outbox seam exists but nothing drives it. Counted once as the "no background execution" finding (F-P0-04) in FUNCTIONAL-FINDINGS.
- SA2-38 (`/wp/products/sync` orphan) overlaps AUDIT-FINDINGS.md #2 (bearer-only inbound). Treated as a product dead-path here, not re-audited for security.
- "No email infrastructure" appears as SA5-16, SA7-34, and SA4-35; single root cause, one finding (F-P1-06).
