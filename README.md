# Avenoris

Avenoris is an AI agency platform with three separate surfaces:

- a **public website** where businesses discover the services and submit a
  workspace request,
- an **isolated customer workspace** for each approved business, and
- a **private Agency Center** for platform administrators only.

This repository contains all three surfaces and the multi-tenant API Worker
that owns authentication, gated onboarding, tenancy, agents, tasks, approvals,
AI execution, D1 persistence and the read-only Bot City projection.

The product client lives in [`deploy/os/`](deploy/os/). It is a dependency-free
vanilla HTML/CSS/JavaScript application with self-hosted Geist and Geist Mono
fonts. It talks only to the authenticated API on its own origin and never holds
provider credentials, D1 access or a business ID used for tenant selection.

The previous React/Vite website and design system were removed during the
backend separation. The current client is not that frontend restored; it is a
new, light, same-origin interface built against the preserved API contract in
[`docs/AVENORIS-BACKEND-API.md`](docs/AVENORIS-BACKEND-API.md). The old frontend
remains available only in the backup described below.

## What is preserved

- Central AI Engine with a provider registry, Cloudflare Workers AI binding/REST
  adapter, free-tier Groq and Gemini adapters, model allowlists, validation,
  output limits, timeout, rate limiting and safe error handling. No local model
  and no provider key in the browser.
- Seven agents: Research, Assistant, Sales, Operations, Developer, Support and
  Scheduling, with server-side roles, capabilities, permissions, system prompts
  and approval policies.
- Task creation, execution, status history, approval gates and failure closure.
- Gated onboarding: a public request creates no account or workspace; a
  platform owner approves it, and a single-use invitation activates the tenant
  and creates the customer owner account.
- Session authentication, PBKDF2 password hashing, `__Host-` cookies, CSRF,
  exact-origin checks, rate limits, platform/business roles and tenant isolation.
- D1 schema and migrations for users, businesses, memberships, sessions, agents,
  tasks, activities, workflows, workflow runs and steps, business knowledge,
  integrations, AI usage, audit logs, workspace requests and invitations.
- Worker routes, owner administration and the legacy operator-only AI surface.
- A read-only `/api/business/bot-city` projection based on real stored agent and
  task data. It does not invent movement, conversations, progress or activity.

## Surfaces

- `/` — public website: Home, Services, How it works, Contact / Apply, customer
  login. The application form posts to `POST /api/public/workspace-requests`.
- `/app/` — customer entry. The Worker redirects anonymous visitors to
  `/login/` and signed-in customers to `/os/#command`.
- `/os/` — the authenticated product client: Mission control, Agent center, Bot
  City, Departments, Task center, Approvals, Workflows, Integrations, AI engine,
  Usage and costs, Analytics, Activity, Team, Settings, Business knowledge, and
  the platform-owner-only Agency center.
- `/agency/` — Worker-gated Agency Center entry. Anonymous `401`, customer `403`,
  platform owner `302` to `/os/#platform`.

## Customer onboarding

1. A business submits the public application form.
2. The request is stored as `pending`; no account or tenant is created.
3. A platform owner reviews it in the Agency Center.
4. Approval creates an `onboarding` tenant, seven agents and a single-use
   invitation (token hash only).
5. The customer opens the invitation, sets a password and becomes the business
   owner. The tenant becomes `active`.

Direct `POST /api/business/onboard` is disabled with `410 ONBOARDING_DISABLED`.
Registration creates an account only and refuses to provision a workspace.

The client renders only backend data. It distinguishes configured from
unconfigured AI, verified from unverified integration rows, and real task
records from empty states. It does not simulate agent activity or connections.
Workflow runs, step progress and approvals are persisted from real provider
calls; when the provider is unconfigured the run fails and records that failure.
Motion is native CSS/SVG plus View Transitions, with a reduced-motion path and
no animation dependency.

## Business knowledge and workflows

- `POST /api/business/memory` stores a tenant-scoped fact, preference, process or
  client note. Owners write; members read. The newest and pinned entries are
  injected as labelled reference data into direct AI calls and workflow steps.
- `GET /api/business/workflows` returns installed workflows, their steps and
  durable run history. `POST /api/business/workflows` installs a template or a
  validated custom sequence (up to six provisioned-agent steps).
- `POST /api/business/workflows/:id/run` executes the sequence through the real
  AI engine, creating a task and step row for every step. A sensitive step pauses
  the run as `needs_approval`; approving the task resumes the next step, rejecting
  closes the run.
- No progress, output or approval state is fabricated. Provider failures close
  the step and run as `failed` with a stored error.

## Multi-agent orchestrator

- `POST /api/business/orchestrations` takes one goal and asks the configured
  cloud provider for a JSON delegation plan. The plan is validated against the
  business's enabled agents and a strict dependency rule before any task is
  created.
- Each delegated step is a real persisted task with its own provider call,
  bounded shared context, retry count, output and handoff messages. A later
  step receives its dependencies' outputs.
- A sensitive step pauses the run for owner approval; approving resumes at the
  next step, rejecting closes the run. If the decision was persisted but the
  resume was interrupted, `POST /api/business/orchestrations/:id/resume`
  continues from the stored task output instead of starting again.
- A final verifier can pass, veto or be recorded as unavailable. A verifier
  outage closes the run as `needs_review`, never as a silent pass. Late steps
  after a terminal failure are marked `skipped`.
- Runs, steps, messages, usage and audit rows are tenant-scoped. Another tenant
  gets `404` even with a valid run id. The internal Orchestrator surface is at
  `/os/#orchestrator`; it is not part of the public website. Every planner,
  specialist and verifier call is attributed to its `orchestrator_run_id` in
  `ai_usage`.

## Free cloud AI configuration

One provider is selected server-side. No model runs on this computer.

| `AI_PROVIDER` | Credentials | Default model |
| --- | --- | --- |
| `cloudflare-workers-ai` | `env.AI` binding or `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_TOKEN` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-20b` |
| `gemini` | `GEMINI_API_KEY` | `gemini-2.5-flash-lite` |

Only allowlisted models are accepted. Missing credentials disable execution
with a safe status; no request is sent. Free-tier limits are provider-owned and
can change. The server-side token paths are the only place a key is read.

For local development, copy `.env.example` to `.env` and fill **one** provider.
Bun loads `.env` from the repository root on `bun run dev`. The file is ignored
by git; never commit a key or paste it into the chat. After setting it, restart
the server and check `GET /api/ai/status`; it reports only `configured`, the
provider label and `credentialSource`, never the key. A completed orchestrator
then makes real cloud calls; until a key or Cloudflare binding exists, the
honest result is `AI_NOT_CONFIGURED` with no fabricated plan.

## Foundation notes

- `docs/AETHON-AUDIT.md` — evidence-based audit of Aethon Agency OS, its real
  versus partial features, security findings, licensing and the port map.
- `docs/FREE-HOSTING.md` — the €0 hosting investigation and exact limits.
- `docs/CUA-SETUP.md` — CUA Driver installation, agent connection, verification
  evidence and security boundary.

## Run locally

Requirements: Bun (the Freebuff desktop runtime provides it) and no credentials.

```bash
PORT=8787 bun run dev
```

The server listens on `http://127.0.0.1:8787` and uses an **in-memory** SQLite D1
adapter with every migration applied. Data disappears when it stops. It prints:

- `http://127.0.0.1:8787/` — the public website and workspace request form
- `http://127.0.0.1:8787/app/` — customer entry (login redirect)
- `http://127.0.0.1:8787/agency/` — platform-owner-only Agency Center gate
- `http://127.0.0.1:8787/os/` — the customer workspace and Agency Center client
- `http://127.0.0.1:8787/dashboard` — local inspection dashboard (create a
  fresh in-memory workspace through the internal store; **Owner data** shows and
  downloads every record the session can read as JSON, without passwords,
  sessions, CSRF tokens or provider secrets)
- `http://127.0.0.1:8787/api/health` — runtime status
- `http://127.0.0.1:8787/api/ai/status` — provider/model/agent diagnostics
- `http://127.0.0.1:8787/docs/AVENORIS-BACKEND-API.md` — the API contract

The local harness does not seed a platform owner. To exercise the Agency Center
locally, register an account, promote it in the in-memory database with
`UPDATE users SET platform_role = 'platform_owner'`, and sign in. `/dashboard`
is a local inspection tool, not a deployment surface.

With no key configured, the local harness makes no external AI call and needs no
AI key. After you add one to `.env`, real calls go to that cloud provider.

## Verification

```bash
bun run check:onboarding # public request, approval, invitation, surface and isolation checks
bun run check:tenant    # 128 tenant, auth, knowledge, approval and isolation checks
bun run check:workflows # 53 workflow execution, chaining, concurrency, stale-run and approval checks
bun run check:orchestrator # 58 planner, delegation, retry, verification, recovery, approval and isolation checks
bun run check:ai        # 80 AI engine, provider adapter, allowlist, limits, approval and telemetry checks
bun run typecheck       # backend integrity + Worker graph
bun run build           # bundles the backend Worker graph to build/worker.js
bun run check:dashboard # local dashboard HTTP/secondary smoke check
bun deploy/check-unslop.mjs          # design-system and UI hygiene checks
bun build deploy/os/app.js --target=browser   # browser bundle syntax/target check
bun run build:deploy                 # bundled Worker + /os assets under build/deploy
bun run check:deploy                 # build + exercise the bundled Worker against local D1
```

`typecheck` is an integrity check rather than a TypeScript compiler run: the
active application has no TypeScript source. It verifies the preserved schema,
agents, route handlers, frontend independence and that the Worker modules bundle.

Optional live smoke test against an existing backend origin:

```bash
bun deploy/check-live.mjs https://your-backend.example
```

## Repository layout

```
deploy/
  public/                   public website and workspace request form
  os/                       Avenoris OS client (index.html, app.css, app.js, fonts)
  worker.js                 Worker entry, AI Engine, seven agent definitions
  tenant/auth.js            sessions, PBKDF2, CSRF, origin and validation
  tenant/routes.js          authenticated API handlers
  tenant/bot-city.js        read-only Bot City projection (real stored data)
  tenant/store.js           tenant-scoped D1 access layer
  tenant/workflow-runner.js durable multi-step executor and templates
  tenant/orchestrator.js    validated planner, delegation executor, approvals and verifier
  tenant/local-d1.mjs       shared local SQLite D1 adapter (dev/tests only)
  empty-assets/             legacy sentinel, no longer used by the manifest
  db/migrations/            0001 schema, 0002 onboarding, 0003 knowledge, 0004 runs, 0005 legacy grants, 0006 orchestrator
  check-onboarding.mjs      end-to-end onboarding and access-boundary checks
  check-tenant.mjs          tenant/auth/API integration checks
  check-ai.mjs              AI Engine checks
  check-orchestrator.mjs    multi-agent plan, execution, verification and isolation checks
  check-backend.mjs         backend integrity/typecheck
  check-dashboard.mjs       local dashboard HTTP smoke check
  check-unslop.mjs          UI/design checks
  build-backend.mjs         backend ESM bundle
  dev-server.mjs            local in-memory server and static asset host
  dev-dashboard.html        local-only inspection dashboard (not deployed)
  check-live.mjs            live smoke test
docs/
  AVENORIS-BACKEND-API.md   frontend contract
  MULTITENANT.md            preserved tenant notes
  AI-ENGINE.md              preserved engine notes
sites.manifest.json         points at build/deploy after `bun run build:deploy`
```

## Security boundaries

- A public workspace request is inert. Approval creates an onboarding tenant
  plus a single-use invitation; the customer account exists only after setup.
- The active tenant comes from the server session's `active_business_id`, never
  from a frontend-supplied business ID.
- `/app/` and `/agency/` are Worker-owned routes; the static `/os/` shell is not
  an authorization boundary.
- Session cookies are HttpOnly/Secure/SameSite=Lax; only hashes are stored.
- Mutations require CSRF and an exact `APP_ORIGIN`.
- AI provider credentials, D1 access and system prompts remain server-side.
- Orchestrator plans are validated before execution; a step can only target an
  enabled agent and can only depend on earlier steps. Approval and tenant
  scoping are enforced by the Worker, not by the internal UI.
- Approval gates and tenant isolation are enforced by the Worker and covered by
  the checks above.
- The Agency center is rendered only for `platform_owner`; the Worker enforces
  the same boundary server-side. Hiding navigation is not the access control.
- There is no permissive CORS configuration. The client is served from the same
  public origin as the API.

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

Build the deployable artifact first:

```bash
bun run build:deploy
```

That writes one self-contained `build/deploy/worker.js` (Browser/Workers target,
no bare imports), `build/deploy/public/os/*` and a root redirect. The checked-in
`sites.manifest.json` points at those generated paths, so deploy with that
manifest after the build. The Worker itself has no `env.ASSETS` dependency; the
hosting platform serves the client files on the same origin. No production
deployment, remote D1 migration or production configuration change was performed
from this workspace. The site at `avenoris-j8aoy3.freebuff.site` is owned by a
different Freebuff account and is not in this workspace's Sites list, so it
cannot be published from here. Any authorized deployment still needs the normal
secret and migration review.
