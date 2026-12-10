# Security review — platform completion

Scope: the December 2026 execution pass (per-step orchestration tools, durable
recovery, usage limits, CUA bridge, n8n template contracts) on top of the
completion pass (providers, tools, integrations, n8n, documents, jobs, sessions,
export/deletion). This is an engineering review, not a certification. No
penetration test against a live deployment was performed.

## Trust boundaries

| Boundary | Rule |
| --- | --- |
| Browser → API | Session cookie + CSRF for mutations + exact `Origin` |
| Session → tenant | `business_id` always comes from `sessions.active_business_id`, never from input |
| Worker → provider | Credentials are read server-side only; the browser receives no key or token |
| Worker → database | Tenant queries always bind a server-derived `business_id` |
| Public webhook | HMAC signature + timestamp window + event idempotency |
| Tool execution | Agent policy ∩ tenant policy, then human approval at the boundary |
| Plan tool declaration | Server catalog + agent policy; the model can never name an unregistered or unauthorized tool |
| Durable job | Unique claim + lease token; a stale worker cannot finalize another worker's job |
| Computer use | Separate agent policy + bridge secret + approval for actions; results sanitized |

## Controls

- Passwords: PBKDF2-SHA-256, 210,000 iterations, per-user salt, constant-time
  comparison.
- Sessions: random 32-byte token, only the SHA-256 hash stored, `__Host-` cookie,
  HttpOnly, Secure, SameSite=Lax, seven-day expiry.
- Session management: list, revoke another session, revoke all others on
  password change. The current session can only be ended with sign-out.
- CSRF: every mutation requires the session's CSRF token in `x-csrf-token`.
- Origin: mutations require an exact match with `APP_ORIGIN`.
- Rate limits: D1-backed buckets for integration connect, tool calls, uploads,
  n8n and inbound webhooks. AI calls still use an isolate-local limiter.
- Credential encryption: AES-256-GCM with a server-only master key; a key
  fingerprint can be derived without exposing the key.
- OAuth: single-use state (10 minutes), PKCE S256, server-side code exchange,
  encrypted refresh token, lazy refresh with a 60-second skew.
- Webhooks: HMAC-SHA256 over `${timestamp}.${body}`, constant-time compare,
  five-minute window, 256 KiB cap, per-IP limit, unique event id.
- Tools: read/write risk classes, per-agent platform policy, tenant narrowing,
  approval required for every write, single execution per approval, idempotency
  key, no external call before approval.
- SSRF guard: `http.request` is limited to the connected custom API origin and
  rejects private/loopback hosts; redirects are disabled.
- Export: removes credential ciphertext, API keys, webhook secrets, password
  hashes, session hashes and inline document bytes.
- Deletion: owner + exact workspace name + password, platform audit row written
  before the cascade.
- Errors: provider and tool errors are sanitized before storage or response;
  prompts, documents and tokens are not logged.

## Findings fixed in this pass

1. **Tool approvals could not execute anything.** Added `tool_executions`, the
   task bridge and `executeApprovedTool`, with failure closure.
2. **Webhook delivery had no replay protection.** Added timestamp + signature +
   unique event ids.
3. **Integration rows could exist without any way to connect.** Added OAuth and
   credential flows plus health checks.
4. **There was no way to revoke a stolen session.** Added session listing,
   revocation and password-change invalidation.
5. **There was no data export or tenant deletion.** Added both with sanitization
   and audit.
6. **Cost was never recorded.** Added nullable `cost_micros` and a rate-based
   calculation; unknown rates stay `null` instead of being invented.
7. **A failed tool after approval would have left a completed task.** The task
   is now closed as `failed` and the execution records the error.
8. **Provider outages killed a run outright.** Added a provider chain with
   per-provider retries (configurable, default one) and recorded attempts.
9. **A tenant could undo a platform agent pause.** Added `agent_platform_pauses`;
   the platform toggle writes it and every read path (direct AI, workflow,
   orchestrator, tools, Bot City) treats it as final.
10. **Tenant agent instructions were stored but never used.** They are now
    loaded in `executeBusinessAi` and applied to all three execution paths.
11. **Saving an n8n connection rotated its webhook secret and dropped health.**
    The secret and API key now persist across an unrelated update.
12. **The document list returned full extracted text.** List responses now carry
    metadata only; extraction stays server-side for retrieval.
13. **Export and deletion were incomplete.** Export now includes workflow run
    history and strips every `*_enc`/`api_key` column; deletion runs the
    database cascade as one D1 batch and reports object-storage cleanup.
14. **A webhook-only n8n connection hit the status CHECK constraint.** An
    unverified connection is now `pending`, its generated signing secret is
    returned once for configuration, and the no-key path is covered by a test.
15. **Platform resume overwrote the tenant's own agent pause.** Platform state
    only writes the pause table; the tenant flag is preserved and the inspector
    binds it separately.
16. **Tool execution was possible for an agent with no tenant row.** It now
    returns `404 AGENT_NOT_FOUND` instead of falling back to platform defaults.
17. **A planner could not select tools, or could have invented one.** Step tools
    are validated against `TOOL_CATALOG` and the assigned agent's effective
    policy before a task is created. Unknown or unauthorized names fail the run.
18. **A tool-step run could be resumed without executing its tool.** The resume
    endpoint now refuses steps that have a tool approval task; the task decision
    executes the tool first and only then resumes the plan.
19. **A stale worker could finalize a job after its lease expired.** Claims now
    issue a lease token stored in `background_job_runtime`; finish/fail require
    the same token. A wrong token changes nothing.
20. **A duplicate approval could attempt a second write.** The task claim plus
    the persisted tool execution make a second decision return `409`, and the
    acceptance test proves exactly one email and one calendar event.
21. **CUA results could have leaked browser secrets into storage.** The bridge
    client recursively removes password/cookie/token/secret/authorization/API
    key fields, reduces screenshot payloads to digests, bounds the response and
    stores only the sanitized result.
22. **A usage limit could be bypassed by each AI entry point.** Enforcement is
    inside `executeBusinessAi`, which every direct, workflow and orchestration
    call uses, not only in the HTTP handler.
23. **An unreviewed tool could be granted to a new agent.** Computer tools are
    in the platform default for `developer` only; tenants can narrow but not add
    tools outside platform policy.
24. **A cancelled run could be resurrected by an in-flight provider response.**
    The plan re-reads the run and cancellation marker before every step write
    and before creating a write approval; `finishOrchestratorRun` refuses to
    overwrite a cancelled run.
25. **A second watcher could execute a run concurrently.** Orchestration and
    workflow runs hold a renewable 120-second `execution_leases` row; the job
    runner defers while a live lease exists and the executor renews at each
    step.
26. **An approval resume could have no watcher.** Every resume path enqueues a
    fresh `orchestration.watch` or `workflow.watch` job.
27. **Tenant webhook and custom-API URLs could reach loopback or metadata
    services.** They are now limited to public HTTPS hosts, with redirects
    disabled.
28. **n8n diagnostics queried columns that do not exist and reported zero
    mappings.** The query now uses `template_key`/`active`/`webhook_path` and the
    real execution columns, and publishes the actual raw-hex signature format.
29. **Export omitted the new execution tables.** Data-subject export now
    includes step tools, cancellations, execution leases, usage limits and
    computer-use sessions.
30. **The n8n webhook paths were public and unauthenticated at the n8n edge.**
    Every template Webhook node now requires n8n Header Auth on
    `x-avenoris-token`, which Avenoris sends with the signed trigger. The HMAC
    remains for callback verification and optional proxy verification.
31. **An n8n timeout could duplicate a real email or calendar action on retry.**
    Trigger jobs are at-most-once (no automatic retry after an ambiguous
    timeout); the operator retries deliberately after checking n8n.
32. **n8n callback dedupe depended on the timestamp when no event id existed.**
    The fallback is now a SHA-256 digest of the raw body, so a retry with a new
    timestamp deduplicates.
33. **CUA cleanup rewrote a failed or timed-out session as completed.** Terminal
    outcomes are now preserved, and the session start time is recorded.
34. **Cancelling a run paused at a write tool left a pending tool execution.**
    Cancellation now denies the underlying `tool_executions` row atomically with
    the step tool and closes the approval task.
35. **A crashed in-flight tool could be replayed or reported as completed.**
    Orchestration now requires a completed execution to use its output; an
    approved write already `running` is refused rather than retried, avoiding a
    duplicate external action after an ambiguous crash.

## Residual risks

| Risk | Severity | Note |
| --- | --- | --- |
| No password reset / email verification | High | A locked-out customer cannot recover without an operator. Requires a transactional email provider and token tables. |
| No 2FA / passkeys | Medium | Password-only accounts. |
| AI rate limit is isolate-local | Medium | Durable with D1 for tools/webhooks, not yet for AI calls. |
| AI and tool calls start inside the request | Medium | Requests can still hit host time limits. Orchestration and workflow runs persist every step and have durable watch jobs that resume or close stale runs, but the first attempt is not queued before it starts. |
| Documents are not malware-scanned | Medium | Extraction is bounded and text-only, but untrusted files are accepted. |
| Document text is stored unencrypted in D1 | Medium | Tenant isolation applies; database-level encryption is not available in this design. |
| Encryption key rotation is manual | Medium | See OPERATIONS.md. |
| SSRF guard cannot stop DNS rebinding | Low | Host allowlist + redirects disabled reduce exposure. |
| n8n API keys are powerful | Medium | Stored encrypted, never returned; scope them to the minimum in n8n. |
| Audit log is not tamper-evident | Low | No hash chain or external append-only sink. |
| In-memory provider telemetry | Low | Resets per isolate; stored `ai_usage` is the durable record. |
| No automatic data retention | Medium | Nothing is purged on a schedule. |

## GDPR / AVG

This project implements two data-subject operations: a tenant-scoped JSON export
(`GET /api/business/export`) and a confirmed cascade delete
(`DELETE /api/business/workspace`). That is groundwork, **not legal compliance**.

Still required before processing real customer data:

- a lawful basis and a record of processing per customer;
- a privacy statement, terms and a data processing agreement;
- a subprocessor list (hosting, AI provider, email, CRM, n8n);
- retention periods and an automated purge;
- a breach procedure and a contact point;
- a DPIA where the processing is high-risk;
- confirmation of where each provider stores and trains on data.

Do not describe Avenoris as GDPR-compliant until those exist and have been
reviewed.

## Verification

- `bun run check:platform` — 211 checks covering provider chain and fallback,
  retries, cost, encryption, documents, OAuth, n8n signatures/replay, tool
  policy, platform-pause precedence, approval execution/denial, idempotency,
  usage-limit enforcement and audited override, job lease recovery and stale
  token rejection, orchestration recovery and cancellation, CUA permission and
  sanitization, monitoring, session revocation, export and tenant deletion.
- `bun run check:orchestrator` — 99 checks covering plans, verification,
  approvals, per-step read tools, write-tool approval, exactly-once execution,
  unknown/unauthorized tool rejection, cancellation during an in-flight
  provider call, rejection and concurrent runs.
- `bun run check:workflows` — 60 checks for workflow approvals, concurrency and durable recovery.
- `bun run check:agents` — 112 mocked checks for Agent Center CRUD, paused
  creation, exact-name deletion, atomic daily limits (including concurrent and
  assistant paths), live-feed cursors, cancellation, retries, tenant isolation
  and fail-closed policy.
- `bun run check:n8n-api` — 69 mocked checks for n8n connection encryption,
  immediate reads, pagination cursors, approval-gated writes, exact-name
  deletion, task cancellation, one-time claims, failure recording and tenant
  isolation.
- `bun run check:n8n` — 177 static template checks.
- `bun run check:acceptance` — 31 end-to-end checks for the business request
  (knowledge → reply approval → send → appointment approval → create → verify →
  workspace history) and the external-tool failure path.
- `bun run check:tenant` — 128 checks for the preserved auth/tenant surface.
- All provider, mail, CRM, OAuth, calendar and n8n calls were mocked. No live
  external service was contacted in any automated check. No CUA bridge existed,
  so no real computer-use session was executed.
