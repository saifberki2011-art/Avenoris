# Avenoris

Avenoris is an AI agency platform with three separate surfaces:

- a **public website** where businesses discover the services and submit a
  workspace request,
- an **isolated customer workspace** for each approved business, and
- a **private Agency Center** for platform administrators only.

This repository contains all three surfaces and the multi-tenant API Worker
that owns authentication, gated onboarding, tenancy, agents, tasks, approvals,
AI execution, tools, documents, integrations, n8n orchestration, durable jobs,
D1 persistence and the read-only Bot City projection.

The product client lives in [`deploy/os/`](deploy/os/). It is a dependency-free
vanilla HTML/CSS/JavaScript application with self-hosted Geist and Geist Mono
fonts. It talks only to the authenticated API on its own origin and never holds
provider credentials, D1 access or a business ID used for tenant selection.

The previous React/Vite website and design system were removed during the
backend separation. The current client is not that frontend restored; it is a
new, light, same-origin interface built against the preserved API contract in
[`docs/AVENORIS-BACKEND-API.md`](docs/AVENORIS-BACKEND-API.md). The old frontend
remains available only in the backup described below.

## Owner chat and the key folder

The private desk at `/os/` puts one owner chat on Mission control. Claude is the
brain: one message becomes an answer, one delegated agent task, or a plan. The
chat reads only stored workspace data, and every write still waits for an
owner approval.

Keys can arrive two ways:

1. the Keys panel, which seals them in D1, or
2. `secrets/n8n-api-key.txt` and `secrets/claude-api-key.txt`, which are
   deployed as Worker secrets. The folder is gitignored and never committed.

A key in the deploy secrets is adopted by **Test n8n**, so it does not have to be
retyped. `GET /api/business/n8n/reachability` checks the host from the Worker
without sending a key. A failed check still stores the key and reports the
network cause instead of hiding it.

## Claude credit and free checks

The dashboard reads the Kunavo wallet with the stored Claude key. It shows the
available balance in USD, the tokens and cost for today and this month, the
auto-recharge state and a quiet meter. At or below $1 it raises a warning on the
Mission control page. The balance endpoint is free and read-only; a failure is
shown as unavailable, never estimated. `GET /api/business/claude-wallet` is
owner-only.

One agent can be checked without a model call. **Run free check** in the agent
inspector reads the stored agent, its effective state, provider readiness, task
count and tenant instructions. It writes an event and reports 0 tokens. It
does not run AI work.

## Automation Center and phone notifications

The owner-only **Automations** page lists every stored automation with the
company name at the top. Each entry shows the service, schedule, enabled state,
last run, next run, last success, the real error and whether it is operational.
ON/OFF writes the backend flag and clears or sets the next run. A detail view
holds the stored execution history and retry policy.

Three actions are real read-only Google checks: important Gmail, today's
Calendar and a combined morning brief. They use deterministic code, no model and
no tokens. A fourth action triggers a mapped n8n workflow through the existing
signed webhook path.

The same page has a real n8n section. It reads the connected instance with the
public API, shows the company, workflow name and n8n id, the trigger type, the
active state, the last execution, the last success and the real error, and it
keeps executions in D1. ON/OFF calls n8n immediately and shows n8n's own answer;
a failed call never flips the stored switch. Reads are cached for 60 seconds and
there is no polling timer. `POST /api/webhooks/n8n/executions/:id` accepts a
signed failure event from the reporter workflow in
`deploy/integrations/reporters/`. See `docs/AUTOMATIONS.md`.

A server-resource panel shows RAM, swap, CPU, load, disk and the n8n unit state
from a read-only snapshot. Create a metrics key in the panel, then run
`sudo bash deploy/vps/install-metrics.sh --url '<ingest URL>'` on the VPS. The
installer keeps the key in a root-only file, adds a five-minute systemd timer
that survives a reboot, sends one snapshot, and never restarts n8n. Without a
snapshot the panel says so and shows no numbers.

Schedules are server-side. The Worker `scheduled()` handler calls the same tick,
and the owner can create a per-workspace scheduler key for a free external cron.
The interface shows the last heartbeat and its source. Only a cron tick makes
the scheduler **Live**; **None**, **Stale** or **Manual** is displayed instead of
pretending schedules run. See `docs/AUTOMATIONS.md` for the exact cron and
Google OAuth steps.

Settings → **Phone notifications** sets up real Web Push: RFC 8291 payload
encryption, RFC 8292 VAPID signing, sealed server keys, stored devices, a test
notification, category preferences, deduplication and expired-subscription
handling. On iPhone, add the PWA to the Home Screen first (iOS 16.4 or newer).

Paid AI providers are blocked by default. A free provider runs first; a task
that needs Claude pauses with `PAID_AI_APPROVAL_REQUIRED` and the owner can
approve one run for 10 minutes. No paid call is made without that approval;
there is no standing environment override.

## Chat attachments and speed

The `/os/` chat accepts up to three photos or files per message. A photo is
compressed in the browser, checked server-side and sent to Claude as a native
base64 image block. Text, Markdown, CSV, JSON and text-bearing PDFs are
extracted; a scanned PDF is refused because no OCR runtime exists. Attachments
are tenant- and user-scoped (`assistant_attachments`, migration `0014`) and are
kept for two days. The message and a waiting state appear at once, and the reply
is appended without reloading the workspace. Enter sends, Shift+Enter adds a
line. No provider call is made by the automated tests.

## Installable app

The same `/os/` client installs as an app. It has a manifest, generated 192, 512
and maskable icons, an Apple touch icon and a scoped service worker at
`/os/sw.js`.

- iPhone: open the address in Safari, tap Share, then **Add to Home Screen**.
- Windows: open it in Edge or Chrome, then choose **Install** in the address bar
  or the browser menu. It opens in its own window and appears in the Start menu.
- Settings → **Install Avenoris** shows the same steps and offers the browser
  prompt when it is available.

The worker caches only the interface. It never caches `/api/`, a mutation or
another origin, and a navigation asks the network first so a new deployment is
not hidden behind an old shell. It is a Progressive Web App, not a native
Windows installer and not an App Store application.

## What is preserved

- Central AI Engine with a provider registry, Cloudflare Workers AI binding/REST
  adapter, free-tier Groq and Gemini adapters, an OpenAI-compatible OmniRoute
  adapter, a configurable fallback chain, bounded retries, model allowlists,
  validation, output limits, timeout, rate limiting and safe error handling. No
  local model and no provider key in the browser.
- Seven agents: Research, Assistant, Sales, Operations, Developer, Support and
  Scheduling, with server-side roles, capabilities, permissions, system prompts
  and approval policies, plus tenant-scoped agent configuration.
- Task creation, execution, status history, approval gates and failure closure.
- A tool execution boundary: read tools run immediately, write tools create a
  `tool_executions` row and an approval task, and an approved write runs exactly
  once. The AI runtime itself still only drafts text; tools are the only path to
  an external effect.
- Documents and the business brain: tenant-scoped uploads, text and PDF text
  extraction (compressed streams included), chunking, retrieval-augmented
  search, and an honest `needs_ocr` result for scanned PDFs.
- Integration layer with encrypted credentials, OAuth 2.0 + PKCE, API-key
  connections, health checks, lazy token refresh and disconnect. No fabricated
  connection is ever reported as live.
- n8n abstraction with tenant-scoped connections, explicit workflow mapping,
  HMAC-signed inbound webhooks with replay protection, execution tracking and
  importable workflow templates. No hardcoded n8n workflow IDs.
- Durable background jobs in D1 with leases, retries, attempt limits and
  recovery of expired leases, drained by `scheduled()`/`waitUntil` and by an
  owner-only `POST /api/owner/jobs/pump`. A Cron Trigger must be configured on
  the host; the repository does not assume one is active.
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
- Agent City renders that projection as a real 3D scene in `deploy/os/city3d.js`:
  perspective camera, orbit and zoom, depth sorting, status lamps and figures
  that move only while the stored status is `working`, with a reduced-motion and
  a lean-quality mode.

## Surfaces

- `/` — public website: Home, Services, How it works, Contact / Apply, customer
  login. The application form posts to `POST /api/public/workspace-requests`.
- `/app/` — customer entry. The Worker redirects anonymous visitors to
  `/login/` and signed-in customers to `/os/#command`.
- `/os/` — the authenticated product client: Mission control, Agent center, Bot
  City, Departments, Task center, Approvals, Workflows, Orchestrator, AI engine,
  Integrations, n8n workflows, Activity, Usage and costs, Analytics, Monitoring,
  Team, Settings, Shared memory, Business brain (documents and knowledge), and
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

- `POST /api/business/orchestrations` asks the configured cloud provider for a
  JSON delegation plan. The plan is validated against the business's enabled
  agents, a strict dependency rule and the tool registry. A step can declare a
  tool; the server rejects unknown tools and tools outside that agent's
  platform + tenant policy before any task is created.
- Each delegated step is a real persisted task with its own provider call,
  bounded shared context, retry count, output and handoff messages. A later
  step receives its dependencies' outputs. Read tools execute at step time with
  a tenant-scoped audit record and result; write tools create their own approval
  task, pause the run and execute exactly once after approval.
- A sensitive step pauses the run for owner approval; approving resumes at the
  next step, rejecting closes the run. If the decision was persisted but the
  resume was interrupted, `POST /api/business/orchestrations/:id/resume`
  continues from the stored task output instead of starting again.
- A final verifier can pass, veto or be recorded as unavailable. A verifier
  outage closes the run as `needs_review`, never as a silent pass. Late steps
  after a terminal failure are marked `skipped`.
- Every run enqueues a durable `orchestration.watch` job. A request that dies
  after a step was saved is claimed after its lease goes stale and resumes from
  persisted state; an abandoned plan is failed instead of invented. Workflow
  runs have the equivalent `workflow.watch` guard, which never replays an
  in-flight step.
- Runs, steps, messages, usage and audit rows are tenant-scoped. Another tenant
  gets `404` even with a valid run id. The internal Orchestrator surface is at
  `/os/#orchestrator`; it is not part of the public website. Every planner,
  specialist and verifier call is attributed to its `orchestrator_run_id` in
  `ai_usage`.
- Monthly token, priced-cost and execution limits are enforced before every
  provider call. Unpriced calls are excluded from cost limits; no price is
  guessed. The platform owner can set and audit overrides per tenant.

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
  evidence, the implemented Avenoris bridge client/protocol and the missing
  local bridge runtime.
- `docs/PLATFORM-API.md` — endpoints for integrations, documents, tools, n8n and
  operations.
- `docs/INTEGRATIONS.md` — encryption, OAuth, provider actions, n8n procedures
  and template list.
- `docs/OPERATIONS.md` — environment variables, migrations, jobs, monitoring,
  backup and recovery.
- `docs/SECURITY-REVIEW.md` — the platform-layer security review with severity
  and status; it is not a legal compliance claim.
- `docs/CLAUDE-CODE.md` — what is prepared for Claude Code and the exact steps to
  connect it later. No Claude Code subscription is assumed or used.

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
bun run check:workflows # 60 workflow execution, chaining, concurrency, stale-run, recovery and approval checks
bun run check:orchestrator # 99 planner, per-step tool, approval, cancellation-race, exactly-once and isolation checks
bun run check:platform  # 211 provider-chain, document, integration, n8n, tool, job, lease, SSRF, limit, CUA and account checks
bun run check:n8n       # 177 static checks over the six importable n8n templates
bun run check:n8n-api   # 171 n8n public-API, Automation Center, sync, reporter, metrics and assistant checks
bun run check:pwa       # 63 installable-app, service-worker, 3D-scene and chat-composer checks
bun run check:acceptance # 31 end-to-end business request and failure-path checks
bun run check:ai        # 81 AI engine, provider adapter, allowlist, limits, approval and telemetry checks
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
  os/                       Avenoris OS client (index.html, app.css, app.js, city3d.js,
                            sw.js, manifest.webmanifest, icons, fonts)
  worker.js                 Worker entry, AI Engine, seven agent definitions
  tenant/auth.js            sessions, PBKDF2, CSRF, origin and validation
  tenant/routes.js          authenticated API handlers
  tenant/bot-city.js        read-only Bot City projection (real stored data)
  tenant/store.js           tenant-scoped D1 access layer
  tenant/workflow-runner.js durable multi-step executor and templates
  tenant/orchestrator.js    validated planner, delegation executor, approvals and verifier
  tenant/providers.js       provider registry, fallback chain, retries, cost metering
  tenant/tools.js           tool catalog, permissions, approval execution, SSRF guard
  tenant/documents.js       upload, text/PDF extraction, chunking and retrieval
  tenant/integrations.js    OAuth/PKCE, encrypted credentials, health, provider actions
  tenant/n8n.js             connections, workflow mapping, signed webhooks, executions
  tenant/jobs.js            durable D1 job queue with leases and retries
  tenant/monitor.js         structured error events and operational counters
  tenant/crypto.js          AES-256-GCM credential encryption
  tenant/platform-store.js  tenant-scoped queries for the platform tables
  tenant/platform-routes.js platform, owner and public webhook/OAuth routes
  tenant/local-d1.mjs       shared local SQLite D1 adapter (dev/tests only)
  empty-assets/             legacy sentinel, no longer used by the manifest
  check-pwa-city.mjs        installable-app, service-worker and 3D-scene checks
  make-pwa-icons.mjs        generates the PNG app icons from an auditable script
  db/migrations/            0001 through 0013: schema, platform, policy, execution,
                            Agent Center, daily quota and assistant control mode
  integrations/n8n/         six importable n8n workflow templates (JSON)
  check-onboarding.mjs      end-to-end onboarding and access-boundary checks
  check-tenant.mjs          tenant/auth/API integration checks
  check-ai.mjs              AI Engine checks
  check-orchestrator.mjs    multi-agent plan, execution, verification and isolation checks
  check-platform.mjs        providers, documents, integrations, n8n, tools, jobs, account checks
  check-backend.mjs         backend integrity/typecheck
  check-dashboard.mjs       local dashboard HTTP smoke check
  check-unslop.mjs          UI/design checks
  build-backend.mjs         backend ESM bundle
  dev-server.mjs            local in-memory server and static asset host
  dev-dashboard.html        local-only inspection dashboard (not deployed)
  check-live.mjs            live smoke test
docs/
  AVENORIS-BACKEND-API.md   frontend contract
  PLATFORM-API.md           platform-layer endpoint reference
  INTEGRATIONS.md           integrations, n8n and webhook procedures
  OPERATIONS.md             environment, migrations, jobs, backup and runbook
  SECURITY-REVIEW.md        security findings and remaining risks
  CLAUDE-CODE.md            Claude Code connection procedure (not connected)
  MULTITENANT.md            tenant and isolation notes
  AI-ENGINE.md              engine, provider and tool notes
sites.manifest.json         points at build/deploy after `bun run build:deploy`
```

## Security boundaries

- Integration credentials are encrypted with AES-256-GCM under
  `INTEGRATION_ENCRYPTION_KEY`; no plaintext credential is returned by any API
  or export, and exports are explicitly sanitized.
- OAuth uses state + PKCE and a signed, expiring state value; the callback route
  is public by necessity and validates state before storing anything.
- n8n inbound webhooks require an HMAC signature, a bounded timestamp and a
  unique event id; replays are ignored.
- Tools are permission-checked per agent and per tenant. A write tool cannot run
  from an AI call directly; it needs an approval decision, and that execution is
  idempotent.
- A public workspace request is inert. Approval creates an onboarding tenant
  plus a single-use invitation; the customer account exists only after setup.
- The active tenant comes from the server session's `active_business_id`, never
  from a frontend-supplied business ID.
- `/app/` and `/agency/` are Worker-owned routes; the static `/os/` shell is not
  an authorization boundary.
- Session cookies are HttpOnly/Secure/SameSite=Lax; only hashes are stored.
- Mutations require CSRF and an origin on the exact allowlist: `APP_ORIGIN`, plus optional `CORS_ALLOWED_ORIGINS`.
- AI provider credentials, D1 access and system prompts remain server-side.
- Orchestrator plans are validated before execution; a step can only target an
  enabled agent and can only depend on earlier steps. Approval and tenant
  scoping are enforced by the Worker, not by the internal UI.
- Approval gates and tenant isolation are enforced by the Worker and covered by
  the checks above.
- The Agency center is rendered only for `platform_owner`; the Worker enforces
  the same boundary server-side. Hiding navigation is not the access control.
- CORS is an exact allowlist, never `*`. Only `APP_ORIGIN` and
  `CORS_ALLOWED_ORIGINS` get a preflight answer and readable replies; every other
  origin gets 403 and no grant.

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
hosting platform serves the client files on the same origin. The accessible
production site is `https://avenoris-nxmlh0.freebuff.site` (site
`646e50d9-3d79-4794-82dc-11d51b3434e8`); the newest deploy is recorded in
`docs/MISSION-2026-12-10.md`. The site at `avenoris-j8aoy3.freebuff.site` is
owned by a different Freebuff account and is not in this workspace's Sites list,
so it cannot be published from here. The Worker applies unrecorded D1 migrations
on its first API request; review that migration before an authorized deploy.
