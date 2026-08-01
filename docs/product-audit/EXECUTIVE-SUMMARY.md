# EXECUTIVE SUMMARY — Product Audit

**Question this audit answers:** not "is the code secure or tidy," but **"can a store owner/manager run their WooCommerce store day-to-day from this SaaS dashboard, or do they keep falling back to wp-admin?"**

**Audit date:** 2026-07-28 · **HEAD:** `ab2f729` · **Method:** static full-stack trace of every operator capability (Dashboard → API → connector → WooCommerce and back), 7 parallel domain passes, plus a local runtime boot pass. **No live WooCommerce was available**, so no SaaS↔WordPress round-trip was runtime-verified. Full evidence in [EVIDENCE-LEDGER.md](EVIDENCE-LEDGER.md).

---

## Verdict: **ALPHA**

From the fixed ladder (Not runnable / Runnable-but-mostly-scaffold / Demo-ready / Alpha / Internal beta / Limited production / Production-ready), this project is **Alpha**.

It is emphatically **more than scaffold**: the architecture is real, the dashboard is genuinely wired to real endpoints (no mock data, no fake charts, no dead buttons), the command-outbox/idempotency/connector design is well-built, the digital-code engine is strong, and the app installs, type-checks, lints, builds, migrates a clean 38-table schema, and seeds RBAC — **all verified on this machine**. But it is **short of internal-beta** because multiple core daily workflows are incomplete, defective, or unverified: password recovery and team onboarding don't exist, automations and digital auto-fulfillment never run without a manual shell command, shipping can't be configured from the dashboard, coupon edits destroy data, and **not one WooCommerce round-trip has been proven against a real store.**

### The five questions
- **Does it run today?** **Yes — now runtime-verified.** With Postgres + Redis the API boots, `/health` returns 200 (database/redis/queue all up), and the onboarding chain (register → login → me → api-key) works end-to-end with correct DB side-effects (RV-09, executed in the correction pass once Redis was available via Docker).
- **Is it demo-ready?** **Yes**, for a scripted demo on a connected store (browse orders, moderate reviews, toggle gateways, manage digital codes, show the customer portal).
- **Is it internal-beta-ready?** **No.** P0/P1 gaps (below) and the absence of any live-Woo verification make daily reliance unsafe.
- **Is it production-ready?** **No** — and it cannot be called so while core flows are unverified end-to-end and P0 blockers stand.
- **Does it actually replace wp-admin?** **Partially, for a narrow single-operator slice.** Five critical-blocker escapes (password recovery, team, roles, automations, multi-store — see [ESCAPE-AUDIT.md](ESCAPE-AUDIT.md)) plus unusable shipping and a thin product editor mean a real store still needs wp-admin (and sometimes the database and a CLI) for routine work.

---

## Top 10 product blockers (implementation defects)
*Counts (open): **P0 = 0, P1 = 17, P2 = 12** — see [FUNCTIONAL-FINDINGS.md](FUNCTIONAL-FINDINGS.md). The verification gap is deliberately **not** in this list; it is a release gate, called out separately below.*
1. ✅ **DONE — Password reset** (F-P0-01, the former sole P0) is implemented, hardened, and **RUNTIME_VERIFIED** end-to-end: real SMTP delivery captured in a Mailpit catcher + a full browser forgot→reset→login flow (RV-13/RV-14). Production now **fails boot without SMTP** (no silent no-delivery fallback); the reset is one atomic transaction (token claim + password change + session revoke); 414/414 API tests. Residual: email delivery is **best-effort fire-and-forget** (no retry/durable queue → tied to the missing worker, F-P1-16) — a documented reliability limitation, not a lockout blocker.
2. **No background worker or scheduler** → per-order code fulfilment fires **inline but with no retry/recovery**, and periodic alerts/reports/batch sweeps never run without a manual CLI. *(F-P1-16, F-P1-17)*
3. **Shipping is unusable from the dashboard** — zone locations and method costs can't be set; the enable toggle is a no-op. *(F-P1-10)*
4. **Product editor is 7 fields and can't assign categories/tags** — no SKU, sale price, tax, or dimensions. *(F-P1-11)*
5. **Coupon edit silently wipes minimum/maximum spend** — data loss on every edit. *(F-P1-01)*
6. **No email infrastructure at all** — digital codes, portal links, and notifications never reach customers. *(F-P1-06)*
7. **Team management doesn't exist** → single-operator product (RBAC enforcement is strong, but a second user requires a database edit). *(F-P1-07)*
8. **Crash mid-sync wedges a store's sync forever** — no stale-state recovery. *(F-P1-04)*
9. **Large syncs silently truncate past ~10k rows** and deletions don't propagate back — state divergence. *(F-P1-03, F-P1-05)*
10. **Expired digital codes are still sellable** — the assignment pool ignores expiry. *(F-P1-02)*

> **Release-verification gate (separate from the product blockers above, and not an implementation defect):** **0 of the SaaS↔WooCommerce round-trips are runtime-verified** — no live store was available (RV-10). This is an **audit-environment limitation and a release blocker**: it does **not** reduce the ~45% implementation-completeness below, but no pilot/production claim can stand until the core round-trips are proven on a live store. For context, the local boot chain *is* proven — API boot, both health endpoints, the onboarding smoke (RV-09), and the **393/393** unit/integration suite (RV-12) — but none of that touches WooCommerce.

## Top 10 capability gaps
1. **Multi-store**: no switcher or create-store UI despite the multi-tenant pitch. *(F-P1-08)*
2. **Order management**: no manual creation, line-item editing, order-address view, or line-item refund. *(F-P2-04)*
3. **Variations**: write-blind — no list/read/edit, and parent variation attributes aren't declared. *(F-P2-01)*
4. **Bulk & import/export**: bulk update is API-only; no bulk delete, no CSV import/export. *(F-P2-02)*
5. **Expired digital codes are still sellable** (pool ignores expiry). *(F-P1-02)*
6. **Compare-and-set is wired but never used** → dashboard silently clobbers concurrent wp-admin edits. *(F-P1-12)*
7. **Tax rates**: postcode/city silently dropped; no geo-scoped rates. *(F-P2-03)*
8. **Customers**: no create/delete/import. *(F-P2-09)*
9. **Reconciliation** is count-only, not self-healing, and mis-counts archived rows (phantom drift); webhooks have no retry. *(F-P1-13)*
10. **Scale**: everything runs inline in one web process; no cursor, no resume, no progress. *(F-P1-16, F-P2-07)*

---

## Approximate completion — and how it's calculated

**Implementation completeness of the promised-core + daily-operations surface ≈ 45%.** Method: average the 16 core-workflow axes from [AUDIT-SCORECARD.md](AUDIT-SCORECARD.md) (onboarding, connection, product, order, customer, coupons, reviews, store-settings, shipping, taxes, payments, digital, portal, sync, error-recovery, team) — deliberately **excluding** infra/RTL/UX axes and **excluding** out-of-scope WordPress-CMS features: (45+60+30+50+45+45+65+55+25+55+45+55+75+35+25+35)/16 ≈ **46 → ~45%**. Each axis scores "usable-from-dashboard by a real operator." **This figure measures implementation only; the absence of a live WooCommerce store does *not* reduce it** — the gaps that pull it to 45% are missing/broken code (thin product editor, unusable shipping, coupon-edit data loss, no team management), not the fact that it's unverified.

**Verification status is a separate axis — not a second completeness number: 0% of SaaS↔WooCommerce round-trips are runtime-verified.** What *is* proven is the local boot chain: install, typecheck, lint, dashboard build, php-lint, a clean 26-migration schema, RBAC seed, and the **393/393** unit/integration suite (RV-12). Every WooCommerce round-trip is unverified for lack of a live store (RV-10). This is a **release gate**, not a measure of how much is built.

So the message is not "45% built vs 10% done." It is: **~45% of the core is implemented, and that ~45% is ~0% proven against WooCommerce.** A substantial amount exists; almost none of the WooCommerce-facing behavior has been *demonstrated* to work.

*(Feature-count completeness would read higher — many screens exist — which is why it's the wrong metric. Core-workflow readiness decides wp-admin replacement.)*

---

## Shortest path to a usable MVP
The dependency-ordered plan is in [MVP-REMEDIATION-PLAN.md](MVP-REMEDIATION-PLAN.md). The critical path:

**Phase 0** — stand up a **live WooCommerce test store** + a **background worker** + a crash sweeper (nothing else can be trusted or operated without these). → **Phase 1** — add an **email transport** (the single highest-leverage task: it unblocks password reset, digital delivery, portal links, and notifications at once), then password reset, team invite, and multi-store. → **Phase 2** — real product fields + categorization, order/refund **live-verification**, and actually wiring compare-and-set. → **Phase 4** — event-driven digital auto-fulfillment + email delivery + expired-code exclusion. → **Phase 5** — deletion propagation, incremental sync cursor, and self-healing reconciliation. Phase 3 (shipping/tax/coupon fixes) runs in parallel with Phase 2.

Reaching a credible **internal beta** means completing Phases 0–2 and 4–5 and closing the five critical escapes — realistically a **multi-week program**, gated at every step by verification against a live store.

---

## The delta between current state and the product promise
The promise (`docs/status.md`, `docs/PRODUCT_OVERVIEW.md`): *"feature-complete, pilot-ready v1.0.0"* — an Arabic-first dashboard that replaces wp-admin for daily WooCommerce operations, with idempotent write-back, money-safe refunds, and digital fulfillment.

The reality:
- **"Feature-complete" overstates it.** Many features are present as *screens and endpoints* but incomplete as *workflows* — shipping (no locations/cost), products (7 fields, no categorization), coupons (edit data-loss), team (read-only), automations (manual CLI only), digital delivery (no email).
- **"Pilot-ready" is not yet true.** Nothing is runtime-verified against WooCommerce; a pilot store would immediately hit the P0/P1 blockers (password recovery, auto-fulfillment, shipping, single-operator).
- **What genuinely matches the promise:** the thin-connector architecture, the command-outbox design, the money-safe refund *design* (double-charge guards, atomic connector claim — pending live-gateway proof), the digital-code engine's no-double-sell invariant, tenant isolation, and a real Arabic-first RTL dashboard. This is a solid foundation, honestly built (no fake data), but it is an **alpha foundation**, not a pilot-ready product.

**One-line verdict:** *A real, well-architected alpha with a strong digital-fulfillment core and an honest dashboard — but it is not yet a wp-admin replacement: several core daily workflows are missing, defective, or manual, and not a single WooCommerce round-trip has been proven to work end-to-end.*

---
### Deliverables in this folder
[EXECUTIVE-SUMMARY.md](EXECUTIVE-SUMMARY.md) · [FEATURE-COVERAGE-MATRIX.md](FEATURE-COVERAGE-MATRIX.md) · [USER-JOURNEYS.md](USER-JOURNEYS.md) · [ESCAPE-AUDIT.md](ESCAPE-AUDIT.md) · [FUNCTIONAL-FINDINGS.md](FUNCTIONAL-FINDINGS.md) · [CRUD-MATRIX.md](CRUD-MATRIX.md) · [SYNC-AUDIT.md](SYNC-AUDIT.md) · [RUNTIME-VERIFICATION.md](RUNTIME-VERIFICATION.md) · [MVP-REMEDIATION-PLAN.md](MVP-REMEDIATION-PLAN.md) · [AUDIT-SCORECARD.md](AUDIT-SCORECARD.md) · [EVIDENCE-LEDGER.md](EVIDENCE-LEDGER.md)
