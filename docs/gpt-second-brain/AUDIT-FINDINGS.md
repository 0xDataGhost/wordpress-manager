# Audit Findings & Remediation — 2026-07-27

> Living list. Mark items DONE as you fix them. Companion: `PROJECT-BRIEF.md`.
> Source: 5-agent aggressive audit (WP plugin, API auth/tenancy, API business
> logic, dashboard, infra/CI). Only verified findings are listed.

## Verdict

No CRITICAL. **No cross-tenant IDOR and no SQL injection** across ~66k LOC.
4 HIGH to close before "production-hardened". Core crypto, tenant isolation,
and concurrency (SaaS side) are genuinely strong.

## Confirmed strong (don't "fix" these — they're correct)

- Tenant isolation: `storeId` always from JWT/connector context, never client input.
- JWT alg-pinned HS256, distinct secrets, refresh rotation + reuse-detection revoke.
- API keys 256-bit + SHA-256 + timingSafeEqual; connector key at rest AES-256-GCM.
- Digital codes never plaintext; keyed-HMAC fingerprints with enforced key separation.
- SaaS-side concurrency: `FOR UPDATE SKIP LOCKED`, atomic status updates, refund
  partial-unique index (`drizzle/0025`); money is `numeric`.
- Plugin: `$wpdb->prepare()`, admin nonce+capability checks, gateway-secret stripping,
  server-side refund re-validation, constant-time HMAC.
- No committed secrets; `.env` gitignored; CORS boot-guard blocks `*`+credentials in prod.

## Findings (ranked)

| # | Sev | Area | Issue | Location | Status |
|---|-----|------|-------|----------|--------|
| 1 | HIGH | Plugin/money | Refund **double-charge race** — lockless check-then-act on idempotency key; concurrent same-key requests → two gateway refunds | `class-saas-connector-orders.php:236-303` | ✅ FIXED (P0.1: atomic ownership claim; refund key now required) |
| 2 | HIGH | API auth | Inbound webhooks **bearer-key-only**; HMAC the plugin sends is never verified | `webhooks.routes.ts` + `authenticate-connector.ts` | ◑ PARTIAL (P0.2) — signed routes now HMAC-verified (bounded 300s freshness, not single-use). **Follow-up:** `POST /wp/products/sync` is a mutating connector route still bearer-only — no current caller (the plugin's api-client never calls/signs it); enforceable later without a plugin break since any future call goes through the signing `post()`. |
| 3 | HIGH | Deploy | CI **swallows migration failures** (`2>/dev/null \|\| … \|\| echo`) → API restarts on mismatched schema, no alert | `.github/workflows/deploy.yml:73-81` | ✅ FIXED (P0.3: `scripts/remote-deploy.sh` gate + test) |
| 4 | HIGH | Supply chain | Vulnerable prod deps + **no `npm audit` gate** | both `package.json` + CI | ◑ PROD HIGH GATE COMPLETE w/ documented exceptions (P0.4) — see below |
| 5 | MED | Dashboard | Access **and** refresh JWT in `localStorage` → future XSS = persistent hijack | `src/lib/auth-storage.ts` | OPEN |
| 6 | MED | Plugin | Replay protection **opt-in** — idempotency no-ops without header; nothing enforces it on mutating routes | `signature`+`idempotency` php | OPEN |
| 7 | MED | API auth | Rate limiter **fails open** on Redis error → brute-force protection off during outage | `rate-limit.ts:84-87` | OPEN |
| 8 | MED | API auth | Login **timing side-channel** (bcrypt only runs if user exists) → email enumeration | `auth.service.ts:115-130` | OPEN |
| 9 | MED | Deploy | Prod migrations auto-run on every push to `main`, no backup/rollback gate; no least-privilege `permissions:` block | `deploy.yml` | OPEN |
| 10 | MED | Dashboard | No CSP/security headers (`vercel.json`); no top-level `ErrorBoundary` (one page error blanks SPA) | `vercel.json`, `App.tsx` | OPEN |
| 11 | LOW | Plugin | `uninstall.php` never drops idempotency table → customer PII orphaned in DB | `uninstall.php:9-13` | OPEN |
| 12 | LOW | API | `/health` leaks dep error text (SaaS) and connection/version state (plugin) to anon | `health.service.ts`, plugin `rest.php` | OPEN |
| 13 | LOW | API | `bulkUpdateProducts` skips the per-item ownership check used elsewhere in module | `product-write.service.ts:200-233` | OPEN |
| 14 | LOW | API | `POST /reconciliation/run` (side-effecting) gated by read-only `settings.view` | `reconciliation.routes.ts:12` | OPEN |
| 15 | LOW | API | Egress SSRF guard doesn't resolve-and-pin DNS (rebinding); webhook POSTs unthrottled; auth primitives (`jwt/password/middleware`) untested | `wp-client.ts`, `webhooks.routes.ts` | OPEN |
| 16 | LOW | Misc | Media sideload SSRF (mitigated); SSH host-key TOFU in deploy; API key plaintext in `wp_options` (accepted WP limit) | various | OPEN |

### Theme behind #1/#2/#6
The README claims "HMAC on every inbound and outbound request, 300s replay
window." It's **half-wired**: SaaS→WP verifies signature but has no nonce cache
and idempotency is optional (#6); WP→SaaS doesn't verify the signature at all
(#2); refund idempotency is lockless at the connector where the gateway charge
happens (#1). Over TLS not trivially exploitable, but the documented guarantee
does not hold as written.

## P0.4 scope note (dependency security)

Precise status:
- **Production-runtime HIGH gate: DONE** (`npm audit --omit=dev --audit-level=high` = 0, both apps).
- **Full dependency audit incl. dev dependencies: PARTIAL** (`--omit=dev` scopes the block to shipped code; dev-tooling highs remain).
- **react-router 6.x moderate open-redirect: OPEN follow-up** (v7 migration; task spawned).
- **Dev-toolchain highs (eslint 10, vite 8): documented exceptions** (non-blocking CI warnings).

**"Production-runtime HIGH gate complete with documented exceptions"** — NOT "all
dependency findings closed". The CI gate runs `npm audit --omit=dev
--audit-level=high` (blocking) + a non-blocking full audit. `--omit=dev` scopes
the block to what actually ships/runs; it does **not** close dev-tooling highs.
Fixed: critical `tar` (via `bcrypt@6`, drops `node-pre-gyp`+`tar`), `drizzle-orm`
SQLi (→`0.45.2`, verified: typecheck/tests/build/empty migration-gen diff).
**Documented exceptions (separate follow-ups, not closed):**
- **react-router 6.x moderate open-redirect** (prod-reachable; every 6.x is
  affected — 6.30.2–4 moderate, ≤6.30.1 high). Fix = **react-router v7 migration**
  (own PR/task). Pinned to `^6.30.4` (least-bad) meanwhile.
- **Dev-toolchain majors** (eslint 10, vite 8) — dev-only advisories; surfaced as
  non-blocking CI warnings, deferred to their own upgrade PRs.

## Remediation plan

**P0 — before next release**
1. (#1) Lock the connector refund find-or-create (row lock / transaction, or UNIQUE on idempotency key).
2. (#4) `npm audit fix`; bump `drizzle-orm`≥0.45.2, `react-router-dom`>6.30.4, `bcrypt`/`tar` chain; add `npm audit --audit-level=high` to CI for both apps.
3. (#3) Single `npm run db:migrate` step whose real exit code gates the restart.

**P1 — this sprint**
4. (#2/#6) Verify signature + timestamp window on connector webhook/mutating routes (`verifySignature` exists), or correct the docs.
5. (#7/#8) Fail-closed rate limiting for `auth:login`/reveal buckets; constant-time dummy bcrypt on missing-user path.
6. (#9/#10) `pg_dump`/approval gate before prod migrations + `permissions: { contents: read }`; add CSP/HSTS headers to `vercel.json` + top-level `ErrorBoundary`.

**P2 — hardening backlog**
7. (#5) localStorage vs httpOnly-cookie refresh token (product decision). (#11) drop table in `uninstall.php`. (#12–#16) redact `/health`, add bulk-update ownership check, bump reconciliation to `settings.edit`, resolve-and-pin DNS, add auth-primitive regression tests.
