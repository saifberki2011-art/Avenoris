# Avenoris — permanent project memory

This file is the durable product memory for Avenoris. Read it at the start of
every session, together with `AGENTS.md`, before changing code.

Last recorded: 2026-12-06.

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

The existing production environment is `avenoris-j8aoy3.freebuff.site`. It is
the owner's existing system and must not be replaced by another old preview.
An older preview such as `avenoris-nxmlh0` is not automatically the correct
production environment. Never change production without explicit permission.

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
