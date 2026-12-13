# Operations

This is the runbook for the platform layer. Nothing in this document was
executed against production; no deployment, remote migration or DNS change was
performed.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `DB` | yes | D1 binding for all tenant data |
| `APP_ORIGIN` | recommended | Exact public origin; origin checks, OAuth callback, n8n webhook and VPS ingest URLs. The hosting platform reserves this name and does not always set it, so the Worker derives the origin from the request when it is absent. Set it to pin one exact origin |
| `CORS_ALLOWED_ORIGINS` | optional | Exact comma-separated origins of a separate owner panel. No wildcard: the session cookie is sent with credentials. The cookie is `SameSite=Lax`, so a panel on another registrable domain gets no session |
| `INTEGRATION_ENCRYPTION_KEY` | for integrations and generated push keys | 32-byte base64/hex master key, or passphrase |
| `PUSH_VAPID_PUBLIC_KEY` | optional Web Push pair | 65-byte P-256 point, base64url |
| `PUSH_VAPID_PRIVATE_KEY` | optional Web Push pair | 32-byte P-256 scalar, base64url secret |
| `PUSH_VAPID_SUBJECT` | recommended | `mailto:` or `https:` push-service contact |
| `FILES` | optional | R2 binding for documents above 1.2 MB |
| `AI_PROVIDER` | optional | `pollinations` (default), `groq`, `gemini`, `cloudflare-workers-ai`, `omniroute`, `anthropic` |
| `AI_AGENT_PROVIDER` | optional | Free primary for agents; a paid name is refused |
| `AI_FALLBACK_PROVIDERS` | optional | Comma-separated provider ids, tried in order |
| `AI_MODEL` | optional | Must be on the selected provider's allowlist |
| `AI_RETRY_PER_PROVIDER` | optional | 0–3, default 1; HTTP 429 is never retried |
| `AI_CACHE_TTL_SECONDS` | optional | Agent result cache, default 900, max 3600; `0` disables |
| `AI_KEYLESS_FALLBACK` | optional | `1` appends keyless Pollinations after configured free providers |
| `AI_TIMEOUT_MS` | optional | 3000–60000, default 25000 |
| `GROQ_API_KEY` | for Groq | server only |
| `GEMINI_API_KEY` | for Gemini | server only |
| `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_TOKEN` | for Workers AI REST | not needed when the `AI` binding exists |
| `OMNIROUTE_BASE_URL` + `OMNIROUTE_API_KEY` + `OMNIROUTE_MODELS` | for OmniRoute | OpenAI-compatible endpoint and allowlist |
| `ANTHROPIC_BASE_URL` + `ANTHROPIC_API_KEY` | for Claude | Anthropic-compatible endpoint (Kunavo) and backend-only secret; see [CLAUDE-PROVIDER.md](./CLAUDE-PROVIDER.md) |
| `ANTHROPIC_MODEL` + `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` | for Claude | model alias allowlist |
| `ANTHROPIC_MODELS` | optional | explicit allowlist that overrides the alias list |
| `ANTHROPIC_AUTH_STYLE` | optional | `both` (default), `x-api-key` or `bearer` |
| `N8N_BASE_URL` + `N8N_API_KEY` + `N8N_SERVER_BUSINESS_ID` | for server n8n | The deploy key is offered only to this exact owner business UUID and base URL. Omit the ID and the key is offered to no business. Never guess the ID. |
| `AI_PRICE_<PROVIDER>_INPUT_PER_MTOK` / `..._OUTPUT_PER_MTOK` | optional | USD per 1M tokens; without it cost is `null` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | for Google OAuth | callback `${APP_ORIGIN}/api/integrations/callback` |
| `HUBSPOT_CLIENT_ID` / `HUBSPOT_CLIENT_SECRET` | for HubSpot OAuth | same callback |
| `CUA_BRIDGE_URL` | for computer use | HTTPS loopback bridge origin; absent means computer tools fail closed |
| `CUA_BRIDGE_SECRET` | for computer use | ≥16-character bridge secret shared only with the local bridge |
| `ALLOW_ACCOUNT_ONLY_REGISTRATION` | local harness only | Never set in production. Accounts are created by a single-use invitation or the private owner setup. The local development harness opts in explicitly. |
| `AVENORIS_AI_TOKEN` | legacy route only | server-to-server bearer gate |
| `AVENORIS_LEGACY_AI_ENABLED` | legacy route only | must be exactly `true` |

Never put any of these in `deploy/os` or `deploy/public`.

## Migrations

| File | Contents |
| --- | --- |
| `0001_multitenant.sql` | accounts, tenants, sessions, agents, tasks, usage, audit |
| `0002_onboarding.sql` | workspace requests, invitations |
| `0003_business_memory.sql` | business knowledge |
| `0004_workflow_runs.sql` | workflow runs and steps |
| `0005_legacy_knowledge_permissions.sql` | legacy knowledge grants |
| `0006_orchestrator.sql` | orchestrator runs, steps, messages, usage attribution |
| `0007_platform.sql` | documents, integration credentials, n8n, tools, jobs, errors, cost |
| `0008_agent_policy.sql` | `agent_platform_pauses` so a platform pause beats a tenant enable |
| `0009_execution.sql` | step tools, cancellations, background-job runtime/progress, execution leases, usage limits, CUA sessions |
| `0010_agent_center.sql` | agent profiles, append-only execution events, task runtime/cancel/retry state, n8n API operations, assistant history |
| `0011_agent_daily_usage.sql` | atomic per-agent daily task quota |
| `0012_owner_secrets.sql` | encrypted owner secrets |
| `0013_assistant_control_mode.sql` | assistant control mode |
| `0014_assistant_attachments.sql` | assistant attachments |
| `0015_automations_push.sql` | automations and push subscriptions |
| `0016_scheduler_source.sql` | scheduler source |
| `0017_n8n_sync_metrics.sql` | n8n sync mirror and metrics |
| `0018_prospects_notifications.sql` | prospects and notifications |
| `0019_push_confirmed_at.sql` | push delivery confirmation time |
| `0020_push_confirmed_count.sql` | push delivery confirmation count |
| `0021_ai_budget.sql` | AI budget settings, per-agent budgets, ledger, threshold events and result cache |
| `0022_ai_minute_budget.sql` | Internal per-minute token and request caps |
| `0023_customer_foundation.sql` | customer requests, proposals and workflow delivery |
| `0025_tenant_oauth_apps.sql` | per-tenant OAuth applications |
| `0026_oauth_state_binding.sql` | browser-bound OAuth state |
| `0027_sheet_write_requests.sql` | approved Google Sheets writes |
| `0028_integration_revocation_status.sql` | pending provider revocation state |
| `0029_automation_delivery.sql` | customer delivery lifecycle |
| `0030_notification_delivery.sql` | per-user notification audience, read state and indexes |

Apply them in order. `0007` is additive: it adds columns to `ai_usage` and
`integrations` and creates new tables. `0008`, `0009` and `0010` create tables
only and are safe to run again. They intentionally use side tables instead of
`ALTER TABLE`, so replaying them is idempotent.

```bash
# remote D1, with authorization
bunx wrangler d1 execute <database> --remote --file=deploy/db/migrations/0007_platform.sql
```

Local development applies every file automatically to an in-memory database.

## Deploy sequence (authorized only)

1. Run `bun run check`.
2. Apply any new migrations.
3. Set `APP_ORIGIN`, `INTEGRATION_ENCRYPTION_KEY` and one AI credential as
   Worker secrets.
4. `bun run build:deploy`.
5. Deploy with `sites.manifest.json`.
6. Enable a cron trigger if the host supports `scheduled()`:

```toml
[triggers]
crons = ["*/5 * * * *"]
```

7. Open `/api/health` and confirm `runtime.database`, `runtime.objectStorage`,
   `runtime.encryption` and the provider chain.
8. Sign in, connect one provider, run one tool, approve it and inspect
   `GET /api/business/monitoring`.

If the host does not invoke `scheduled()`, jobs still run through `waitUntil`
from the request that enqueues them, and the owner pump endpoint above can drain
anything left behind. The cron line is not in `sites.manifest.json`; configure
it on the host when `scheduled()` is supported.

## Durable jobs and recovery

Job kinds currently registered:

| Kind | Work | Recovery semantics |
| --- | --- | --- |
| `n8n.trigger` | signed webhook to the tenant-mapped workflow | bounded retries with exponential backoff |
| `orchestration.watch` | claims a stale orchestration and resumes at the first incomplete step | leaves approvals, reviews and terminal runs alone |
| `workflow.watch` | resumes a stale workflow after its last completed step | an in-flight step is not replayed; the run closes as interrupted and preserves prior output |

Claims are guarded by a unique lease token in `background_job_runtime`. A worker
whose lease expired cannot finalize a job that another worker has claimed.
Progress is stored beside the token and returned as `progress_json` on
`GET /api/owner/jobs`. Orchestration and workflow runs also hold an
`execution_leases` row for 120 seconds; the live executor renews it at every
step, and a watcher cannot start the same run while that lease is held. An
approval resume re-arms a fresh watch job, so a pause longer than the first
watcher's delay cannot strand the run.
Cancellation sets the orchestrator run to `cancelled`, skips queued steps, denies
pending step tools and closes their approval tasks. It does not interrupt a tool
that has already started.

Manual recovery: `POST /api/owner/jobs/pump`. A failed job can be re-driven only
by starting the corresponding run again or by operator action on the run; there
is no blind replay endpoint that could duplicate an external write.

## Outbound URL policy

Webhook endpoints, custom API bases and n8n base URLs must be HTTPS and must
not be loopback, private, link-local, carrier-grade NAT or cloud metadata hosts.
Redirects are disabled for those provider calls. DNS rebinding is not fully
solvable at this layer and remains a documented residual risk; use only
provider-hosted endpoints you trust.

Limits live in `usage_limits` and are optional per dimension. The platform owner
sets them on the Agency Center tenant inspector or through
`PATCH /api/owner/businesses/:id/usage-limits`. Enforcement happens in
`executeBusinessAi` before the provider call, and every change is written to
`audit_log` as `platform.usage_limits_updated`. Cost limits use recorded priced
micros only; unpriced provider rows are never assigned a guessed price. Raising a
limit takes effect on the next request.

## Groq free-tier budget

The agent path uses a separate, stricter budget in `ai_budget_settings`,
`ai_agent_budgets` and `ai_budget_ledger`. Groq's probe returned 1,000
requests/day, 8,000 tokens/minute and a continuous refill (86.4 seconds per
request), and its documentation lists 30 requests/minute and 200,000 tokens/day
for `openai/gpt-oss-20b`. The internal default is 70% of the daily allowance:
140,000 tokens and 700 requests across all agents, plus 3,600,000 tokens and
18,000 requests per calendar month. The internal per-minute guard is 5,600
tokens and 21 requests, 70% of Groq's 8,000 tokens/minute and 30
requests/minute. Per-agent daily splits are in
[`AI-ENGINE.md`](./AI-ENGINE.md#groq-free-tier-budget).

- The rolling 24-hour window matches Groq's continuous refill. A `retryAt` is
the first moment enough ledger rows expire for the request, not merely the
oldest row and not the next UTC midnight.
- The rolling 60-second window enforces both minute caps in the same atomic
  admission insert as the daily and monthly caps. A minute hold shows its exact
  release time and resumes through the normal bounded queue.
- 15% of each cap is reserved for `priority: "urgent"`; normal work stops at
  85% and is queued.
- A budget or 429 hold stores the task as `queued`, keeps its id, writes one
  `ai.task_resume` job and shows the provider error and reset time. After three
  holds the task waits for a manual resume.
- A cache hit is tenant-scoped, fingerprinted on agent/provider/model/prompt/
  context and makes no provider call. Default TTL is 900 seconds.
- Ledger admission fails closed: without a readable budget no agent request is
  sent (`AI_BUDGET_UNAVAILABLE`).

Owner API: `GET`/`PUT /api/business/ai-budget`,
`POST /api/business/ai-budget/resume` and
`POST /api/business/tasks/:id/resume`. All require a session, the owner role and
CSRF for writes. The dashboard shows used/remaining budget, warning level and
queued tasks.

Inspect the current window and queue:

```sql
SELECT agent_key, SUM(total_tokens) AS tokens, COUNT(*) AS requests
FROM ai_budget_ledger
WHERE business_id = ? AND datetime(created_at) > datetime('now', '-1 day')
GROUP BY agent_key;

SELECT id, agent_id, status,
       json_extract(approval_json, '$.retryAt') AS retry_at,
       json_extract(approval_json, '$.message') AS hold_message
FROM tasks WHERE business_id = ? AND status = 'queued';
```

## Background jobs

- Table: `background_jobs`.
- Kind: `n8n.trigger`. Documents and approved tools execute inside their own
  request; they are not queued.
- Claim: one row at a time, `status = running`, `lease_until = now + 2 min`.
- Retry: up to `max_attempts` with a growing delay. n8n triggers use
  `max_attempts = 1`: a timeout is ambiguous and repeating it could duplicate a
  real email or calendar action. Retry a failed trigger deliberately.
- Recovery: an expired lease is requeued by `runDueJobs`; after the last attempt
  the job is `failed` and an `error_events` row is written.
- Producers: the n8n run route drains with `waitUntil`. A Cron Trigger is the
  reliable drain; when the host does not run `scheduled()` or the trigger was
  never configured, a platform owner can drain manually with
  `POST /api/owner/jobs/pump` (CSRF required). That call also recovers an
  expired lease, so no job can stay `running` forever.

Manual inspection:

```sql
SELECT id, kind, status, attempts, run_at, lease_until, last_error
FROM background_jobs ORDER BY created_at DESC LIMIT 50;
```

## Recovery runbook

| Symptom | Check | Action |
| --- | --- | --- |
| Orchestration stuck in `needs_approval` | task row and `orchestrator_steps` | Approve/reject the task; if the decision was recorded but resume failed, `POST /api/business/orchestrations/:id/resume` |
| Workflow run stuck | `workflow_runs.status`, step rows | The task decision resumes it; stale runs are closed by the sweeper on task/workflow reads |
| Job stuck `running` | `lease_until` in the past | Next pump requeues it; no manual update needed |
| Integration `error` | `integrations.health_json` | Re-check health, then reconnect |
| n8n `error` | `n8n_connections.health_json` | `POST /n8n/connection/test`, then update the key |
| AI `AI_NOT_CONFIGURED` | `/api/ai/status` | Add a provider credential; no call is made without one |
| AI fallback used | `ai_usage.provider_attempts_json` | Expected during a primary outage |
| AI task queued | `tasks.approval_json.retryAt`, budget panel | Raise the agent cap or wait for the shown time; resume one task or all queued tasks |
| AI `AI_BUDGET_UNAVAILABLE` | D1 binding and `0021_ai_budget.sql` | Apply the migration; no agent call is made while the ledger is unreadable |
| Groq 429 | task error and `retry_at` | Do not retry at once; the task stays queued for the provider reset |

## Manual n8n run

`POST /api/business/n8n/workflows/:id/run` with no payload starts a dry run:
the Worker signs `{dryRun:true}` and the dashboard button says `Run dry check`.
The first-inquiry template answers with `sent:false` and `delivery:"dry_run"`;
its email node stays disabled. A caller that needs a live trigger must send an
explicit payload and still needs the template's approval check. Never treat the
button as proof that an email was sent: verify the n8n execution's node list and
the stored response.

## Data export

The owner export (`GET /api/business/export`) covers the full tenant data set,
including tasks, budgets and the AI ledger, agents, leads, automations,
notifications, documents and execution history. It strips credentials,
secrets, passwords, hashes and encrypted values, but keeps ordinary token
counters and budget token limits needed for recovery. Push private keys and
subscription keys are never included. This tenant JSON is not a full D1 dump:
users, sessions and some platform tables are outside it. Use the SQL export
below for bare-database recovery.

## Backups

- Application backup: `.backups/avenoris-2026-12-03-pre-backend-only.tar.gz`
  (repository files only, not the database).
- D1 has no automatic backup in this project. Before a migration, export:

```bash
bun x wrangler d1 export <database> --remote --output=backup-$(date +%F).sql
```

- Restore by importing into a fresh database and pointing `DB` at it. A dump
  taken for the 2026-12-12 release starts with `DROP TABLE` for every table, so
  it must never be imported over the live database.
- Test the restore procedure on a staging database before relying on it.
- There is no down-migration. Roll back by restoring the export and deploying the
  previous Worker bundle.

## VPS resource metrics

The Worker cannot read the host. Create a metrics key in Automation Center →
Server resources, then run `deploy/vps/install-metrics.sh` on the VPS with the
shown ingest URL. It writes `/etc/avenoris/metrics.env` (0600), installs a
five-minute systemd timer enabled at boot, sends one snapshot, and never
restarts n8n. The installer's `--check` mode prints the workspace UUID from the
URL and changes nothing. The `workspace` UUID is the exact owner value for
`N8N_SERVER_BUSINESS_ID`. `docs/AUTOMATIONS.md` has the full steps and the cron
alternative.

## Monitoring

- `GET /api/business/monitoring` — tasks, tools, jobs, errors, usage, documents,
  integration health, attention counters.
- `GET /api/business/errors` — sanitized stored errors.
- `GET /api/owner/monitoring` — platform totals (platform owner only).
- `GET /api/owner/jobs` — recent jobs across tenants (platform owner only).
- `POST /api/owner/jobs/pump` — drain due jobs and recover expired leases
  (platform owner, CSRF). Use it when a host has no cron trigger.
- Structured logs are single-line JSON on stdout; route them to the host's log
  drain. They never contain prompts, document text, cookies or tokens.

## Key rotation

1. Generate a new 32-byte key.
2. Read every encrypted row with the old key and re-seal it with the new key
   (a small admin script, run once, outside the Worker).
3. Deploy the new `INTEGRATION_ENCRYPTION_KEY`.
4. Verify one health check per provider.

Rotating without re-sealing makes existing credentials unreadable; the affected
connections must be reconnected.

## Claude / Kunavo

The `anthropic` provider is configuration-only until an owner installs the key.
The complete procedure, secret stores, activation gate and cost controls are in
[CLAUDE-PROVIDER.md](./CLAUDE-PROVIDER.md).

- The key is a Worker secret (`ANTHROPIC_API_KEY`), never a tracked file.
- Without it, `executeBusinessAi` returns `AI_NOT_CONFIGURED` before any call.
- `AI_DISABLED_AGENTS` keeps every agent paused until the owner clears an entry.
- `bun run check:claude` is a static configuration check; it never contacts the
  provider and fails if any outbound request is attempted.

## Local development

```bash
PORT=8787 bun run dev
```

The dev harness applies all migrations to in-memory SQLite, sets a local-only
encryption key, and deliberately configures no AI provider. Files up to 1.2 MB
are stored in D1; object storage is absent.
