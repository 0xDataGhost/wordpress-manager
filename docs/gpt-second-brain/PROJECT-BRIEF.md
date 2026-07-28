# Project Brief — SaaS WooCommerce Operations Dashboard

> Durable reference for the "second brain". Update this when the **architecture**
> changes (not for every code edit). Companion file: `AUDIT-FINDINGS.md`.

## What it is (one paragraph)

A **multi-tenant SaaS** that lets a store operator manage one or more
WordPress/WooCommerce stores from a single dashboard: catalog, orders, refunds,
coupons, customers, reviews, store config, plus a **digital-code fulfillment**
system (selling license/gift codes) and a **customer self-service portal**.
Arabic-first, RTL, light/dark. All business logic lives in the SaaS; the
WordPress plugin is a **thin connector** that only detects events, normalizes
payloads, and executes named idempotent commands.

## Monorepo layout

```
apps/
  api/        Express + TypeScript API   (~34k LOC) — the brain
  dashboard/  React + Vite SPA           (~26k LOC) — the UI
  workers/    BullMQ workers             (scaffold)
plugins/
  wordpress-connector/  PHP plugin       (~5.5k LOC) — the thin connector
packages/shared/        shared types (scaffold)
docs/                   architecture + reports
plan.md / plan2.md / plan3.md  phase-by-phase build plans (source of truth for intent)
```

## Tech stack (verified)

- **API**: Node/Express 4, TypeScript (strict), **Drizzle ORM** on **PostgreSQL**,
  **Redis** (cache + rate limits), **BullMQ** (queues), **Zod** (validation at
  every boundary), **pino** (logging, with redaction), **jsonwebtoken**, **bcrypt**,
  **helmet**, **cors**. Tests: `node:test` via `tsx`.
- **Dashboard**: React 18 + Vite, TypeScript strict, shadcn/Radix UI,
  react-hook-form + Zod, react-router-dom v6, TanStack-style data layer, RTL/i18n.
- **Plugin**: PHP (WP 6.0+, WooCommerce), REST namespace `saas/v1`.

## Runtime facts

- API base URL: `http://localhost:4000`, all business routes under `API_PREFIX=/api/v1`.
  `/health` is at root (no prefix, no auth).
- Dashboard dev server: `http://localhost:5173`; it appends `/api/v1` to `VITE_API_URL`.
- Plugin REST base on the store: `https://<store>/wp-json/saas/v1/...`.

## The connection model (how plugin ↔ API talk)

**One credential does two jobs.** The connector API key
`wpc_<keyId>_<secret>` is BOTH the bearer token (WP→SaaS) AND the shared HMAC
secret (both directions).

- **API key**: `keyId` = public lookup (stored plaintext), `secret` = 256-bit
  (only its SHA-256 hash is stored). Verified constant-time. Shown to the user
  **once**. The full key is ALSO stored **AES-256-GCM-encrypted** so the SaaS can
  sign outbound calls (needs `CONNECTOR_ENCRYPTION_KEY`).
- **HMAC signature**: `base64(HMAC-SHA256("{timestamp}.{body}", secret))`,
  headers `X-Saas-Signature` / `X-Saas-Timestamp`, **300s** replay window.
  (Confirmed byte-for-byte identical between PHP and Node.)

**Direction A — WP → SaaS** (connector calls these, bearer-key auth):
`POST /api/v1/wp/connect | /verify | /disconnect | /sync | /products/sync`
and `POST /api/v1/wp/webhooks/{products|orders|customers}`.

**Direction B — SaaS → WP** (SaaS calls the store, HMAC-signed):
`/wp-json/saas/v1/products`, `/orders/{id}/{status,notes,refunds}`,
`/coupons`, `/customers/{id}`, `/reviews/*`, `/settings/*`, `/shipping/*`,
`/taxes/*`, `/gateways/*`, `/sync/*`, `/counts/{domain}`, plus public
`/health` and signed `/capabilities`.

**Connect flow**: dashboard generates key (status `pending`) → admin enters API
URL + key in WP admin → plugin `POST /wp/connect` with site metadata → SaaS
`markConnected` (status `connected`) → verify/sync.

**Safety mechanisms**: idempotency keys (`X-Saas-Idempotency-Key`), echo
suppression (`X-Saas-Command-Id` → `originCommandId` on webhooks), compare-and-set
(`X-Saas-Expected-Version` → 409 on mismatch). Gateway secrets never leave WP.

## API module map (`apps/api/src/modules/*`)

`auth` · `stores` · `roles`/`rbac` · `products`/`digital-products` · `orders`
(+`orders.wp`) · `customers` · `catalog` (variations/taxonomies/media/bulk) ·
`coupons` · `reviews` · `store-config` · `connections` (`wp.routes.ts`) ·
`webhooks` · `sync` · `wp-commands` (outbox / "Command Center") ·
`digital-inventory` · `digital-delivery` · `digital-reports` ·
`customer-access` (PUBLIC portal, token-gated) · `automations` · `ai`
(OpenAI or deterministic mock) · `notifications` · `audit-logs` ·
`suppliers` · `reconciliation` (drift detect/self-heal) · `dashboard` · `health`.

Standard module shape: `*.routes.ts` → `*.controller.ts` → `*.service.ts`,
with `*.schemas.ts` (Zod), `*.serializer.ts` (never leak internals), `*.test.ts`.

## Conventions (match these when generating code)

- **Immutability**: never mutate inputs; return new objects.
- **Validation**: every mutating route has a Zod schema via `validate` middleware.
  Never trust `req.body`/`params`/`query` shape without it.
- **Tenant scoping (INVARIANT)**: `storeId` comes ONLY from `getAuth(req)` (JWT)
  or `getConnector(req)` (API key) — **never** from client-supplied params/body.
  Every tenant-scoped query filters by that `storeId`.
- **Serializers**: responses go through a serializer; never return raw rows,
  payloads, key material, or idempotency keys.
- **Errors**: typed errors (`UnauthorizedError`, `ValidationError`, …) + central
  error handler; no swallowed catches; no internals leaked to clients.
- **Money**: Postgres `numeric`, never JS float.
- **Secrets**: only from env, validated at boot (fail-fast). Per-purpose keys
  (JWT access/refresh, connector encryption, digital-code encrypt + hash,
  customer-token hash) — never reused across purposes.
- **Files small & feature-organized**; ~200–400 lines typical, 800 max.
- **PHP plugin**: `$wpdb->prepare()` always; admin actions gated by
  `current_user_can` + `check_admin_referer`; escape output / sanitize input;
  gateway credential fields stripped from every response.

## Commands

```bash
# API
cd apps/api
npm run dev            # tsx watch
npm test               # node:test (380 tests)
npm run typecheck && npm run lint
npm run db:migrate     # drizzle
npm run secrets:generate   # all env secrets at once
# Dashboard
cd apps/dashboard
npm run dev            # :5173
npm run build && npm run lint
```

## Current health (as of the audit)

380/380 API tests pass; API + dashboard typecheck & lint clean; dashboard builds
within budget; 23/23 plugin PHP files syntax-clean; HMAC parity confirmed.
Open issues and their priority are in `AUDIT-FINDINGS.md`.
