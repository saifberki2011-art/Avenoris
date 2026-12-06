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
