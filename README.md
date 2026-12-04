# Avenoris Backend

Avenoris is a **backend-first AI Operating System**. This repository contains the
Avenoris brain only: the API Worker, the multi-tenant account system, the AI
Engine, the seven agent profiles, task and approval handling, D1 persistence and
the Bot City data contract.

The old React website, marketing site, dashboards, demo fixtures and frontend
design system have been removed from the active application. A new frontend is
being built independently and must use the authenticated API contract in
[`docs/AVENORIS-BACKEND-API.md`](docs/AVENORIS-BACKEND-API.md).

## What is preserved

- Central AI Engine with provider registry, Cloudflare Workers AI adapter,
  model allowlist, validation, output limits, timeout, rate limiting and safe
  error handling.
- Seven agents: Research, Assistant, Sales, Operations, Developer, Support and
  Scheduling, with server-side roles, capabilities, permissions, system prompts
  and approval policies.
- Task creation, execution, status history, approval gates and failure closure.
- Session authentication, PBKDF2 password hashing, `__Host-` cookies, CSRF,
  exact-origin checks, rate limits, platform/business roles and tenant isolation.
- D1 schema and migration for users, businesses, memberships, sessions, agents,
  tasks, activities, workflows, integrations, AI usage and audit logs.
- Worker routes, owner administration and the legacy operator-only AI surface.
- A read-only `/api/business/bot-city` projection based on real stored agent and
  task data. It does not invent movement, conversations, progress or activity.

## Run locally

Requirements: Bun (the Freebuff desktop runtime provides it) and no credentials.

```bash
bun run dev
```

The server listens on `http://127.0.0.1:8787` and uses an **in-memory** SQLite D1
adapter with the real migration applied. Data disappears when it stops. It
prints:

- `http://127.0.0.1:8787/dashboard` — local inspection dashboard (create a
  fresh in-memory workspace; **Owner data** shows and downloads every record the
  session can read as JSON, without passwords, sessions, CSRF tokens or provider
  secrets)
- `http://127.0.0.1:8787/api/health` — backend-only status
- `http://127.0.0.1:8787/api/ai/status` — provider/model/agent diagnostics
- `http://127.0.0.1:8787/docs/AVENORIS-BACKEND-API.md` — the API contract

No external AI provider is called and no AI key is required. The account API can
be exercised locally with a real registration and cookie session. The local
harness is a developer tool, not a product frontend and not a deployment target.

## Verification

```bash
bun run check:tenant   # 124 tenant, auth, approval, Bot City and isolation checks
bun run check:ai       # AI engine, allowlist, limits, approval and telemetry checks
bun run typecheck      # backend integrity + Worker graph (no TypeScript source remains)
bun run build          # bundles the backend Worker graph to build/worker.js
bun run check:dashboard # starts the local dashboard and checks its HTTP surface
```

`typecheck` is intentionally an integrity check rather than a TypeScript
compiler run: the removed frontend was the only TypeScript source in the active
tree. It verifies the preserved schema, agents, route handlers, frontend
independence and that the Worker modules bundle.

Optional live smoke test against an existing backend origin:

```bash
bun deploy/check-live.mjs https://your-backend.example
```

## Repository layout

```
deploy/
  worker.js                 Worker entry, AI Engine, seven agent definitions
  tenant/auth.js            sessions, PBKDF2, CSRF, origin and validation
  tenant/routes.js          authenticated API handlers
  tenant/bot-city.js        read-only Bot City projection (real stored data)
  tenant/store.js           tenant-scoped D1 access layer
  tenant/local-d1.mjs       shared local SQLite D1 adapter (dev/tests only)
  empty-assets/             non-frontend sentinel for backend-only deploys
  db/migrations/            preserved D1 schema
  check-tenant.mjs           tenant/auth/API integration checks
  check-ai.mjs              AI Engine checks
  check-backend.mjs         backend integrity/typecheck
  check-dashboard.mjs       local dashboard HTTP/secondary smoke check
  build-backend.mjs         backend ESM bundle
  dev-server.mjs            local in-memory backend harness
  dev-dashboard.html        local-only inspection dashboard (not deployed)
  check-live.mjs            backend-only live smoke test
docs/
  AVENORIS-BACKEND-API.md   frontend contract
  MULTITENANT.md            preserved tenant notes
  AI-ENGINE.md              preserved engine notes
sites.manifest.json         Worker-only manifest (empty assets, SPA disabled)
```

## Security boundaries

- The active tenant comes from the server session's `active_business_id`, never
  from a frontend-supplied business ID.
- Session cookies are HttpOnly/Secure/SameSite=Lax; only hashes are stored.
- Mutations require CSRF and an exact `APP_ORIGIN`.
- AI provider credentials, D1 access and system prompts remain server-side.
- Approval gates and tenant isolation are enforced by the Worker and covered by
  the checks above.
- There is no permissive CORS configuration. A separately hosted frontend must
  use the same public origin through a controlled proxy or a reviewed auth/CORS
  change; it must not weaken these controls.

## Backup

A complete pre-separation backup is stored at:

```
.backups/avenoris-2026-12-03-pre-backend-only.tar.gz
```

Its SHA-256 checksum is stored next to it. The backup contains the old frontend,
`vendor/`, deployment files, backend source, migrations and documentation.
`node_modules`, `dist` and `.backups` are generated/ephemeral and are not inside
the archive. Restoring that archive restores the old frontend as well.

## Deployment

This task did **not** deploy, publish, migrate remote D1 or change production
configuration. `sites.manifest.json` now describes a Worker-only deployment
with no SPA fallback and an `assetsDirectory` containing only a non-frontend
sentinel; an authorized deployment would therefore remove previously uploaded
frontend assets rather than silently preserving them. The currently deployed old site remains online
until that deployment or an explicit unpublish.

Any deployment would still require explicit authorization and the normal
secret/migration review.
