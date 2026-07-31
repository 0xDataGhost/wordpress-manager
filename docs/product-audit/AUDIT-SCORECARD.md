# AUDIT SCORECARD

Scores are **implementation readiness for daily wp-admin-replacement**, 0–100 — how much of each workflow a real operator can actually complete from the dashboard, judged from the code. They are **not** raised or lowered by verification: verification is a **separate release gate**. **Update (RV-15, 2026-07-28):** that gate is now **partly lifted** — a disposable local WooCommerce stack runtime-verified **20/20 core connector round-trips** (connect, sync, product/order/coupon round-trips, record-only refund, echo, CAS-409, idempotency, offline+manual-retry; see WOOCOMMERCE-E2E-RESULTS.md). **Further update (F-P1-16 / RV-17, 2026-07-29):** a real background **worker** with automatic command retry/recovery + a sweeper was implemented and runtime-verified (E2E-17 auto-recovery, no duplicate action) — this is new *implementation*, so **error-recovery rises 25 → 40**. Other axes stay low: the E2E confirmed the connector *works*, but product 30, shipping 25, sync 35, and scale 20 remain low because of missing/broken code and the still-inline webhook/sync/fulfilment execution (only the WP-command path moved onto the worker). Still-unverified: live-gateway money movement, customer/review/shipping/tax/gateway writes, variations, media, deletion propagation. **Do not average these into a single number** — core-workflow axes matter far more than feature count; the relevant aggregate is the wp-admin-replacement axis at the bottom and the completion-% method in EXECUTIVE-SUMMARY.

Legend: score / **biggest blocker** / what's needed to reach 80%.

| # | Axis | Score | Biggest blocker | To reach 80% |
|---|------|:---:|-----------------|--------------|
| 1 | Application boot | **85** | Redis hard-required; no ErrorBoundary; inline execution | Verified full boot in CI; ErrorBoundary; a worker process |
| 2 | Onboarding | **60** | Single-operator (no team); no email verify — password reset ✅ done | Team onboarding; email verification |
| 3 | Store connection | **60** | Handshake unverified; no auto initial sync | Live-verified connect + auto first sync |
| 4 | Product management | **30** | Thin editor; no SKU/sale/tax; no category assignment; blind variations | Full fields + categorization + variation read/edit, live-verified |
| 5 | Order management | **50** | No manual create/line-edit/address; view+status+notes only | Order editing + addresses + line-item refund |
| 6 | Customer management | **45** | No create/delete; edit is address/name/phone only | Create/delete + import, live-verified |
| 7 | Coupons | **45** | Edit wipes min/max spend; restrictions no UI | Fix edit bug; restriction UI; live-verify |
| 8 | Reviews | **65** | No content edit / hard delete / verified-buyer | Add moderation depth; live-verify |
| 9 | Store settings (general/tax/gateway) | **55** | Missing locations/thresholds; gateway secrets in wp-admin | Cover routine settings; live-verify read-backs |
| 10 | Shipping | **25** | Zone locations + method cost not settable; enable no-op | Location/cost UI + working enable, live-verified |
| 11 | Taxes | **55** | postcode/city silently dropped; no import | Fix geo fields; live-verify |
| 12 | Payments | **45** | Only enable/title/desc; secrets by design in wp-admin | Non-secret per-gateway config; live-verify toggles |
| 13 | Digital fulfillment | **55** | No email delivery; expired codes sellable; inline fulfilment has no retry/reliability | Email transport; expiry filter; worker-backed reliability + scheduler; live order-event verify |
| 14 | Customer portal | **75** | Access link never auto-sent | Auto-send link (needs email); UI runtime check |
| 15 | Sync reliability | **35** | Inline; no cursor; 10k truncation; deletions/CAS gaps | Worker; cursor+resume; delete propagation; wire CAS; live-verify |
| 16 | Error recovery | **40** ⬆ | ✅ command auto-retry + sweeper (RV-17); still: sync crash zombies, non-healing reconciliation | Extend sweeper to `sync_jobs`; healing reconciliation |
| 17 | Team & permissions | **35** | Read-only roles; no invite → single-operator (enforcement is strong) | Invite + role assignment UI on the existing RBAC |
| 18 | Dashboard UX | **65** | No ErrorBoundary/unsaved-guard/global toast | Add those; strong kit otherwise |
| 19 | RTL / Arabic readiness | **80** | No i18n framework/English fallback (by design) | Already at bar for Arabic-first; i18n only if multi-lang wanted |
| 20 | Scale readiness | **20** | Inline execution; 10k cap; full re-pull; no workers | Workers + cursor + pagination-to-completion + progress |
| 21 | **wp-admin replacement** | **35** | 5 critical-blocker escapes; nothing live-verified | Close critical escapes; verify core round-trips on a live store |

## Axis evidence & path to 80% (details)

**1 · Application boot — 85.** Evidence: RV-01..09 + RV-12 all green — install/typecheck/lint/dashboard-build/php-lint; 26 migrations apply cleanly on an empty DB → 38 tables; RBAC seed correct; 393/393 tests; and the **runtime-verified API boot + both health endpoints + onboarding smoke (RV-09)**. Deduction for the missing ErrorBoundary (F-P1-14); the no-worker gap is now **partly closed** — a background worker exists for the WP-command path (F-P1-16 / RV-17), though webhook/sync/fulfilment are still inline. *80% = a green CI boot + a worker (all hot paths) + ErrorBoundary.*

**2 · Onboarding — 60** (was 45). Register/login/refresh are solid Postgres flows (SA1-01..05), and **password reset is now implemented, hardened, and runtime-verified (F-P0-01 ✅ done, RV-13/RV-14)** — atomic reset transaction, production-mandatory SMTP, real email verified via Mailpit + a browser flow; the former stub is closed (best-effort delivery is a documented reliability caveat → F-P1-16). Remaining drags: no email verification, and the product is still single-operator (F-P1-07). *80% = team onboarding + email verification.*

**3 · Store connection — 60.** Key gen/rotate/disconnect and the connect/verify/status code paths are complete (SA1-13..18) but unverified without a live site, and there's no auto initial sync (SA1-21). *80% = a live-verified handshake + auto first sync.*

**4 · Product management — 30.** The lowest core axis. Create-local + manual publish work (SA2-23/24), but the editor is 7 fields, there's no SKU/sale/tax/dimensions, **no way to assign a product to a category** (F-P1-11), variations are write-blind (F-P2-01), and bulk is API-only (F-P2-02). *80% = a real product editor + categorization + variation management, live-verified.*

**5 · Order management — 50.** Good list/detail/status/notes/refund (SA3-01..18), but no manual creation, line-item edit, order-address view, or line-item refund (F-P2-04). Adequate for triage, not full management. *80% = order editing + addresses.*

**6 · Customer management — 45.** View/metrics/address-edit work (SA3-40..43); no create/delete/import (F-P2-09). *80% = full CRUD + import.*

**7 · Coupons — 45.** Create is complete (SA3-60) but **edit silently destroys min/max spend** (F-P1-01) and restrictions have no UI (F-P2-05). *80% = fix edit + restriction UI.*

**8 · Reviews — 65.** Moderate/reply/list/filter complete (SA3-80..83); missing edit/hard-delete/verified-buyer (F-P3-02). *80% = moderation depth + live-verify.*

**9 · Store settings — 55.** General/tax-settings/gateway-toggle round-trip in code (SA4-04..32); several routine settings missing (F-P2-11). *80% = cover routine settings + verify read-backs live.*

**10 · Shipping — 25.** Second-lowest. Zones/methods CRUD exists but **you can't set zone locations or method cost, and the enable toggle is a no-op** (F-P1-10) — dashboard shipping is non-functional. *80% = location + cost UI + working enable, live-verified.*

**11 · Taxes — 55.** Settings + rate CRUD work; **postcode/city are silently dropped** (F-P2-03); no import. *80% = fix geo fields.*

**12 · Payments — 45.** Enable/disable + title/description only; secrets in wp-admin by design (SA4-31..34). *80% = non-secret per-gateway config + verified toggles.*

**13 · Digital fulfillment — 55.** The engine is genuinely strong — no double-sell, sound crypto/dedupe, correct refund-release rules (SA5-06/07/13). Per-order auto-fulfilment **does fire automatically and synchronously on order events** (`applyOrderDigitalSideEffects`, inline at the webhook + SaaS order paths — not CLI-dependent). The real gaps are: **email/WhatsApp delivery are placeholders with no email infra** (F-P1-06), **expired codes are sellable** (F-P1-02), the inline fulfilment has **no background reliability/retry** (F-P1-16), and the periodic alerts/batch sweeps need a **scheduler** (F-P1-17). *80% = email delivery + expiry filter + worker-backed reliability + a scheduler, live order-event verified.*

**14 · Customer portal — 75.** The highest non-infra axis: token lookup, atomic reveal, copy-logging, RTL, states, `no-referrer` are all complete (SA5-18..22). Only gap: the link is never auto-sent (F-P1-06 upstream). *80% = auto-send on delivery.*

**15 · Sync reliability — 35.** Excellent outbox/idempotency/echo design, but inline execution (F-P1-16), no cursor (F-P2-07), 10k truncation (F-P1-03), deletion gaps (F-P1-05), and unused CAS (F-P1-12). *80% = worker + cursor + delete propagation + wired CAS, live-verified.*

**16 · Error recovery — 40 ⬆ (was 25).** **Update (2026-07-29, F-P1-16 / RV-17):** SaaS→WP commands now **auto-retry** transient failures and a **sweeper** recovers stale in-flight / due-retry commands (atomic claim; E2E-17 auto-recovery with no duplicate action). Still open: **sync** crash zombies have no sweeper yet (F-P1-04 covers `wp_commands` now, not `sync_jobs`), and reconciliation is still non-healing + miscounting (F-P1-13). *80% = extend the stale-state sweep to sync + healing reconciliation.*

**17 · Team & permissions — 35.** Backend enforcement is a genuine strength (122 guards; seed verified RV-08) but management is absent → single-operator (F-P1-07). *80% = invite + role assignment UI.*

**18 · Dashboard UX — 65.** Strong shared kit (loading/empty/error/confirm/pagination/debounce/RTL/theme, real charts), undercut by no ErrorBoundary (F-P1-14) and no unsaved-changes guard (F-P3-03). *80% = ErrorBoundary + unsaved guard + toast.*

**19 · RTL / Arabic — 80.** RTL is global and correct; Arabic is complete and idiomatic. The only "gap" (no i18n framework/English fallback) is a deliberate Arabic-first choice, so this axis is effectively at bar for its intended market. *Already ~80%.*

**20 · Scale readiness — 20.** The lowest axis. Everything runs inline in one web process; syncs cap at 10k and full-re-pull each time; no workers, no progress, no resume (F-P1-16, F-P1-03, F-P2-07). *80% = workers + cursor + pagination-to-completion + progress tracking.*

**21 · wp-admin replacement — 35.** Five critical-blocker escapes (password recovery, team, roles, automations, multi-store — see ESCAPE-AUDIT) plus unusable shipping/thin products, and **nothing verified against a live store**. It replaces wp-admin today only for a narrow single-operator slice (view orders, moderate reviews, toggle gateways, manage digital codes manually). *80% = close the critical escapes and runtime-verify the core WooCommerce round-trips.*

## How to read this scorecard
The infrastructure and design axes score well (boot 85, portal 75, RTL 80, UX 65) — this is not vaporware. But the **axes that decide whether a store manager can actually run their shop from here** are low: product management 30, shipping 25, error recovery 25, scale 20, sync 35, team 35, and the wp-admin-replacement axis 35. A high boot score does not offset a low product/shipping/sync score, because a store manager lives in those workflows every day.
