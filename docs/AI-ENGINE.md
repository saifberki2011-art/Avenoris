# Avenoris AI Engine

The Avenoris AI Engine is a server-side, tool-free text runtime. It is preserved
after the frontend separation and is reachable from the new frontend only through
the authenticated tenant API. The frontend never receives provider keys, system
prompts or direct D1 access. The full HTTP contract is in
[`AVENORIS-BACKEND-API.md`](./AVENORIS-BACKEND-API.md).

## Implemented

- Central `AvenorisAIEngine` in `deploy/worker.js`.
- Provider registry with Cloudflare Workers AI binding/REST, Groq and Gemini
  adapters. No local model is supported or started.
- Per-provider server-side model allowlists and shared output/input limits.
- Seven agent profiles with their own system prompts, capabilities,
  permissions, temperature/output configuration and approval triggers:
  Research, Assistant, Sales, Operations, Developer, Support and Scheduling.
- Every agent has `allowedTools: []`. The runtime cannot send, book, deploy,
  merge, refund or mutate an external system; it produces drafts.
- `POST /api/business/ai/execute` is the browser-facing execution route. It
  requires a session, active membership, `ai.execute`, CSRF and an enabled agent
  belonging to that business.
- `GET /api/business/ai/status` reports safe configuration for a workspace.
- `POST /api/business/orchestrations` uses the same engine for a planner, up to
  six delegated specialists and one verifier. Plans are validated before any
  call; each step is persisted as a task and can pause at the approval gate.
- `GET /api/ai/status` remains a public operator diagnostic report.
- 25 second provider timeout, 12 KiB body limit, 4,000 character prompt limit,
  2,000 character context limit, 512 output tokens and a 1,024-token cap.
- Server-enforced approval gating for sensitive actions (`send`, `email`,
  `reply`, `notify`, `update`, `delete`, `deploy`, `merge`, `refund`, `book`,
  `publish`, `submit` and similar) for every agent, plus agent-specific triggers.
- In-memory rate limiting, duplicate in-flight protection, sanitized errors and
  isolate-local telemetry without prompts.
- Tenant task lifecycle: Queued, Running, Completed, Failed and Needs approval.
  The provider response is not stored as a secret; output and approval metadata
  are stored on the tenant task. Usage records include provider/model, tokens,
  latency, status and request ID.
- Failed provider attempts close the task as `failed` and write a sanitized
  activity event. Approval decisions are audited.

## Execution flow

```
Authenticated frontend request
        |
        v
POST /api/business/ai/execute
  session + active business + ai.execute + CSRF
        |
        v
create tenant task (Queued) + audit
        |
        v
AvenorisAIEngine
  agent system prompt + permissions
  provider registry
  Cloudflare binding/REST, Groq or Gemini
        |
        v
finish task: Completed / Needs approval / Failed
write ai_usage + activity + audit
        |
        v
JSON response (output, approval, usage, latency)
```

The engine is stateless per request. Multiple tenant tasks can execute
concurrently through separate provider calls. Provider prompts are not appended
to logs or returned to clients.

## Configuration

All values are server-side. Never put them in frontend code or public assets.

| Name | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account that owns Workers AI |
| `CLOUDFLARE_AI_TOKEN` | Least-privilege Workers AI token |
| `GROQ_API_KEY` | Groq free-tier key, server-side only |
| `GEMINI_API_KEY` | Gemini free-tier key, server-side only |
| `AVENORIS_AI_TOKEN` | Legacy server-to-server operator bearer gate |
| `AI_PROVIDER` | Optional; `cloudflare-workers-ai`, `groq` or `gemini` |
| `AI_MODEL` | Optional; must remain on the selected provider's allowlist |
| `AI_DISABLED_AGENTS` | Optional comma-separated agent IDs disabled by policy |
| `AVENORIS_LEGACY_AI_ENABLED` | Must be exactly `true` for the legacy route |

When `AI_PROVIDER=cloudflare-workers-ai`, a Workers AI binding named `AI` is
used when present; account ID and token are only the REST fallback. Free-tier
limits are controlled by the provider and may change. Missing credentials fail
closed before any provider request.

The default allowlisted model is
`@cf/meta/llama-3.3-70b-instruct-fp8-fast`.

For Freebuff Sites, store token values through Sites → Secrets or
`sites_set_secret`; never commit, log or expose them. `CLOUDFLARE_ACCOUNT_ID` is
not a secret by itself but remains server-side.

The test suite never calls a provider. The local development server makes no
provider call until a key or binding is configured; once configured, a real run
does call the selected free cloud provider.

## Status semantics

`GET /api/business/ai/status` returns:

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

`configured: false` means **not connected**. Do not show fake execution progress.

`GET /api/ai/status` reports provider/model readiness, the seven safe agent
summaries, limits, configuration gaps and isolate-local telemetry. It never
returns account IDs, tokens or prompt content. The legacy `POST /api/ai/execute`
route is server-to-server only, requires `Authorization: Bearer`, rejects a
browser `Origin`, and is disabled unless explicitly enabled. The new frontend
must use `/api/business/ai/execute`.

## Approval gates

Before returning a result, the engine inspects the prompt for sensitive external
actions and adds an approval policy. The task is stored as `needs_approval` and
the response includes `approval.required: true` and a reason. A business owner
must approve or reject it through
`POST /api/business/tasks/:id/decision`. Rejecting closes the task as `failed`.
The runtime has no tools, so approval cannot itself send or mutate anything; a
future tool adapter must apply the same gate at the execution boundary.

## Verification

```bash
bun run check:ai
bun run check:tenant
```

`check:ai` uses a fake provider and asserts allowlist, input/output limits,
origin/auth gates, approval matching, duplicate protection, timeout handling,
error sanitization, telemetry and all seven agent profiles. No external request
is made.
