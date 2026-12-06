# Avenoris Multi-tenant Backend

This document records the tenant/security implementation, which is unchanged.
The old React UI is no longer part of the active application; the current
same-origin product client is in `deploy/os`. The frontend contract is
[`AVENORIS-BACKEND-API.md`](./AVENORIS-BACKEND-API.md).

## Architecture

- **Session is the tenant boundary.** `business_id` is never taken from a path,
  query or request body. `activeMembership()` reads
  `sessions.active_business_id` and verifies an active membership.
- **D1 schema** lives in `deploy/db/migrations/0001_multitenant.sql`. Every
  tenant-owned table has `business_id`, constraints and a business-leading
  index.
- **Roles**: `platform_owner` is on `users`; `owner` / `member` is on
  `business_memberships`. Platform ownership is aggregate-only and never
  implies tenant membership.
- **Passwords**: PBKDF2-SHA-256, 210,000 iterations, per-user salt. Only the
  encoded hash is stored.
- **Sessions**: random 32-byte token; only the SHA-256 token hash is stored in
  D1. The cookie is `__Host-avenoris_session`, HttpOnly, Secure,
  SameSite=Lax, seven days. A separate CSRF token is required for mutations.
- **Origin**: mutations require an exact `Origin` match with `APP_ORIGIN`.
- **Audit**: account creation, login/logout, business creation/update,
  membership add, business status changes, AI task creation/decision and
  tenant switches write audit/activity rows.
- **AI**: `POST /api/business/ai/execute` requires a session, active business,
  `ai.execute`, CSRF and an enabled agent row. It creates and audits a task
  before the provider call, records success/failure usage per business, closes
  failed tasks and preserves approval gates. `GET /api/business/ai/status`
  returns only safe configuration metadata.
- **Bot City**: `GET /api/business/bot-city` is a read-only projection of stored
  agents and tasks. It documents unavailable measurements (progress, per-agent
  activity, movement) instead of simulating them.
- **Legacy operator route**: `/api/ai/execute` remains present but is disabled
  unless `AVENORIS_LEGACY_AI_ENABLED=true` and is protected by an operator
  bearer token. It is not part of the new frontend contract.

## Deployment status

No deployment, publication, remote D1 migration or production configuration
change was performed by the frontend-separation task. The preview D1 resource
was previously provisioned under binding `DB`; a deploy is required before that
binding is active in a Worker.

`bun run build:deploy` produces one self-contained Worker bundle and a prefixed
`build/deploy/public/os` asset tree. `sites.manifest.json` points at those
generated paths; the Worker keeps no `env.ASSETS` dependency. No production
deployment was performed from this workspace; the old site remains online until
an authorized deployment. The old React frontend is preserved only in the
complete backup:

```
.backups/avenoris-2026-12-03-pre-backend-only.tar.gz
```

To deploy later (with explicit authorization):

1. Apply `deploy/db/migrations/0001_multitenant.sql` through the Sites/D1
   administrative path or Wrangler.
2. Deploy the Worker manifest so `DB` and the `tenant/*` modules are attached.
3. Set `APP_ORIGIN` to the exact public origin.
4. Configure AI only with server-side `CLOUDFLARE_ACCOUNT_ID`,
   `CLOUDFLARE_AI_TOKEN` and an allowlisted `AI_MODEL`.
5. Promote platform owners only through a controlled database/admin procedure;
   there is no default owner password or public owner registration.

## Offline checks

```bash
bun run check:tenant
bun run check:ai
bun run typecheck
bun run build
bun run check:dashboard
bun deploy/check-unslop.mjs
```

`check:tenant` uses an in-memory SQLite D1 adapter and a fake AI provider. It
never reaches the internet. It covers two isolated tenants, query/switch
attempts, session cookies, CSRF, owner 403, member permissions, team add,
approvals, settings profile preservation, concurrent onboarding, inactive
businesses, AI usage isolation, Bot City isolation, simulated provider failure
and failure-closed behavior without a D1 binding.

## Not yet customer-ready

- No email verification and no password reset. Both require a transactional
  email provider and token tables.
- Team management adds an existing account as a read-only member. There is no
  consent-based email invitation or permission editor yet.
- Rate limiting is isolate-local memory. Production needs a durable limiter.
- The platform owner has aggregate business visibility and status management,
  but not account administration or tenant impersonation.
- Workflows are tenant-scoped, owner-managed and execute real AI steps with
  durable runs, atomic approval decisions and stale-run closure. Execution is
  synchronous, not a background queue. Integrations remain schema-only; external
  connectors are not implemented.
- Tasks have no priority/progress columns and activities have no `agent_id`.
- There is no durable realtime transport; Bot City clients should poll the
  read-only projection conservatively.
