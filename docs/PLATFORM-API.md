# Platform API reference

Additions from the December 2026 completion pass. The preserved contract remains
in [AVENORIS-BACKEND-API.md](./AVENORIS-BACKEND-API.md). All tenant routes require
a session cookie and resolve the tenant from it. Mutations also require
`x-csrf-token` and an exact `Origin`.

## Integrations

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/integrations` | catalog, connections, encryption readiness, events |
| `POST` | `/api/business/integrations/:provider/connect` | start OAuth or store API credentials |
| `POST` | `/api/business/integrations/:provider/health` | provider read + token refresh |
| `POST` | `/api/business/integrations/:provider/disconnect` | delete credentials |
| `GET` | `/api/integrations/callback?code&state` | public OAuth callback (state is the authority) |

## Documents and knowledge

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/documents` | list, stats, limits |
| `POST` | `/api/business/documents` | base64 upload + extraction |
| `GET` | `/api/business/documents/:id` | metadata + first chunks |
| `POST` | `/api/business/documents/:id/reprocess` | re-extract |
| `DELETE` | `/api/business/documents/:id` | delete row, chunks and object |
| `GET` | `/api/business/knowledge/search?q=` | memory + document chunk search |

Upload body:

```json
{ "name": "policy.md", "mimeType": "text/markdown", "contentBase64": "..." }
```

Limits: 5 MB, text/Markdown/CSV/JSON/HTML/XML/PDF. Files above 1.2 MB require a
`FILES` (R2) binding; otherwise the API returns `503 STORAGE_NOT_CONFIGURED`.

## Tools and agents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/tools` | tool catalog + per-agent policy |
| `POST` | `/api/business/tools/execute` | run a read tool or request approval for a write tool |
| `GET` | `/api/business/tools/executions` | execution history |
| `GET` | `/api/business/agents/:key` | agent config + effective tools |
| `PUT` | `/api/business/agents/:key` | instructions (≤ 2000), tool subset, tenant enable |

The response includes `platformPaused` and `tenantEnabled`. A platform pause
(`PATCH /api/owner/businesses/:id/agents/:agentId` with `enabled: false`, platform
owner only) always wins; a tenant write can never clear it, and resuming an
agent does not overwrite the tenant's own pause. Instructions are
injected into the system prompt for direct AI calls, workflow steps and
orchestrator specialists.

`POST /api/business/tools/execute`

```json
{ "agentKey": "operations", "tool": "webhook.send",
  "input": { "event": "contact.created", "payload": {} },
  "idempotencyKey": "optional" }
```

Returns `202` with `status: "pending_approval"` and an `approvalTaskId` for a
write tool. Approving that task through
`POST /api/business/tasks/:id/decision` executes it; the response includes a
`tool` object with the real result. `GET /api/business/tools/executions` is the
history. The product client exposes both from the Integrations screen.

## Orchestrator and execution tools

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/orchestrations?full=1` | stored runs, steps and handoffs |
| `POST` | `/api/business/orchestrations` | plan and execute a goal (owner + `ai.execute`) |
| `GET` | `/api/business/orchestrations/:id` | one run with step tool records |
| `POST` | `/api/business/orchestrations/:id/resume` | recover an AI-approval step after a crash |
| `POST` | `/api/business/orchestrations/:id/verify` | retry verification on `needs_review` |
| `POST` | `/api/business/orchestrations/:id/cancel` | cancel queued/running/approval/review work |

A plan step may declare `"tool": { "name": "business.search", "input": { "query": "hours" } }`.
The planner prompt receives only the tools each enabled agent may use. The server
rejects unknown tools and tools outside the agent's platform policy before any
task is created. A read tool runs at step time, its tenant-scoped result is stored
on `orchestrator_step_tools` and added to that step's context. A write tool creates
its own approval task; the run reaches `needs_approval` and resumes only after the
approved tool has executed. A duplicate decision returns `409` and cannot send a
second email, calendar event or webhook.

```json
{ "summary": "...", "steps": [
  { "agentKey": "research", "title": "Check hours", "instruction": "...",
    "dependsOn": [], "tool": { "name": "business.search", "input": { "query": "Opening hours" } } },
  { "agentKey": "support", "title": "Prepare reply", "instruction": "...", "dependsOn": [0],
    "tool": { "name": "email.send", "input": { "to": "customer@example.test", "subject": "...", "text": "..." } } }
] }
```

Every run also enqueues an `orchestration.watch` job. If the request dies after a
step is persisted, a stale run is claimed and resumed from its persisted steps.
Planning that never saved a plan closes as failed rather than inventing steps.
The watcher leaves `needs_approval`, `needs_review` and terminal runs alone.

## n8n

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/n8n` | connection, templates, workflows, recent executions |
| `GET` | `/api/business/n8n/diagnostics` | live/ready state, signing contract, mapped templates, job counts |
| `POST` | `/api/business/n8n/connection` | save/update connection, verify; returns a new signing secret once |
| `POST` | `/api/business/n8n/connection/test` | re-check |
| `POST` | `/api/business/n8n/connection/disconnect` | delete credentials |
| `GET` | `/api/business/n8n/workflows` | local mappings + templates |
| `GET` | `/api/business/n8n/workflows/remote` | workflows from n8n |
| `POST` | `/api/business/n8n/workflows` | register a webhook mapping (API mode returns `400`) |
| `PATCH` | `/api/business/n8n/workflows/:id` | update mapping |
| `DELETE` | `/api/business/n8n/workflows/:id` | delete mapping |
| `POST` | `/api/business/n8n/workflows/:id/run` | enqueue a trigger |
| `GET` | `/api/business/n8n/executions` | execution history |
| `POST` | `/api/webhooks/n8n/:connectionId` | public signed webhook |

### Remote n8n public API

These routes use the n8n public API v1 with the stored connection key. Reads
run immediately. Every mutation needs owner approval and runs once.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/n8n/api/status` | reachability and workflow count |
| `GET` | `/api/business/n8n/api/workflows` | remote workflows |
| `POST` | `/api/business/n8n/api/workflows` | request workflow creation |
| `GET` | `/api/business/n8n/api/workflows/:id` | remote workflow definition |
| `PATCH` | `/api/business/n8n/api/workflows/:id` | request a workflow update |
| `DELETE` | `/api/business/n8n/api/workflows/:id` | request deletion; body needs the exact live name |
| `POST` | `/api/business/n8n/api/workflows/:id/activate` | request publication |
| `POST` | `/api/business/n8n/api/workflows/:id/deactivate` | request unpublication |
| `POST` | `/api/business/n8n/api/workflows/:id/execute` | request a manual workflow run |
| `GET` | `/api/business/n8n/api/executions` | remote execution history |
| `GET` | `/api/business/n8n/api/executions/:id` | remote execution detail |
| `POST` | `/api/business/n8n/api/executions/:id/retry` | request an execution retry |
| `POST` | `/api/business/n8n/api/executions/:id/stop` | request an execution stop |
| `GET` | `/api/business/n8n/operations` | local operation and approval history |
| `GET` | `/api/business/n8n/operations/:id` | one operation |

The request routes answer `202` with an operation in `pending_approval` and an
`approvalTaskId`. Approve or reject that task through
`POST /api/business/tasks/:id/decision`. A rejected operation never reaches n8n.
A repeated idempotency key returns the stored operation. `execute` calls
`POST /workflows/:id/run` and needs a recent n8n release.

## Operations and account

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/business/monitoring` | stored task/tool/job/error/usage counts |
| `GET` | `/api/business/usage-limits` | monthly token/cost/execution usage and warnings |
| `GET` | `/api/business/computer-sessions` | bridge readiness and session history |
| `GET` | `/api/business/errors` | sanitized error rows |
| `GET` | `/api/business/export` | tenant JSON export (secrets removed) |
| `DELETE` | `/api/business/workspace` | confirmed cascade delete |
| `GET` | `/api/auth/sessions` | active sessions |
| `DELETE` | `/api/auth/sessions/:prefix` | revoke another session |
| `POST` | `/api/auth/password` | change password, revoke other sessions |
| `GET` | `/api/owner/monitoring` | platform totals (platform owner) |
| `GET` | `/api/owner/jobs` | recent jobs (platform owner) |
| `POST` | `/api/owner/jobs/pump` | drain due jobs and recover expired leases (rows include `progress_json`) |
| `GET` | `/api/owner/businesses/:id` | tenant detail plus workflow/orchestration/job/integration/error health (platform owner) |
| `GET` | `/api/owner/businesses/:id/usage-limits` | per-tenant monthly limits (platform owner) |
| `PATCH` | `/api/owner/businesses/:id/usage-limits` | set limits; audited (platform owner) |

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `AI_NOT_CONFIGURED` | 503 | no provider credential or allowlisted model |
| `AI_MODEL_NOT_ALLOWED` | 503 | model outside the allowlist |
| `AI_PROVIDER_*` | 4xx/5xx | sanitized provider failure |
| `ENCRYPTION_KEY_MISSING` | 503 | `INTEGRATION_ENCRYPTION_KEY` absent |
| `OAUTH_NOT_CONFIGURED` | 503 | provider client id/secret absent |
| `OAUTH_STATE_INVALID` | 400 | expired or reused state |
| `INTEGRATION_NOT_CONNECTED` | 409 | no usable credentials |
| `TOOL_NOT_PERMITTED` | 403 | agent policy excludes the tool |
| `TOOL_DENIED` | 409 | a rejected approval was executed |
| `N8N_NOT_CONNECTED` | 409 | no n8n connection |
| `N8N_SIGNATURE_INVALID` | 401 | bad webhook signature |
| `N8N_API_MODE_UNAVAILABLE` | 400 | API-run mode is not supported; use a webhook trigger |
| `OBJECT_DELETE_FAILED` | 502 | object storage could not be cleared; deletion was not started |
| `STORAGE_NOT_CONFIGURED` | 503 | document needs R2 |
| `RATE_LIMITED` | 429 | durable bucket exhausted |
| `USAGE_TOKEN_LIMIT_REACHED` | 402 | monthly token cap reached; no provider call made |
| `USAGE_COST_LIMIT_REACHED` | 402 | monthly priced-spend cap reached |
| `USAGE_EXECUTION_LIMIT_REACHED` | 402 | monthly execution cap reached |
| `INVALID_PLAN_TOOL` | 502 | planner invented or overreached a tool; plan refused |
| `CUA_BRIDGE_NOT_CONFIGURED` | 409 | no computer-use bridge; fails closed |
| `CUA_TIMEOUT` / `CUA_UNREACHABLE` | 504/502 | bridge did not answer |
| `ORCHESTRATION_TOOL_APPROVAL_REQUIRED` | 409 | do not resume a tool step through the AI resume route |

Provider, tool and webhook failures are sanitized; prompts, document text and
credentials are never returned in an error.
