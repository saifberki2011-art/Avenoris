# Avenoris — permanent project memory

This file is the durable product memory for Avenoris. Read it at the start of
every session, together with `AGENTS.md`, before changing code.

Last recorded: 2026-12-12.

## What Avenoris is

Avenoris is an **AI automation company** and a **complete AI operating system
for businesses**.

The goal is to help businesses save time and automate their daily work more
intelligently with specialised AI agents.

Avenoris is **not**:

- a simple chatbot;
- a pretty dashboard that only shows fake data;
- a demo that describes what agents could do without doing it.

Avenoris must become a fully functioning system in which AI agents genuinely
understand instructions, plan work, execute it, verify it and collaborate.

## Long-term vision

Avenoris should become a professional AI operating system comparable in
capability and structure to Restructure AI and Aethon AI.

The system includes:

- a central **Agency Center** for the owner of Avenoris;
- a separate, secured **workspace per customer**;
- a **business brain per customer** for company information, documents,
  instructions and knowledge;
- specialised **AI agents** with their own roles, responsibilities and access
  rights;
- an intelligent **orchestrator** that splits instructions into steps and
  selects the right agents and tools;
- a **Task Center** for following every instruction and execution;
- an **Agent Center** for managing, pausing, starting and configuring agents;
- a **Bot City** visualising which agents are active and what they are doing;
- an **Integrations Center** for external services;
- **monitoring** for errors, performance, usage and costs;
- an **approval system** where important actions require permission first;
- a reliable system for **background tasks, failure recovery, retries and task
  history**.

AI agents must perform real work, not merely explain what they could do.

## Technical principles

- Cloud-based. Avenoris must not depend on the owner's laptop staying on.
- Do **not** use local AI models such as Ollama or Starnet.
- Use the existing cloud architecture and provider adapters wherever possible.
- **Cloudflare Workers and D1** are important parts of the current architecture.
- Keep future integration of **n8n** and **Claude Code** in mind, but do not make
  Avenoris dependent on subscriptions the owner does not currently have.
- n8n should later be able to run workflows.
- Claude Code is a development tool, **not** a required runtime for customers.
- Use free AI providers through the existing provider routing where possible,
  while accounting for quotas and limits.
- Never claim a free provider offers unlimited inference.

## Security requirements

Security is extremely important.

- Every customer must have fully separated data.
- A customer must never be able to view or use another customer's data.
- Use server-side tenant verification. Never rely on frontend security alone.
- Sensitive API keys must be stored encrypted.
- Important actions must be auditable and, where needed, require human approval.

## Business strategy

- First make Avenoris reliable and professionally working before scaling
  customers.
- Start calmly with roughly one customer per week or per two weeks.
- Serve the first five customers well before scaling further.
- Quality, reliability and real results matter more than fast growth.
- Help businesses with real problems such as appointment management, customer
  service, email processing, administration, CRM and other repetitive work.

## How to collaborate with the owner

- Be honest about what actually works and what does not.
- Never call something complete when it was tested only with mocks or simulated
  external services.
- Always distinguish:
  - implemented functionality;
  - tested functionality;
  - live working integrations.
- Do not deploy, publish or change production without the owner's explicit
  permission.
- Never change the public website without being asked. The owner's current
  priority is the internal Avenoris operating system.
- Work in small, controllable steps and preserve existing functionality.
- Use the existing repository.
- Always check the current branch and `git status` before making changes.
- Store important decisions, technical architecture, open tasks and progress in
  permanent project memory.

## Current implementation snapshot

As of 2026-12-06, on branch `mission/avenoris-execution`:

- The backend, authentication, tenant isolation, approvals, tool registry,
  orchestrator, workflow runner, durable D1 jobs, usage limits, monitoring,
  Agency Center and the white `/os/` workspace exist.
- Automated suites cover provider routing, tenancy, approvals, orchestration,
  workflows, n8n templates, usage limits, CUA guards and an end-to-end acceptance
  scenario.
- External AI inference, Google/CRM/e-mail providers, a live n8n instance and a
  live CUA bridge are **not** connected or verified. Those paths are implemented
  and tested with mocks, not live.
- The product still needs a simpler primary user journey and real live
  integrations before it can be called production-ready.
- Nothing has been deployed or published for this mission.

### Automation, push and provider policy (2026-12-10)

- `automations`, `automation_runs` and `automation_scheduler` store real
  definitions, claims, results, errors and the scheduler heartbeat. Migrations
  `0015_automations_push.sql` and `0016_scheduler_source.sql` are additive.
- Read-only Gmail/Calendar briefs are deterministic and free. Scheduled work
  needs a server tick; the UI shows **None**, **Stale**, **Manual** or **Live**.
  A manual tick is never reported as a live cron, and every tick records a
  heartbeat even when nothing is due. The Sites manifest has no cron, so a
  per-workspace scheduler key for a free external cron is documented in
  `docs/AUTOMATIONS.md`.
- Web Push uses a generated VAPID P-256 key pair, sealed private material,
  `aes128gcm` payloads, stored subscriptions and an auditable delivery record.
  Every delivery attempt, including `no_subscription`, `suppressed`, `partial`
  and `failed`, is visible in Settings. A physical-device notification is not
  yet verified.
- Retry history uses the real `retry` trigger, repeated-failure pages escalate
  at the third failure and then once per ten attempts, and a disconnected Google
  connection marks the automation `needs_connection` before the next run.
- Disconnect asks Google to revoke the OAuth token before deleting local
  credentials. A failed revocation keeps the credential and reports
  `revocation_pending`, so the owner can retry. Calendar reads use the owner's
  local day (`CALENDAR_TIMEZONE`, default `Europe/Amsterdam`). The Assistant
  refuses write-action automation instructions instead of silently storing a
  read-only substitute.
- Paid providers are excluded from the automatic chain. One 10-minute,
  single-use approval allows a Claude run; there is no standing environment
  override. Free providers are tried first.
- Google read-only integrations use minimal scopes
  (`gmail.readonly`, `calendar.readonly`). The full send/write entries remain
  available for later, separately approved work.

### Potential customers and mobile owner workflow (2026-12-12)

- Migration `0018_prospects_notifications.sql` adds `leads`, `lead_events`,
  `lead_drafts`, `lead_research_runs` and `notifications.read_at`. It is additive.
- Public research uses OpenStreetMap Nominatim under ODbL, with a bounded city
  search, a policy contact in the User-Agent and one homepage read per
  candidate (up to 10 stored leads and 20 candidates per run). Robots rules
  are checked; private data is not collected. The result keeps the OSM source
  URL, licence, retrieval time, observed homepage facts and confidence basis.
- Only businesses with enough public evidence are stored as qualified. The
  possible problem and service fit are labelled as assumptions; they are never
  presented as verified internal facts. Duplicate detection uses the normalised
  website domain, with a name/location fallback.
- A research request creates a real Research agent task and a research run.
  Deterministic code performs the lookup; it does not require Claude. The
  Assistant recognises a bounded research instruction (including a bare industry
  such as “Find 2 barbershops in Amsterdam”), a supplied public URL
  (“Research this business: https://…”) and “prepare an email … but do not send
  it”. A supplied website is read directly; it must be an owned HTTPS host, not
  a social profile. These branches run before any provider call.
- Every qualified lead stores a notification event before push delivery is
  attempted. With no subscribed device the status is `no_subscription`, not a
  false delivery claim. The inbox stores unread/read state and links to
  `/os/#leads/<id>`; it is the fallback when push is unavailable.
- Drafts are stored with status `draft`. There is no lead send endpoint. The
  Dutch draft uses stored facts and an explicitly cautious problem sentence; the
  owner sends from their own mail client. Preparing a draft also creates a real
  completed Sales agent task with the review and draft reference; it never calls
  a provider and never contacts the business.
- The `/os/` client has a five-tab mobile bar (Home, Leads, Agents, Automations,
  Notifications), a mobile lead report, status/notes, a draft panel and an inbox.
  The notification fetch refreshes after research and when the inbox opens.
- Qualified leads require a public email or phone plus a supporting fact; a
  reachable website alone is stored only if it has a contact channel. Social and
  shared-directory hosts are never used as the duplicate identity. The
  notification body includes the short selection reason.
- Verified with a real public-source probe on 2026-12-12: two qualified
  Amsterdam businesses, verified homepages, real public phone/email, and an
  exact duplicate skip on the second run. The local `/os/` flow at 390×844 also
  created three real leads, stored notification events and prepared a draft.
  Physical push delivery, production auth and a real phone remain unverified.

## Source of truth

Code, migrations, tests and the authenticated API are the source of truth. This
document records the owner's intent; when code and this document disagree,
report the difference honestly instead of inventing behaviour.

---

# Extended permanent context

This section consolidates the owner's full project brief. It complements, and
does not replace, the memory above.

## Identity and end goal

Avenoris is an **AI automation agency** and a **professional AI operating
system for businesses**. It does not sell chatbots or simple automations; it
solves business problems with intelligent software and AI agents that actually
perform work.

The end goal is an operating system with which Avenoris can manage multiple
businesses, each with its own intelligent AI environment. It must be
professional, scalable, secure, reliable and suitable for real paying customers.

It is inspired by the capabilities of Restructure AI and Aethon AI, but keeps
its own identity, architecture and implementation.

The most important principle: Avenoris must execute real work, not display an
interface that pretends agents are active.

## Three strictly separated environments

1. **Public website** — public information and sales. It is not the current
   priority. Never change it without explicit owner permission.
2. **Customer environment** — every customer has a secured workspace and may
   only see its own company information, agents, tasks, documents, settings,
   integrations and results. It must use the real backend and show no fake data.
3. **Private Agency Center** — the owner's internal control centre for all
   customers, agents, tasks, workflows, integrations, performance, errors and
   system activity. Customers may never access it.

## Core operating-system modules

- **Agency Center**: central platform control; customer, tenant, agent, task,
  workflow, integration, monitoring, approval, usage/cost, security and audit
  management.
- **Customer workspaces**: automatic customer context; only that customer's
  agents, documents, tasks, workflows and integrations.
- **Business Brain**: per-company company information, documents, instructions,
  procedures, preferences and business knowledge. Agents look up relevant
  knowledge before acting. Data from different customers is never mixed.
- **Agent Center**: view, create, configure, pause, resume and manage agents.
  Each agent has a role, responsibility, instructions, permissions, tools and
  configuration, and may only perform permitted actions.
- **Task Center**: all tasks with statuses `queued`, `running`,
  `waiting_for_approval`, `completed`, `failed`, `cancelled` and `retrying`;
  which agent performs the task, executed steps, errors and the result.
- **Bot City**: visual view of agents and what they are doing, connected to real
  backend data. No random animations or fake activity.
- **Orchestrator**: understands an instruction, splits it into logical steps,
  selects the right agents and tools, manages dependencies, verifies results,
  detects failures, retries where possible, waits for human approval when
  needed and preserves the full task state. It is not limited to hardcoded demo
  flows, but dynamic tool selection stays inside a controlled, safe tool catalog.
- **Agents**: specialised digital workers. Future roles include customer
  support, sales, appointments, email, administration, research, CRM, marketing,
  operations, data analysis and document processing. Agents collaborate through
  the orchestrator, receive their own task context and may not freely access
  other agents or customer data.
- **Integrations Center**: per-customer integrations for WhatsApp Cloud API,
  Gmail, Google Calendar, Resend, HubSpot, n8n, custom APIs, inbound/outbound
  webhooks and other business software.
- **Monitoring Center**: executed, successful and failed tasks, active agents,
  provider/token usage, costs, queues, errors, integration status and system
  health. All figures come from real stored data.
- **Approval Center**: important actions require approval first — sending email,
  changing appointments, deleting data and external API actions. Read-only and
  state-changing actions are distinguished. An approved action must not run
  accidentally more than once.
- **Durable execution**: tasks must not disappear when a request ends. Use a
  durable queue with persisted status, leases, heartbeats, retries, backoff and
  expired-lease recovery. Prevent duplicate execution. Support pause, cancel,
  resume and failure recovery. Tasks must be able to continue safely after a
  server restart where possible, and status stays consistent in the database.

## Technical architecture

- Cloudflare Workers and D1 are important parts of the current architecture.
- Use the existing repository architecture and implementations first. Inspect
  existing code before building new systems. Reuse services, stores, handlers,
  migrations and provider adapters; do not build a second parallel system where
  the existing architecture can be extended.
- The application must be cloud-based. The owner's laptop must not need to stay
  on for customer automations.
- No local AI models, no Ollama, no Starnet, no local LLM as a required runtime.
- AI provider routing: support multiple providers, fallback, timeouts, retries,
  normalized errors, usage/cost recording and quotas. Free providers are not
  unlimited. New providers must be addable without rebuilding the application.
  OmniRoute and other cloud providers may join the future provider strategy
  where the existing implementation supports it.
- n8n is for future workflow execution and external automation. Claude Code is a
  development tool for heavier programming work, not a required AI runtime for
  customers. The platform must not depend on subscriptions the owner does not
  currently have. Existing workflows and integrations must later be able to
  connect to n8n. When Claude Code is used, the developer must be able to follow
  project documentation and work safely on a development branch.
- CUA: support future computer-use capabilities. CUA is the infrastructure that
  lets an agent operate a computer interface; it is not the AI intelligence.
  There must be a secure link between agent runtime and CUA. Computer actions
  must be controlled, important actions may require approval and CUA task status
  must be visible. Never claim CUA fully works when only a driver or interface
  exists.

## Security and customer isolation

Tenant isolation is an absolute core rule.

- Every database query runs in the correct tenant context.
- Never use a tenant id from the frontend alone as proof of authorization.
- Verify the signed-in user and tenant server-side.
- Protect every API endpoint.
- Use secure sessions, CSRF and origin protection where appropriate.
- Store passwords securely hashed; API keys and OAuth tokens encrypted.
- Use secure OAuth state and PKCE where needed.
- Use HMAC and replay protection for webhooks.
- Protect against SSRF and access to internal or metadata addresses.
- Use idempotency for external actions.
- Record important changes in audit logs.
- Keep sensitive data out of logs and exports.
- Apply least privilege to every agent and integration.
- Delete customer data only through controlled, confirmed processes.
- Test security with multiple tenants, not only one test user.

## Database and data

- Use D1 migrations for schema changes and make them safely replayable where
  needed.
- Use tenant-scoped storage.
- Use R2 where the existing architecture supports it for large documents and
  files.
- Persist tasks, approvals, agent states, integrations and execution history.
- Never store sensitive provider data unencrypted.
- Design data structures so future customers and modules can be added.

## Interface and design

The current desired direction is a **professional white interface**: a
high-quality software environment that feels like a serious AI operating system.

Avoid:

- a standard AI dashboard;
- generic AI slop;
- excessive gradients;
- random decorative cards;
- fake statistics;
- unnecessary animations;
- large empty areas without purpose.

Use clear navigation and a logical information architecture. The user must
immediately understand what an agent is doing and what is currently happening.
Use the existing Unslop skill for visual improvements when available. Preserve
existing functionality during redesigns. Design must never become more important
than working backend functionality.

## Business strategy

Build and test Avenoris well before growing. Start with roughly one customer per
week or two weeks; serve the first five customers well before scaling, then grow
gradually to ten and beyond. Every customer must receive real value.

Possible automations: appointment management, customer service, WhatsApp
communication, email processing, calendar management, CRM updates,
administration, document processing, lead follow-up and internal business
processes.

Sell on the problem Avenoris solves for a business, not on the number of AI
agents.

## Technical working method

- Freebuff is currently the main development environment.
- Work in the existing GitHub repository: `saifberki2011-art/Avenoris`.
- Before every task, check the current branch and `git status`.
- Do not create unnecessary new branches.
- Do not change important existing functionality without reason.
- Work in small, controllable steps.
- Run tests after important changes.
- Check the full impact of database changes.
- Check both backend and frontend.
- Use real browser checks where possible.
- Use the existing Unslop skill for design work.
- Do not use unnecessary subscriptions or paid services.
- Do not make local models mandatory.
- Keep important technical decisions in project memory.

## Project status and honesty

Always distinguish:

- implemented;
- unit tested;
- integration tested;
- browser tested;
- live tested against real external services.

A successful mock test does not prove a real external integration works. An
implemented WhatsApp integration is not automatically live. An implemented n8n
connector is not automatically connected to a real n8n instance. A provider
adapter is not automatically live-tested. A CUA driver does not mean a working
agent performs computer actions.

Only call functionality complete when the relevant parts actually work and are
sufficiently tested.

## Current project context

- Current mission branch: `mission/avenoris-execution`.
- Latest reported checkpoint before this memory update: `f72ec2b`, which saved
  the product vision in permanent project memory.
- `docs/PROJECT-MEMORY.md` and `AGENTS.md` are important project documentation.
- Always verify this information against actual git status before continuing.
- Earlier implementation history includes provider adapters, tool execution,
  Business Brain, integrations, n8n foundation, durable jobs, monitoring and the
  Agency Center. Do not assume every module is complete.

The current mission focuses on finishing and validating the real execution
engine. Key technical concerns:

- dynamic per-step tool selection;
- durable background execution;
- correct task statuses;
- approval flows;
- cancel and resume;
- failure recovery;
- safe external actions;
- CUA integration;
- Agency Center insight into execution;
- real browser checks;
- full tenant isolation.

## Local preview

The owner wants to view the project locally. When asked to open it locally:

- start the development server;
- open the correct project page in the browser;
- give the exact local address;
- verify the page actually loads;
- make clear whether the server runs on the owner's computer or only in the
  cloud environment;
- never assume localhost when the development environment is remote;
- leave the server running when technically possible so the owner can inspect
  the interface.

## Never without permission

- Deploy.
- Publish.
- Push to production.
- Change production configuration.
- Change the public website.
- Delete existing customer data.
- Display secrets or API keys.
- Remove existing functionality.
- Activate paid services.
- Send external messages.
- Perform real customer actions.

## Current production environment

The existing production environment is `avenoris-nxmlh0.freebuff.site`
(site `646e50d9-3d79-4794-82dc-11d51b3434e8`, production environment
`73efc86d-4fc1-4dc5-863b-5dd8a2260402`). The Sites list and the same-origin
health response identify it. `avenoris-j8aoy3.freebuff.site` is an older
backend-only deployment and is not the production target. Never change
production without explicit permission.

## Owner priorities, in order

1. A fully working execution engine.
2. Reliable agents and orchestrator.
3. Durable background tasks and recovery.
4. Correct approvals and safe tools.
5. Full tenant isolation.
6. A working Business Brain.
7. Working integrations.
8. A good Agency Center.
9. A good customer dashboard.
10. Bot City connected to real agent activity.
11. Real browser and acceptance tests.
12. Preparation for future n8n and CUA integrations.
13. A professional white interface.
14. Preparation for real customers.

## How every development session starts

1. Read `AGENTS.md`.
2. Read `docs/PROJECT-MEMORY.md`.
3. Check the current branch.
4. Check `git status`.
5. Check recent commits.
6. Check which components actually exist.
7. Check which tests are available.
8. Decide the most important open task.
9. Make a concrete execution plan.
10. Only do work that falls within the instruction.
11. Test the changes.
12. Update documentation and project memory.
13. Make a clear checkpoint.

## How every development session ends

Report:

- current branch and commit;
- whether the working tree is clean;
- which files changed;
- which tests ran and whether they passed;
- which parts genuinely work;
- which parts were tested only with mocks;
- which external integrations still need credentials;
- which important problems remain open;
- the exact next development step.

## Ultimate goal

Avenoris must become a real professional AI operating system with which
businesses automate daily work and the owner manages multiple businesses from
one central Agency Center. AI agents must independently perform useful work
within safe boundaries. The system must be reliable enough for real customers.

No fake demonstration. No dashboard that only looks good. A real product with a
real backend, real data, real execution, real control and real results.

---

## 2026-12-10 — Agent City and the workforce switch

- `POST /api/business/agents/switch` with `{ "enabled": boolean }` flips the
  stored `agents.enabled` and `agent_configs.enabled` flags for every agent that
  platform policy has not paused. The executor, the direct task route, assistant
  delegation, the workflow runner and the orchestrator all read those flags, so
  a switched-off workforce cannot run work from any surface.
- One switch writes one audit row, one activity row and one stored agent event
  per agent whose stored state changed. A platform pause is never cleared.
- `/os/#bot-city` is now **Agent City**: an isometric SVG city with one building
  per stored agent. A lamp is lit only by a stored `working` or `attention`
  status. Selecting a building opens the real agent inspector. A roster below
  the city switches single agents on or off.
- The same workforce switch sits at the top of the Agent center page. It is a
  large touch target for the future mobile dashboard.
- Tested in the local dev server with a loopback mock provider: switch off, a
  task is refused with `AGENT_DISABLED` and no provider call; switch on, a real
  task is stored and shown in the city and the activity list. 127 Agent Center
  assertions and the backend, platform, tenant and deploy checks pass.
- Not deployed at the time of that entry. It was deployed later the same day;
  see the next entry.

## 2026-12-10 — Production deploy and the Claude transport fallback

- Deployed the Agent City work, the workforce switch and the new failure
  reporting to production at 10:56 UTC; the transport fallback at 10:59 UTC;
  the removal of the rejected sampling field at 11:04 UTC. Site
  `646e50d9-3d79-4794-82dc-11d51b3434e8`, environment
  `73efc86d-4fc1-4dc5-863b-5dd8a2260402`, both operations `succeeded` and the
  production environment is `published: true`.
- The live chat failure showed only `Request failed (400)` because the assistant
  error body kept its reason in `message` while the client read
  `error.message`, and because every provider failure was mapped to 400. The
  route now returns `error: { code, message }` and maps provider work to 502,
  rate limits to 429, timeouts to 504 and configuration or auth to 503. Only an
  invalid instruction is a client error.
- The provider's own rejection text now travels to the operator: bounded to 300
  characters, whitespace flattened, and key-shaped strings and bearer tokens
  redacted. The Anthropic adapter reads the body of a rejected response.
- The native Messages body no longer sends `temperature`: Claude Sonnet 5 and
  the newer Claude models reject it, and that route has no translator. The
  OpenAI-compatible route strips it. This was a real rejection risk, but not
  the cause of the live failure (see the entry below).
- A rejected native Messages request is retried twice, in this order: the
  documented minimum body (`max_tokens` at the cap), then the
  same gateway's OpenAI-compatible `/v1/chat/completions` route with the same
  key and model. Only 400 and 422 trigger a retry; 401, 403, 404, 429 and 5xx
  stop at once. Kunavo does not bill a 4xx, so a rejected attempt costs nothing.
  The brain stays Claude on both routes.
- `clampOutputTokens` makes every adapter send `max_tokens >= 1`, so a stored
  config with 0 or a string cannot turn a request into a 400.
- A failed assistant message is reloaded from history after the error, so the
  reason stays on screen after the toast disappears.
- Production checked over `/api/health` at 10:59 UTC: provider `anthropic`,
  model `claude-sonnet-5`, credential `accepted`, `modelListed: true`.
- Not yet verified: a signed-in message in the live chat. The workspace has no
  production session, so the owner must send one message; the reply or the
  failure text is now readable either way.
## 2026-12-10 — The real chat failure: an unbound `fetch`

- The live chat did not fail with a provider 400. It failed with
  `AI_PROVIDER_UNREACHABLE`. Every adapter stored `fetch` and called it as
  `this.fetchImpl(...)`, so the global receiver was lost. On Workers that call
  throws, while the key check, which calls `fetch` directly, kept working.
  Every adapter now wraps the fetch in `(url, init) => fetchImpl(url, init)`.
- A transport failure now carries the caught error text, flattened, bounded to
  200 characters and stripped of key-shaped strings, so the next failure names
  its cause instead of only "could not be reached".
- Production proof at 11:13 UTC: `POST /api/business/assistant` with the owner
  session returned 200 and a real Claude answer from `claude-sonnet-5`. The
  answer named the specialists from stored workspace data, not a mock.
- The owner login was recovered with one temporary recovery route guarded by a
  random token. That deployment changed the owner email to
  `owner@avenoris.tech`, set a new password, revoked every session and wrote an
  audit row. The route, its token and the handler were removed in the next
  deploy; no credential is stored in this file.
- No password belongs in this file. The owner received it in the chat.
- 144 Agent Center assertions, 82 Claude configuration checks, the typecheck,
  backend, platform and deploy checks pass. No real provider call was made from
  this machine, so no credits were spent.

## 2026-12-10 — 3D Agent City, installable app and agent control by chat

- Agent City is now a real 3D scene in `deploy/os/city3d.js`, not an isometric
  drawing. It has a perspective camera, orbit and zoom, back-face culling, a
  depth sort, plinths, roofs, lit windows, lamps, figures, trees and a plaza.
  A figure moves only while the stored status is `working`; a lamp is lit only
  by `working` or `attention`; a paused building is dimmed. Labels appear only
  for working, approval-waiting, selected or hovered agents; the roster is the
  full key. Reduced motion and a lean quality mode are built in. The scene is
  destroyed when the route changes.
- `/os/` installs as a Progressive Web App: manifest with 192, 512 and maskable
  icons, Apple touch icon, standalone display and the `/os/` scope. The service
  worker `deploy/os/sw.js` caches only the interface. It never caches `/api/`,
  a mutation or another origin. A navigation and application code ask the
  network first, so a deployment is not hidden behind an old shell; a cached
  shell is only the offline fallback. Settings shows iPhone and Windows install
  steps and the browser prompt when it is available.
- The chat accepts photos and files (later pass). Up to 3 per message, at most
  2 photos. The browser compresses a photo to JPEG at 1200 px; the server checks
  the magic bytes and sends it to Claude as a native base64 image block. Text,
  Markdown, CSV, JSON and text-bearing PDFs are extracted and bounded; a scanned
  PDF is refused honestly. Rows are tenant/user scoped in
  `assistant_attachments` (migration 0014) and expire after two days. A photo
  reaches both the classifier and a delegated specialist. The thread adds the
  operator bubble and a waiting state at once, then appends the reply without a
  full page reload.
- The chat can now pause or resume one agent from a direct instruction. A
  validated `control` plan goes through the same `setAgentPaused` function as
  the interface, so stored flags, platform pause, audit, activity and agent
  events are identical. A deterministic server gate also checks the operator's
  own words: the instruction must name the agent and use an imperative pause or
  resume verb. A question is refused with `CONTROL_NOT_EXPLICIT` even when the
  classifier returns a control plan. The "already" answer reads both
  `agents.enabled` and `agent_configs.enabled`, and a platform pause keeps its
  409 status. The command context also carries failed tasks, approval waits,
  agent status and the n8n connection state, so status questions use stored
  data.
- Migration `0013_assistant_control_mode.sql` rebuilds `assistant_messages` to
  allow `control` and copies every row before the swap. Its statements run in
  one D1 batch, so a failure rolls the rebuild back instead of leaving a
  half-swapped table. Production kept its 10 stored messages after the deploy.
- Settings has a change-password form for the existing `POST /api/auth/password`
  endpoint. It verifies the current password, enforces 12–128 characters and
  revokes other sessions. A forced change on first login is still not built.
- n8n host checked from this machine: DNS `179.67.238.204` and IPv6, TLS valid,
  `GET https://n8n.avenoris.tech/healthz` returned 200 in 0.59 s behind Caddy.
  No authenticated API test was possible: no key is in this workspace. No
  workflow was created, activated or executed.
- Production deployed six times (PWA and 3D at 19:34 UTC, password form at
  19:37 UTC, service-worker navigation fix at 19:39 UTC, audit fixes at
  19:44 UTC, chat attachments at 20:11 UTC, attachment audit fixes at 20:15
  UTC). Site `646e50d9-3d79-4794-82dc-11d51b3434e8`, environment
  `73efc86d-4fc1-4dc5-863b-5dd8a2260402`, final operation
  `0ea61555-88ec-4ea7-a85c-60486c15a54a`, `published: true` at 20:34:19 UTC.
- Live verification: health 200 with `claude-sonnet-5`, 7 agents from bot-city,
  agent center 200, 10 assistant messages preserved, manifest, worker, scene
  and icons all 200. The browser signed in to production and rendered the 3D
  city at 1440×900 and 390×844 without horizontal overflow. No assistant
  message was sent, so no credits were spent.
- `bun run check` exited 0 with 1,483 assertions across 15 suites; 60 of them
  cover the PWA, the 3D scene and the composer, and 170 cover the Agent Center,
  chat control, the guard and attachments. No real provider was called. Pinch
  zoom is a real two-pointer gesture, not only a label.
- Still open: no native Windows installer (no Rust toolchain or signing
  certificate; the installable PWA is the working alternative), no iPhone
  device test, no forced password change, no authenticated n8n call, and the
  public root still serves the public website. The detailed report is
  `docs/MISSION-2026-12-10.md`.

## 2026-12-12 — Infrastructure configuration checkpoint

- The live product frontend is `avenoris-nxmlh0.freebuff.site` (site
  `646e50d9-3d79-4794-82dc-11d51b3434e8`, production environment
  `73efc86d-4fc1-4dc5-863b-5dd8a2260402`). It serves the same-origin product and
  returns `/api/health` with the database configured and one connected n8n
  tenant. `avenoris-j8aoy3.freebuff.site` answers as backend-only and is not the
  product frontend. The older note that named `j8aoy3` as the product frontend
  is superseded by this live check.
- Production has `N8N_API_KEY` and `N8N_BASE_URL`, but no
  `N8N_SERVER_BUSINESS_ID` at this checkpoint. The deploy key is therefore not
  offered to any business; the owner's stored per-tenant n8n connection is the
  connected path. The exact owner workspace UUID was recorded later on
  2026-12-12; see the live VPS metrics entry below. Do not guess it: the metrics
  key URL contains the exact value after `?workspace=`.
- No VPS SSH key was authorized at that moment. A dedicated Ed25519 key was
  generated in `secrets/` (ignored). **Superseded the same day:** the owner added
  that public key for `root`, the installer ran, and real snapshots now arrive;
  see the live VPS metrics entry at the end of this file.
- Added `deploy/vps/install-metrics.sh`: it validates the ingest URL/key, keeps
  the key in `/etc/avenoris/metrics.env` (0600), installs a five-minute systemd
  timer enabled at boot, sends one snapshot, and detects systemd or Docker n8n
  without restarting it. `deploy/check-vps.mjs` checks the scripts and
  validation locally; it does not contact the VPS.
- The production health route reports the paid Claude provider configured and
  `paidApprovalRequired: true`, `paidAllowed: false`. No paid AI call was made.
  The n8n live approval/execution tests use no AI provider.

## 2026-12-12 — Live VPS metrics

- SSH to the Hetzner VPS works with the dedicated Ed25519 key in `secrets/`
  (ignored, mode 0600, never printed). The server is Ubuntu 24.04.5 with 1
  vCPU, 3.8 GiB RAM, no swap and a 48 GB disk (4.4 GB used). Docker 29.10.1
  runs `avenoris-n8n-n8n-1`, `avenoris-n8n-postgres-1` (healthy) and
  `avenoris-caddy-caddy-1`, all up three days; `127.0.0.1:5678/healthz` is 200.
  The n8n, PostgreSQL and Caddy services were not restarted, reinstalled,
  deleted or modified.
- The owner workspace UUID is `139dc7a8-b781-465d-a8ae-a730d3efa696`. It comes
  from the authenticated `POST /api/business/vps/metrics/token` response, not
  from a guess or a test id. It is also the value for
  `N8N_SERVER_BUSINESS_ID` if the deploy n8n key is ever offered to a business;
  the last configuration checkpoint recorded that production variable as unset,
  and the stored per-tenant n8n connection remains the connected path.
- `deploy/vps/install-metrics.sh` installed `/usr/local/bin/avenoris-metrics.sh`,
  `/etc/avenoris/metrics.env` (0600 inside a 0700 directory) and
  `avenoris-metrics.timer` (enabled at boot, active, every five minutes). The
  first push succeeded. The key travelled in a 0600 file, was read from an
  environment variable and was deleted from the VPS after the install.
- The production dashboard Server resources panel shows **Live** with real
  values: RAM 999 MB of 3,915 MB, 2,916 MB available, no swap, 1% CPU on one
  core, disk 4,484 MB of 48,527 MB, n8n active, n8n memory 442 MB, host
  `srv2255031`, snapshot 12 dec 14:01. The panel shows only the last four
  characters of the key. The first key was rotated after that check and the
  metrics timer was reinstalled with the new key; the panel stayed **Live**
  with the new hint (`BPqA`) and n8n memory then read 445 MB.
- Fixed a correctness bug: the script used `docker inspect .State.Pid` for n8n
  memory. That PID is the container init (584 kB), so the dashboard showed
  0 MB. It now reads the container cgroup `memory.current` minus `inactive_file`,
  which matches `docker stats` (439-445 MB in the checks). A negative difference
  is clamped to 0. `deploy/check-vps.mjs` guards the source and the fallback.
- The installed `/usr/local/bin/avenoris-metrics.sh` is byte-identical to the
  committed repository copy (SHA-256
  `ef4b7f907705587856524f4a112a6067dbfbda246985c38a4e462d4e5215de03`), and
  `systemd-analyze verify` accepts both units. The timer is enabled through
  `timers.target.wants` and has `Persistent=true`, so a run missed during boot
  runs afterwards. Boot persistence was verified by this configuration, not by
  rebooting the server.
- Isolation and secret checks against production: a valid key with a foreign
  workspace returns 401 `METRICS_KEY_INVALID`; a wrong key and a missing key
  return 401; no workspace returns 400; the dashboard without a session
  returns 401; issuing a key without a session returns 403 `ORIGIN_REJECTED`
  and without CSRF returns 403 `CSRF_REQUIRED`. The owner overview contains no
  key and no hash, and the key never appears in the systemd journal.
- Still open: `N8N_SERVER_BUSINESS_ID` cannot be read from this machine. The
  last configuration checkpoint recorded it as unset, and this turn did not
  change it. It is not needed for metrics: the owner workspace connects with
  its own stored n8n key (`source: "stored"`, health 200, base URL
  `https://n8n.avenoris.tech`). Set it only if the deploy n8n key should be
  offered to this exact workspace; that is a production environment change and
  needs owner approval. The metrics key is stored only as a SHA-256 hash
  server-side.

## 2026-12-12 — First-customer simulation and the activation gate

- The n8n automation path had a real bug: `executeAction` read `trigger` from an
  outer scope that did not exist, so every n8n automation run failed before the
  HTTP call. It now receives the trigger and a manual run is stored as
  `manual`.
- Activation is gated. An automation cannot be switched on while its required
  integration is missing: `409 INTEGRATION_NOT_CONNECTED` with `detail.missing`.
  The combined Gmail + Calendar brief needs both channels, and an n8n automation
  needs a mapped workflow that the last n8n sync reports as active; the synced
  state overrides a stale local flag. Repointing an enabled automation to
  another workflow is gated the same way. A refused activation stores nothing. The Integrations page now returns and shows `usage`, so the
  owner sees which automations depend on a connection.
- n8n automations may store a bounded JSON payload (4 KB). A scheduled run has
  no browser, so the request body lives with the definition.
- `deploy/simulate-first-customer.mjs` runs the real Worker, the real schema and
  the live n8n instance in an isolated in-memory database. Final run: 80 of 80
  checks passed. Test business `972e0ca4-85fd-4a04-97f8-95eef62cac64`
  ("TEST — Avenoris simulation ejjasa"), real workflows `1YeLwZoEIRwUdzHI`
  (inquiry), `PsAviPfOme4LGybp` (booking) and `KcIxgmxJcQsDNDgf` (controlled
  failure), real n8n executions 34 (success), 35 (success, booking `BK-W7U9UO`)
  and 36 (error). The actual inquiry `sanne.test@example.com`, the booking
  confirmation and a Dutch reply draft came back from n8n; the failure stored
  `automation_failed` with `no_subscription`; cross-tenant reads and runs
  returned 404 and no n8n key or webhook secret appeared. The dashboard ON/OFF
  route deactivated the live workflow, n8n confirmed it, and the route
  reactivated it. All three workflows were deleted afterwards; n8n is back to
  zero workflows.
- The live n8n API key cannot create credentials (HTTP 403), so the TEST
  workflows used an unguessable path instead of Header Auth. The production
  templates keep Header Auth; provisioning it needs an n8n key with
  `credential:create` or one manual step in the n8n interface.
- Correlation gap: a workflow that echoes the Avenoris `executionId` makes
  `n8n_executions.remote_execution_id` equal the local id, not n8n's id. The
  sync mirror stores n8n's real ids. A later fix should return the n8n execution
  id from the templates and prefer it.
- VPS during the run: 1,009 MB RAM used of 3,915 MB (2,906 MB available), 1%
  CPU, load 0.00, disk 9.2%, n8n 460 MB.
- Not verified: physical phone push delivery (no subscribed device), Google
  OAuth with a real app (no `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`), a real
  calendar or CRM write, and the new gate in production (not deployed).

### 2026-12-12 — second readiness pass

- Google Sheets is a real connection (`spreadsheets` scope) with owner-only read
  and append actions. A spreadsheet id and range are validated before any Google
  call; no URL, no generic proxy, token stays server-side.
- Push delivery receipts: the service worker posts `eventId` and its endpoint;
  the server checks that the event and the device share a business, then sets
  `confirmed_at` and increments `confirmed_count`. `sent` means the push service
  accepted it; `confirmed` means the device reported it.
- Tests: full `bun run check` exit 0; automations 171; onboarding 79; PWA 79;
  second live simulation 80/80 with workflows `kAe1NbvGi3XHWumC`,
  `oLRCOOIFvoOszxJ1`, `KwuUZZkF6ECi8bGd` and executions 37 (success), 38
  (success, `BK-W7U9UO`) and 39 (error). All three workflows were deleted; n8n
  is back to 0 workflows.
- n8n credentials: use one pre-created Header Auth credential in n8n and a key
  with workflow scopes only. The live key has no `credential:create` (403), and
  no security was weakened to work around it.
- Still not verified: a real Google account connection or Sheets call, a
  physical phone receiving a push, and direct business creation from the owner
  dashboard without the invitation flow.

### 2026-12-12 — third readiness pass

- The integration health check now covers Gmail read-only, Calendar read-only and
  Google Sheets. Sheets is verified with Google user info plus the stored
  `spreadsheets` scope; a token alone is never shown as connected.
- An OAuth callback now runs the health check before it reports success. If the
  provider test fails, the dashboard gets `integration_unverified`, not
  `connected`.
- The Integrations page shows the stored connection events and reports when
  Google did not confirm a token revocation on disconnect.
- Tests: full `bun run check` exit 0; automations 183; third live simulation
  80/80 with workflows `0K9XRtveitZNrjVv`, `oYci9y2OfrAkjYtj`,
  `1CZAvXrgIEz8cRkw` (executions 40–42), all deleted afterwards.
- Still external: a real Google app and account, a physical phone push, and
  deploy approval.

### 2026-12-12 — production release

- The owner approved publishing. A full logical backup of the production D1 was
  exported before the release (65 tables, 162 rows, including 1 user, 1 business,
  12 sessions, 1 n8n connection and 23 VPS snapshots). The SQL restore was
  replayed into a fresh SQLite database and every table count matched.
- Release `e39a346` was deployed to `https://avenoris-nxmlh0.freebuff.site`, then
  `686df53` (one fix) replaced it. Migrations `0019_push_confirmed_at` and
  `0020_push_confirmed_count` applied on the first request; the health endpoint
  reports `schema.pending: []`.
- The Sites host reserves `APP_ORIGIN` and does not provide it. The Worker now
  derives the exact origin from the request, so the Google callback, n8n webhook
  and VPS ingest URLs are absolute. `check-platform.mjs` covers the fallback.
- Live checks: owner login and session, dashboard overview, `/os/` and `/agency/`
  gates, n8n connection test (200, workflow API answered), automation create and
  delete with a fail-closed 409 when Google is missing, notification test stored
  as `no_subscription`, cross-tenant switch 403, anonymous 401, foreign origin
  403, VPS metrics live (RAM 25%, load 1, disk 9.2%), n8n/Postgres/Caddy
  containers up.
- Still external: `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, a real Google
  account connection, a physical phone subscription, and an n8n Header Auth
  credential. Overview and Integrations were measured without overflow at 390,
  768 and 1440 px; Automations, Notifications and Settings were not rendered
  after the browser session ended, and no fresh owner password login was made.
- Rollback: redeploy the previous bundle (`bun run build:deploy` from the older
  commit) and, only if data must be restored, import the verified SQL dump into
  a fresh database. That dump starts with `DROP TABLE` for every table, so it
  must never be imported over the live database.

### 2026-12-12 — first-inquiry workflow connected

- Release `610e292` deployed to production at 15:23 UTC, then `7604af4`
  replaced it at 15:30 UTC with the provider-scoped 402 answer and the free
  provider docs. Health 200, schema pending `[]`, `AI_PROVIDER=anthropic`
  unchanged and paid blocked, and the template list has seven entries including
  `first-inquiry`.
- The active n8n workflow `vMVtsZ7Eb2PSuPN8` (credential `nO0wKBspcKLj6aLV`,
  header `x-avenoris-token`) is mapped in Avenoris as
  `ebfc12f9-1a23-4651-8ac0-d3939c13527c`, template `first-inquiry`, path
  `avenoris-first-inquiry`, active. There is one workflow and one httpHeaderAuth
  credential; no duplicate was created.
- Avenoris triggered a signed dry run through
  `POST /api/business/n8n/workflows/:id/run`: 202, then completed. The stored
  n8n response is `{ok:true, approved:true, dryRun:true, sent:false,
  delivery:"dry_run"}`. n8n execution 52 succeeded; its run data has no email
  node execution, so no message was sent. Repeated after `7604af4`: Avenoris
  execution `72013c07-017c-4b96-8ea3-da16bdcfa9fe`, n8n execution 56, the same
  response and no email node.
- `remoteExecutionId` equals the Avenoris execution id because the template
  echoes it; n8n's own id (52) is not stored. This is the known correlation gap.
- No migration was needed. One workflow row and one test execution were the
  only writes; the owner session, business, seven agents and the n8n connection
  were checked after the deploy.
- Test executions 43–52 remain in n8n; the API key cannot delete them.

## 2026-12-12 — Groq free-tier budget and agent token controls

- A real key probe returned 1,000 requests/day and 8,000 tokens/minute for
  `openai/gpt-oss-20b`; Groq documents 30 requests/minute and 200,000
tokens/day. The day limit refills continuously (86.4 seconds per request), so
the internal window is rolling 24 hours, not UTC midnight. The monthly window
is calendar-based.
- Internal default is 70% of the free allowance: 140,000 tokens and 700
  requests/day, 3,600,000 tokens and 18,000 requests/month. Per-agent daily
  caps are Assistant 35,000/175, Research 28,000/140, Sales 21,000/105,
  Operations 18,000/90, Developer 17,000/85, Support 11,000/55 and Scheduling
  10,000/50. The per-agent caps add up to the combined cap.
- 15% of every cap is reserved for `priority: "urgent"`; normal work stops at
  85% and is queued. Admission is one conditional ledger insert, so parallel
  requests cannot overrun the cap. Provider-reported tokens replace the
  estimate at settlement. A budget read failure fails closed.
- Agent output is capped at 320 tokens. Identical tenant-scoped requests reuse
  a stored answer for 900 seconds and spend no tokens; `AI_CACHE_TTL_SECONDS=0`
  disables it. A budget or 429 hold keeps the task id, stores `queued` with the
  provider reset time, schedules one bounded resume job and never loops.
- Owner API and dashboard: `GET`/`PUT /api/business/ai-budget`, two resume
  routes, usage/remaining values, per-agent caps, priority, warnings at 70/85/95%
  and queued tasks. Limits are adjustable without a deploy.
- Tests: `check:budget` 73 assertions (ledger, rolling window, monthly cap,
  reserve, cache, queue, resume, 429 no-retry, dashboard visibility) and the
  full `bun run check` exit 0. The local browser check caught and fixed two UI
  bugs: localized numbers in `type=number` fields became `140.000`, and the
  provider feature card inherited the sidebar flex row, leaving a large blank
  panel. `check:dashboard` now guards both.
- Production release at 20:04 UTC: site `646e50d9-3d79-4794-82dc-11d51b3434e8`,
  environment `73efc86d-4fc1-4dc5-863b-5dd8a2260402`, operation
  `dad080a9-4fbe-4503-ab5b-a202402341fa`, `published: true`. Migration
  `0021_ai_budget` applied; health reports `schema.pending: []`.
- Production secrets: `GROQ_API_KEY` and `AI_AGENT_PROVIDER=groq` are stored
  server-side only. Health now reports agent provider `groq`, model
  `openai/gpt-oss-20b`, free-only chain, while chat remains Claude and blocked.
  No key is in this file or any commit.
- Live task on 2026-12-12: one harmless assistant draft completed on Groq in
  the owner workspace; `ai_usage` recorded 224 input + 166 output = 390 tokens
  on `openai/gpt-oss-20b`, and the budget panel showed 390/140,000 tokens and
  1/700 requests. The identical second request was served by `cache` with 0
  tokens and cache hits rose to 1. Claude was not called.
- Still open: the 8,000 tokens/minute provider guard has no separate internal
  per-minute ledger; a burst still relies on the 429-to-queue path. No paid AI
  credit was used.

### 2026-12-12 — per-minute protection and first-five readiness pass

- Added migration `0022_ai_minute_budget` and a rolling 60-second ledger guard
  of 5,600 tokens / 21 requests, adjustable in the dashboard. The minute caps
  are enforced in the same conditional insert as the daily, monthly and
  per-agent caps, so simultaneous requests cannot overrun them. `retryAt` is
  the exact expiry time when enough minute or daily rows free capacity, never
  the oldest row or UTC midnight.
- Increased the automatic hold limit behavior: after three queued attempts the
  task stays queued with `manualResumeRequired` and is not failed. A ledger
  write failure returns `AI_BUDGET_UNAVAILABLE`, keeps the task queued and
  makes no provider call.
- Fixed three live defects: plain-text/draft labels and negated actions no
  longer create false approval gates; the owner export now includes AI budgets,
  the ledger, agents, leads, automations and notifications without push or
  provider secrets; a manual n8n run with no payload is now a truthful
  `{dryRun:true}` execution and the dashboard label/button say dry check.
- Live seven-agent test in production: assistant, research, sales, operations,
  developer, support and scheduling each returned a completed real Groq answer
  (390, 336, 359, 360, 384, 418 and 339 tokens). Ledger totals matched: 2,977
  tokens / 8 requests, attributed per agent. Support and scheduling drafts that
  contained sensitive wording were approved and completed; task history and
  timelines were stored.
- Real dashboard Claude delegation remains blocked: the Research request failed
  with "This task needs Claude... Approve one paid run, or add a free provider"
  and created no agent task. No paid credit was used. The $9.70 Kunavo balance
  is visible, but `ANTHROPIC_API_KEY` is not a deployed secret, so chat fails
  closed.
- n8n mapping `ebfc12f9-1a23-4651-8ac0-d3939c13527c` is healthy and synced to
  workflow `vMVtsZ7Eb2PSuPN8`. A dashboard dry run created n8n execution 58;
  its node list has no email node, and the response reports `sent:false`.
- Security probes in production: unauthenticated business and owner APIs return
  401, a write without CSRF returns 403, an invalid n8n signature returns 401,
  and health/monitoring/error payloads contain no key-shaped value.
- Backups before this release: `.backups/prod-business-2026-12-12-final.json`
  (38 tables, 193 rows, SHA-256 `50ade27f...250cdf`),
  `.backups/prod-budget-2026-12-12-final.json` (2,977 tokens / 8 requests,
  SHA-256 `8c56bfc8...da7970`) and the earlier full D1 dump
  `.backups/prod-d1-2026-12-12-pre-release.sql`.
- Tests: `check:budget` 104 assertions (including six parallel admissions against
  a 3,000-token minute cap, request-minute caps, exact release, bounded holds,
  ledger outage); `check:agents` 193; `check:platform` 246; full `bun run check`
  exits 0. No paid provider is called by any test.
- Release `37addbb` deployed at 20:34 UTC through operation
  `fbe096f0-c6b6-4529-83a1-6fad42b89ebf`; the site stayed published. Health
  reported `schema.applied: 1`, `pending: []`, agent provider `groq`, and chat
  still `chatConfigured: false`. The dashboard then showed the minute cap
  `5,600 tokens / 21 requests`, and saving the same values persisted
  `isDefault: false`.
- Post-deploy live checks: a plain-text/draft-label assistant task completed
  without a false approval; a "do not book" scheduling task completed; "Send
  the customer a refund confirmation" still paused for approval and was
  rejected; a research task added 320 tokens to the minute ledger (5.7% of
  5,600), and the ledger total moved 4,501 to 4,821 tokens / 11 to 12 requests
  exactly. Owner export after deploy returned 53 tables, 12 ledger rows, one
  settings row and no key-shaped or push-subscription value.
- Manual n8n dry run after deploy created execution 59 with `dryRun:true`,
  `approved:false`, `sent:false` and no email node; Avenoris stored it as
  completed. The earlier empty-payload execution 58 is why the dashboard now
  sends the explicit dry-run payload.
- A synthetic approved payload (`synthetic@example.invalid`, marked dry run)
  travelled through Avenoris to n8n execution 60 and came back
  `approved:true, delivery:"dry_run", sent:false`. The email node stays
  disabled (`deliveryEnabled:false`); enabling SMTP and that node remains an
  external production step, not something this release did.

### 2026-12-12 — integration audit, GitHub sync and backup finding

- GitHub remote `mission/avenoris-execution` was at `2dc0391`; the eight local
  commits were checked and the branch fast-forwarded to `3cf3fd8` over HTTPS.
  SSH has no GitHub key on this machine, so the HTTPS credential helper is the
  working transport. No force push and no history rewrite. The diff has no
  secrets and no generated build, backup or secret file. Later commits record
  this audit and the revocation retry.
- Claude configuration is present: the encrypted owner key exists, the Kunavo
  base URL is set, and the model-list check returned 12 models including
  `claude-sonnet-5` without generating a message. `chatConfigured` stays false
  because no one-shot paid approval exists. A real delegation run was not made:
  that needs the owner's explicit paid approval. Agents remain Groq-only.
- Google OAuth is not configured in production. The connect endpoint truthfully
  returns `OAUTH_NOT_CONFIGURED` with missing `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET`; there are no stored Google connections. Gmail,
  Calendar and Sheets read/revoke/reconnect paths therefore remain external
  setup, not live-tested. The disconnect path had a real defect: it did not
  await credential decryption and read snake_case fields while the store uses
  camelCase. Commit `3cf3fd8` fixes it and proves the stored refresh token
  reaches Google's revoke endpoint. A later change keeps the credential when
  Google refuses the revocation and reports `revocation_pending`; the platform
  test covers reconnect, failed revocation, retry and final deletion.
- Web Push is configured (VAPID present) but has zero subscriptions. A real
  test notification created an event with `status:"no_subscription"`, no
  delivery attempt and no receipt. History is stored and visible. A real phone
  test needs the owner to open Settings on the phone and subscribe the device.
- n8n is connected and synced at 21:05 UTC: one healthy active workflow, 18
  stored executions, no sync error, dry run preserved. Retry, duplicate-event
  and idempotency behaviour stays covered by the n8n API/platform tests; no
  production retry or real message was triggered.
- Tenant isolation now covers the missing resource classes. `check-tenant`
  creates two synthetic businesses and proves B cannot list or open A's stored
  credentials, automations, assistant history or lead reports; B also cannot
  delete A's integration. It passes 141 assertions.
- Fresh production export: `.backups/prod-fresh-2026-12-12.json`, 135,054 bytes,
  53 tables, 279 rows, 22 tasks, 16 assistant messages, 12 budget ledger rows,
  SHA-256 `f94fbb667700249084b014fe828279c785636d884afe647cbb4fba5060b518ca`.
  It was restored into fresh SQLite with migrations through 0022: 271/279 rows,
  22 tasks, 16 messages and 12 ledger rows. Two tables failed because the
  deployed export filter removed every column containing `token`, including
  budget limits. The user table is not part of the tenant export, so 138
  foreign-key references cannot resolve. This is **not** a verified full
  database restore.
- The export filter is fixed in `3cf3fd8`; a later change makes it recursive
  so nested JSON credential keys are removed too. The platform test requires
  budget token limits, measured token counts and nested redaction; 257 platform
  checks pass. The fix is not deployed. A true full dump still needs an
  authenticated `bun x wrangler d1 export <database> --remote --output=<file>.sql`,
  then a restore into a fresh database. Production remains on `37addbb`.

### 2026-12-12 — Composio app integration layer

> **Superseded 2026-12-13.** The code, routes, UI, tests and migration were
> removed on `cleanup/remove-nango-composio`. Existing D1 tables are retained
> to avoid data loss. The history below is kept for the record.

- Branch `mission/composio-integration` starts at `9aa303f`, which preserves the
  unfinished customer-onboarding work. The previous mission is not continued.
  Existing agents, Groq Free, n8n, auth, tenant isolation and customer pages
  were left in place.
- Added migration `0024_composio.sql`: auth configs, tenant connections,
  single-use callback states, hashed customer links, hashed n8n service tokens,
  per-tenant limits, local usage, redacted executions, project usage cache and
  events. It is applied by the existing boot migration runner; no remote D1
  migration was run and production is unchanged.
- Added `deploy/tenant/composio.js` and `composio-routes.js`, wired from
  `platform-routes.js`. The official v3.1 base and managed auth-config scopes
  were checked against the current docs. Only eight apps and their read tools
  are allowed. Composio holds provider tokens; D1 never stores them.
- Security model: real `business_id` on every row; Composio user id
  `avenoris_<business uuid>`; callback state and account id checked against the
  pending tenant row; link and service tokens stored only as SHA-256 hashes;
  customer links use `x-avenoris-apps`; n8n uses
  `x-avenoris-composio-token`; local monthly limits fail closed; execution args
  and results are redacted; write tools are refused before the provider call.
- Added owner and business **App connections** UI, customer page `/apps`, a
  private link flow, disconnect/check controls, limits, n8n token rotation,
  reported usage, per-toolkit usage, recent failures and plan assumptions.
  `/apps` redirects to the private page. Customer and agency surfaces stay
  separate; no public marketing page was added.
- Local browser inspection at 1440x900 and 390x844: owner page and customer
  page render; all eight apps show; the mobile table shows customer, app health
  and Open without page overflow; customer page keeps the link in the URL
  fragment then sessionStorage; with no key, Connect fails with the truthful
  "Composio is not configured" error and does not redirect. This is UI evidence,
  not a real connection test.
- The existing agent tool boundary now has eight fixed Composio read tools,
  one per app, added to `TOOL_CATALOG` and the seven agent ceilings. The model
  still runs on Groq Free; only the read action goes to Composio, through the
  normal `tool_executions` permission and audit path. No arbitrary proxy exists.
- `bun run check:composio` passes 110 checks with a real Worker, real local D1,
  real sessions and the Composio HTTP boundary mocked. It covers auth, two
  isolated customers, links and revocation, Gmail/Sheets/Slack flows, callback
  replay and account mismatch, expiry and revocation, reconnect and blocked
  cleanup, cross-tenant denial, the seven-agent Gmail read, n8n reads,
  idempotency, write denial, 429 retry and exhaustion, 500 failure, usage sync,
  limits, service-token rotation/revocation, redaction and tenant deletion.
- The raw callback state was found in `composio_link_states.callback_url` and is
  now stripped before storage; only the hash is kept. Provider-token free text
  (`ya29.`, `xoxb-`, JWT, GitHub and Google prefixes) is redacted too. The
  owner-only execute route was removed; agents and n8n are the read paths.
- Full `bun run check` exits 0 with 1,935 assertions across the existing suites
  plus Composio. No paid provider, real Composio account, OAuth screen or
  external tool call was used. `deploy/check-composio-live.mjs` is the read-only
  live probe; it skips without `COMPOSIO_API_KEY`.
- Not verified: any real Composio connection or read action, Google consent and
  verification, Microsoft admin consent, Slack/Notion/HubSpot managed-app
  availability, real plan/trigger reporting and a real n8n workflow. The
  Composio API does not expose the project plan or trigger usage. No write
  action or trigger is implemented. The layer is not deployed and no production
  secret, DNS, live connection or paid plan was changed.
- `check-dashboard` originally failed because the dev harness mapped the test's
  `__Host-` session cookie twice. The dev harness now maps only the browser
  cookie name and keeps the test header; `check-dashboard` passes 26 checks.

## 2026-12-13 — Google prototype checkpoint; Nango and Composio removed

- Phase 1 checkpoint: commit `1077e5e` on `prototype/customer-owned-google`.
  Backup branch `backup/google-prototype-1077e5e` and tag
  `prototype-google-checkpoint-2026-12-13` point to it. The unrelated working
  tree changes stayed uncommitted.
- Phase 2 branch: `cleanup/remove-nango-composio`, created from `1077e5e` in a
  separate worktree. The customer-owned Google prototype remains in this branch.
- Removed the Composio service, routes, browser page, assets, agent tools, test
  suite, live probe, migration source and documentation. Removed the
  `COMPOSIO_*` environment example and package script. No runtime route or UI
  navigation for Composio remains.
- Nango had no tracked source, route, configuration, dependency or test in this
  repository. The ignored local files `secrets/NANDO_SECRET_KEY` and
  `secrets/COMPOSIO_API_KEY` were removed without printing their values.
- The `0024_composio` migration is no longer part of the generated migration
  bundle. Existing databases keep the tables that migration already created;
  no destructive drop migration was added. New databases do not create them.
- `tenant_oauth_apps`, the OAuth broker, encryption helpers, Google mock test,
  personal-Gmail fallback information, seven Groq Free agents, AI budgets and
  n8n remain. The local browser check opened the Google page, saved a mock app,
  and reached `Connection test passed (mock)`.
- `bun run check` exited 0 with 2,077 counted assertions across the remaining
  suites, including 287 platform checks and 29 dashboard checks. No external
  account, provider API, deployment or publication was used.

## 2026-12-13 — Google OAuth readiness fixes

- Branch `fix/google-oauth-readiness`, based on cleanup commit `083ab95`. The
  prototype checkpoint `1077e5e`, its tag and backup branch are untouched.
- OAuth states are now browser-bound: each state has its own short-lived,
  HttpOnly, Secure, SameSite=Lax cookie and a stored SHA-256 binding hash. The
  callback requires the session, the same user, the same workspace and an active
  owner membership. PKCE S256, single-use state and expiry remain enforced.
- Gmail and Calendar read connections request only their read scopes. Sheets is
  split into `google_sheets_read` (`spreadsheets.readonly`) and
  `google_sheets_write` (`spreadsheets`, labeled write access). The health check
  performs a real Sheets values read against the configured test spreadsheet;
  the OAuth userinfo endpoint is no longer used for Sheets.
- Sheets writes use a hash-only request plus explicit owner approval. Changed
  values fail the hash check; a request is not written until approval.
- Expired tokens without a refresh token return `INTEGRATION_REAUTH_REQUIRED`.
  Google `invalid_grant` maps to the same reconnect state, refresh rotation is
  stored, and a stale token is never returned as usable.
- OAuth start, success, failure, refresh failure and reauthentication are audited
  without tokens, codes, PKCE verifiers or client secrets. Unreadable
  credentials block disconnect instead of deleting the row. Failed revocations
  stay `revocation_pending` and can retry. Tenant app removal is refused while a
  Google integration still has stored credentials.
- Local checks: `bun run check` exit 0 with 2,145 assertions, including 328
  platform checks, 203 automation checks and 33 dashboard checks. All Google
  calls were mocked. No live Google account, consent screen, payment,
  deployment or push was used.
- Limitation: the real OAuth redirect and Sheets calls were not live-tested. The
  Google connection page says so and does not treat the mock app test as a real
  Google connection.

## 2026-12-13 — Final notification audit and team-invitation consent

- Branch `mission/mobile-notifications`. The audit fixed job attempt
  double-counting, stuck customer execution status, schema readiness, stale
  trigger leases, duplicate trigger receipt, private IPv6 push endpoints,
  platform-owner notification ownership, VAPID renewal, service-worker
  readiness, Gmail/Resend header injection, Pipedrive token leaks, calendar
  time zones, Resend restricted keys, provider-key redaction and the shared
  Groq organization allowance.
- Team membership no longer attaches an account by email. The owner creates a
  single-use invitation and the recipient accepts it, so a pre-registered email
  cannot be claimed without the link. `POST /api/business/team` now returns a
  pending invitation, never a membership.
- `/api/ai/status` now reports the active provider chain when the legacy
  `AI_PROVIDER` variable is absent, matching `/api/health` instead of claiming
  that a working Groq deployment is unconfigured.
- `bun run check` exited 0 with 2,173 counted assertions. The Noordside
  acceptance simulation passed 227/227. The deploy bundle built at
  `build/deploy/worker.js` and `bun run check:deploy` passed. A real browser at
  390x844 showed no page overflow on overview, team, settings or notifications.
- Deployed the approved bundle to the existing production environment
  `https://avenoris-nxmlh0.freebuff.site` at 20:51 UTC, then deployed the
  registration-hardening commit `679e40c` at 20:56 UTC. Code commit
  `9247486` contains the audit fixes; `679e40c` closes open registration.
- Production verification: `/api/health` reports the same D1 binding, schema
  `applied: 7`, `pending: []`, Groq ready, n8n connected and the same login
  page. `/api/ai/status` now matches health. `/os/`, the manifest, service
  worker and all four icons return 200. Public registration returns
  `REGISTRATION_CLOSED`; login and `/api/auth/me` keep their auth boundaries.
- A synthetic registration probe (`probe-two@example.test`, user id
  `8df2b3da-6e73-4184-ac1e-e9d69a499389`) was created during verification
  before registration closed. It has no membership or tenant access. Delete it
  with `DELETE FROM users WHERE id = '8df2b3da-6e73-4184-ac1e-e9d69a499389';`
  from the production D1 console.
- Not proven: a real phone receiving a push, live Google OAuth/Calendar, live
  Resend delivery and live Pipedrive. Push transport tests remain mocked.
