# Avenoris customer-readiness report

Date: 13 December 2026

Final category: **SUPERVISED PILOT READY**

A first paying customer can be onboarded only with an Avenoris operator present.
The application journey is connected and verified against the real Worker and a
real local D1 database. No external provider was contacted. Google, Resend, n8n
and Groq therefore remain an unverified external boundary, not a claimed live
integration.

## 1. Starting point and branch

- Base commit: `b5d741254091d765d122fabb206f4c59c93b6745`
  (`Harden Google OAuth state, scopes and token lifecycle`).
- Working branch: `mission/customer-ready`.
- Separate worktree: `mission-worktree`.
- No existing branch, tag, checkpoint or unrelated worktree was reset.
- No deploy, merge or push was performed.

## 2. Commits created

- `da04f32` — `Unify customer automation delivery through the Orchestrator`.
  Contains the delivery implementation, migration, UI, tests and integration
  documentation.
- `3b72d58` — `Record customer-readiness evidence and the email failure path`.
- `9107135` — `Harden the customer delivery lifecycle after audit`.
- The final documentation commit records this report. Its exact hash is visible
  with `git log -1 --format=%H -- docs/CUSTOMER-READINESS.md`.

## 3. Files changed

```text
deploy/check-acceptance.mjs
deploy/db/migrations/0029_automation_delivery.sql
deploy/os/app.css
deploy/os/app.js
deploy/simulate-noordside-acceptance.mjs
deploy/tenant/google-read.js
deploy/tenant/jobs.js
deploy/tenant/migrations.generated.js
deploy/tenant/orchestrator.js
deploy/tenant/proposal-routes.js
deploy/tenant/routes.js
deploy/tenant/store.js
deploy/tenant/tools.js
deploy/tenant/workflow-runner.js
docs/CUSTOMER-READINESS.md
docs/INTEGRATIONS.md
package.json
```

`deploy/tenant/migrations.generated.js` was regenerated from the additive
migrations. The generated bundle contains 28 migrations, including
`0029_automation_delivery`.

## 4. Previous acceptance gaps and resolution

1. **Workflow definitions had no connection to the Orchestrator or tool
   execution.** A workflow now compiles to a fixed Orchestrator plan. The
   Orchestrator remains the only execution authority, including approval
   continuation and finalisation.
2. **The booking flow ran outside the installed workflow.** The implemented
   workflow has three real tool bindings: availability read, calendar create and
   email send. The booking is executed as that workflow, with durable workflow
   steps mirroring the authoritative Orchestrator run.
3. **No real inbound automation channel.** Each workflow can get a tenant-scoped
   HTTPS trigger. It requires a hashed one-time secret and an idempotency key,
   validates required fields, stores the event before processing, limits
   requests and records completion or failure.
4. **No proposal lifecycle.** A customer request is stored, optionally analysed
   by the configured free agent, reviewed or edited and approved by the platform
   owner, implemented as a paused workflow and paused trigger, then explicitly
   activated.
5. **No durable workflow versions, pause, rollback or secret rotation.** Version
   history, explicit activation, pause, rollback to a newly paused version and
   secret rotation are stored and audited.
6. **Approvals did not clearly resume one exact run.** A linked approval resumes
   the same Orchestrator run and the corresponding workflow run. Rejected writes
   close the run as failed; retries and duplicate events cannot repeat a write.
7. **Calendar availability was only a temporary worktree implementation.** It
   was recovered, reviewed, added to the tool catalog and covered by regression
   and acceptance checks.
8. **Groq execution was labelled Claude.** Chat status and copy now use the
   configured provider and model. Paid-Claude key management remains explicitly
   labelled where it is a paid-provider feature.
9. **The customer and owner had no delivery surfaces.** Customer proposal,
   workflow, trigger and event controls were added to the existing workspace.
   Owner review, implementation, activation and tenant monitoring were added to
   the existing private Agency Center.
10. **Email failure was not part of the first-customer simulation.** It now is:
    the calendar write persists, the email call fails, the run closes as failed,
    no confirmation is claimed and the trigger event records the failure.
11. **Mobile workflow cards clipped long trigger URLs.** The cards were given a
    zero minimum width, long values wrap, and the proposal header wraps at narrow
    widths. Desktop and 390 px layouts were inspected in the browser.
12. **An untested implementation could be activated.** Activation now requires
    a stored test decision and revalidates every step, trigger and connected
    integration. A saved or merely implemented workflow cannot go live.
13. **Paused external workflows could still execute a parked write.** A linked
    run refuses to resume after its business, workflow or trigger is paused.
    Inactive tenants are also refused at the trigger, queued-run and approval
    boundaries. Manual runs created from the workflow test control remain
    deliberately available while a workflow is paused; they are explicit owner
    tests and still pause at every write approval.
14. **The owner had no direct delivery controls or safe inspection.** The Agency
    Center now offers Test and validate, Pause, Activate and Inspect. Inspection
    shows versions, runs and safe trigger metadata, never the secret or provider
    credentials.
15. **Rollback left the previous version active.** Activating a version retires
    older active versions; version history now has one active state at a time.

## 5. New features implemented

- Proposal lifecycle with separate workspace, proposal, action-approval and
  activation decisions.
- Platform-owner proposal review, edit-and-approve, reject, implement, test,
  pause, inspect and activate actions.
- Stored test result with step, trigger and connected-integration validation
  before the first activation and on every later activation.
- Tenant-scoped inbound webhook trigger with:
  - SHA-256 secret hashing and one-time secret display;
  - secret rotation that immediately invalidates the old secret;
  - required payload validation and availability preflight;
  - durable `needs_information`, `received`, `completed`, `failed` and `rejected`
    events;
  - a unique idempotency key per business, trigger and event;
  - per-IP and per-trigger rate limiting;
  - explicit paused state until activation.
- Workflow version history, activation, pause and rollback.
- Workflow input schemas and mapping from inbound event data into a fixed
  Orchestrator plan.
- Read-only `calendar.check_availability` tool with explicit `read` risk, and
  existing `calendar.create_event` and `email.send` write tools with `write`
  risk.
- Durable workflow run link to the authoritative Orchestrator run.
- Owner trigger-secret display once, customer trigger setup instructions and
  newest trigger-event history.
- Improved provider labels and responsive workflow layout.

## 6. Real backend operations tested

The acceptance simulation uses the real Worker request pipeline, the real local
D1 schema and sessions, and real server-side orchestration:

- platform-owner setup, session login, CSRF and workspace invitation;
- tenant creation, agent provisioning, business settings and Business Brain;
- proposal store, AI analysis boundary, review, implementation and activation;
- trigger secret hashing, invalid-key refusal, payload validation, preflight
  availability, durable event storage, duplicate acknowledgement and rate
  limits;
- fixed-plan Orchestrator execution, durable steps, approval tasks, linked
  continuation, tool execution and failure recording;
- test-before-activation, owner test/pause/inspect, blocked paused approvals and
  inactive-tenant refusal;
- workflow-to-orchestration mirroring, durable history, version rollback, pause
  and secret rotation;
- audit rows and AI usage rows;
- cross-tenant reads, decisions, workflow/trigger access, Business Brain access
  and platform-owner access refusal.

External provider calls inside that pipeline are mocked in process.

## 7. Agents that ran

All seven agents are provisioned and resolve to a Groq Free provider chain. The
acceptance simulation uses a deterministic local provider, not Groq itself.
The triggered execution exercised the **operations**, **scheduling** and
**support** steps. The wider booking simulation also provisions assistant,
research and sales plan roles. No live model inference was made.

## 8. External integrations genuinely live-tested

**None.** No live Google account, OAuth consent, Resend account, n8n instance or
Groq endpoint was authorised for this mission. No claim of a live external
integration is made.

## 9. Mocked or dry-run boundaries

- **Google Calendar availability and event create:** implemented and mock-tested;
  live OAuth and API calls not tested.
- **Google OAuth:** start, state binding, PKCE, scope checks, refresh, expiry,
  replay and disconnect are regression-tested with mocked token endpoints.
  No real Google consent or token was used.
- **Email:** the Resend boundary and Gmail send path are implemented and
  mock-tested, including provider failure. No real email was sent.
- **n8n:** the existing public API and webhook boundaries are mock-tested. No
  live or production n8n workflow was changed or contacted.
- **AI:** the configured provider is Groq Free, but the simulation's provider is
  a local fake. No paid provider was called and no AI budget was changed.
- **Data:** Noordside Barber and Canal Cuts are synthetic tenants. No real
  customer data or message was used.
- **n8n inbound investigation:** n8n already offers a signed webhook path, but it
  requires exposing and configuring that instance. The first customer channel is
  therefore the native HTTPS webhook, which needs no paid provider.

## 10. Test results

Final run of `bun run check`: **exit 0**.

| Suite | Result |
| --- | --- |
| Backend integrity | passed |
| Schema | 50 assertions |
| AI core | 85 |
| Free-AI policy | 44 |
| Provider separation | 31 |
| AI budget | 104 |
| Claude/Kunavo configuration | 82 |
| Agent Center | 193 |
| Potential customers | 62 |
| VPS metrics | 15 |
| n8n API | 216 |
| Tenant/auth | 141 |
| Onboarding and isolation | 79 |
| Workflows | 60 |
| Orchestrator | 99 |
| Platform | 328 |
| n8n templates | 210 |
| Acceptance | 37 |
| Dashboard | 33 |

That is **1,869 assertions** in the repository check suite, all passing, plus
**173 assertions** in the final Noordside customer simulation. Backend bundle:
1,240.6 KiB. Frontend bundle build: passed (0.50 MB). `git diff --check`: passed.
No test was skipped or weakened to obtain this result.

The full check and the 173-check simulation were rerun after the lifecycle fixes.
The final UI build was rerun after the trigger example correction.

## 11. Security and tenant-isolation results

- Session cookies are HttpOnly and CSRF tokens are required for writes.
- Trigger secrets are stored only as SHA-256 hashes; list and detail responses
  expose only a short hint.
- Integration credentials remain encrypted and are never returned.
- A trigger's tenant ownership is resolved server-side from the selected
  workflow; a caller cannot supply `business_id`.
- Cross-tenant checks cover tasks, workflows, trigger events, decisions,
  Business Brain and orchestration reads.
- Only the platform owner can review, implement, test or activate owner
  proposals.
- Customers cannot bind tools to their own workflows; tool-bound workflows are
  platform-owner only.
- A workflow does not become active from a save. Implementation creates paused
  records and activation requires a stored test and explicit owner decision.
- A paused proposal-sourced workflow also pauses its trigger. A parked triggered
  write cannot execute after pause or tenant deactivation.
- Manual "Run a test" runs are an explicit owner action. They remain available
  while a workflow is paused and still stop at every write approval.
- A rejected action closes the run as failed and does not execute the tool.
- Duplicate webhook events and duplicate approvals cannot create a second
  booking or email.
- Trigger event and audit errors are stored, not swallowed or reported as
  success.

## 12. Customer-journey evidence

The final Noordside simulation covers:

- A. normal booking with two approval gates and one calendar event and one email;
- a paused workflow, an untested implementation and an inactive tenant are each
  refused before a write can run;
- B. missing booking information, stored as `needs_information`;
- C. unavailable time, rejected before workflow start;
- D. owner rejection, with a failed customer-visible run;
- E. cross-tenant access refusal;
- F. duplicate webhook acknowledgement without a second booking;
- G. duplicate approval refusal;
- H. calendar provider failure;
- I. email provider failure, with no false confirmation;
- J. token expiry and refresh in the OAuth regression suite;
- K. workflow pause and resume;
- L. version rollback and explicit re-activation;
- M. customer disconnecting an integration, with a failed event instead of a
  false success;
- N. owner disabling an automation through pause;
- O. customer attempt to change an owner-only tool binding, refused.

No appointment or confirmation is created before its approval. A real customer
email, calendar event or message was never created.

## 13. Remaining limitations

- No live OAuth or Google API call was made. The Google scopes, consent screen
  and test account still need an authorised real environment.
- No live Resend send or domain verification was performed.
- No live n8n workflow was created, activated or executed.
- No live Groq request was made; the provider budget and latency were therefore
  not observed in this run.
- Inbound email, SMS and WhatsApp provider webhooks are not implemented. The
  supported first channel is the native HTTPS automation trigger.
- Scheduled work needs an external cron or a host scheduled handler; the
  simulation does not prove a production scheduler heartbeat.
- A dead-letter/replay UI is not included; failed trigger events and runs remain
  visible for manual operator handling. Reuse of an Idempotency-Key returns the
  stored event; a deliberate retry needs a new key after operator review.
- No automated retry queue exists for workflow tool failures. A failed provider
  call is recorded and requires an explicit owner-led retry.
- The UI was inspected at 1440×1000 and 390×844 for this delivery surface, but no
  full browser E2E suite or exhaustive responsive audit was run.

## 14. Required configuration still missing

Provide these in the deployment environment, not in chat:

- `APP_ORIGIN` and the production Worker/D1 binding.
- `SETUP_TOKEN` for first platform-owner setup.
- `INTEGRATION_ENCRYPTION_KEY` for integration credentials.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with Calendar API enabled and
  the exact calendar scopes approved. The redirect URL is
  `${APP_ORIGIN}/api/integrations/callback`.
- A Resend API key and verified sender domain, or a connected Gmail account with
  send scope.
- An n8n base URL and workflow-scoped API key if n8n is used.
- `GROQ_API_KEY` for the seven free agents; do not substitute a paid provider.
- An external scheduler trigger if scheduled workflows are required.

## 15. Can a first customer be onboarded today?

**Only as a supervised pilot.** The end-to-end product journey is implemented
and verified against the real Worker, database, sessions, Orchestrator, approval
boundary and durable records. The owner can review and activate a delivery, the
customer can request and monitor it, and the system fails safely when a provider
or approval fails.

The blocking condition for `CUSTOMER READY` is external verification. A real
Google account, Resend sender and n8n instance have not been connected, so the
first live calendar event, confirmation email and inbound request must be
supervised by an operator. If those integrations are configured and their live
checks pass, the remaining work is operational: monitor the first live event,
confirm the sender/domain and verify the target calendar.
