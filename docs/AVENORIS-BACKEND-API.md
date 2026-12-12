# Avenoris Backend API

**Status:** same-origin product contract  
**Audience:** Avenoris client and backend maintainers  
**Base URL:** `APP_ORIGIN` (for example `https://app.avenoris.example`)  
**API style:** JSON over HTTPS, same-origin session authentication  
**Last updated:** 12 December 2026

This document is the contract for the Avenoris OS client in `deploy/os`. The
client is deployed as same-origin static assets beside the Worker. It must
communicate only through these authenticated HTTP endpoints; it must never
connect directly to D1, read Worker secrets, hold Cloudflare credentials, or call
the AI provider.

The backend is the source of truth for authentication, roles, tenant resolution,
permissions, approval gates, AI execution, usage accounting and audit records.

---

## 1. Architecture boundaries

```
Avenoris OS client (deploy/os, same-origin assets)
        |
        | HTTPS, credentials: include, CSRF header
        v
Avenoris Worker (deploy/worker.js)
        |
        +-- tenant/auth.js     sessions, PBKDF2, CSRF, origin checks
        +-- tenant/routes.js   API contract and authorization
        +-- tenant/store.js    tenant-scoped D1 queries
        +-- AI engine          Cloudflare binding/REST, Groq and Gemini adapters + allowlist
        |
        v
Cloudflare D1 (binding: DB)
```

The Worker is API-first. It does **not** serve the old React application and
returns JSON `404` for non-API paths. The current client is uploaded separately
as static assets by the hosting platform and is not part of the Worker module
graph; it has no `env.ASSETS` dependency.

### Never expose

- `CLOUDFLARE_AI_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID` in client code (it is server configuration)
- `GROQ_API_KEY`
- `GEMINI_API_KEY`
- `AVENORIS_AI_TOKEN`
- D1 credentials, bindings or raw SQL access
- Session cookies to JavaScript (`HttpOnly`)
- System prompts or provider request bodies

---

## 2. Authentication and request rules

### Session cookie

| Property | Value |
| --- | --- |
| Name | `__Host-avenoris_session` |
| Storage | HttpOnly cookie, host-only |
| Lifetime | 7 days |
| SameSite | `Lax` |
| Secure | Required |
| Token storage | Only a SHA-256 hash is stored in D1 |

The frontend must send `credentials: "include"` on every request. The cookie is
not readable from browser JavaScript and must never be copied into local storage.

### CSRF

Every **state-changing** request (`POST`, `PATCH`, `DELETE`) requires:

```http
x-csrf-token: <csrfToken from GET /api/auth/me>
```

`/api/auth/register` and `/api/auth/login` are the only mutations that do not
need an existing CSRF token. They issue the session and the token is available
in the response.

### Origin

Mutations must carry an `Origin` header exactly equal to the server's
`APP_ORIGIN`, or to one entry in `CORS_ALLOWED_ORIGINS`. Other origins are
rejected with `ORIGIN_REJECTED` (403).

A browser panel on an allowed origin gets a CORS preflight answer (204) and
readable JSON replies, including errors. A preflight from any other origin gets
403 and no CORS grant. The allowlist is exact, never `*`, because the session
cookie is sent with credentials. Serve the panel from the same origin as the
API when you can.

### Content type and limits

- Mutations use `Content-Type: application/json`.
- Auth and tenant JSON bodies are limited to 16 KiB.
- AI execution bodies are limited to 12 KiB.
- Prompts: 4,000 characters.
- Additional AI context: 2,000 characters.
- Output: 512 tokens by default, hard cap 1,024.
- Provider timeout: 25 seconds.

### Error envelope

All API errors have this shape:

```json
{
  "ok": false,
  "error": {
    "code": "FORBIDDEN",
    "message": "The agents.read permission is required."
  }
}
```

Common codes:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Body is not valid JSON |
| 400 | `INVALID_EMAIL` / `INVALID_PASSWORD` / `INVALID_NAME` | Validation failed |
| 400 | `INVALID_BUSINESS_NAME` / `INVALID_INDUSTRY` | Business validation failed |
| 401 | `UNAUTHENTICATED` | No valid session |
| 401 | `INVALID_CREDENTIALS` | Wrong email or password |
| 403 | `ORIGIN_REJECTED` | Mutation came from a foreign origin |
| 403 | `CSRF_REQUIRED` / `CSRF_REJECTED` | Missing or wrong CSRF token |
| 403 | `FORBIDDEN` | Role or permission denied |
| 403 | `TENANT_ACCESS_DENIED` | No active membership for that tenant |
| 403 | `BUSINESS_INACTIVE` | Business is not active |
| 404 | `TASK_NOT_FOUND` / `AGENT_NOT_FOUND` | Record not in this tenant |
| 405 | `METHOD_NOT_ALLOWED` | Unsupported method; see `Allow` header |
| 409 | `ALREADY_MEMBER` / `ALREADY_ONBOARDED` | Conflict |
| 413 | `REQUEST_TOO_LARGE` | Body limit exceeded |
| 429 | `RATE_LIMITED` | Auth or AI rate limit reached |
| 500 | `DATABASE_ERROR` / `AI_ENGINE_ERROR` | Sanitized server failure |
| 503 | `DATABASE_NOT_CONFIGURED` / `AI_NOT_CONFIGURED` | Missing server binding/config |

No error response includes prompts, provider tokens, SQL or stack traces.

---

## 3. Roles and permissions

### Platform role

- `user` — normal account.
- `platform_owner` — platform-wide aggregate administration. It does **not**
  grant automatic access to tenant content.

There is no public platform-owner registration. Promotion is an audited
database/admin procedure.

### Business roles

- `owner`
- `member`

### Permission sets

Owner permissions:

```json
[
  "overview.read",
  "agents.read",
  "agents.manage",
  "tasks.read",
  "workflows.read",
  "activity.read",
  "team.manage",
  "settings.manage",
  "usage.read",
  "ai.execute"
]
```

Member permissions:

```json
["overview.read", "agents.read", "tasks.read", "workflows.read", "activity.read", "usage.read"]
```

Permissions are stored server-side on `business_memberships.permissions_json`
and checked by the Worker. The frontend must not invent permissions from UI
state. Treat `GET /api/auth/me` as the current role/permission display source.

### Tenant isolation

The server resolves the active tenant from the **session**. Business IDs in a
query string or body are never trusted for tenant selection. `POST
/api/auth/switch-business` only accepts a business ID after checking an active
membership. All tenant queries include the server-derived `business_id`.

---

## 4. Endpoint index

| Method | Path | Auth | Minimum permission |
| --- | --- | --- | --- |
| GET | `/` | public | — |
| GET | `/api/health` | public | — |
| POST | `/api/auth/register` | public | account only; no workspace |
| POST | `/api/auth/login` | public | — |
| POST | `/api/auth/logout` | session | — |
| GET | `/api/auth/me` | session | — |
| POST | `/api/auth/switch-business` | session + CSRF | active membership |
| POST | `/api/public/workspace-requests` | public | exact origin |
| POST | `/api/public/invitation` | public | single-use token in body |
| POST | `/api/public/invitation/accept` | public | single-use token |
| POST | `/api/business/onboard` | session + CSRF | disabled (410) |
| GET | `/api/business/overview` | session | `overview.read` |
| GET | `/api/business/team` | session | business owner |
| POST | `/api/business/team` | session + CSRF | `team.manage` / owner |
| PATCH | `/api/business/settings` | session + CSRF | `settings.manage` / owner |
| GET | `/api/business/agents` | session | `agents.read` |
| POST | `/api/business/agents` | session + CSRF | business owner |
| PATCH | `/api/business/agents/:key` | session + CSRF | business owner |
| DELETE | `/api/business/agents/:key` | session + CSRF | business owner; exact name |
| POST | `/api/business/agents/:key/pause` | session + CSRF | business owner |
| POST | `/api/business/agents/:key/resume` | session + CSRF | business owner |
| POST | `/api/business/agents/switch` | session + CSRF | business owner |
| POST | `/api/business/agents/:key/tasks` | session + CSRF | owner + `ai.execute` |
| GET | `/api/business/agent-center` | session | `agents.read` |
| GET | `/api/business/agent-events` | session | `agents.read` |
| POST | `/api/business/assistant` | session + CSRF | owner + `ai.execute` |
| GET | `/api/business/assistant/history` | session | `tasks.read` |
| GET | `/api/business/bot-city` | session | `agents.read` |
| GET | `/api/business/tasks` | session | `tasks.read` |
| POST | `/api/business/tasks/:id/decision` | session + CSRF | business owner |
| POST | `/api/business/tasks/:id/cancel` | session + CSRF | business owner |
| POST | `/api/business/tasks/:id/retry` | session + CSRF | owner + `ai.execute` |
| GET | `/api/business/activity` | session | `activity.read` |
| GET | `/api/business/ai/status` | session | `usage.read` |
| POST | `/api/business/ai/execute` | session + CSRF | `ai.execute` |
| GET | `/api/business/ai-usage` | session | `usage.read` |
| GET | `/api/business/memory` | session | `memory.read` |
| POST | `/api/business/memory` | session + CSRF | `memory.write` / owner |
| PATCH | `/api/business/memory/:id` | session + CSRF | `memory.write` / owner |
| DELETE | `/api/business/memory/:id` | session + CSRF | `memory.write` / owner |
| GET | `/api/business/workflows` | session | `workflows.read` |
| POST | `/api/business/workflows` | session + CSRF | business owner |
| POST | `/api/business/workflows/:id/run` | session + CSRF | business owner |
| GET | `/api/business/orchestrations` | session | `workflows.read` |
| POST | `/api/business/orchestrations` | session + CSRF | owner + `ai.execute` |
| GET | `/api/business/orchestrations/:id` | session | `workflows.read` |
| POST | `/api/business/orchestrations/:id/resume` | session + CSRF | owner + `ai.execute` |
| GET | `/api/owner/overview` | session | `platform_owner` |
| GET | `/api/owner/audit` | session | `platform_owner` |
| GET | `/api/owner/requests` | session | `platform_owner` |
| POST | `/api/owner/requests/:id/review` | session + CSRF | `platform_owner` |
| GET | `/api/owner/businesses/:id` | session | `platform_owner` |
| PATCH | `/api/owner/businesses/:id` | session + CSRF | `platform_owner` |
| PATCH | `/api/owner/businesses/:id/agents/:agentId` | session + CSRF | `platform_owner` |
| POST | `/api/owner/businesses/:id/tasks/:taskId/decision` | session + CSRF | `platform_owner` |
| GET | `/api/ai/status` | public | — |
| POST | `/api/ai/execute` | operator bearer | legacy, opt-in only |

`/api/ai/*` is the legacy server-to-server surface. A new browser frontend must
not use it.

### Free cloud AI providers

The Worker never runs a local model. It selects exactly one server-side provider
from `AI_PROVIDER` and rejects any model outside that provider's allowlist.

| `AI_PROVIDER` | Credentials | Default model | Free tier |
| --- | --- | --- | --- |
| `cloudflare-workers-ai` | `env.AI` binding, or `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_TOKEN` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Workers AI daily free allocation |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-20b` | Groq free developer tier |
| `gemini` | `GEMINI_API_KEY` | `gemini-2.5-flash-lite` | Gemini API free tier |

Only the listed models are accepted. If a provider key is missing, the status
endpoint reports the gap and execution fails closed with `AI_NOT_CONFIGURED`;
no provider call is attempted. Provider keys stay on the Worker.

---

## 5. Service endpoints

### `GET /` and `GET /api/health`

Public, secret-free service descriptor. Useful for local inspection and
liveness checks.

```json
{
  "ok": true,
  "service": "avenoris-backend",
  "mode": "same-origin",
  "version": "1.0.0",
  "endpoints": {
    "health": "/api/health",
    "aiStatus": "/api/ai/status",
    "auth": "/api/auth",
    "business": "/api/business",
    "owner": "/api/owner",
    "docs": "/docs/AVENORIS-BACKEND-API.md"
  },
  "message": "Avenoris serves its product client at /os/ and its API at /api/ on the same origin.",
  "checkedAt": "2026-12-03T20:00:00.000Z",
  "runtime": {
    "ai": {
      "configured": false,
      "provider": "cloudflare-workers-ai",
      "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "providerConfigured": false,
      "modelAllowed": true,
      "executionMode": "disabled",
      "reason": "Server-side provider credentials and an allowlisted model are required."
    },
    "database": "configured",
    "frontend": "same-origin"
  }
}
```

`database` is `configured` or `missing`. It never returns a binding object.
`mode: "same-origin"` and `runtime.frontend: "same-origin"` describe the
product service. The Worker module itself still has no `env.ASSETS` dependency:
the platform serves the static client and the Worker serves the API.

---

## 6. Authentication endpoints

### `POST /api/auth/register`

Creates an account only. It never creates a business, workspace, membership or
platform role. Workspaces are provisioned through the gated onboarding flow in
section 7. Supplying `businessName` or `industry` returns
`WORKSPACE_REQUEST_REQUIRED` (400).

**No CSRF token is required** because this creates the first session.

Request:

```json
{
  "email": "owner@example.com",
  "password": "a-long-passphrase-2026",
  "name": "Ada Owner"
}
```

An account without a workspace receives `memberships: []` and
`activeBusiness: null`. The example below shows the shape once an invitation
has been accepted; registration itself never provisions a tenant.

```json
{
  "email": "owner@example.com",
  "password": "a-long-passphrase-2026",
  "name": "Ada Owner"
}
```

Response `201`:

```json
{
  "ok": true,
  "user": {
    "id": "uuid",
    "email": "owner@example.com",
    "name": "Ada Owner",
    "platformRole": "user"
  },
  "memberships": [
    {
      "id": "business-uuid",
      "name": "Padra Barbershop",
      "slug": "padra-barbershop-355492c7",
      "industry": "Barbershops & Salons",
      "status": "active",
      "role": "owner",
      "permissions": ["overview.read", "agents.read", "agents.manage", "tasks.read", "workflows.read", "memory.read", "memory.write", "activity.read", "team.manage", "settings.manage", "usage.read", "ai.execute"]
    }
  ],
  "activeBusiness": {
    "id": "business-uuid",
    "name": "Padra Barbershop",
    "slug": "padra-barbershop-355492c7",
    "industry": "Barbershops & Salons",
    "status": "active",
    "role": "owner",
    "permissions": ["overview.read", "agents.read", "agents.manage", "tasks.read", "workflows.read", "memory.read", "memory.write", "activity.read", "team.manage", "settings.manage", "usage.read", "ai.execute"]
  },
  "activeBusinessId": "business-uuid",
  "csrfToken": "opaque-csrf-token",
  "authMode": "session"
}
```

`Set-Cookie` is the `__Host-avenoris_session` cookie. Password rules are 12–128
characters. Email addresses are normalized to lowercase.

Errors include `EMAIL_IN_USE` (409), `INVALID_EMAIL`, `INVALID_PASSWORD`,
`INVALID_NAME`, `WORKSPACE_REQUEST_REQUIRED` (400) and `RATE_LIMITED`.

### `POST /api/auth/login`

```json
{
  "email": "owner@example.com",
  "password": "a-long-passphrase-2026"
}
```

Response `200` has the same shape as the registration response. The first active
membership is selected as the active business.

Errors: `INVALID_CREDENTIALS` (401), `RATE_LIMITED` (429), `ORIGIN_REJECTED`.

### `GET /api/auth/me`

Requires the session cookie. This is the frontend's bootstrap endpoint.

```json
{
  "ok": true,
  "user": {
    "id": "uuid",
    "email": "owner@example.com",
    "name": "Ada Owner",
    "platformRole": "user"
  },
  "memberships": [],
  "activeBusiness": null,
  "activeBusinessId": null,
  "csrfToken": "opaque-csrf-token",
  "authMode": "session"
}
```

`csrfToken` is returned so the frontend can send the `x-csrf-token` header. It is
not a replacement for authentication and must not be placed in localStorage.

### `POST /api/auth/switch-business`

Requires session, CSRF and an active membership for the requested business.

```json
{ "businessId": "business-uuid" }
```

Returns the updated `me` payload. Cross-tenant IDs return
`TENANT_ACCESS_DENIED` (403). Inactive businesses return `BUSINESS_INACTIVE`.

### `POST /api/auth/logout`

Requires session and CSRF. Deletes the server session and sends a clearing
cookie. Response:

```json
{ "ok": true }
```

---

## 7. Gated onboarding

A public request is inert. It creates no user, business, membership or session.
Only a `platform_owner` can approve it, and only the resulting single-use
invitation can activate the tenant and create the customer owner account.

### `POST /api/public/workspace-requests`

Public, exact-origin POST, rate limited. No CSRF token is required because no
session exists; the exact `Origin` check and validation apply.

```json
{
  "businessName": "Padra Barbershop",
  "contactName": "Sam Padra",
  "email": "sam@padra.example",
  "businessType": "Barbershops & Salons",
  "automationGoal": "Answer common booking questions and draft follow-ups.",
  "notes": "Two chairs, one location."
}
```

`businessType` uses the same eight industry values as the rest of the API.
`automationGoal` is 10–1200 characters; `notes` is optional and at most 1200.

Response `201`:

```json
{ "ok": true, "request": { "id": "request-uuid", "status": "pending" } }
```

One pending request per email is allowed (`REQUEST_PENDING`, 409). A rejected
request can be followed by a new one. Validation errors:
`INVALID_BUSINESS_NAME`, `INVALID_CONTACT`, `INVALID_EMAIL`,
`INVALID_BUSINESS_TYPE`, `INVALID_GOAL`, `INVALID_NOTES`.

### `GET /api/owner/requests`

Platform owner only. Optional `?status=pending|approved|rejected|activated`.
Returns the stored request rows with `businessName`, `contactName`, `email`,
`businessType`, `automationGoal`, `notes`, `status`, `businessId`,
`reviewNote`, `reviewedAt` and `createdAt`.

### `POST /api/owner/requests/:id/review`

Platform owner, session and CSRF.

```json
{ "decision": "approve", "note": "Fit for onboarding." }
```

`reject` closes the request and stores the optional note.

`approve` atomically creates:

- a `businesses` row with `status = 'onboarding'`,
- its seven specialist agent rows,
- one invitation row containing only a SHA-256 token hash,
- the `approved` request state, `business_id`, reviewer and timestamp.

It does **not** create a user, membership, session or active workspace.

Response `201` returns the invitation URL once:

```json
{
  "ok": true,
  "request": { "id": "request-uuid", "status": "approved", "businessId": "business-uuid" },
  "invitation": {
    "email": "sam@padra.example",
    "businessName": "Padra Barbershop",
    "expiresAt": "2026-12-12T10:00:00.000Z",
    "url": "https://app.example/os/#invite=<single-use-token>"
  }
}
```

The URL fragment is never sent to the server. The token expires after 7 days and
is accepted once. Approval is rejected with `REQUEST_ALREADY_REVIEWED` (409) if
the request is no longer pending.

### `POST /api/public/invitation`

Public preview; the token is posted in the body, never in a query string.

```json
{ "token": "<single-use-token>" }
```

Returns only the invited business name, contact name, email and expiry. Invalid,
used or expired tokens return `INVITATION_INVALID` (404).

### `POST /api/public/invitation/accept`

Public, exact-origin POST, rate limited.

```json
{
  "token": "<single-use-token>",
  "name": "Sam Padra",
  "password": "a-long-passphrase-2026"
}
```

For a new email this creates the user, the `owner` membership, the session and
activates the tenant. If the email already has an Avenoris account, the existing
password must be supplied; the route never changes an existing password.

Response `201` is the normal `me` payload and sets `__Host-avenoris_session`.
The request becomes `activated`, the business becomes `active`, and the
invitation is marked accepted. Errors: `INVITATION_INVALID` (404),
`INVALID_NAME`, `INVALID_PASSWORD`, `INVALID_CREDENTIALS` (401),
`ALREADY_MEMBER` (409), `INVITATION_ACCEPT_FAILED` (409).

### `POST /api/business/onboard` (disabled)

Returns `410 ONBOARDING_DISABLED`. A customer can never create a tenant by
calling the API; only an approved invitation can.

### Admin tenant management

`GET /api/owner/businesses/:id` returns a platform-owner cross-tenant view:
business profile, members, agents, newest tasks, activity and usage.

`PATCH /api/owner/businesses/:id` sets `active` or `inactive`.

`PATCH /api/owner/businesses/:id/agents/:agentId` accepts `{ "enabled": true }`
or `false`. Tenant content is never edited by this endpoint; only the agent's
enabled state is changed.

`POST /api/owner/businesses/:id/tasks/:taskId/decision` accepts
`{ "decision": "approve" | "reject" }` for a task that is
`needs_approval`. The decision is recorded as a platform-admin approval and is
audited. Every admin action is written to `audit_log`.

### Surface gates

| Route | Anonymous | Customer | Platform owner |
|---|---|---|---|
| `/app/` | `302` to `/login/` | `302` to `/os/#command` | `302` to `/os/#platform` |
| `/agency/` | `401` | `403` | `302` to `/os/#platform` |
| `/api/owner/*` | `401` | `403` | allowed |

`/app/` and `/agency/` are Worker-owned paths, not static files. `/os/` is the
static app shell and holds no data; every read and mutation is authorized by the
Worker against the session.

---

## 8. Business workspace

All endpoints below use the **session's active business**. A business ID in a
path, query or body is not accepted for tenant selection.

### `GET /api/business/overview`

Permission: `overview.read`.

```json
{
  "ok": true,
  "business": {
    "id": "uuid",
    "name": "Padra Barbershop",
    "slug": "padra-barbershop-355492c7",
    "industry": "Barbershops & Salons",
    "status": "active",
    "createdAt": "2026-12-03T20:49:00.000Z",
    "profile": {}
  },
  "membership": {
    "role": "owner",
    "permissions": ["overview.read", "agents.read", "agents.manage", "tasks.read", "workflows.read", "memory.read", "memory.write", "activity.read", "team.manage", "settings.manage", "usage.read", "ai.execute"]
  },
  "counts": {
    "members": 1,
    "agents": 7,
    "agentsEnabled": 7,
    "tasks": 3,
    "tasksActive": 1,
    "tasksApproval": 1,
    "tasksFailed": 0,
    "workflows": 0,
    "workflowsActive": 0,
    "integrations": 0,
    "integrationsConnected": 0
  },
  "usage": {
    "requests": 1,
    "inputTokens": 180,
    "outputTokens": 64,
    "totalTokens": 244,
    "avgLatencyMs": 820
  },
  "activity": [
    {
      "id": "uuid",
      "kind": "system",
      "detail": "Workspace initialized.",
      "createdAt": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

`business.profile` is a JSON object (`website`, `city`, `teamSize` are the
currently supported onboarding keys). Empty profiles are returned as `{}`.

### `GET /api/business/team`

Business owner only.

```json
{
  "ok": true,
  "members": [
    {
      "id": "user-uuid",
      "display_name": "Ada Owner",
      "email": "owner@example.com",
      "role": "owner",
      "status": "active",
      "created_at": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

### `POST /api/business/team`

Business owner + CSRF. Adds an **existing active account** as a member. There is
no email invitation, consent flow or permission editor yet.

```json
{ "email": "member@example.com" }
```

Response `201`:

```json
{
  "ok": true,
  "members": [
    {
      "id": "owner-uuid",
      "display_name": "Ada Owner",
      "email": "owner@example.com",
      "role": "owner",
      "status": "active",
      "created_at": "2026-12-03T20:49:00.000Z"
    },
    {
      "id": "member-uuid",
      "display_name": "Bob Member",
      "email": "member@example.com",
      "role": "member",
      "status": "active",
      "created_at": "2026-12-03T20:55:00.000Z"
    }
  ],
  "added": "member-uuid"
}
```

Errors: `MEMBER_ACCOUNT_NOT_FOUND` (404), `ALREADY_MEMBER` (409).

### `PATCH /api/business/settings`

Business owner + CSRF.

```json
{
  "name": "Padra Barbershop Updated",
  "industry": "Barbershops & Salons",
  "profile": {
    "website": "https://example.test",
    "city": "Amsterdam"
  }
}
```

If `profile` is omitted, the existing profile is preserved. Response:

```json
{
  "ok": true,
  "business": {
    "id": "uuid",
    "name": "Padra Barbershop Updated",
    "industry": "Barbershops & Salons",
    "status": "active"
  }
}
```

---

## 9. Agents and Bot City

### `GET /api/business/agents`

Permission: `agents.read`. This is the raw tenant agent registry. It contains
stored rows, not a visual simulation.

```json
{
  "ok": true,
  "agents": [
    {
      "id": "agent-uuid",
      "agent_key": "research",
      "name": "Research Agent",
      "enabled": 1,
      "config_json": "{}",
      "created_at": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

Seven rows are provisioned for each business:

| Key | Stored name | Server role |
| --- | --- | --- |
| `research` | Research Agent | Market and account intelligence |
| `assistant` | Assistant Agent | Operator support and intake |
| `sales` | Sales Agent | Revenue prospecting |
| `operations` | Operations Agent | Workflow coordination |
| `developer` | Developer Agent | Software maintenance |
| `support` | Support Agent | Customer operations |
| `scheduling` | Scheduling Agent | Calendar operations |

The server-side agent registry in `deploy/worker.js` adds public capabilities and
permissions. System prompts and approval-trigger internals are never returned.
This raw registry shows the stored `enabled` value; server policy from
`AI_DISABLED_AGENTS` is reflected separately by Bot City's effective `enabled`,
`storedEnabled` and `policyDisabled` fields.

### Agent Center

`GET /api/business/agent-center` returns the tenant roster with stored profiles,
task counters and recent execution events. It is a projection of database rows;
it does not invent activity.

- `POST /api/business/agents` creates a custom agent. The server generates the
  key, enforces the plan limit (24 agents, 12 custom) and stores the new agent
  paused until the owner calls `/resume`.
- `PATCH /api/business/agents/:key` updates the display name, role,
  description, instructions, permission level, daily limit and model choice.
- `POST /api/business/agents/switch` with `{"enabled": true|false}` switches the
  whole workforce. It writes the same `agents.enabled` and
  `agent_configs.enabled` flags the executor reads, never touches a platform
  pause, and writes one audit row plus one agent event per changed agent. A
  body without a boolean `enabled` is rejected with `INVALID_SWITCH`.
- `POST /api/business/agents/:key/pause` and `/resume` change the tenant pause.
- `DELETE /api/business/agents/:key` removes only a custom agent, and only when
  the body `confirmName` equals the stored name. Execution history is kept; the
  agent's current daily quota row is removed with it.
- `POST /api/business/agents/:key/tasks` starts a real task. It requires an
  active agent, a configured provider and `ai.execute`. Without a provider the
  route fails closed and spends nothing.
- `GET /api/business/agent-events?since=...` is the live feed. `since` is the
  opaque `nextCursor` from the previous page; pass it unchanged to get only
  newer events, including events written in the same millisecond.
- `POST /api/business/tasks/:id/cancel` records a cancellation request. A
  provider call stops at the next execution boundary.
- `POST /api/business/tasks/:id/retry` starts a new attempt for a failed agent
  task. It keeps the retry lineage and never retries an n8n approval task.

Every create, update, pause, resume and delete is audited. System prompts and
provider request bodies are never returned.

### Assistant

`POST /api/business/assistant` accepts `{ "instruction": "..." }`. The server
classifies the instruction and either answers directly, starts one agent task,
or starts an orchestration. It stores the real user message and the real result.
A provider failure is stored as an error message; it is never replaced with an
invented answer. `GET /api/business/assistant/history` returns the stored
conversation.

### `GET /api/business/bot-city`

Permission: `agents.read`. A read-only, tenant-scoped projection designed for a
Bot City/agent-floor frontend. It exposes only stored or measurable information
and **does not simulate movement, conversations, progress or activity**.

```json
{
  "ok": true,
  "generatedAt": "2026-12-03T21:01:00.000Z",
  "business": {
    "id": "uuid",
    "name": "Padra Barbershop",
    "slug": "padra-barbershop-355492c7",
    "industry": "Barbershops & Salons",
    "status": "active"
  },
  "historyWindow": 100,
  "fieldAvailability": {
    "agentIdentity": true,
    "agentNamesAndRoles": true,
    "agentStatus": "derived from stored enabled state, server policy and task statuses",
    "currentTask": "the approval task when attention is required, otherwise the newest queued or running task",
    "taskProgress": false,
    "capabilities": "from the server-side agent registry",
    "executionHistory": "recent tasks in the 100-row tenant task window",
    "agentActivityEvents": false,
    "availability": "derived from stored enabled state plus server AI policy",
    "agentManagement": false,
    "approvalRequiredEvents": "derived from stored needs_approval tasks",
    "failedExecutions": "provider/engine failures within the 100-row task window; rejected approvals are counted separately",
    "businessOwnership": true
  },
  "agents": [
    {
      "id": "agent-uuid",
      "key": "research",
      "name": "Research Agent",
      "role": "Market and account intelligence",
      "enabled": true,
      "storedEnabled": true,
      "policyDisabled": false,
      "status": "idle",
      "available": true,
      "capabilities": [
        "Account and market research",
        "Competitor and pricing scans",
        "Source-backed briefs"
      ],
      "permissions": [
        "Read public sources",
        "Read supplied context",
        "Draft research briefs"
      ],
      "currentTask": null,
      "approvalTask": null,
      "recentTasks": [],
      "approvalRequired": false,
      "recentFailedExecutions": 0,
      "recentRejectedApprovals": 0,
      "lastActivityAt": null,
      "taskCountInWindow": 0
    }
  ],
  "recentActivity": [
    {
      "id": "activity-uuid",
      "kind": "system",
      "detail": "Workspace initialized.",
      "createdAt": "2026-12-03T20:49:00.000Z",
      "agentId": null
    }
  ]
}
```

#### Bot City status semantics

| Status | Derivation |
| --- | --- |
| `paused` | Stored agent `enabled` is `0`, **or** the server's `AI_DISABLED_AGENTS` policy disables it |
| `attention` | Agent has a stored task with `needs_approval` |
| `working` | Agent has a stored task with `queued` or `running` |
| `idle` | Effectively enabled, no active or approval task in the current task window |

`enabled` and `available` are the **effective** state (stored enabled and server
policy). `storedEnabled` is the raw `agents.enabled` value and `policyDisabled`
identifies a server-policy pause. Availability is **not** a calendar schedule.

When `status` is `attention`, `currentTask` is the newest stored approval task
and `approvalTask` repeats it. Otherwise `currentTask` is the newest `queued` or
`running` task, and `approvalTask` is `null`. `recentTasks` contains up to five
task summaries, newest first. No prompt, output body or system prompt is
included in this projection.

`lastActivityAt` is the maximum `updated_at` among the agent's tasks in the
100-task window, so approval/failure updates are reflected even when the task
was created earlier.

`recentFailedExecutions` counts tasks closed as failed by a provider/engine
error. `recentRejectedApprovals` counts tasks closed as failed because a human
rejected them. They are deliberately separate: a rejection is a decision, not
an execution failure.

#### Known Bot City data gaps

These are real backend limitations. Do not fabricate them in the frontend:

- **Task progress is not measured.** There is no percentage, step count or
  progress column. `fieldAvailability.taskProgress` is `false`.
- **Bot City's `recentActivity` has no per-agent attribution.** `activities` has
  `business_id` and `detail` but no `agent_id`, so `recentActivity[].agentId` is
  always `null`. The Agent Center separately reads append-only `agent_events`
  rows, which do carry an agent key and task id.
- **No movement, conversations, voice, mood or simulation state exists.** The
  backend must not fake them.
- **No availability schedule/shift table exists.** `available` only reflects
  effective stored/policy enablement.
- **Agent configuration is a separate tenant surface.** The Agent Center routes
  create, edit, pause and delete tenant agents and enforce a server-side
  permission ceiling. Bot City itself stays read-only and a platform pause
  overrides a tenant enable.
- **Manual task creation exists through an agent.** Use
  `POST /api/business/agents/:key/tasks`; it requires an active agent and a
  configured provider. Use `GET /api/business/tasks/:id` for the stored task,
  timeline, cancellation and retry detail.
- **No live streaming endpoint exists.** Poll the read endpoints or add a
  reviewed realtime transport later; do not poll aggressively.
- **History and failure counts use the 100-task window.** They are not all-time
  analytics. `recentFailedExecutions` excludes human-rejected approvals, which
  are exposed separately as `recentRejectedApprovals`.

A future Bot City frontend may safely render agent identity and status, current
task cards, capability panels, approval indicators and recent execution history
from this endpoint.

---

## 10. Tasks

### `GET /api/business/tasks`

Permission: `tasks.read`. Returns the 30 newest tenant tasks. Prompt text is not
included in this list; output is included.

```json
{
  "ok": true,
  "tasks": [
    {
      "id": "task-uuid",
      "agent_id": "agent-uuid",
      "title": "Draft local partnership brief",
      "status": "needs_approval",
      "output": "Draft text…",
      "approval_json": "{\"required\":true,\"reason\":\"…\"}",
      "created_at": "2026-12-03T20:49:00.000Z",
      "updated_at": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

Task statuses: `queued`, `running`, `completed`, `failed`, `needs_approval`.

There is **no priority column**. Do not present priority as measured data. If a
priority field is needed, it must be added to the schema, API and types with a
real source.

### `POST /api/business/tasks/:id/decision`

Business owner + CSRF. Only a task in `needs_approval` can be decided.

```json
{ "decision": "approve" }
```

or

```json
{ "decision": "reject" }
```

Response:

```json
{ "ok": true, "task": { "id": "task-uuid", "status": "completed" } }
```

Rejecting closes the task as `failed`. The decision, actor and timestamp are
stored in `approval_json` and audited.

Errors: `TASK_NOT_FOUND` (404, including another tenant's task),
`TASK_NOT_AWAITING_APPROVAL` (409), `INVALID_DECISION` (400).

---

## 11. Activity and usage

### `GET /api/business/activity`

Permission: `activity.read`. Returns the 30 newest business events.

```json
{
  "ok": true,
  "activity": [
    {
      "id": "uuid",
      "kind": "approval",
      "detail": "Support Agent · Draft customer reply",
      "created_at": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

Activity kinds observed by the backend include `system`, `completed`,
`approval`, `error` and session/account events in the audit log. Activity is
business-wide; it does not carry an agent ID.

### `GET /api/business/ai-usage`

Permission: `usage.read`. Returns the 50 newest tenant usage rows.

```json
{
  "ok": true,
  "usage": [
    {
      "id": "usage-uuid",
      "agent_id": "agent-uuid",
      "provider": "cloudflare-workers-ai",
      "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "input_tokens": 180,
      "output_tokens": 64,
      "total_tokens": 244,
      "latency_ms": 820,
      "status": "completed",
      "created_at": "2026-12-03T20:49:00.000Z"
    }
  ]
}
```

Usage rows are written only after a provider attempt. Failed executions are
recorded with `status: "failed"` when provider metadata is available. Token
values can be `null` if the provider does not return usage.

---

## 12. Business AI execution

### `GET /api/business/ai/status`

Permission: `usage.read`.

```json
{
  "ok": true,
  "ai": {
    "configured": false,
    "provider": "cloudflare-workers-ai",
    "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "providerConfigured": false,
    "modelAllowed": true,
    "executionMode": "disabled",
    "reason": "Server-side provider credentials and an allowlisted model are required."
  }
}
```

When configured, `executionMode` is `session-scoped`. The frontend should show
`configured: false` as **not connected**, and must not show a fake progress meter
or imply that execution is available.

### `POST /api/business/ai/execute`

Requires session, `ai.execute` permission, CSRF, an active business, and an
enabled agent that belongs to that business.

Request:

```json
{
  "agentId": "research",
  "prompt": "Prepare a concise local market brief.",
  "context": "Optional operator-supplied context, max 2,000 characters."
}
```

The server creates a tenant task **before** calling the provider, then writes
the result, usage, activity and audit records. If the provider fails, the task is
closed as `failed`.

Success:

```json
{
  "ok": true,
  "taskId": "task-uuid",
  "requestId": "provider-request-uuid",
  "agent": {
    "id": "agent-uuid",
    "key": "research",
    "name": "Research Agent"
  },
  "status": "needs_approval",
  "output": "Draft text…",
  "approval": {
    "required": true,
    "reason": "The request contains a sensitive action (\"send\"). Output is a draft; no external action was executed.",
    "policy": "Sensitive external actions require human approval."
  },
  "usage": {
    "inputTokens": 180,
    "outputTokens": 64,
    "totalTokens": 244
  },
  "latencyMs": 820
}
```

`status` is `completed` or `needs_approval`. Sensitive external actions are
gated by a server-side keyword policy for every agent. The model runtime has no
tools, so this call never sends, books, deploys, refunds or mutates anything by
itself. A real effect requires a separate tool execution
(`/api/business/tools/execute`) and, for every write tool, a human approval.

Failure while holding a task:

```json
{
  "ok": false,
  "taskId": "task-uuid",
  "error": {
    "code": "AI_PROVIDER_AUTH_FAILED",
    "message": "The AI provider rejected the request.",
    "retryable": false
  }
}
```

Errors include `AI_NOT_CONFIGURED` (503), `AGENT_NOT_FOUND` (404),
`AGENT_DISABLED` (403), `PROMPT_TOO_LONG`, `CONTEXT_TOO_LONG`,
`RATE_LIMITED` (429) and provider failures (502/504).

The client cannot select a provider or model. Do not send keys.

### `GET /api/ai/status` (public, legacy runtime report)

This operation is preserved for operator diagnostics and local checks. It
reports provider/model readiness, agent summaries, limits and isolate
telemetry. It never returns secrets. A browser frontend should use
`/api/business/ai/status` for workspace state.

Current status fields distinguish the surfaces:

- `sessionRuntimeReady` / `browserReady`: the authenticated
  `/api/business/ai/execute` route has provider/model configuration **and** a
  D1 binding.
- `browserEndpoint`: always `/api/business/ai/execute`.
- `browserExecutionReason`: `authenticated-business-endpoint`,
  `provider-not-configured` or `database-not-configured`.
- `browserSessionAuthConfigured`: `true` because the Worker has session auth.
- `executionMode`: `session-scoped` when ready, otherwise `disabled`.
- `runtimeReady` / `operatorAuthConfigured` / `authMode`: the legacy
  server-to-server operator surface, which stays disabled unless explicitly
  enabled.
- `configGaps.browserSession` is `false`; browser execution still requires an
  authenticated member with `ai.execute`, an active business and CSRF.

### `POST /api/ai/execute` (legacy operator surface)

Requires an `Authorization: Bearer <AVENORIS_AI_TOKEN>` header, no browser
`Origin`, and the explicit server flag `AVENORIS_LEGACY_AI_ENABLED=true`.
It is tenant-less, disabled by default and **not for the new frontend**.

---

## 13. Platform owner

All platform endpoints require an active `platform_owner` account. They expose
aggregates, not tenant task content or prompts.

### `GET /api/owner/overview`

```json
{
  "ok": true,
  "totals": {
    "businesses": 2,
    "activeBusinesses": 2,
    "inactiveBusinesses": 0,
    "users": 3,
    "agents": 14,
    "tasks": 5,
    "requests": 2,
    "tokens": 488
  },
  "businesses": [
    {
      "id": "uuid",
      "name": "Padra Barbershop",
      "slug": "padra-barbershop-355492c7",
      "industry": "Barbershops & Salons",
      "status": "active",
      "createdAt": "2026-12-03T20:49:00.000Z",
      "users": 1,
      "agents": 7,
      "tasks": 3,
      "requests": 1,
      "tokens": 244
    }
  ],
  "usage": [
    {
      "businessId": "uuid",
      "name": "Padra Barbershop",
      "industry": "Barbershops & Salons",
      "status": "active",
      "requests": 1,
      "tokens": 244
    }
  ],
  "audit": [
    {
      "id": "audit-uuid",
      "action": "business.created",
      "targetType": "business",
      "targetId": "uuid",
      "metadata": { "source": "onboarding", "industry": "Barbershops & Salons" },
      "createdAt": "2026-12-03T20:49:00.000Z"
    }
  ],
  "ai": {
    "configured": false,
    "provider": "cloudflare-workers-ai",
    "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "providerConfigured": false,
    "modelAllowed": true,
    "executionMode": "disabled",
    "reason": "Server-side provider credentials and an allowlisted model are required."
  }
}
```

`ai` is the safe business AI status from the Worker. No tenant prompts, outputs
or private profile fields are included.

### `GET /api/owner/audit`

Returns `{ "ok": true, "audit": [] }` with the newest 20 platform audit rows.

### `PATCH /api/owner/businesses/:id`

Platform owner + CSRF. Activates or deactivates a business.

```json
{ "status": "inactive" }
```

Allowed values: `active`, `inactive`. Response:

```json
{ "ok": true, "business": { "id": "uuid", "name": "Padra Barbershop", "status": "inactive" } }
```

Inactive businesses lose tenant access for all members. Every change is audited
as `platform.business_status_changed`.

---

## 13a. Business knowledge

Business knowledge is persistent, tenant-scoped reference data. It is never
shared between businesses, and it is injected as data (not instructions) into
direct AI calls and workflow steps.

### `GET /api/business/memory?q=`

Permission: `memory.read`. Returns up to 100 entries, pinned first and newest
first. `q` is an optional 80-character substring filter over title and content.

```json
{
  "ok": true,
  "entries": [
    {
      "id": "memory-uuid",
      "title": "Holiday hours",
      "content": "Closed 25-26 December; reopen 27 December at 09:00.",
      "kind": "process",
      "pinned": true,
      "source": "manual",
      "createdAt": "2026-12-06T12:00:00.000Z",
      "updatedAt": "2026-12-06T12:00:00.000Z"
    }
  ]
}
```

### `POST /api/business/memory`

Requires `memory.write`, CSRF and an active business. `kind` is one of `fact`,
`preference`, `process`, `client`; title is 3–120 characters and content is
3–4,000. Returns `201` with `{ ok, memory }`. `PATCH` and `DELETE` use the same
permission and return the updated entry or `{ ok, deleted: true }`.

Every create, update and delete writes an `audit_log` row. Another tenant gets
`404 MEMORY_NOT_FOUND` even with a valid id.

---

## 13b. Workflows

A workflow is a saved sequence of 1–6 steps, each assigned to a provisioned
business agent. A run executes the same server-side AI engine as a direct
directive and persists one task and one `workflow_run_steps` row per step.

### `GET /api/business/workflows`

Permission: `workflows.read`. Returns installed workflows, the three built-in
templates, and the 20 newest durable runs with their steps.

```json
{
  "ok": true,
  "workflows": [
    {
      "id": "workflow-uuid",
      "name": "Client follow-up",
      "status": "active",
      "steps": [
        { "agentKey": "research", "title": "Review the client", "instruction": "…" }
      ],
      "runs": 1
    }
  ],
  "templates": [
    { "id": "client-follow-up", "name": "Client follow-up", "description": "…", "steps": [] }
  ],
  "runs": [
    {
      "id": "run-uuid",
      "workflowId": "workflow-uuid",
      "status": "needs_approval",
      "steps": [
        { "index": 0, "title": "Review the client", "status": "completed", "taskId": "task-uuid" }
      ]
    }
  ]
}
```

### `POST /api/business/workflows`

Business owner + CSRF. Install a template with `{ "templateId": "client-follow-up" }`
or create a custom sequence:

```json
{
  "name": "Approval pipeline",
  "steps": [
    { "agentKey": "research", "title": "Collect facts", "instruction": "…" },
    { "agentKey": "support", "title": "Send update", "instruction": "…" }
  ]
}
```

Agent keys must be provisioned for that business; instructions are 10–1,500
characters; names are 2–100 characters. Invalid input returns `400`.

### `POST /api/business/workflows/:id/run`

Business owner + CSRF. Optional `{ "input": "…" }` (max 1,000 characters).
Returns `{ ok, run }` with the durable run and every step.

Run statuses: `running`, `needs_approval`, `completed`, `failed`, `cancelled`.
A sensitive step pauses the run and its task. Approving that task through
`POST /api/business/tasks/:id/decision` resumes at the next step; rejecting it
closes the run as `failed`. The decision is claimed atomically, so a double
click or two operators get one `200` and one `409 TASK_ALREADY_DECIDED`; the
next step is executed once. The decision response includes
`workflow: { id, status }`.

A provider failure closes the step, task and run as `failed` with a stored error.
No progress or output is fabricated when the provider is unavailable.

---

## 13c. Multi-agent orchestrator

The orchestrator turns one business goal into a validated delegation plan and
executes it through provisioned specialists. It is not a separate AI runtime:
every planner, specialist and verifier call goes through the same server-side
provider, allowlist, tenant rate limit and approval policy as a direct task.

### `GET /api/business/orchestrations`

Permission: `workflows.read`. Returns the 20 newest tenant-scoped runs in a
compact shape (step statuses and counts, no outputs or messages). Add `?full=1`
for complete runs. `GET /api/business/orchestrations/:id` returns one full run,
or `404` for another tenant.

```json
{
  "ok": true,
  "runs": [
    {
      "id": "orchestration-uuid",
      "goal": "Research the market and prepare a launch brief.",
      "status": "completed",
      "summary": "Research, positioning and final brief.",
      "plan": { "summary": "…", "steps": [] },
      "verification": { "pass": true, "summary": "…", "issues": [] },
      "output": "Verification passed. …",
      "steps": [
        {
          "index": 0,
          "agentKey": "research",
          "title": "Market research",
          "dependsOn": [],
          "status": "completed",
          "taskId": "task-uuid",
          "attempts": 1,
          "output": "…"
        }
      ],
      "messages": [
        { "from": "orchestrator", "to": "research", "kind": "delegation", "content": "…" }
      ]
    }
  ]
}
```

### `POST /api/business/orchestrations`

Business owner + `ai.execute` + CSRF. Body: `{ "goal": "…" }`, 10–2,000
characters. Returns `201` with `{ ok, run }` after synchronous execution.

The planner must return JSON with 1–6 steps. Every `agentKey` must be enabled
for this business, every `dependsOn` index must point to an earlier unique
step, titles must be unique, and instructions are bounded. A plan that fails
validation closes the run as `failed` with no fabricated steps.

Execution is dependency-ordered. Each step receives the goal, bounded tenant
knowledge and the outputs of its dependencies; it is persisted as a task and an
`orchestrator_steps` row. A retryable provider failure is attempted once more;
a terminal failure closes the run. A sensitive step pauses the whole run as
`needs_approval`; approving its task resumes at the next step, rejecting closes
the run. If the decision was recorded but the process stopped before resuming,
`POST /api/business/orchestrations/:id/resume` continues from the stored task
output. The final verifier must return `{ pass, summary, issues }`; a veto
closes the run as `failed`, and an unavailable verifier closes the run as
`needs_review` with `pass: null` - it is never presented as verified.

Run statuses: `planning`, `running`, `needs_approval`, `needs_review`,
`completed`, `failed`, `cancelled`. A terminal step failure marks later queued
steps `skipped`. Every planner, specialist and verifier call is recorded in
`ai_usage` with its `orchestrator_run_id` and the run's tenant. The decision
response includes `orchestration: { id, status }`.

---

## 13d. Composio app integrations

Composio is the external app layer for Gmail, Google Calendar, Google Sheets,
Outlook, Microsoft Calendar, Slack, Notion and HubSpot. It does not replace the
seven agents or the AI provider. The full setup and restrictions are in
[`COMPOSIO.md`](./COMPOSIO.md).

| Area | Endpoint | Auth |
| --- | --- | --- |
| Owner overview | `GET /api/owner/composio` | platform owner session |
| Owner usage refresh | `POST /api/owner/composio/usage` | platform owner + CSRF |
| Customer link | `POST/DELETE /api/owner/composio/businesses/:id/link` | platform owner + CSRF |
| Customer limits | `PUT /api/owner/composio/businesses/:id/limits` | platform owner + CSRF |
| n8n token | `POST/DELETE /api/owner/composio/businesses/:id/service-token` | platform owner + CSRF |
| Owner app control | `POST /api/owner/composio/businesses/:id/connections/:app/(check\|disconnect)` | platform owner + CSRF |
| Owner read | `POST /api/owner/composio/businesses/:id/execute` | platform owner + CSRF |
| Business view | `GET /api/business/integrations/composio` | business member |
| Business read | `POST /api/business/integrations/composio/execute` | business owner + CSRF |
| Business app control | `POST /api/business/integrations/composio/connections/:app/(check\|disconnect)` | business owner + CSRF |
| Public page | `GET /api/public/composio` | `x-avenoris-apps` link token |
| Public connect | `POST /api/public/composio/connections/:app/connect` | link token |
| Public check/disconnect | `POST /api/public/composio/connections/:app/(check\|disconnect)` | link token |
| Callback | `GET /api/public/composio/callback?state=…` | single-use hashed state |
| n8n execute | `POST /api/public/composio/execute/:businessId` | `x-avenoris-composio-token` |

Only allowlisted read tools run. `idempotencyKey` is required for execute and is
unique per tenant. A repeated key returns the stored result without a second
provider call. The API key stays server-side; customer links and service tokens
are stored only as hashes.

---

## 14. Data structures and D1 ownership

The D1 migration is `deploy/db/migrations/0001_multitenant.sql`. Every
tenant-owned table carries `business_id`:

| Table | Purpose | Tenant scoped |
| --- | --- | --- |
| `users` | account identity, PBKDF2 hash, platform role | no |
| `businesses` | tenant profile/status | root |
| `business_memberships` | role, permission JSON, status | yes |
| `sessions` | hashed session tokens, CSRF, active business | user |
| `agents` | seven business-owned agent rows | yes |
| `tasks` | execution records and approvals | yes |
| `orchestrator_runs` | goal, validated plan, verdict and final output; `needs_review` when verification is unavailable | yes |
| `orchestrator_steps` | delegated step, dependency list, task link and attempt count | yes |
| `orchestrator_messages` | plan, delegation, result, handoff and verification messages | yes |
| `activities` | business activity feed | yes |
| `workflows` | saved step definitions | yes |
| `workflow_runs` | durable run status, input, output, error | yes |
| `workflow_run_steps` | per-step agent, task, status, output, error | yes |
| `business_memory` | tenant knowledge entries | yes |
| `integrations` | legacy generic integration rows (schema only) | yes |
| `composio_*` | auth configs, connections, link states/tokens, service tokens, limits, usage, executions, cache and events | yes |
| `ai_usage` | provider request metadata/tokens/latency, optionally linked to `orchestrator_run_id` | yes |
| `audit_log` | security and admin events | optional business |

The migrations are `0001_multitenant.sql`, `0002_onboarding.sql`,
`0003_business_memory.sql`, `0004_workflow_runs.sql`,
`0005_legacy_knowledge_permissions.sql` and `0006_orchestrator.sql`. The frontend never
receives SQL credentials or direct database access. The Worker binds D1 as `DB`.

---

## 15. Environment and deployment

Server-only variables:

| Name | Required | Purpose |
| --- | --- | --- |
| `DB` | yes | D1 binding |
| `APP_ORIGIN` | recommended | exact public origin for mutations |
| `CLOUDFLARE_ACCOUNT_ID` | for AI | Workers AI account |
| `CLOUDFLARE_AI_TOKEN` | for AI | least-privilege provider token |
| `GROQ_API_KEY` | for Groq | server-side free-tier key |
| `GEMINI_API_KEY` | for Gemini | server-side free-tier key |
| `AI_PROVIDER` | optional | defaults to `cloudflare-workers-ai` |
| `AI_MODEL` | optional | must remain allowlisted |
| `AI_DISABLED_AGENTS` | optional | comma-separated agent keys |
| `COMPOSIO_API_KEY` | for apps | server-side Composio project key; never in the browser |
| `COMPOSIO_BASE_URL` | optional | defaults to the v3.1 API |
| `COMPOSIO_PROJECT_MONTHLY_TOOL_LIMIT` | optional | local project guard, default 5000 |
| `COMPOSIO_PLAN` | optional | displayed plan label, default `hobby` |
| `AVENORIS_AI_TOKEN` | legacy only | operator bearer gate |
| `AVENORIS_LEGACY_AI_ENABLED` | legacy only | must be exactly `true` to enable tenant-less execution |

No client code may receive these values. The Worker graph has no
`env.ASSETS` dependency. `bun run build:deploy` writes a self-contained Worker
bundle and `build/deploy/public/os`; `sites.manifest.json` points at those
generated paths. The client calls the API on that same origin.

No production deployment or remote D1 migration was performed from this
workspace. The site at `avenoris-j8aoy3.freebuff.site` is not in this
workspace's Sites list, so publication from here is not possible. See
`README.md`.

## 15a. Potential customers and notifications

All routes below require an authenticated **owner** session. The tenant comes
from the session; a request body cannot select another business. Mutations also
require the CSRF header.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/business/leads` | List stored leads, counts and the public research source |
| POST | `/api/business/leads/research` | Run bounded public research; body: `industry`, `location`, `count` (1–10) |
| GET | `/api/business/leads/:id` | Full report, sources, events and drafts |
| PATCH | `/api/business/leads/:id` | Change status and/or notes |
| POST | `/api/business/leads/:id/drafts` | Prepare a stored draft; body: `tone` (`professional` or `friendly`) |
| GET | `/api/business/notifications` | Stored notification events, unread count and push subscriptions |
| POST | `/api/business/notifications/:id/read` | Mark one event read |
| POST | `/api/business/notifications/read-all` | Mark all events read |

There is deliberately **no send route** for a lead or draft. A draft response
has status `draft`; the owner must send it from their own mail client.

Research limits: at most 10 leads per request, 3 research requests per 10 minutes,
20 candidates per run, one homepage read per candidate and a 1.1 s pause between
Nominatim calls. The source is OpenStreetMap Nominatim (ODbL); the business
homepage is read only when robots rules allow it. The possible business problem
is an assumption, and the report marks it as such.

A qualified lead stores a notification event before delivery. A missing device
is recorded as `no_subscription`; `sent` means the push service accepted the
request, not that a human saw it. The stored inbox is the fallback and can be
opened at `/os/#notifications`. The event includes a short selection reason.

The Assistant also accepts “Research this business: https://…” for one owned
public website. That path reads only the supplied homepage, stores the supplied
site as the source, and never invents a directory listing. A social profile or
shared directory is rejected; a missing public email or phone produces an
unqualified report without a notification. Preparing a draft creates a real,
completed Sales task with the draft reference; no provider call is made.

---

## 16. Frontend integration checklist

1. Start with `GET /api/auth/me`; if 401, show sign-in.
2. Send `credentials: "include"` on every request.
3. Send `x-csrf-token` from the latest `/me` response on every mutation.
4. Never send `businessId` to select a tenant; call switch-business explicitly.
5. Use the server-provided permissions, not hard-coded role assumptions.
6. Use `/api/business/bot-city` for the agent-floor data and label unavailable
   measurements as unavailable.
7. Treat all provider/AI output as a draft; respect `needs_approval`.
8. Do not expose provider secrets, session cookies or D1 credentials.
9. Handle 401 by returning to sign-in; handle 403 by showing the required
   permission, not by retrying with a different tenant ID.
10. Use same-origin hosting or a reviewed proxy; there is no permissive CORS.

---

## 17. Known limitations

- No email verification, password reset or invitation consent flow.
- Rate limits are isolate-local and reset on isolate recycling.
- AI telemetry is isolate-local; durable usage is stored per business in D1.
- Workflow execution is synchronous: a run makes up to six provider calls in
  one request. Runs that stay `running` for more than 15 minutes are closed as
  failed (with their step and task) when the overview, task list or workflow
  list is next loaded, and the closure is audited. Durable `background_jobs`
  rows exist for follow-up work, but the AI executor does not run on that queue
  yet.
- Orchestration is also synchronous: one run can make up to eight provider
  calls (planner, six specialists, verifier). Stale `planning` or `running` runs
  are closed with their queued steps and tasks by the same sweep. A resume
  endpoint continues an interrupted run from persisted output; running the
  executor itself as a durable worker is still future work.
- The platform endpoints for integrations, documents, tools, n8n, monitoring,
  export and account management are documented separately in
  [`PLATFORM-API.md`](./PLATFORM-API.md). They exist and are tested against
  mocks; live external services still require the owner's credentials.
- There is no generic task-creation endpoint that bypasses an agent. Tasks are
  created through `POST /api/business/agents/:key/tasks` or AI execution. Task
  detail is `GET /api/business/tasks/:id`.
- Tasks have no priority or progress percentage. Per-agent execution events do
  exist in `agent_events` and the Agent Center feed.
- Bot City has no movement/conversation/runtime state by design.
- Session cookies require HTTPS in production.
- No remote D1 migration or deployment is performed by this repository task.
- Web Push delivery to a physical phone is not verified in this workspace. A
  local no-subscription event proves the stored fallback, not device delivery.
- Lead research depends on the public Nominatim service and the business's own
  homepage. A missing listing, robots refusal or thin public evidence produces
  a skipped candidate, not an invented lead.
