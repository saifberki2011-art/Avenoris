# Claude / Kunavo provider connection

**Status:** configuration and connection architecture implemented. **No API
request has been made, no key is stored in this repository, no agent is
activated and nothing has been deployed.**

This document records exactly what is connected, how the key is handled, and
what still requires the owner's explicit approval.

## 1. What is connected

Avenoris now has a first-class `anthropic` provider in
[`deploy/tenant/providers.js`](../deploy/tenant/providers.js). It speaks the
documented Anthropic Messages API and works with an Anthropic-compatible
gateway such as Kunavo.

| Setting | Value / behaviour |
| --- | --- |
| Provider id | `anthropic` |
| Base URL | required via `ANTHROPIC_BASE_URL`; there is no implicit vendor fallback |
| Kunavo base URL | `https://api.kunavo.com` |
| Request path | `<base>/v1/messages` (a base ending in `/v1` is not doubled) |
| Authentication | `x-api-key`, `Authorization: Bearer`, or both (default) |
| Model allowlist | `ANTHROPIC_MODELS`, otherwise the four alias variables |
| Default model | `ANTHROPIC_MODEL`, otherwise the first allowlisted model |
| Timeout | `AI_TIMEOUT_MS`, bounded to 60 s |
| Retries | `AI_RETRY_PER_PROVIDER`, bounded to 3 |

The variables below are the complete configuration. Every value is read on the
Worker only; none is compiled into the browser client.

| Variable | Purpose |
| --- | --- |
| `AI_PROVIDER` | must be `anthropic` to select Claude |
| `ANTHROPIC_BASE_URL` | the Kunavo-compatible endpoint (required, HTTPS) |
| `ANTHROPIC_API_KEY` | the backend secret; never a tracked file |
| `ANTHROPIC_MODEL` | the default model alias |
| `ANTHROPIC_DEFAULT_OPUS_MODEL` | Opus alias added to the allowlist |
| `ANTHROPIC_DEFAULT_SONNET_MODEL` | Sonnet alias added to the allowlist |
| `ANTHROPIC_DEFAULT_HAIKU_MODEL` | Haiku alias added to the allowlist |
| `ANTHROPIC_MODELS` | optional explicit allowlist; overrides the alias list |
| `ANTHROPIC_AUTH_STYLE` | optional: `both` (default), `x-api-key` or `bearer` |

`ANTHROPIC_AUTH_STYLE` exists because Anthropic's own API uses `x-api-key`
while some compatible gateways accept only a bearer token. The default sends
both headers so either gateway works without a speculative extra request.
Choose a single style once the gateway's documented requirement is known.

## 2. How it reaches the existing agents

The provider sits underneath the existing runtime, not beside it:

- `executeBusinessAi` in `deploy/worker.js` resolves the provider chain and
  refuses to call anything when the chain is not configured.
- Direct tasks, workflow steps, orchestrator specialists, custom agents and the
  central assistant all use that one function.
- The seven built-in specialists keep their server-side system prompts and
  approval-trigger policy.
- Every execution records provider, model, token usage, latency and priced cost
  in `ai_usage`, scoped to the tenant.
- Write tools (`email.send`, `calendar.create_event`, `crm.upsert_contact`,
  `whatsapp.send_template`, `webhook.send`, `n8n.trigger`, `http.request`,
  `computer.act`) remain approval-gated at the execution boundary. Selecting
  Claude does not change that.

### Per-agent model

Each agent can carry a model preference in its Agent Center profile
(`model_provider`, `model_name`). The runtime applies it **only** when that
model appears on the selected provider's server allowlist; otherwise the
provider default is used. A tenant cannot invent a model name.

```
PATCH /api/business/agents/:key
{
  "modelProvider": "anthropic",
  "modelName": "claude-opus-5-5"
}
```

The request requires an owner session, CSRF and an exact Origin. The model is
still checked against `ANTHROPIC_MODELS` at execution time.

## 3. Storing the key securely

The key must never be pasted into the chat, committed, written to a frontend
file, printed in a log or stored in browser storage. Pick **one** of these
backend stores.

### Cloudflare Workers (production)

```bash
bunx wrangler secret put ANTHROPIC_API_KEY
```

The CLI prompts for the value without echoing it. The secret is then available
as `env.ANTHROPIC_API_KEY` inside the Worker only. Set the non-secret variables
(`AI_PROVIDER`, `ANTHROPIC_BASE_URL`, the model aliases,
`AI_DISABLED_AGENTS`) as plain Worker variables or in the deployment
configuration.

### Freebuff Sites

Use **Sites → Secrets** and create `ANTHROPIC_API_KEY`. The value is never
returned by the API. Non-secret variables can be added on the same panel. This
requires an already deployed site; nothing is deployed by this change.

### Local development only

Create `.dev.vars` in the repository root (ignored by git) and add
`ANTHROPIC_API_KEY` there with the value on the same line. Do not use `.env`
for the Worker secret: Bun loads `.env`, Wrangler does not. The local harness
is not a deployment surface.

### What is never exposed

- `GET /api/business/ai/status` and `/api/health` report `configured`, the
  provider label, the model, `providerConfigured`, `credentialSource` and
  missing variable **names** — never a key.
- The opt-in operator surface `GET /api/ai/status` still reflects the legacy
  Cloudflare/Groq/Gemini map. It is not the source of truth for Claude and does
  not expose any credential.
- Errors from the provider are sanitized; prompts, headers and keys are not
  included.
- `.gitignore` excludes `.env`, `.env.*` (except the template) and `.dev.vars`.
- The static check scans the backend, docs and browser assets for key literals.

## 4. Why agents stay inactive

Two independent gates keep the system inert until the owner authorizes it:

1. **No key means no call.** Without `ANTHROPIC_API_KEY`, the provider reports
   `configured: false` and `executeBusinessAi` returns `AI_NOT_CONFIGURED`
   before any network attempt.
2. **The agent policy list.** `AI_DISABLED_AGENTS` names agents that may never
   execute, regardless of tenant settings. The template lists all seven, so a
   fresh configuration keeps every specialist paused. If the variable is absent
   entirely for any provider, the runtime treats it as `*`: every agent,
   including a future custom one, is refused. Deliberately setting the variable
   to an empty value is the activation opt-in.

A tenant enable cannot clear a platform pause; the platform pause is stored in
`agent_platform_pauses` and wins. The policy list also applies to custom agent
keys, and `*` disables every agent including tenant-created ones. The Agent
Center additionally has a per-agent pause and a daily task limit.

## 5. Activation requires the owner

Nothing below has been done. Each step is an explicit owner action.

1. Approve the cost and the provider. Rotate the key if it has ever appeared in
   a chat, a screenshot or a log.
2. Apply migration `0010_agent_center.sql`. Agent execution reads the agent
   profile, so the table must exist before the first run. The dev server applies
   migrations automatically; a deployed database does not.
3. Store the key in one backend secret store from section 3.
4. Set `AI_PROVIDER=anthropic`, `ANTHROPIC_BASE_URL=https://api.kunavo.com` and
   the four model aliases. Keep `AI_RETRY_PER_PROVIDER=0` for the first period.
5. Keep `AI_DISABLED_AGENTS` listing every agent except the one being
   authorized. `*` disables all agents. Activate one agent at a time.
6. Deploy through the normal authorized release process.
7. Make the first request deliberately, as the owner, with a small prompt.

Any execution after step 3 can spend credits. Avenoris does not run a startup
probe, a health check or a benchmark against the provider by itself.

## 6. Cost and failure controls

- `AI_RETRY_PER_PROVIDER=0` disables automatic retries; the default is one.
- The output budget is 512 tokens by default with a hard cap of 1,024; prompts
  are capped at 4,000 characters and context at 2,000.
- The request timeout is 25 s by default, capped at 60 s.
- Per-tenant monthly token, priced-cost and execution limits are enforced before
  every call (`usage_limits`). Unpriced calls are excluded from cost limits.
- A failed call closes the task as `failed` with a sanitized code. Provider
  retries are zero in the template. The orchestrator and the background-job
  runner still have their own bounded step attempts; those are only reachable
  after an owner activates an agent.
- The n8n API layer disables automatic retry for external operations; they use
  explicit owner approval and run once.

## 7. Static verification (no provider contact)

```bash
bun run check:claude
```

The check replaces `globalThis.fetch` with a tripwire before importing the
provider module, then asserts:

- the provider is registered and builds `/v1/messages` from the Kunavo base URL;
- the four aliases are allowlisted and an unlisted model fails closed;
- a missing key produces `configured: false` and names the missing variable;
- status output contains no key value;
- auth headers can be `x-api-key`, bearer or both;
- safety rules, approval gates and output caps are unchanged;
- no key literal is present in backend or documentation source;
- browser assets contain no provider URL, key or credential header;
- `.gitignore` and `.env.example` keep the secret out of version control;
- `AI_DISABLED_AGENTS` lists all seven agents in the template;
- no network request was attempted.

It does **not** verify that Kunavo accepts the key or that the aliases resolve
remotely. That is the owner-authorized first live request, and it is tracked as
still pending.

## 8. Rollback

- Remove the `ANTHROPIC_API_KEY` secret. The provider immediately fails closed.
- Or set `AI_DISABLED_AGENTS` to all seven agent keys.
- Or set `AI_PROVIDER` back to another provider.
- Provider rollback needs no schema change; the Agent Center schema (`0010`)
  remains in place and is harmless when no agent executes.
