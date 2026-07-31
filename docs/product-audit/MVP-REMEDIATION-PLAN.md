# MVP REMEDIATION PLAN

A dependency-ordered path from the current **alpha** to a defensible **internal-beta wp-admin replacement**. Phases are ordered so that each unblocks the next; within a phase, tasks are roughly parallelizable. Complexity: **S** ≤1 day, **M** ~2–4 days, **L** ~1–2 weeks, **XL** >2 weeks. Every phase ends with the same non-negotiable gate: **the affected round-trips are exercised against a live WooCommerce store**, since nothing is runtime-verified today.

> **Phase 0 is mandatory before trusting any other result.** Without a live-Woo integration environment and a background worker, the rest of the product cannot be validated or operated.

---

## Phase 0 — Make it boot reliably & verifiable
Goal: a running system you can operate **and** prove. Ordered strictly by dependency (the exact order requested in the correction pass) — each step depends on the ones above it.

| # | Task | Pri | Files / modules | Work | Deps | Acceptance | Cx |
|---|------|-----|-----------------|------|------|------------|:--:|
| 0.1 | **Full API boot with Redis** + health + onboarding smoke (TC-1) in CI | P0 | CI config, `apps/api/src/index.ts`, `RUNTIME-VERIFICATION.md#TC-1` | Ops+API | RV-09 | `/health` green; register→login→me→api-key asserted; boot reproducible | M |
| 0.2 | **Worker + scheduler execution model** (F-P1-16, F-P1-17) — 🟡 **PARTIAL (2026-07-29)** | P0 | `apps/api/src/worker.ts`, `src/queue/wp-command.*`, `wp-commands.executor.ts` | Worker | 0.1 | ✅ **Impl + runtime-verified for the WP-command path** — worker runs `wp_command_execute` + auto-retry + sweeper (RV-17, E2E-17). **⏳ Production deployment PENDING** — no tracked config starts the worker (run `node dist/worker.js` alongside the API). **Remaining:** deploy the worker; move webhook/sync/fulfilment/email onto it + schedule the periodic automations (F-P1-17); close the closure-re-trace findings **F-P1-18** (refund float) and **F-P1-19** (duplicate user-retry). | L |
| 0.3 | Crash/stale-state sweeper (F-P1-04) — 🟡 **PARTIAL (2026-07-29)** | P1 | `wp-commands.executor.ts` (sweeper), `sync.service.ts` | API+DB | 0.2 | ✅ **DONE for wp_commands** — stale `sending` + due `failed` are atomically re-claimed and re-run (RV-17). **Remaining:** the same stale-state sweep for `sync_jobs`. | M |
| 0.4 | **Disposable live WooCommerce E2E environment** + connector install | P0 | `plugins/wordpress-connector/*`, E2E infra | Ops | parallel to 0.1–0.3 | A throwaway Woo store CI/dev can connect to on demand | M |
| 0.5 | **Core round-trip verification harness** (key SaaS↔WP flows) | P0 | E2E suite, `RUNTIME-VERIFICATION.md#TC-2..N` | Verify | 0.1, 0.4 | Publish, status change, partial+gateway refund, and a webhook ingest proven green on the live store | L |
| 0.6 | Top-level ErrorBoundary (F-P1-14) — parallel quick win | P1 | `apps/dashboard/src/App.tsx`, new `ErrorBoundary.tsx` | Dash | — | A render error shows a recoverable fallback, not a white screen | S |
| 0.7 | **Refund money-safety hardening** (F-P1-18) — ✅ **DONE (2026-07-29)** | P1 | `lib/money.ts` (new), `orders/orders.schemas.ts`, `orders.wp.service.ts`, dashboard refund form | API+Dash | — | ✅ Refund `amount` is a validated decimal **string** end-to-end; integer-cents comparison; **no `Number`/`toFixed`/float epsilon** (RV-18; 441/441 tests + E2E-15). | M |
| 0.8 | **Duplicate user-retry guard** (F-P1-19) — 🟢 **data-integrity DONE / 🟡 recovery-UX PARTIAL (2026-07-29)** | P1 | `lib/request-fingerprint.ts` + migration `0028` (server dedup/409), `lib/idempotency-store.ts` (dashboard sessionStorage), `lib/idempotency-header.ts` (publish), `OrderWpNotesCard.tsx` (recovery UX) | API+Dash | 0.2 | ✅ **Data integrity DONE (all 7 surfaces):** request-fingerprint dedup + typed **409** on key reuse; **reload-persistent** keys on every create; required refund key. 🟡 **Recovery UX PARTIAL (1/7):** the visible "retry scheduled" state ships on the order-note composer only — follow-up is a shared `useCommandRecovery` hook for the other six. Verified: 453 API + 9 dashboard + DOM recovery + **E2E-21** (reload-resubmit → one action; new key → second action). | M |

**Exit:** the app boots reliably with a **worker + scheduler**, recovers from crashes, and a **live store + a passing round-trip harness** exist — so every later phase can be *validated*, not merely written. Password reset and email (Phase 1) are deliberately sequenced **after** this infra, per the dependency ranking below.

## Phase 1 — Complete onboarding & connection
Goal: a new user can go from zero to a connected, syncing, multi-user account.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Email transport + templates (F-P1-06) | P1 | new `lib/email/*`, env | API+Env | Yes(log) | Yes | Ph0 | Emails actually send; a test email works | M |
| ✅ **DONE** Password reset (F-P0-01) | P0 | `auth.*`, `lib/{password-reset-token,email}.ts`, `password_reset_tokens` (migration `0026`), `pages/auth/*` | API+Dash+DB | Yes | Yes | email | ✅ **DONE 2026-07-28** — implemented + hardened + RUNTIME_VERIFIED (RV-13/RV-14, 414/414 tests). Atomic reset transaction (rollback-tested); **production fails boot without SMTP** (no silent fallback); real email verified via Mailpit + full browser flow. `lib/email.ts` SMTP adapter now exists for the broader email work (F-P1-06). **Reliability caveat:** delivery is best-effort fire-and-forget (durable retry → F-P1-16). | M |
| Team invite + role assignment (F-P1-07) | P1 | new `modules/team/*`, `roles.routes.ts`, `pages/team/*`, `roles-api.ts` | API+Dash | Yes | Yes | email | Owner invites a member, assigns a seeded role; member logs in with least privilege | L |
| Multi-store switcher + create (F-P1-08) | P1 | `stores.*`, `AuthProvider.tsx`, `Topbar.tsx`, new store-list/switcher | API+Dash | No | Yes | — | User creates/switches stores; session re-scopes correctly | L |
| Auto initial sync on connect (SA1-21) | P2 | `connections.service.ts` (markConnected) | API | No | Yes | worker | Connecting a store enqueues a first full sync | S |
| Live-verify connect/verify/disconnect/reconnect (J1/J15) | P1 | connector + connections | Verify | No | E2E | Ph0 | Handshake + health + reconnect proven on the live store | M |

**Exit:** onboarding is complete and multi-user; the connection lifecycle is runtime-verified.

## Phase 2 — Complete products & orders (the daily core)
Goal: a manager can actually manage the catalog and fulfil orders from the dashboard.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Product core fields (SKU, sale price+schedule, tax, weight/dims) (F-P1-11) | P1 | `products.schema/serializer`, connector `products.php`, `ProductForm.tsx` | API+Plugin+Dash | Yes | Yes | Ph0 | Fields set in the dashboard appear correctly in Woo | L |
| Per-product category/tag assignment (F-P1-11) | P1 | product payload + connector + product detail UI | API+Plugin+Dash | Maybe | Yes | — | A product can be placed into categories/tags from the dashboard | M |
| Variation read/edit + parent attribute declaration (F-P2-01) | P1 | `catalog.service`, connector `catalog.php`, `ProductVariationsSection` | API+Plugin+Dash | No | Yes | — | Variations list, edit, and render on the storefront | L |
| Featured-image sideload on publish (F-P2-12) | P2 | connector `products.php:159-167` | Plugin | No | Yes | — | A published image URL becomes the product image in Woo | S |
| Bulk update UI + bulk delete + import/export (F-P2-02) | P2 | `ProductsListPage`, `catalog-api`, new import/export | Dash+API | No | Yes | — | Row-select bulk edit/delete; CSV import/export | L |
| Order editing: line items, addresses, manual create, line-item refund (F-P2-04) | P2 | `orders.*`, connector orders, order detail UI | API+Plugin+Dash | Maybe | Yes | — | Add/remove items, edit address, create order, refund a line | XL |
| Wire compare-and-set on all writes (F-P1-12) | P1 | `products/orders/coupons/customers` write paths | API | No | Yes | — | A concurrent wp-admin edit produces a 409/refresh, not a clobber | M |
| Make refund idempotency key mandatory / server-derived (F-P1-09) | P1 | `orders.schemas.ts:77`, `orders.wp.service.ts` | API | No | Yes | — | A refund retry without a client key can never issue a second refund | S |
| Live-verify product/order/refund round-trips (J2–J6) | P1 | — | Verify | No | E2E | Ph0 | Publish, status, partial+gateway refund proven on the live store | L |

**Exit:** catalog and order/refund workflows are usable and runtime-verified; conflicts are handled.

## Phase 3 — Complete store configuration
Goal: shipping, taxes, and settings are actually configurable from the dashboard.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Shipping zone locations + method cost + working enable (F-P1-10) | P1 | `ShippingTab` dialogs, connector `config.php` (honor enabled) | Dash+Plugin | No | Yes | Ph0 | A dashboard-built priced zone scoped to a region works at checkout | M |
| Tax-rate postcode/city (F-P2-03) | P2 | connector `config.php` (map+return), `TaxesTab` fields | Plugin+Dash | No | Yes | — | Geo-scoped rates round-trip and display | S |
| Coupon edit min/max fix (F-P1-01) | P1 | `CouponFormDialog.tsx` | Dash | No | Yes | — | Editing a coupon preserves min/max spend | S |
| Coupon restriction UI (F-P2-05) | P2 | `CouponFormDialog.tsx` | Dash | No | Yes | — | Product/category/email restrictions editable | M |
| Routine settings gaps (locations, enable-coupons, thresholds) (F-P2-11) | P2 | store-config allowlists + connector + settings UI | API+Plugin+Dash | No | Yes | — | The remaining common WooCommerce settings are editable | M |
| Live-verify config round-trips (J7–J10) | P1 | — | Verify | No | E2E | Ph0 | Shipping/tax/coupon/gateway changes proven on the live store | M |

**Exit:** store configuration no longer forces wp-admin for routine work.

## Phase 4 — Complete digital fulfillment
Goal: the differentiator actually delivers to customers, automatically and safely.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Move order-event fulfilment onto the worker for reliability + retry (F-P1-16) | P1 | `order-side-effects.ts`, webhook seam, worker | Worker+API | No | Yes | Ph0 | Fulfilment survives a lost/failed webhook via retry + reconcile (it already fires inline today, just unreliably) | M |
| Email delivery channel + auto-send portal link (F-P1-06) | P1 | `delivery.channels.ts`, `customer-link.*` | API | No | Yes | email | Customer receives the code/link by email automatically | M |
| Exclude expired codes from the pool + expiry sweep (F-P1-02) | P1 | `digital-delivery.engine.ts:398-406`, sweep job | API | No | Yes | worker | An expired code is never assigned/sold | S |
| Advisory-lock over-assignment (F-P2-06) | P2 | `digital-delivery.engine.ts:247-266` | API | No | Yes | — | Concurrent same-order webhooks assign exactly N codes | M |
| Schedule depletion low-stock + failed-delivery alerts + batch sweeps (F-P1-17) | P1 | automation helpers, worker schedule | Worker | No | Yes | worker | Low-stock/failed-delivery alerts + daily report fire on schedule | M |
| Order↔code reconciliation (SA5-33) | P2 | `reconciliation.service.ts` (+digital domain) | API | No | Yes | — | Mismatches between orders and codes are detected | M |
| Live-verify order-event fulfillment (J11/J12) | P1 | — | Verify | No | E2E | Ph0 | End-to-end: pay → auto-deliver → customer reveals, proven live | M |

**Exit:** digital fulfillment is automatic, safe, and delivers to customers.

## Phase 5 — Remove critical wp-admin escapes & harden sync
Goal: eliminate the remaining critical-blocker escapes and the state-divergence risks.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Deletion propagation WP→SaaS (F-P1-05) | P1 | connector `webhooks.php`, `webhooks.service.ts` | Plugin+API | No | Yes | Ph0 | Deleting a Woo product/order/customer/refund reflects in the dashboard | M |
| Incremental sync cursor + resume (F-P2-07) + no silent truncation (F-P1-03) | P1 | `sync.service.ts`, `sync-jobs` schema | API+DB | Yes | Yes | worker | Syncs are incremental, resumable, and never silently drop rows | L |
| Reconciliation self-heal + archived-count fix + webhook retry (F-P1-13) | P1 | `reconciliation.service.ts`, connector `webhooks.php` | API+Plugin | No | Yes | — | Drift is healed; archived products don't false-drift; lost webhooks retry | M |
| Coupon/review initial backfill (SA6-16) | P2 | `sync.service.ts` ENTITY_CONFIG | API | No | Yes | — | Pre-existing coupons/reviews appear on first sync | S |
| AI usage quota/rate limit (F-P1-15) | P1 | `ai.routes.ts`, limiter | API | Maybe | Yes | — | Per-tenant AI spend is bounded | S |
| Notifications: email + connector-offline/refund types + real-time order (F-P2-10) | P2 | `notifications.*`, webhook ingest | API | Maybe | Yes | email | Operator is alerted to outages, refunds, and new orders in real time | M |

**Exit:** the five critical escapes are closed and state divergence is contained.

## Phase 6 — Operational readiness
Goal: run it for real, at real scale.

| Task | Pri | Files / modules | Work | Mig? | Tests | Deps | Acceptance | Cx |
|------|-----|-----------------|------|:--:|:--:|------|------------|:--:|
| Sync progress + cancellation + large-catalog test (100k) | P2 | `sync.*`, worker, UI progress | Worker+Dash | No | Yes | Ph5 | A 100k-item store syncs to completion with visible progress | L |
| Unsaved-changes guard, breadcrumbs, column sort, global toast (F-P3-03) | P3 | dashboard shared + forms | Dash | No | Yes | — | No silent data loss on navigation; consistent feedback | M |
| Reconcile deploy story (render.yaml vs deploy.yml); worker service in prod | P2 | `render.yaml`, `.github/workflows/deploy.yml` | Ops | No | — | Ph0 | One coherent deploy with API + worker + Redis | M |
| Test coverage to 80% incl. E2E of the 16 journeys | P2 | tests across modules | Tests | No | Yes | all | Coverage gate + green E2E for the journeys | XL |
| Dead-code cleanup (F-P3-05) | P3 | PlaceholderPage, orphan endpoint, dup slug, stale docstrings/docs | Cleanup | No | — | — | No orphaned pages/endpoints; docs match reality (incl. migration counts) | S |

**Exit:** a coherent, monitored, scale-tested internal-beta deployment.

---

## Critical path (shortest route to a credible internal beta)
Dependency order: **Ph0** (boot-with-Redis → worker/scheduler → live-Woo E2E env → round-trip verification) → **Ph1** (email transport → password reset, team, multi-store) → **Ph2** (product fields + categorization + order/refund live-verify + CAS) → **Ph4** (worker-backed fulfilment reliability + email delivery + expiry filter) → **Ph5** (deletion propagation + cursor + reconciliation). Phase 3 runs in parallel with Phase 2.

**Leverage ranking (highest first) — do not mistake a feature for the foundation:**
1. **The worker/scheduler execution model (Ph0.2)** plus **the live-WooCommerce E2E environment + round-trip harness (Ph0.4/0.5)** are the true foundation. Without them nothing below can be *operated* reliably or *verified at all* — they gate every other task and every readiness claim. **Update (2026-07-29): Ph0.4/0.5 is DONE** — the round-trip harness is now repository-owned and reproducible (`tests/e2e/woocommerce/`, `npm --prefix apps/api run test:e2e:woocommerce`, 42/42, `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`, CI-wired; see RV-16). **Update (2026-07-29): Ph0.2 is now 🟡 PARTIAL** — the worker runtime exists and the **WP-command execution/recovery path is DONE** (auto-retry + sweeper, RV-17/E2E-17). The remaining Ph0.2 work is moving webhook/sync/fulfilment/email onto the worker and scheduling the periodic automations (F-P1-17); those still gate full operational readiness.
2. **Email transport (Ph1)** is the highest-leverage *feature* task, but only *after* the foundation exists: it then unblocks password reset (the sole P0), digital-code delivery, portal auto-send, and email notifications together. It is not an architectural substitute for the worker or the E2E harness, and should not be sequenced ahead of them.
3. **Password reset** stays a product **P0**, but it ships on top of email and is therefore downstream of the Ph0 infra.

A credible **internal beta** = Ph0 complete + Ph1–2 + Ph4–5 with the five critical escapes closed — realistically a multi-week program, gated at every step by verification against the live store.
