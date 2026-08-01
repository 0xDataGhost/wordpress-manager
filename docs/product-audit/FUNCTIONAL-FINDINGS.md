# FUNCTIONAL FINDINGS

Ordered P0 → P4. Every finding carries an Implementation Status + Verification Level and cites EVIDENCE-LEDGER rows. This is a **product-functionality** audit — security items from `AUDIT-FINDINGS.md` are not re-litigated except where they break product function.

## How to read severity — three distinct categories

Every item below is exactly one of these. They are **not** interchangeable, and the second category must never be scored as if it were the first:

1. **Product implementation defect** — the code is missing, broken, or incomplete. These reduce implementation-completeness and are what the P0–P4 priorities rank. (Nearly all findings here.)
2. **Audit environment limitation** — something this audit *could not exercise* because of the machine it ran on (no Redis → no HTTP boot; **no live WooCommerce → no round-trips**). These are **not** product defects, do **not** reduce the implementation-completeness score, and must not be counted against the build. They are recorded so nothing is claimed as verified that wasn't.
3. **Release verification blocker** — a *consequence* of category 2: because WooCommerce round-trips are unverified, no pilot/production-readiness claim can be made until they are. This blocks the *release decision*, not the *implementation score*.

> **Live-WooCommerce absence (RV-10) is category 2 + 3, never category 1.** No live WordPress/WooCommerce was available, so **zero** round-trips were runtime-verified. Every WooCommerce-touching finding is therefore `NEEDS_RUNTIME_VERIFICATION`. This does **not** lower the ~45% implementation-completeness figure (that number is computed from implementation status, not verification), but it **does** gate any pilot/production claim until the core round-trips are exercised against a real store. Treat it as a release blocker, not a missing feature.

## Summary table

| ID | Pri | Domain | Finding | Classification | Verify | User impact | Evidence | Fix scope |
|----|-----|--------|---------|----------------|--------|-------------|----------|-----------|
| F-P0-01 | ✅ DONE | Auth | Password reset — implemented end-to-end (forgot + reset), runtime-verified | Product Gap (resolved) | RUNTIME | Users can now self-recover; no wp-admin/DB escape | SA1-06/07, SA7-38, RV-13 | Implemented |
| F-P1-01 | P1 | Coupons | Editing a coupon silently wipes its min/max cart-spend | Data Integrity | STATIC | Discount rules erased on every edit, invisibly | SA3-61 | Dash |
| F-P1-02 | P1 | Digital | Expired codes are still sellable (pool filter ignores expiry) | Functional Bug | STATIC | A paying customer can receive an expired/invalid code | SA5-32 | API+Tests |
| F-P1-03 | P1 | Sync | Large sync silently truncates past ~10k rows (job marked "completed") | Data Integrity | STATIC | Stores >10k items mirror only the first 10k; no error | SA6-12 | API+Tests |
| F-P1-04 | P1 | Sync | Crash mid-op leaves permanent zombie; future syncs blocked forever | Operational Gap | STATIC | One crash wedges a store's sync; stuck commands un-retryable | SA6-10 | API+DB+Tests |
| F-P1-05 | P1 | Sync | Deletions don't propagate WP→SaaS (products/orders/customers/refunds) | Data Integrity | STATIC | Deleted Woo entities stay "active" in the dashboard indefinitely | SA6-13 | API+Plugin |
| F-P1-06 | P1 | Delivery | No email infrastructure anywhere → codes/links/notifications never reach customers | Product Gap | STATIC | "Auto-deliver by email" is a no-op; portal link must be hand-sent | SA5-15/16/19, SA7-34 | API+Env+Tests |
| F-P1-07 | P1 | Team | No invite / role management → single-operator product | Product Gap | STATIC | A second user can only be added by editing the DB | SA7-21/22 | API+Dash |
| F-P1-08 | P1 | Multi-store | No store switcher/create UI; JWT bound to one store | Product Gap | STATIC | Multi-tenant pitch undeliverable; user stuck on first store | SA1-23, SA7-24 | API+Dash |
| F-P1-09 | P1 | Refunds | Refund idempotency key is optional → cross-request double-refund window | Functional Bug | NRV | Possible duplicate money movement on retry without a key | SA6-03 | API+Tests |
| F-P1-10 | P1 | Shipping | Shipping config unusable from UI (no zone locations, no method cost, enable no-op) | Integration Gap | STATIC | Dashboard-made shipping is non-functional; wp-admin required | SA4-25/27/28 | Dash+Plugin |
| F-P1-11 | P1 | Products | Product editor too thin + no category/tag assignment | Product Gap | STATIC | Cannot set SKU/sale/tax/dimensions or categorize a product | SA2-10/12/16/17 | API+Plugin+Dash |
| F-P1-12 | P1 | Sync | Compare-and-set never engaged → silent last-write-wins clobber | Data Integrity | NRV | Dashboard overwrites concurrent wp-admin edits without warning | SA6-04 | API |
| F-P1-13 | P1 | Sync | Reconciliation not self-healing + miscounts archived; webhooks lossy (no retry) | Operational Gap | STATIC | Drift is detected weakly, never healed; lost webhooks vanish | SA6-14/15/26 | API+Plugin |
| F-P1-14 | P1 | UX | No top-level ErrorBoundary → any render error white-screens the app | UX Gap | STATIC | A single component throw kills the whole SPA | SA7-01 | Dash |
| F-P1-15 | P1 | AI | No usage quota/rate limit on `/ai` | Operational Gap | STATIC | Unbounded per-tenant OpenAI cost | SA7-32 | API |
| F-P1-16 | P1 | Execution | ✅ **DONE (WP-command path)** — worker runtime + automatic retry/recovery for SaaS→WP commands. Webhooks/sync/fulfilment/email remain inline (follow-ups) | Operational Gap | **RUNTIME_VERIFIED (RV-17)** | Transiently-failed SaaS→WP commands now auto-recover (E2E-17) with no duplicate action; no operator retry needed | SA6-08, SA5-10, SA6-26 | Worker+API |
| F-P1-17 | P1 | Automations | 🟡 **PARTIAL** — command **sweeper** scheduled (BullMQ Job Scheduler); periodic alerts, daily report & batch fulfilment sweeps still CLI-only | Operational Gap | RV-17 (sweeper) / STATIC (rest) | Stale/failed commands are swept automatically; low-stock/out-of-stock/failed-delivery/replacement alerts & daily report still never fire on their own | SA5-31, SA7-25/26/27 | Worker+API+Env |
| F-P1-18 | P1 | Money | ✅ **FIXED 2026-07-29** — refund amount is now an exact decimal **string** end-to-end (`lib/money` integer-cents; no `Number`/`toFixed`/epsilon). Corrected the earlier "no JS float" over-claim | Data Integrity Gap | **RUNTIME_VERIFIED** | Refund money path is float-free; 441/441 tests + E2E-15 green | new (RV-17 re-trace) | API |
| F-P1-19 | P1 | Idempotency | 🟢 **Data-integrity DONE / 🟡 recovery-UX PARTIAL (2026-07-29)** — canonical request-fingerprint dedup + typed 409 on key reuse (server, migration 0028) + reload-persistent sessionStorage keys on **all 7** creates + required refund key (dashboard) = duplicate-proof everywhere; the **visible** "retry scheduled" recovery UX ships on the **order-note composer only** (6 other surfaces dedup silently) | Data Integrity Gap | RUNTIME_VERIFIED | Re-submit across reload → one command + one WC action on all surfaces; key-reuse+changed-payload → 409; 453 API + 9 dashboard + DOM recovery + E2E-21 | new (RV-17 re-trace) | API+Dash |
| F-P2-01 | P2 | Products | Variations write-blind (no list/read/edit; parent attrs not declared) | Integration Gap | NRV | Cannot view/edit variations; may not render on storefront | SA2-02/18/28/29 | API+Plugin+Dash |
| F-P2-02 | P2 | Products | Bulk update backend-only; no bulk delete; no import/export | Product Gap | STATIC | No efficient catalog operations | SA2-31/32/35 | Dash |
| F-P2-03 | P2 | Taxes | Tax-rate postcode/city silently dropped | Functional Bug | STATIC | Geo-scoped tax rates impossible; entered values lost | SA4-22 | Plugin+Dash |
| F-P2-04 | P2 | Orders | No manual order creation / line-item edit / order-address view / line-item refund | Product Gap | STATIC | Order management is view+status+notes+amount-refund only | SA3-09/11/20/23 | API+Plugin+Dash |
| F-P2-05 | P2 | Coupons | Product/category/email restrictions have no UI | Integration Gap | STATIC | Cannot set/see restrictions from the dashboard | SA3-66 | Dash |
| F-P2-06 | P2 | Digital | Over-assignment race on concurrent same-order webhooks | Functional Bug | NRV | An order can consume 2× the codes it needs | SA5-08 | API+Tests |
| F-P2-07 | P2 | Sync | No incremental cursor — every sync is a full re-pull | Operational Gap | STATIC | Expensive, slow, non-resumable syncs | SA6-24 | API+DB |
| F-P2-08 | P2 | Sync | Variable products under-mirrored (no variation_id on line items) | Data Integrity | STATIC | Variable-product orders map to the parent/wrong product | SA6-21 | API+Plugin |
| F-P2-09 | P2 | Customers | Create/delete/import missing | Product Gap | STATIC | Customers can only be edited (address/name/phone), not created | SA3-45/46/50 | API+Dash |
| F-P2-10 | P2 | Notifications | No email; missing connector-offline/refund types; order/stock not real-time | Product Gap | STATIC | Operator misses outages, refunds, real-time order alerts | SA7-34/35/36 | API |
| F-P2-11 | P2 | Store cfg | Selling/shipping locations, enable-coupons, inventory thresholds missing | Product Gap | STATIC | Several routine WooCommerce settings force wp-admin | SA4-06/07/09/11/12 | API+Plugin+Dash |
| F-P2-12 | P2 | Products | Featured image on publish stored as meta, not sideloaded | Functional Bug | NRV | A product published with an image URL shows no image in Woo | SA2-19 | Plugin |
| F-P3-01 | P3 | Auth | Email verification absent | Product Gap | STATIC | No verified-email guarantee | SA1-08 | API+Dash+DB |
| F-P3-02 | P3 | Reviews | No content edit / hard delete / verified-buyer flag | Product Gap | STATIC | Limited moderation | SA3-84/85/87 | API+Plugin |
| F-P3-03 | P3 | UX | No unsaved-changes guard, breadcrumbs, column sort, or global toast | UX Gap | STATIC | Minor friction; silent data loss on mid-edit navigation | SA7-05/09/15/16 | Dash |
| F-P3-04 | P3 | Store cfg | Emails/Accounts/Advanced settings absent (mostly out of scope) | Product Gap | STATIC | Email/checkout/HPOS tweaks need wp-admin | SA4-35/36/37 | — |
| F-P3-05 | P3 | Dead code | PlaceholderPage; orphan `/wp/products/sync`; duplicate capability slug; false reconciliation docstring | — | STATIC | Confusion/maintenance; no user-facing break | SA2-38, SA6-14, SA7-40 | Cleanup |
| F-P4-01 | P4 | i18n | Arabic hardcoded; no framework/English fallback (by design) | Product Gap | STATIC | Not localizable without a retrofit | SA7-14 | Dash |

---

## P0 — Product blockers

### F-P0-01 · Password reset is a non-functional stub → permanent lockout

> **✅ RESOLVED (2026-07-28) — implemented, hardened, and RUNTIME_VERIFIED (RV-13/RV-14).** Forgot-/reset-password work through the real API: dashboard forms call `POST /auth/forgot-password` and `POST /auth/reset-password`; the forgot endpoint returns one **byte-identical** generic response whether or not the account exists (verified against Mailpit: unknown email → 0 emails). Tokens are 256-bit, **single-use**, short-lived (30 min), stored only as a keyed HMAC fingerprint (dedicated `PASSWORD_RESET_HASH_KEY`, never reusing another secret) in the new `password_reset_tokens` table (migration `0026`); both endpoints are rate-limited and Zod-validated.
> **Hardening (this pass):** the reset is **one atomic transaction** — token claim + password change + **session revocation** commit together or roll back together (proven by a forced-failure rollback integration test); production now **fails to boot without SMTP** (`SMTP_HOST`+`SMTP_FROM`) and without `PASSWORD_RESET_HASH_KEY` (boot-config unit tests), so there is **no silent no-delivery fallback** (jsonTransport is dev/test-only); email failures are logged structurally with a correlation id and no sensitive fields (never the token, URL, hash, password, or SMTP creds), and the rejection can never become unhandled.
> **Verification:** 414/414 API tests; **real SMTP delivery** captured in a Mailpit catcher (correct recipient/From/Arabic subject/`PUBLIC_APP_URL` reset link/256-bit token); reset via the **emailed** token → old-login 401 / new-login 200 / replay 400; and a full **browser** forgot→reset→login flow with no console errors.
> **Documented reliability limitation:** email is delivered **best-effort (fire-and-forget)** — no retry or durable queue, which reduces to the missing background worker (F-P1-16). This is a reliability caveat, **not** the lockout blocker (which is resolved). The original finding is retained below for the record.

- **Classification:** Product Gap · **Impl:** UI_ONLY · **Verify:** STATIC_TRACED (confirmed) · **Scope:** PROMISED_CORE
- **Evidence:** `apps/dashboard/src/pages/auth/ForgotPasswordPage.tsx:39` — `onSubmit` is `// UI-only in Phase 1.` and only calls `setSent(true)`; `ResetPasswordPage.tsx:39-40` only `navigate("/login")` and never reads a token. `apps/api/src/modules/auth/auth.routes.ts` mounts only register/login/refresh/logout/me — **no** forgot/reset endpoint. No password-reset table in `apps/api/src/db/schema/`. (SA1-06/07, SA7-38)
- **Traced flow:** LoginPage "نسيت كلمة المرور؟" (`LoginPage.tsx:90`) → `/forgot-password` → submit → nothing happens server-side. **Actual vs expected:** expected an email + reset link; actual is a success screen with no email and no state change. A user who forgets their password is permanently locked out, and there is no admin-side reset path either.
- **Minimal fix:** add `POST /auth/forgot-password` + `POST /auth/reset-password` with a hashed, expiring token table; wire the two pages to the API; requires an email transport (see F-P1-06). **Fix scope:** API + Dashboard + Migration + Tests.

> **Correction (re-trace of the former F-P0-02).** The first pass claimed "digital auto-fulfillment never runs without a manual CLI." A direct re-trace of the exact execution paths proved that **overstated and now split it into two accurately-scoped P1s (F-P1-16, F-P1-17)**. What the code actually does:
> - **Per-order digital fulfillment runs automatically and synchronously — it is NOT CLI-dependent.** `applyOrderDigitalSideEffects` (release→assign→deliver) is `await`-ed inline at three real call sites: the webhook handler (`webhooks.service.ts:266`, itself `await`-ed in-request at `webhooks.controller.ts:39`) and both SaaS order paths (`orders.wp.service.ts:189` status, `:410` refund). There is **no `enqueue` on these paths** (grep-confirmed) — so when a paid-order webhook (or a SaaS order action) is processed, codes ARE assigned and marked delivered, synchronously, no shell command needed.
> - **What is actually wrong** is (a) that fulfillment runs **inline with no background reliability** — no worker, no retry, and it depends on the connector's lossy, no-retry webhook actually arriving; a lost webhook or a mid-request failure has no recovery and no automatic catch-up (→ **F-P1-16**); and (b) that the **separate** periodic automations — low-stock-depletion/out-of-stock/failed-delivery/replacement-rate **alerts**, the **daily report**, and the **batch** `runAutoAssignCodesOnPaidOrder`/`runAutoDeliverCodesOnPaidOrder` sweeps — have **no scheduler** and run only via `run-automation.ts` (→ **F-P1-17**).
> - **Priority adjustment:** because the core money-path fulfillment does fire, this is no longer a "feature is dead" P0; it is a reliability/operational P1 pair. The remaining P0 is **password reset** alone. (Customer *notification* of the delivered code is a separate gap — see F-P1-06, no email transport.)

## P1 — Core workflow incomplete / integrity risks

### F-P1-01 · Coupon edit silently wipes minimum/maximum cart-spend
- **Classification:** Data Integrity · **Impl:** BROKEN · **Verify:** STATIC_TRACED (confirmed, no live Woo needed)
- **Evidence:** `components/coupons/CouponFormDialog.tsx:121-122` initializes `minimumAmount:""`/`maximumAmount:""` on edit (instead of reading `coupon.restrictions`, unlike siblings at 124-131); `:170-171` `toOptionalNumber("")→null`; backend `.nullish()` passes null through; connector `apply_payload` (`class-saas-connector-coupons.php:173-178`) calls `set_minimum_amount('')`, clearing the rule in WooCommerce. (SA3-61)
- **Impact:** editing *any* coupon that has a min/max spend erases that restriction — and the value is never even shown to the operator. Every other field survives.
- **Fix:** populate min/max from `coupon.restrictions` on edit, or omit untouched fields. **Scope:** Dashboard (client-side).

### F-P1-02 · Expired digital codes are still sellable
- **Classification:** Functional Bug (data lifecycle) · **Impl:** MISSING (auto-expiry) · **Verify:** STATIC_TRACED
- **Evidence:** the assignment pool query `lockAvailableCodes` (`digital-delivery.engine.ts:398-406`) filters on `status='available'` only, with no `expiresAt > now()` predicate; `expired` status is reachable only via a manual endpoint and no scheduler sets it (SA5-31/32). The `earliest_expiry` pool strategy even sorts soon-to-expire codes to the front.
- **Impact:** a paying customer can be auto-assigned and delivered a code that is already past its expiry.
- **Fix:** add `expiresAt > now()` to the pool filter and an expiry sweep. **Scope:** API + Tests.

### F-P1-03 · Large sync silently truncates past ~10k rows
- **Classification:** Data Integrity / Scale · **Impl:** BROKEN (lossy) · **Verify:** STATIC_TRACED
- **Evidence:** `sync.service.ts:94-118` loops while `page ≤ SYNC_MAX_PAGES` (default 200 × 50 = 10,000). Past the cap the loop stops and the job is marked **completed** with partial counts — no error, no `failed`, no truncation flag. Combined with no cursor (F-P2-07), re-syncs re-pull the same first 10k. (SA6-12)
- **Impact:** any store with >10k products/orders/customers mirrors only a fraction, silently.
- **Fix:** page with a cursor to completion, or mark the job `partial`/`failed` and surface it. **Scope:** API + Tests.

### F-P1-04 · Crash mid-operation → permanent zombie, future syncs blocked forever
- **Classification:** Operational Gap · **Impl:** MISSING (recovery) · **Verify:** STATIC_TRACED
- **Evidence:** `assertNoRunningSync` (`sync.service.ts:130-141`) 409s if any `sync_jobs` row is `running`; nothing resets a stale `running` row after a crash, so **all future syncs are blocked** ("A sync is already running"). Commands stuck in `sending`/`pending` are short-circuited on re-enqueue and refused by `retryWpCommand` (only `failed`/`dead` are retryable) → un-retryable and un-swept. (SA6-10)
- **Impact:** a single API restart mid-sync wedges a store's synchronization indefinitely.
- **Fix:** a startup/interval sweeper that fails or resumes stale `running`/`sending`/`pending` rows past a timeout. **Scope:** API + DB + Tests.

### F-P1-05 · Deletions don't propagate WooCommerce→SaaS
- **Classification:** Data Integrity · **Impl:** PARTIAL · **Verify:** STATIC_TRACED
- **Evidence:** the connector's only delete hook `on_post_deleted` (`webhooks.php:85-89`) fires exclusively for `shop_coupon`. Deleting/trashing a product, order, customer, or refund in wp-admin emits no webhook; the SaaS `product.deleted`/`review.deleted` handlers are unreachable dead branches. (SA6-13)
- **Impact:** deleted WooCommerce entities remain "active" in the dashboard forever; only count-drift reconciliation (itself weak, F-P1-13) can hint at it.
- **Fix:** emit delete/trash webhooks for product/order/customer/refund; wire the existing SaaS handlers. **Scope:** Plugin + API.

### F-P1-06 · No email infrastructure → codes, portal links, and notifications never reach customers
- **Classification:** Product Gap · **Impl:** MISSING · **Verify:** STATIC_TRACED
- **Evidence:** repo-wide there is no nodemailer/SES/SMTP/SendGrid/Resend (SA5-16, SA7-34). `delivery.channels.ts:95-101` email/whatsapp channels return `skipped`; `resendAssignment` on `channel=email` silently no-sends (SA5-24); `createCustomerLink` returns the token only to staff (SA5-19). Auto-delivery hard-codes `channel:"dashboard"`.
- **Impact:** the entire customer-facing delivery story ("email the code / the access link") does not exist; a human must forward links out-of-band. Password reset (F-P0-01) also depends on this.
- **Fix:** integrate an email transport + templates; wire the email/link/notification channels. **Scope:** API + Env + Tests.

### F-P1-07 · No team management → single-operator product
- **Classification:** Product Gap · **Impl:** MISSING (management) / COMPLETE (enforcement) · **Verify:** STATIC_TRACED + RUNTIME (seed)
- **Evidence:** `lib/roles-api.ts` exposes only `listRoles`; `roles.routes.ts` is `GET /roles` only; no invite/create-user/assign-role endpoints (SA7-21/22). Backend RBAC is excellent and real (122 `requirePermission` guards; seed verified at RV-08 with 8 roles / 55 permissions / 168 grants), but there is no surface to onboard or grant a teammate except a direct DB edit.
- **Impact:** despite a full permission model, the product can be operated by exactly one user.
- **Fix:** invite-member + assign-role (+ optional custom-role) endpoints and UI on top of the existing model. **Scope:** API + Dashboard.

### F-P1-08 · Multi-store not usable from the UI
- **Classification:** Product Gap · **Impl:** MISSING (UI) / BACKEND_ONLY (create) · **Verify:** STATIC_TRACED
- **Evidence:** login binds the JWT to the earliest active store (`auth.service.ts:58-68,109`); `POST /stores` exists but no dashboard client calls it and there is no store switcher (`Topbar.tsx:23,55-58`). (SA1-12/23, SA7-24)
- **Impact:** the multi-tenant "manage one or more stores from one dashboard" headline is undeliverable; a user with two stores can only ever reach the first.
- **Fix:** store-list + switcher (re-scope the session/JWT) + create-store UI. **Scope:** API + Dashboard.

### F-P1-09 · Optional refund idempotency key → cross-request double-refund window
- **Classification:** Functional Bug (money) · **Impl:** PARTIAL · **Verify:** NRV
- **Evidence:** `createOrderRefundSchema.idempotencyKey` is `.optional()` (`orders.schemas.ts:77`); when omitted, `runWpCommand` mints a fresh UUID (`wp-commands.service.ts:322`), and the in-flight unique index only blocks `pending`/`sending` (`schema/wp-commands.ts:112-116`). A retry without a key, in the window after the first refund succeeds but before totals refresh, can issue a second distinct refund. (SA6-03)
- **Impact:** potential duplicate money movement on the refund path.
- **Fix:** make the key mandatory (or server-derive a stable key from order+amount+reason). **Scope:** API + Tests. **Runtime-verify against a live gateway.**

### F-P1-10 · Shipping configuration is unusable from the dashboard
- **Classification:** Integration Gap · **Impl:** BACKEND_ONLY / UI_ONLY · **Verify:** STATIC_TRACED
- **Evidence:** `ZoneDialog` sends only `{name, order}` — no locations (SA4-25, API/connector support them at `config.php:297-307`); `MethodDialog` sends only `{methodId,title,enabled}` — no cost (SA4-27); the connector `save_method` ignores `enabled` entirely (SA4-28).
- **Impact:** a dashboard-created shipping zone matches no region and its method has no price and can't be toggled — the operator must finish in wp-admin. `docs/wp-admin-remainder.md:18`'s "shipping fully in the dashboard" claim is false.
- **Fix:** add a location picker + cost fields to the dialogs; honor `enabled` in the connector. **Scope:** Dashboard + Plugin.

### F-P1-11 · Product editor too thin + no category/tag assignment
- **Classification:** Product Gap · **Impl:** MISSING (fields) · **Verify:** STATIC_TRACED
- **Evidence:** `ProductForm.tsx` carries 7 fields; `products.schemas.ts:14-22` + `products.serializer.ts:50-78` + connector `products.php:125-168` have no SKU, sale price/schedule, tax, weight/dimensions, or any category/tag assignment path (SA2-10/12/16/17). Taxonomy terms are managed globally but can never be attached to a product.
- **Impact:** core catalog data can't be set from the dashboard; products can't be organized into categories.
- **Fix:** extend the product model + payload + connector for the core fields and add per-product category/tag assignment. **Scope:** API + Plugin + Dashboard.

### F-P1-12 · Compare-and-set never engaged → silent last-write-wins clobber
- **Classification:** Data Integrity · **Impl:** PARTIAL · **Verify:** NRV
- **Evidence:** the 409→conflict→refresh-banner machinery is complete (`wp-commands.service.ts:214-264`; `ConflictError` at 344), but no traced caller sets `X-Saas-Expected-Version` — product publish omits it (`products.service.ts:207-214`), as do refund and status paths (SA6-04).
- **Impact:** a dashboard write silently overwrites a concurrent wp-admin edit; the conflict UX is effectively dead.
- **Fix:** thread `expectedVersion` from every write path (product/order/coupon/customer). **Scope:** API. **Runtime-verify.**

### F-P1-13 · Reconciliation not self-healing + miscounts archived; webhooks lossy
- **Classification:** Operational Gap · **Impl:** PARTIAL/BROKEN · **Verify:** STATIC_TRACED
- **Evidence:** `reconcileStore` (`reconciliation.service.ts:104-166`) only computes count deltas and notifies; its docstring's "re-pulls the domains that drifted" (`:21`) is not implemented (SA6-14). `localCount` (`:60-77`) never filters `status='archived'` despite its comment → permanent phantom drift after any archive (SA6-15). Connector `send_webhook` (`webhooks.php:354-391`) has a 10s timeout and **no retry**; lost webhooks are only `error_log`'d and never recorded on the SaaS (SA6-26).
- **Impact:** drift is detected weakly and never healed; archived products always show as drifted; lost webhooks silently desynchronize state.
- **Fix:** implement re-pull on drift; filter archived in the count; add connector webhook retry + a SaaS-side lost-event record. **Scope:** API + Plugin.

### F-P1-14 · No top-level ErrorBoundary
- **Classification:** UX Gap · **Impl:** MISSING · **Verify:** STATIC_TRACED
- **Evidence:** no ErrorBoundary/`componentDidCatch`/`getDerivedStateFromError` anywhere in `apps/dashboard/src`; `App.tsx:7-19` wraps the tree with only a Suspense fallback (SA7-01).
- **Impact:** any uncaught render error white-screens the entire SPA with no recovery.
- **Fix:** add a top-level ErrorBoundary with a reset/reload affordance. **Scope:** Dashboard.

### F-P1-15 · AI endpoints have no usage quota or rate limit
- **Classification:** Operational Gap · **Impl:** MISSING · **Verify:** STATIC_TRACED
- **Evidence:** `/ai` routes are permission-gated only; no quota/usage tracking and no rate limit, and no global limiter in `app.ts` (SA7-32). The provider itself is well-built (real OpenAI + deterministic mock fallback).
- **Impact:** a tenant can drive unbounded OpenAI spend.
- **Fix:** per-tenant quota + rate limit on `/ai`. **Scope:** API.

### F-P1-16 · Background execution model — WP-command path: Implementation ✅ DONE · Runtime ✅ DONE · **Production deployment ⏳ PENDING** (2026-07-29)
- **Classification:** Operational Gap · **Impl:** **COMPLETE (WP-command path)** · **Verify:** **RUNTIME_VERIFIED (RV-17)** · **Scope:** reliability/scale
- **What was delivered:** a real, bootable background worker (`apps/api/src/worker.ts`, `npm run worker`) that executes and **automatically retries** SaaS→WordPress commands, plus a recovery **sweeper**. Execution now runs the synchronous first attempt as before (so happy-path callers are unchanged) and, on a **transient** failure (network/timeout/408/429/502/503/504), schedules an automatic retry with **bounded exponential backoff + jitter** and a **max-attempt ceiling** (no infinite loop). An **atomic DB claim** (`wp_commands` → `sending`, `attempts+1` in one conditional UPDATE) guarantees no two workers execute the same command, and the sweeper re-enqueues due retries and stale in-flight commands. HMAC signing, `X-Saas-Idempotency-Key`, `X-Saas-Command-Id` (echo), `X-Saas-Expected-Version` (CAS), and the refund in-flight guard are all preserved — the worker reuses the extracted executor (`wp-commands.executor.ts`), no logic duplicated. Migration `0027` adds `next_attempt_at` + recovery indexes.
- **Proof (RV-17 / E2E-17):** with WordPress stopped, a command fails (operator still sees 503) and is recorded `failed` with a retry scheduled; on WordPress recovery the worker **auto-retries to `succeeded` with NO manual Command Center action**, attempts increase, and the WooCommerce note is applied **exactly once** (no duplicate action). Unit + integration tests cover the retry classifier, atomic claim, two-worker concurrency, stale recovery, sweeper, and refund safety (435/435 API tests; 46/46 E2E, `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`).
- **Deployment status (do not conflate):** **Implementation DONE** + **Runtime verification DONE** (RV-17), but **Production deployment PENDING** — **no tracked deploy config starts the worker** (`.github/workflows/deploy.yml` only builds; `scripts/remote-deploy.sh` → external `restart-manager-api` starts the API only; `DEPLOYMENT_GUIDE.md` documents `node dist/index.js` alone). Do **not** call this production-complete until a real deployment runs **both** the API and a worker (`node dist/worker.js` / `worker:start`, sharing `DATABASE_URL`, `REDIS_URL`, JWT secrets, `CONNECTOR_ENCRYPTION_KEY`; the untracked `render.yaml` is left unmodified). See RV-17.
- **Two caveats surfaced by the closure re-trace, both now ✅ FIXED (2026-07-29):** the "no duplicate action" proof covers retries of a **single** command only — the **user re-submit** duplicate path is closed by **F-P1-19** (client-supplied idempotency keys on all non-idempotent creates); and the refund-amount float origin is closed by **F-P1-18** (exact decimal strings end-to-end).
- **Remaining synchronous flows (documented for later tasks, NOT in this scope):** webhook processing (`webhooks.service.ts`), initial/manual **sync** (`sync.service.ts`), per-order digital **fulfilment** (`applyOrderDigitalSideEffects`), and **email** delivery still run inline in-request. Moving those onto the worker is follow-up work; this task migrated the WP-command execution/recovery path only.

### F-P1-17 · Scheduler — 🟡 PARTIAL: command sweeper scheduled; periodic alerts/report/batch sweeps still CLI-only
- **Classification:** Operational Gap · **Impl:** **PARTIAL** · **Verify:** RV-17 (sweeper) / STATIC_TRACED (rest) · **Scope:** REQ_DAILY
- **Done:** the crash/stale + due-retry **command sweeper** now runs on a schedule via a **BullMQ Job Scheduler** (`upsertJobScheduler`, the supported mechanism — not the deprecated repeatable-job API) in the worker process (RV-17).
- **Still open:** the alert automations (`runDigitalLowStockAlert`/`OutOfStock`/`FailedDelivery`/`ReplacementRate`, `runLowStockCheck`, `runDailySalesReport`) and the batch fulfillment sweeps (`runAutoAssignCodesOnPaidOrder`, `runAutoDeliverCodesOnPaidOrder`) are still invoked **only** by `scripts/run-automation.ts`. No cron/scheduler fires them. (SA5-31, SA7-25/26/27)
- **Minimal remaining fix:** register the periodic helpers as additional Job Schedulers on the now-existing worker. **Scope:** Worker + API + Env.

### F-P1-18 · Refund amount JS-float at the boundary — ✅ **FIXED 2026-07-29** (now exact decimal string end-to-end)
- **Classification:** Data Integrity Gap (money) · **Impl:** **COMPLETE** · **Verify:** **RUNTIME_VERIFIED** (441/441 API tests incl. new `lib/money` + schema tests; E2E-15 refund green) · **Scope:** PROMISED_CORE
- **Fix (this pass, approved):** the refund amount is now an **exact decimal string, float-free end-to-end**. New `lib/money.ts` (parse/format via **integer cents**, no `Number`/`parseFloat`/`toFixed`/float math). The Zod boundary (`orders.schemas.ts`) now takes `amount` as a **string** (rejects JS numbers, `0`, negatives, >2dp, malformed). The service (`orders.wp.service.ts`) computes `remaining` and validates in **integer cents** (no `+0.005` epsilon), and the payload amount is a canonical `centsToMoneyString(...)`. The dashboard refund form + API client send/type `amount` as a string; the E2E sends `"10.00"`. `toMoneyString` is reimplemented on the float-free helper.
- **History (the over-claim it corrects):** the F-P1-16 report/ledger stated refund amounts are "Postgres-string, no JS float." That was only true for the stored payload / worker retry path; the **origin** was a JS `number` (pre-existing Phase-27 violation). Now genuinely float-free at the origin too.
- **Exact trace of the ORIGINAL violation (before the 2026-07-29 fix), boundary → connector:**
  1. **Zod boundary** — `orders/orders.schemas.ts:67` was `createOrderRefundSchema.amount: z.number().positive().max(99_999_999.99)` → a JS **`number`** (IEEE-754 double). ❌ (now a validated decimal string)
  2. **Refund service** — `orders/orders.wp.service.ts:278-279` `const remaining = Number(order.total) - Number(order.totalRefunded ?? "0")` (decimal strings → floats, **float subtraction**); `:280` `if (input.amount > remaining + 0.005)` (**float comparison + a `+0.005` epsilon** — a tell-tale float-imprecision workaround); `:322` `payload.amount = input.amount.toFixed(2)` (**`.toFixed(2)` on the float**); `toMoneyString` `:105-106` `Number(value).toFixed(2)` on connector-returned amounts. ❌
  3. **wp-command payload** — `{ amount: "10.00" }` a decimal **string** (but derived from the float via `toFixed`). ✅ string, ❌ lossy origin
  4. **DB persistence** — `wp_commands.payload` jsonb stores the string. ✅
  5. **Queue/retry path (this task)** — the worker loads `row.payload` and re-sends it verbatim; it performs **no arithmetic and no re-derivation**. ✅ **float-free** (what F-P1-16 actually preserved)
  6. **Connector request** — receives the decimal string. ✅
- **Original impact (now resolved):** amounts near float-representable boundaries could round incorrectly at `.toFixed(2)`, and the `remaining` guard used float subtraction + a `0.005` fudge. The double-refund *guards* (stable idempotency key, atomic claim, in-flight unique index) were always intact and are unchanged.
- **After the fix:** the whole refund money path is float-free — validated decimal string at the boundary, exact integer-cents comparison (no epsilon), canonical string payload. Verified by `lib/money.test.ts` (incl. the `0.1 + 0.2` trap done in cents), the updated schema tests (numbers/`0`/negatives/>2dp rejected), the full 441/441 suite, and the E2E refund (E2E-15) green with `"10.00"`.

### F-P1-19 · Duplicate user-retry after a 503 — 🟢 **Data-integrity protection DONE** / 🟡 **Recovery-UX coverage PARTIAL** (2026-07-29)
- **Classification:** Data Integrity Gap · **Impl (data integrity):** **COMPLETE** (all 7 surfaces duplicate-proof) · **Impl (recovery UX):** **PARTIAL** (visible recovery state on the order-note composer only) · **Verify:** **RUNTIME_VERIFIED** (453 API tests + 9 dashboard tests + a real-DOM recovery test + E2E-21) · **Scope:** PROMISED_CORE
- **Do not read this as fully DONE.** The *data-integrity* guarantee — a re-submit can never create a duplicate action — holds on **all seven** mutation surfaces (server fingerprint dedup + typed 409 + reload-persistent keys). The *visible recovery UX* — telling the user "this is scheduled for automatic retry, don't resubmit" — currently ships on **one** surface (the order-note composer). See the coverage table under (C).
- **The gap (RV-17 re-trace):** with auto-recovery, a user who re-submits after a 503 (which the dashboard could not distinguish from a permanent failure) minted a **second** command with a fresh key; the worker then executed **both** → a silent duplicate for non-idempotent creates.
- **(A) Canonical request fingerprint + typed key-reuse (server).** Every command now stores a SHA-256 **request fingerprint** (`lib/request-fingerprint.ts`, using `fast-json-stable-stringify` — not `JSON.stringify` order) over the **authenticated store scope + command type + target + route method/path + expected version + canonical payload** — never the key, command id, timestamps, or secrets (migration `0028` adds `request_fingerprint`; it is redacted in logs and omitted from the serializer). On an idempotency-key collision: **same key + same fingerprint → the existing command is returned** (never re-created); **same key + different fingerprint → a typed `IDEMPOTENCY_KEY_REUSE` 409**; **new key + identical payload → a genuinely new action**. `storeId` is always the auth scope, never client-supplied.
- **(B) Reload-persistent client keys (dashboard).** A bounded, TTL'd **sessionStorage** operation-key store (`lib/idempotency-store.ts`), scoped by store + operation + target entity (or a persisted local **draft** id for create-without-target), replaces the per-mount `useRef`. The key is generated on first submit and **survives retries, repeated clicks, remount, and full page reload**, cleared only on terminal success / cancel / acknowledged permanent failure / explicit new action; it stores only `{key, createdAt}` — never payloads/secrets. Wired into all seven mutation surfaces: order note, coupon, review reply, variation, taxonomy, refund (body), and product publish (`Idempotency-Key` header, `lib/idempotency-header.ts`). **The refund key is now REQUIRED** (SA6-03).
- **(C) Recovery UX — PARTIAL (1 of 7 surfaces).** On a transient failure the 503 body carries `recoveryScheduled` + `nextAttemptAt`. Only **`OrderWpNotesCard.tsx`** consumes them: it renders a **"scheduled for automatic retry"** state (not a permanent error), shows the next-attempt time, **disables resubmission**, and offers an explicit "new note" that clears the key and warns the previous note may still complete (browser-tested in a real DOM, `OrderWpNotesCard.recovery.test.tsx`, happy-dom + RTL). The other six surfaces are **duplicate-proof but silent** — they reuse the persisted key across a reload and the server dedups/409s, but they still surface the raw 503 as a generic error and do not show the scheduled-retry state, `nextAttemptAt`, or a resubmit-disabled affordance.

  | Surface | Component | Reload-persistent key (data integrity) | Visible recovery UX |
  |---|---|:-:|:-:|
  | Order note | `OrderWpNotesCard` | ✅ | ✅ |
  | Refund | `OrderRefundsCard` | ✅ | ❌ |
  | Coupon create | `CouponFormDialog` | ✅ | ❌ |
  | Review reply | `ReviewReplyDialog` | ✅ | ❌ |
  | Variation create | `ProductVariationsSection` | ✅ | ❌ |
  | Taxonomy create | `CatalogPage` (taxonomy) | ✅ | ❌ |
  | Product publish | `ProductDetailsPage` | ✅ | ❌ |

  **Remaining work (follow-up, not in this task):** extract a shared `useCommandRecovery` hook/component (parses the 503 `recoveryScheduled`/`nextAttemptAt`, owns the reused-key lifecycle, and exposes a scheduled-retry banner + disabled-resubmit affordance) and adopt it on the remaining six surfaces so the "don't resubmit — it's recovering" message is consistent everywhere. The dialog-based surfaces (coupon/review/variation/taxonomy/refund) need a small UX decision on where the banner lives when the dialog closes.
- **(D) Verified:** **453/453 API tests** (fingerprint determinism, same-key/same-fp → one command, same-key/different-payload → 409, new-key → second action, no fingerprint/key leakage) · **9/9 dashboard tests** (store reload-persistence + TTL + clear + no-leak) · the DOM recovery test (order-note surface) · and **E2E-21** — stop WP → create with key K → recovery scheduled → reload → re-submit K → **exactly one command + one WooCommerce action** → different payload on K → **409** → new key → **a second action**. The E2E and server tests prove the *data-integrity* guarantee for the generic create path (which every surface uses); the *visible recovery UX* is proven only for the order-note composer.

## P2 — Major capability gaps (workarounds exist)
- **F-P2-01 Variations write-blind** (SA2-02/18/28/29): no list/read/edit endpoints; parent variation attributes not declared → may not render on storefront. *API+Plugin+Dash.*
- **F-P2-02 No bulk UI / bulk delete / import-export** (SA2-31/32/35): bulk update is API-only. *Dashboard.*
- **F-P2-03 Tax-rate postcode/city dropped** (SA4-22): schema accepts them; connector never maps/returns; UI has no fields → silent loss. *Plugin+Dash.*
- **F-P2-04 Order editing absent** (SA3-09/11/20/23): no manual creation, line-item edit, order-address view, or line-item refund. *API+Plugin+Dash.*
- **F-P2-05 Coupon restrictions no UI** (SA3-66): product/category/email restrictions are API-only. *Dashboard.*
- **F-P2-06 Over-assignment race** (SA5-08): concurrent same-order webhooks can each assign N codes (2N) — no advisory lock. *API+Tests. Runtime-verify webhook serialization.*
- **F-P2-07 No incremental cursor** (SA6-24): every sync re-pulls from page 1; not resumable. *API+DB.*
- **F-P2-08 Variable products under-mirrored** (SA6-21): line items store parent id, no `variation_id`. *API+Plugin.*
- **F-P2-09 Customer create/delete/import missing** (SA3-45/46/50). *API+Dash.*
- **F-P2-10 Notifications gaps** (SA7-34/35/36): no email, missing connector-offline/refund types, order/stock not real-time. *API.*
- **F-P2-11 Store-config gaps** (SA4-06/07/09/11/12): selling/shipping locations, enable-coupons, inventory thresholds. *API+Plugin+Dash.*
- **F-P2-12 Featured image not sideloaded on publish** (SA2-19): stored as post-meta. *Plugin. Runtime-verify.*

## P3 — UX / operational friction
- **F-P3-01** Email verification absent (SA1-08).
- **F-P3-02** Reviews: no content edit / hard delete / verified-buyer capture (SA3-84/85/87).
- **F-P3-03** No unsaved-changes guard (silent data loss on mid-edit navigation), no breadcrumbs, no user column sort, no global toast (SA7-05/09/15/16).
- **F-P3-04** Emails/Accounts/Advanced store settings absent — mostly out of scope but real wp-admin dependencies (SA4-35/36/37).
- **F-P3-05** Dead/misleading code: `PlaceholderPage.tsx` (orphaned), `/wp/products/sync` orphan endpoint (SA2-38), duplicate `webhook.coupon.deleted` capability slug, reconciliation docstring that lies about self-healing (SA6-14).

## P4 — Nice to have
- **F-P4-01** i18n: Arabic hardcoded, no framework/English fallback — by design, but blocks localization (SA7-14).

## Counts
**Product implementation defects (open) — P0: 0 · P1: 16 · P2: 12 · P3: 5 · P4: 1.** F-P0-01 (password reset) is **✅ DONE** (RV-13/RV-14). **F-P1-16 (background execution/recovery) is ✅ DONE for the WP-command path** (RV-17). **F-P1-17 is 🟡 PARTIAL** (command sweeper scheduled; periodic alerts/report/batch sweeps still CLI-only). The RV-17 closure re-trace surfaced two P1s, both now **✅ FIXED**: **F-P1-18** (refund-amount JS-float → exact decimal string end-to-end) and **F-P1-19** (duplicate user-retry → client-supplied idempotency keys on all non-idempotent creates + refund key required + DTO recovery-state). Net open P1: 16 − 1 (F-P1-16) + 2 (new) − 2 (F-P1-18 & F-P1-19 fixed) = **16**. (The former P0-02 was re-traced and split into F-P1-16/F-P1-17.)

Separately, and **not** counted as implementation defects (category 2/3 above): the **live-WooCommerce verification gap** — 0 of the SaaS↔WooCommerce round-trips are runtime-verified. This is an audit-environment limitation and a **release blocker**, not a missing feature, and it does not reduce the ~45% implementation-completeness. For reference, the local unit/integration suite passes **393/393** (RV-12) — `TEST_ONLY` confidence, not round-trip proof.
