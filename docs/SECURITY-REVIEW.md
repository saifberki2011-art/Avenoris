# Security review — platform completion

Scope: the December 2026 completion pass (providers, tools, integrations, n8n,
documents, jobs, sessions, export/deletion). This is an engineering review, not a
certification. No penetration test against a live deployment was performed.

## Trust boundaries

| Boundary | Rule |
| --- | --- |
| Browser → API | Session cookie + CSRF for mutations + exact `Origin` |
| Session → tenant | `business_id` always comes from `sessions.active_business_id`, never from input |
| Worker → provider | Credentials are read server-side only; the browser receives no key or token |
| Worker → database | Tenant queries always bind a server-derived `business_id` |
| Public webhook | HMAC signature + timestamp window + event idempotency |
| Tool execution | Agent policy ∩ tenant policy, then human approval at the boundary |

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
9. **A tenant could undo a platform agent pause.** Added
   `agents.platform_disabled`; the platform toggle writes it and every read path
   (direct AI, workflow, orchestrator, tools, Bot City) treats it as final.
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
    only writes `platform_disabled`; the tenant flag is preserved and the
    inspector binds it separately.
16. **Tool execution was possible for an agent with no tenant row.** It now
    returns `404 AGENT_NOT_FOUND` instead of falling back to platform defaults.

## Residual risks

| Risk | Severity | Note |
| --- | --- | --- |
| No password reset / email verification | High | A locked-out customer cannot recover without an operator. Requires a transactional email provider and token tables. |
| No 2FA / passkeys | Medium | Password-only accounts. |
| AI rate limit is isolate-local | Medium | Durable with D1 for tools/webhooks, not yet for AI calls. |
| AI and tool calls run inside the request | Medium | Long calls can hit host time limits; durable jobs currently cover n8n triggers only, not AI or tool steps. |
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

- `bun run check:platform` — 134 checks covering provider chain and fallback,
  retries, cost, encryption, document extraction (including compressed PDF),
  document isolation, OAuth state/PKCE/callback/refresh, API-key health,
  credential secrecy, n8n connection/mapping/trigger/webhook signature/replay,
  tool policy, platform-pause precedence, tenant instructions in the provider
  prompt, approval execution and denial, idempotency, job lease recovery,
  monitoring, session revocation, password change, export sanitization and
  tenant deletion including object storage.
- `bun run check:tenant` — 128 checks for the preserved auth/tenant surface.
- All provider, mail, CRM, OAuth and n8n calls were mocked. No live external
  service was contacted in any automated check.
