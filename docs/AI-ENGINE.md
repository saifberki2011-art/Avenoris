# Avenoris AI Engine

The Avenoris AI Engine is a server-side text runtime with a separate tool
execution boundary. The model itself has no tools; a tool call can only run
through `deploy/tenant/tools.js`, which enforces its own permissions, tenant
scope and approval gate. The engine is reachable from the frontend only through
the authenticated tenant API. The frontend never receives provider keys, system
prompts or direct D1 access. The full HTTP contract is in
[`AVENORIS-BACKEND-API.md`](./AVENORIS-BACKEND-API.md); the newer platform
endpoints are in [`PLATFORM-API.md`](./PLATFORM-API.md).

## Two AI roles

The dashboard chat and the seven agents use separate provider chains. The split
is enforced in code, not only in prompts:

| Role | Primary | Rule |
| --- | --- | --- |
| Dashboard chat | Claude (`AI_CHAT_PROVIDER`, default `anthropic`) | The owner's personal coordinator. It may interpret an instruction, choose an agent and explain a result. A paid run still needs a stored, single-use owner approval. |
| Seven agents | Free allowlist: `pollinations`, `groq`, `gemini`, `cloudflare-workers-ai` | Direct tasks, delegated tasks, orchestrations, workflow steps, retries, background jobs and collaboration all use this chain. |

`executeBusinessAi` treats every unlabelled call as agent work. The agent chain
is filtered by `billing === "free"` after resolution, so Claude cannot enter it
even when `AI_PROVIDER=anthropic`, a paid approval is passed, or a paid provider
is named in a fallback list. Agent execution never consumes a paid approval.
When no free entry is ready, the task fails with
`AI_FREE_PROVIDER_UNAVAILABLE` (HTTP 503) and the stored task can be retried;
there is no Claude fallback. The provider that actually ran is recorded in
`ai_usage.provider` and shown on the task.

When no free provider is named and `GROQ_API_KEY` exists, agents use Groq. An
explicit `AI_AGENT_PROVIDER` or free `AI_PROVIDER` still wins, and a paid name
is refused. The keyless Pollinations provider remains the default only when no
keyed free provider is configured.

## Implemented

- Central `AvenorisAIEngine` in `deploy/worker.js`.
- Provider registry with Cloudflare Workers AI binding/REST, Groq, Gemini, a
  keyless Pollinations adapter and an OpenAI-compatible OmniRoute adapter. No
  local model is supported or started.
- Per-provider server-side model allowlists and shared output/input limits.
- Agent work defaults to the keyless Pollinations `openai-fast` model when no
  free provider is named. It needs no key and sends no Authorization header.
  The dashboard chat defaults to Claude through `AI_CHAT_PROVIDER`. An explicit
  free `AI_PROVIDER` or `AI_AGENT_PROVIDER` wins for agents; a paid name is
  refused and replaced by keyless Pollinations. `AI_KEYLESS_FALLBACK=1` adds
  the keyless provider after the configured providers without changing the
  primary. A 402 from it is `AI_PROVIDER_RATE_LIMITED` (HTTP 429, not retried);
  a 402 from any other provider is `AI_PROVIDER_PAYMENT_REQUIRED` (HTTP 402).
- Provider selection from `AI_PROVIDER` plus an ordered
  `AI_FALLBACK_PROVIDERS` chain, and separate chat/agent overrides. A retryable
  failure (timeout, 5xx, network) is retried on the same provider up to
  `AI_RETRY_PER_PROVIDER`, then the next configured provider is tried. A
  non-retryable 4xx stops retries on that provider and moves on, because the
  rejection can be provider-specific. HTTP 429 is never retried at once: it is
  reported with the provider reset time and the agent task is queued. All
  attempts are recorded in `ai_usage.provider_attempts_json`.
- Tenant agent configuration is loaded once, inside `executeBusinessAi`, so the
  direct AI route, workflow steps and orchestrator specialists all receive the
  same 2,000-character owner instructions and the same platform-disable check.
  Instructions are appended as scoped guidance; they cannot grant tools, bypass
  approval or replace the platform system prompt.
- Bounded retry per provider (`AI_RETRY_PER_PROVIDER`, 0–3), one total timeout
  budget per attempt, response shape validation, and a normalized error code.
- Cost metering in `ai_usage.cost_micros` with a `cost_basis` label. Cost is
  computed only when a matching `AI_PRICE_*` value exists; otherwise it stays
  `null` instead of being invented.
- Seven agent profiles with their own system prompts, capabilities,
  permissions, temperature/output configuration and   approval triggers:
  Research, Assistant, Sales, Operations, Developer, Support and Scheduling.
- Every agent has an explicit `allowedTools` list. The model runtime itself
  cannot send, book, deploy, merge, refund or mutate an external system; it
  produces drafts. A real effect requires a tool execution, which is a separate
  authenticated call with its own permission check and, for writes, a human
  approval.
- `GET /api/business/tools` lists the catalog with per-agent permissions;
  `POST /api/business/tools/execute` runs a read tool immediately or parks a
  write tool as `pending_approval` and creates the approval task.
  `GET /api/business/tools/executions` returns tenant-scoped execution history.
- `POST /api/business/ai/execute` is the browser-facing execution route. It
  requires a session, active membership, `ai.execute`, CSRF and an enabled agent
  belonging to that business.
- `GET /api/business/ai/status` reports safe configuration for a workspace.
- `POST /api/business/orchestrations` uses the same engine for a planner, up to
  six delegated specialists and one verifier. Plans are validated before any
  call; each step is persisted as a task and can pause at the approval gate.
- `GET /api/ai/status` remains a public operator diagnostic report.
- 25 second provider timeout, 12 KiB body limit, 4,000 character prompt limit,
  2,000 character context limit. Agent output is capped at 320 tokens (512
  hard maximum), and the runtime input cap remains 1,024-token estimation.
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

## Groq free-tier budget

The agent budget uses the provider's real limits, not a guess. A probe of the
configured account returned `x-ratelimit-limit-requests: 1000` and
`x-ratelimit-limit-tokens: 8000` per minute for `openai/gpt-oss-20b`. Groq's
documentation for that model lists 30 requests/minute and 200,000 tokens/day.
The requests-per-day limit refills continuously: a single request's reset was
86.4 seconds, which is 86,400 / 1,000. The budget therefore uses a rolling
24-hour window, not UTC midnight. The monthly window is calendar-based.

A 70% safety margin leaves room for estimation error and provider retries:

| Scope | Daily tokens | Daily requests |
| --- | ---: | ---: |
| All seven agents | 140,000 | 700 |
| Assistant | 35,000 | 175 |
| Research | 28,000 | 140 |
| Sales | 21,000 | 105 |
| Operations | 18,000 | 90 |
| Developer | 17,000 | 85 |
| Support | 11,000 | 55 |
| Scheduling | 10,000 | 50 |

The internal per-minute guard is 5,600 tokens and 21 requests, 70% of Groq's
8,000 tokens/minute and 30 requests/minute. It is stored in
`ai_budget_settings` and adjustable by the owner. A rolling 60-second ledger
window counts reserved tokens until settlement, then the provider's actual
tokens. Both the token and request minute caps are enforced in the same
conditional insert as the daily caps, so parallel agents cannot exceed them.

| Scope | Minute tokens | Minute requests |
| --- | ---: | ---: |
| All agents | 5,600 | 21 |

The combined monthly cap is 3,600,000 tokens and 18,000 requests. Per-agent
totals add up to the combined daily cap. Assistant and Research receive the
largest shares because coordination and analysis carry the most work; Support
and Scheduling are lower because their tasks are short and often cacheable. The
first five customers share one workspace budget, which keeps each customer's
average within a small fraction of the free allowance.

- 15% of each cap is a reserve for `priority: "urgent"`. Normal work stops at
  85% and is queued; urgent work may use the reserve but never the hard cap.
- Admission is one conditional insert into `ai_budget_ledger`, so two parallel
  requests cannot both consume the last slot. The estimate counts until the
  provider reports real usage; settlement replaces it. The insert checks the
  rolling minute window, rolling daily window, monthly window, and the agent's
  shared daily and minute room in one SQL statement.
- Every request records agent, provider, model, input/output tokens and status.
  `ai_budget_events` keeps threshold warnings at 70%, 85% and 95%.
- An identical request for the same tenant, agent, provider, model, prompt and
  context reuses a stored answer for 900 seconds. A cache hit makes no provider
  call and spends no tokens. `AI_CACHE_TTL_SECONDS=0` disables the cache;
  retries and explicitly uncached calls skip it.
- A budget or 429 hold preserves the task as `queued` with `retryAt`, schedules
  one bounded `ai.task_resume` job and reuses the same task id on resume. The
  retry time is the first moment enough minute or daily ledger rows expire for
  the request, never simply the oldest row or the next UTC midnight. After
  three holds the task stays queued with `manualResumeRequired` for an explicit
  owner resume. There is no loop of guaranteed-failing retries.
- If the budget ledger cannot be read, agent work fails closed with
  `AI_BUDGET_UNAVAILABLE` and no provider call.

The owner adjusts the combined, per-agent and monthly caps at
`GET`/`PUT /api/business/ai-budget`. The dashboard shows used and remaining
tokens and requests, the current warning level, queued tasks and recent budget
blocks. `POST /api/business/ai-budget/resume` resumes all queued tasks;
`POST /api/business/tasks/:id/resume` resumes one. A cap is validated against a
floor so it cannot be set to zero by accident.

## Configuration

All values are server-side. Never put them in frontend code or public assets.

| Name | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account that owns Workers AI |
| `CLOUDFLARE_AI_TOKEN` | Least-privilege Workers AI token |
| `GROQ_API_KEY` | Groq free-tier key, server-side only |
| `GEMINI_API_KEY` | Gemini free-tier key, server-side only |
| `OMNIROUTE_BASE_URL` | OpenAI-compatible OmniRoute endpoint |
| `OMNIROUTE_API_KEY` | OmniRoute key, server-side only |
| `OMNIROUTE_MODELS` | Optional comma-separated model allowlist |
| `AVENORIS_AI_TOKEN` | Legacy server-to-server operator bearer gate |
| `AI_PROVIDER` | Shared default; a paid name is ignored for agent work |
| `AI_CHAT_PROVIDER` | Chat primary, default `anthropic`; may be a free provider |
| `AI_AGENT_PROVIDER` | Optional free primary for agents; refused if not on the free allowlist |
| `AI_CHAT_FALLBACK_PROVIDERS` | Optional ordered chat fallback list |
| `AI_AGENT_FALLBACK_PROVIDERS` | Optional ordered agent fallback list; paid names are removed |
| `AI_FALLBACK_PROVIDERS` | Shared fallback list, e.g. `groq,gemini`; paid names are removed from agent chains |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` | Claude chat credentials and model; never used by agents |
| `AI_RETRY_PER_PROVIDER` | Optional 0–3, default 1 |
| `AI_TIMEOUT_MS` | Optional 3000–60000, default 25000 |
| `AI_PRICE_<PROVIDER>_INPUT_PER_MTOK` / `..._OUTPUT_PER_MTOK` | Optional USD per 1M tokens; without it cost is `null` |
| `AI_MODEL` | Optional; must remain on the selected provider's allowlist |
| `AI_DISABLED_AGENTS` | Optional comma-separated agent IDs disabled by policy |
| `AI_KEYLESS_FALLBACK` | Optional `1`; appends keyless Pollinations after configured free providers |
| `AI_CACHE_TTL_SECONDS` | Optional agent result cache TTL, default 900, maximum 3600; `0` disables it |
| `AI_AGENT_PROVIDER` | Optional free agent primary; a paid name is refused |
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

No provider has a paid plan attached. The free-tier limits named in this
document are provider-owned and can change; this repository does not claim that
any tier is unlimited. The automated tests use a fake provider, so no provider
was billed during development.

The test suite never calls a provider. The local development server makes no
provider call until a key or binding is configured; once configured, a real run
does call the selected free cloud provider.

## Status semantics

`GET /api/business/ai/status` returns:

```json
{
  "ok": true,
  "ai": {
    "configured": true,
    "provider": "pollinations",
    "model": "openai-fast",
    "agentFreeOnly": true,
    "agentProvider": "pollinations",
    "chatProvider": "anthropic",
    "chatModel": "claude-sonnet-5",
    "chatConfigured": false,
    "chatPaidBlocked": ["anthropic"],
    "paidApprovalRequired": true,
    "executionMode": "session-scoped",
    "reason": "Agent work is ready on a free provider. Claude is never used for agents."
  }
}
```

The top-level `configured`, `provider` and `model` fields describe the **agent
workers**. `chatProvider`, `chatConfigured` and `chatChain` describe the
dashboard chat separately. `chatConfigured: false` means Claude is blocked
until the owner stores a one-run approval; it does not affect agent work.
`configured: false` on the agent fields means **no free provider is ready**. Do
not show fake execution progress.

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
The model runtime has no tools, so an approval never lets a prompt send or
mutate anything by itself. The tool layer applies the same gate at the
execution boundary: a write tool creates a `pending_approval` execution and an
approval task, and only the decision route can execute it, once.

## Verification

```bash
bun run check:ai
bun run check:separation
bun run check:budget
bun run check:agents
bun run check:tenant
bun run check:platform
```

`check:separation` proves the chat/agent chains are distinct, that a paid
approval cannot enter an agent chain, that paid fallbacks are filtered, and that
the agent runtime makes no Claude request. `check:budget` proves the rolling
and monthly caps, per-agent limits, urgent reserve, cache reuse, provider token
settlement, queued resume and the no-retry 429 path against a local D1 and a
fake provider; it makes no real provider call. `check:agents` runs the full
Worker-to-orchestrator-to-agent path with Claude for chat and a stubbed free
provider for the agents, including the failure path and the recorded usage.

`check:ai` uses a fake provider and asserts allowlist, input/output limits,
origin/auth gates, approval matching, duplicate protection, timeout handling,
error sanitization, telemetry and all seven agent profiles. `check:platform`
adds provider fallback, retry, timeout, per-attempt usage and cost metering
against a mocked fetch router. No external request is made by either suite.
