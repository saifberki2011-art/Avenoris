# Automation Center, schedules and phone notifications

This document describes what is built, what is real, and what still needs an
external account or a physical device. Nothing here is a mock.

## What an automation is

An automation is a row in `automations` with a company, a name, an action, an
optional schedule, an enabled flag and a stored run history. A definition is
never called healthy because it exists: the interface shows `Not run yet` until
a real run succeeds.

Actions that exist today:

| Action | What it reads | AI or tokens | External write |
| --- | --- | --- | --- |
| `inbox_calendar_brief` | Important unread Gmail plus today's Calendar events | none | none |
| `gmail_digest` | Important unread Gmail | none | none |
| `calendar_agenda` | Today's Calendar events | none | none |
| `n8n_workflow` | A stored, mapped n8n webhook workflow | none in Avenoris | depends on the n8n workflow |

The first three call the Google APIs with a stored OAuth token. The summary is
deterministic code, not a model. The fourth uses the existing signed n8n webhook
path and records the real HTTP result.

## ON and OFF are real

`PATCH /api/business/automations/:id` writes `enabled` and clears `next_run_at`
when the switch goes off. The scheduler only selects rows with `enabled = 1`,
so a disabled automation cannot be claimed. The UI reads the row back after the
change.

The owner can press **Run now** even when an automation is off. That is an
explicit manual action; it does not turn the schedule back on.

## Push delivery states

A notification event moves through explicit states:

- `pending`: stored, not sent yet. The interface labels it **Queued**.
- `sent`: the push service accepted the message (HTTP 2xx). This does not prove
  that the phone showed it.
- An event can also be **confirmed**: the service worker on the device posted a
  receipt. The event and the device must belong to the same business. A repeated
  receipt increments `confirmed_count` and keeps the first `confirmed_at`.
- `partial`: at least one device accepted the push and another failed.
- `failed`, `no_subscription`, `suppressed`: the reason is stored on the event
  and shown in the notification inbox.
- A **subscription** becomes `expired` after HTTP 404/410. The event records the
  failed attempt; the subscription must be created again by the user.

A receipt from another device, another business or an event that was never sent
is refused. The receipt route reveals nothing about why.

## Activation needs a working connection

Switching an automation on is refused while a required service is missing:

- a Gmail action needs Gmail (read only);
- a Calendar action needs Google Calendar (read only);
- the combined brief needs both, because a partial read is stored as a failure;
- an n8n action needs a mapped workflow that the last n8n sync reports as
  active. Before the first sync the stored mapping is used; the refusal or
  readiness says whether n8n confirmed it.

The API answers `409 INTEGRATION_NOT_CONNECTED` with `detail.missing`, naming the
connection to add. Nothing is stored for a refused activation. A definition can
still be created while switched off; the interface marks it
`needs_connection`. Losing a connection after activation fails the next run and
creates the existing integration notification.

An n8n automation may store a JSON payload of at most 4 KB. Scheduled runs have
no browser, so the request body lives with the definition and is sent on every
run. The payload is tenant data and must never contain credentials.

## First-customer simulation

`bun run simulate:first-customer` runs the real Worker and the real n8n instance
in an isolated in-memory database. It creates a clearly labelled TEST business,
two working n8n workflows and one controlled failure, runs them, checks tenant
isolation and deletes its own n8n workflows afterwards. It needs
`N8N_SIM_BASE_URL` and `N8N_SIM_API_KEY`. It never calls an AI provider and
never touches production data. The script reports each check and exits nonzero
on a failure.

## How a scheduled run happens

1. A tick selects due rows and claims one with a conditional update that moves
   `next_run_at` forward. A second tick cannot claim the same run.
2. A `automation_runs` row is inserted with status `running` before any work.
3. The action runs.
4. The run row closes as `completed` or `failed` with the real result or error.
5. `last_run_at`, `last_success_at`, `last_error`, `consecutive_failures` and
   the next run are written.

A failed read-only automation is retried after two minutes, up to its stored
`max_attempts` (two attempts by default). The retry is stored with trigger
`retry`, not mislabelled as a fresh schedule. An n8n automation is not retried
automatically because n8n may already have acted. The detail view shows the
attempt, the next attempt and the retry policy.

## The scheduler needs a heartbeat

The worker has a `scheduled()` handler that calls the same tick. The Sites
manifest used by this project does not define a cron trigger, so the production
host does not guarantee that `scheduled()` runs. The Automation Center therefore
shows one honest state:

- **None**: no tick has ever been recorded. Schedules do not run.
- **Stale**: the last tick is older than 15 minutes. Schedules may not run.
- **Manual**: the last tick came from **Run due now**. It is not proof that a
  cron runs while the laptop is off, so scheduled automations are not
  operational from this heartbeat alone.
- **Live**: a tick from the cron endpoint or the Worker `scheduled()` handler
  was recorded within 15 minutes. The panel also shows the last tick source.

Every tick records a heartbeat, even when no automation is due. This closes the
false "None" state on an idle workspace and keeps the source visible.

To make server-side schedules run with the laptop off, create a scheduler key in
the Automation Center and add a free external cron:

1. Press **Create scheduler key**. The token is shown once.
2. Create a job at a free cron service (for example cron-job.org) that runs every
   5 minutes.
3. Method: `POST`.
4. URL: `https://<your-avenoris-host>/api/automations/tick?workspace=<business-id>`.
5. Header: `x-avenoris-scheduler-key: <the token>`.
6. Run it once and confirm the heartbeat becomes **Live** in Avenoris.

The server stores only a SHA-256 hash of the key. The key never appears in a URL.
Rotating the key invalidates the old cron immediately and clears the old
heartbeat, so the scheduler must prove itself again with the new key.

The owner can also press **Run due now** while the app is open. That is a manual
tick and does not replace a cron.

## Notification audiences

Every event has one audience and an optional user:

- `platform`: only the platform owner sees it. It is stored in the owner's own
  desk business, never in a customer tenant. New customer requests, proposal
  reviews and workflow validation results use this audience.
- `customer`: only a non-owner member of the workspace sees it. Workflow status,
  approvals, completions, failures and disconnect warnings use this audience.
- `business`: every active member of that workspace can see it, unless `user_id`
  narrows it to one person (for example a password-change event).

Read state is per user in `notification_reads`. Two members of one business no
longer share an unread badge, and a legacy `read_at` value is backfilled once by
migration `0030_notification_delivery`.

Notification routes are available to every active member. Automation
create/update/run routes remain owner-only. A request body cannot select a
business or another user's subscription.

## Web Push

- The server uses a deployment VAPID pair when both `PUSH_VAPID_PUBLIC_KEY` and
  `PUSH_VAPID_PRIVATE_KEY` are set. Otherwise it generates one P-256 pair per
  workspace and seals the private half with `INTEGRATION_ENCRYPTION_KEY`.
- A partial or malformed deployment pair fails closed. It never signs with a
  different key than the browser subscribed to.
- A browser subscription stores the endpoint, `p256dh`, `auth`, the user and a
  device label. No browser private key reaches the server.
- Each push is encrypted with RFC 8291 (`aes128gcm`) and signed with RFC 8292
  VAPID. The test suite decrypts a real body with the device's private key.
- HTTP 404/410 marks the subscription `expired`. Other failures increment a
  counter and keep the error. A repeated subscribe renews the same endpoint
  instead of creating a duplicate row.
- Every notification event is stored before delivery. Duplicate events are
  stopped by an audience-and-user-scoped dedupe key. A repeated failure
  escalation fires at the third failure and then once per ten further failures
  in the same unresolved episode, not on every retry.
- If no device is subscribed, or every device switched that category off, the
  event is stored as `no_subscription` or `suppressed`. It stays visible under
  Settings → Phone notifications → **Recent notification attempts**, together
  with delivered, partial and failed attempts.
- A tap opens the linked screen and adds `?notification=<eventId>`. After the
  session is verified, the app marks that event read. A service worker never
  mutates the inbox without the user's authenticated app.

### Deployment configuration

Web Push needs HTTPS. Set these as deployment secrets; do not commit them and do
not paste them into chat:

| Secret | Required | Format |
| --- | --- | --- |
| `PUSH_VAPID_PUBLIC_KEY` | Optional pair | 65-byte uncompressed P-256 point, base64url |
| `PUSH_VAPID_PRIVATE_KEY` | Optional pair | 32-byte P-256 scalar, base64url |
| `PUSH_VAPID_SUBJECT` | Recommended | `mailto:` or `https:` contact for the push service |
| `INTEGRATION_ENCRYPTION_KEY` | Needed for the generated fallback | 32-byte base64/hex key or passphrase |

Generate a pair with `bunx web-push generate-vapid-keys`. Set both VAPID values
or neither. Changing a deployment pair makes every existing browser
subscription stale; each member must enable phone notifications again.

### iPhone

iOS 16.4 or newer is required. In Safari: Share → Add to Home Screen. Open
Avenoris from the home screen, then open Settings → Phone notifications →
**Enable phone notifications**. Safari on iOS does not deliver Web Push to a
normal tab.

### Android and Windows

Use a current Chrome or Edge. The installed PWA and the browser tab both
receive push. Windows shows the message in the system notification area.

### What is verified and what is not

Verified in `deploy/check-automations.mjs`:

- VAPID keys are generated and stored sealed.
- A subscription is stored and hashed correctly.
- A test push is sent to a mock push service.
- The encrypted body decrypts to the real title and deep link.
- An expired endpoint (HTTP 410) is marked and the failure is stored.
- Preferences suppress a category and the event is still recorded.

Verified in `deploy/simulate-noordside-acceptance.mjs` against the real Worker
and an isolated D1 database:

- A new customer request, proposal, validation, activation, pause, approval,
  completion, failure, integration disconnect and password change each create a
  stored event.
- The customer reads its inbox without owner access and receives no platform
  event; the platform owner receives no customer-only event.
- One user's read action does not clear another user's badge.
- A second tenant cannot read or mark the first tenant's event.
- Repeated delivery of the same event stores one row.
- Tapping a notification marks exactly that event read, and repeated reads are
  idempotent.

Not verified here: delivery to a physical iPhone, Android phone or Windows
machine. That needs a real device, HTTPS, an installed home-screen app and the
user's permission click. A mock push service proves the encrypted request and
VAPID header, not that a phone displayed it. Do not claim a device works until
its test notification arrives.

## Google setup (read-only first test)

The code requests only read scopes for the first test:

- `https://www.googleapis.com/auth/gmail.readonly`
- `https://www.googleapis.com/auth/calendar.readonly`

Steps:

1. In Google Cloud Console, create or select a project.
2. Enable **Gmail API** and **Google Calendar API**.
3. Configure the OAuth consent screen. External + Testing is enough for the
   owner account. Add the owner as a test user.
4. Create an OAuth client of type **Web application**.
5. Add the exact callback URL: `https://<your-avenoris-host>/api/integrations/callback`.
   The Integrations page shows the same value.
6. Set Worker secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
7. Open Integrations and connect **Gmail (read only)** and
   **Google Calendar (read only)**.
8. Ask the Assistant: "Create an automation that checks my important Gmail
   messages every morning and checks my Google Calendar for today's events."

If the OAuth credentials are missing, the connect endpoint returns
`OAUTH_NOT_CONFIGURED` with the exact missing variable names. It does not fake a
connection.

Calendar reads use the owner's local day, not the UTC day. The default zone is
`Europe/Amsterdam`; set `CALENDAR_TIMEZONE` on the Worker to change it.

Disconnect first asks Google to revoke the stored OAuth token, then deletes the
encrypted local credentials. If Google rejects the revocation, the credential
is kept, the connection is marked `error` and the response is
`revocation_pending`, so the owner can retry without losing the token. The
Assistant refuses an automation request that asks to send, delete or change
mail or calendar data: only read-only definitions are stored.

## AI provider policy

- Free providers (`cloudflare-workers-ai`, Groq, Gemini) run automatically.
- Paid providers (`anthropic`, and an operator-configured OmniRoute) are
  excluded from the automatic chain.
- If only a paid provider is usable, the task returns
  `PAID_AI_APPROVAL_REQUIRED` (HTTP 402). The UI offers **Approve one Claude
  run**.
- An approval is stored for 10 minutes, is single-use and is consumed only after
  a paid provider actually answered.
- There is no standing `AI_ALLOW_PAID` bypass. The stored per-run approval is
  the only way a paid provider becomes usable.

Read-only automations above never call a model, so they cost nothing.

## Server-side independence

| Works with laptop off | Needs the browser open | Needs internet | Needs the provider |
| --- | --- | --- | --- |
| D1 storage, Worker API, sessions | PWA interface, install prompt | Google reads, n8n trigger, push delivery | Google availability |
| A scheduled tick from the external cron | The manual **Run due now** button | Cron service reaching the Worker | n8n instance for `n8n_workflow` |
| Push delivery from the backend | Permission request and subscription setup | Push service availability | — |

The PWA is only the interface. It is not required for a scheduled run, a webhook
or a push delivery.

## n8n Automation Center

The Automation Center reads the connected n8n instance through the official
public API. Every row comes from n8n; Avenoris does not invent a workflow, an
execution or a status.

### What is mirrored

`0017_n8n_sync_metrics.sql` adds:

- `n8n_remote_workflows` — one row per `(business_id, remote_id)` with the name,
  active flag, trigger type, node count, last execution, last success and last
  error.
- `n8n_remote_executions` — one row per `(business_id, remote_execution_id)` with
  status, mode, start and stop time, duration, retry links and the error text.
- `n8n_sync_state` — when the last read ran, what it returned and the last real
  error.
- `vps_metric_snapshots` and `vps_metric_tokens` — see the resource section.

The raw workflow definition is **not** stored. It is read on demand with
`GET /api/business/n8n/center/workflows/:id`, which returns node names, node types,
whether a credential is attached and the stored execution history.

### How sync works

`GET /api/business/n8n/overview` reads `GET /workflows` (up to 3 pages of 100)
and `GET /executions?limit=50&includeData=false`, then writes only the rows that
changed. The result is cached for 60 seconds. A page load inside that window
makes no n8n request. There is no timer and no global every-minute poll.

`POST /api/business/n8n/sync` forces one read. It is rate limited to six calls a
minute per workspace.

A failed read keeps the last stored list, stores the real error in
`n8n_sync_state.last_error` and shows it in the dashboard. It never replaces a
known workflow with an empty or invented one.

### Trigger type

The trigger is read from the node types: Webhook, Schedule, Manual, Form, Chat,
Error, "called by another workflow" or an app trigger. If a workflow has two
triggers, both names are joined with `+`.

### ON and OFF

`POST /api/business/n8n/center/workflows/:id/active` with `{ "active": true|false }`
calls n8n immediately and returns the HTTP status and the state n8n reports.
This is the only immediate external write: it is reversible and sends no
message. If n8n rejects the call or does not confirm the new state, the route
returns the real error and the stored flag stays unchanged.

Create, update, delete, run, retry and stop still go through the approval gate
in `n8n-api.js`. Deletion also requires the exact live workflow name.

### Execution updates without polling

n8n has no public subscription endpoint for executions. Avenoris uses:

1. the on-demand read above, so history is filled whenever the owner looks;
2. a signed reporter webhook at
   `POST /api/webhooks/n8n/executions/:connectionId`.

Import `deploy/integrations/reporters/avenoris-execution-report.json` as an n8n error
workflow. Replace the URL and token placeholders with the values shown in the
Automation Center. n8n then posts one event per failed run. The event is
authenticated with the connection webhook secret (HMAC headers preferred, or the
`x-avenoris-token` header) and deduplicated by remote execution id, so a retry
of the same delivery creates no second row.

Successes appear on the next read. Add the same HTTP Request node at the end of
a workflow if you need a success push immediately.

### Server resources

The Worker cannot read the VPS memory directly, so it does not guess. Press
**Create metrics key** in Automation Center → Server resources. Avenoris shows
the ingest URL and the key once. The URL contains the exact owner workspace UUID
after `?workspace=`. That UUID is the value for `N8N_SERVER_BUSINESS_ID` when the
deploy n8n key is used. Never copy a test id or another tenant's id.

On the VPS, run:

```bash
sudo bash deploy/vps/install-metrics.sh --url '<ingest URL>'
```

The installer prompts for the key without echo. It validates the URL and key,
installs `/usr/local/bin/avenoris-metrics.sh`, writes a root-only
`/etc/avenoris/metrics.env`, adds `avenoris-metrics.service` and a five-minute
`avenoris-metrics.timer`, enables the timer at boot, and sends one snapshot. It
detects a running Docker n8n container before a systemd unit, so a stale unit
does not win. If no n8n is found, the install stops; pass `--n8n-service <unit>`
or `--n8n-container <name>`. It does not start, stop or restart n8n. No daemon,
agent, database or container is added.

A read-only preflight prints the workspace UUID and changes nothing. It does not
require the metrics key:

```bash
bash deploy/vps/install-metrics.sh --check --url '<ingest URL>'
```

The script reads `/proc/meminfo`, `/proc/stat`, `/proc/loadavg`, `/proc/uptime`,
`df -Pm /` and the n8n service state, posts one small JSON body and exits. For a
Docker n8n it reads the container cgroup `memory.current` minus `inactive_file`,
which matches `docker stats`; the container's init PID is not the n8n process.
If that cgroup file is not readable, it falls back to `docker stats --no-stream`
and converts that value to MB.
The dashboard shows RAM, swap, CPU, load, disk, the n8n state, n8n memory and
the time of the last snapshot. A snapshot older than three minutes is **Stale**;
older than thirty minutes is **Offline**. Without a snapshot the panel says so and
shows no numbers.

A cron entry remains an alternative when systemd is unavailable:

```
*/5 * * * * AVENORIS_METRICS_URL='<url>' AVENORIS_METRICS_KEY='<key>' /usr/local/bin/avenoris-metrics.sh >/dev/null 2>&1
```

The installer is preferred: it keeps the key out of the crontab and starts the
push after a reboot. Check it with `systemctl status avenoris-metrics.timer` and
`journalctl -u avenoris-metrics.service -n 20`. A successful push makes the
panel **Live** within a minute.

The snapshot table keeps 288 rows per workspace (24 hours at five-minute
intervals) and prunes on write.

### Limits

- n8n does not report API-key scopes. A missing scope appears as the real 403
  when that operation is attempted.
- The public API has no queue endpoint. The dashboard labels the queue as not
  exposed instead of showing a number.
- A workflow that never ran has no last execution. The card says so.

## 4 GB VPS capacity

The integration is built for the existing 4 GB Hetzner server. It adds no
server, container, database, Redis, queue or local model. Avenoris makes one
workflow read and one execution read per sync, caches them for 60 seconds, and
retries a failed read no more than once per 15 seconds. It never polls n8n on a
timer.

Before changing anything on the VPS, run the read-only inspection:

```bash
bash deploy/vps/inspect-n8n.sh
```

It prints RAM, swap, load, disk, the n8n unit, its current environment and the
container if Docker is used. It changes nothing.

### Recommended n8n settings for five customers

These are n8n environment values. Apply them with the same mechanism that
already starts n8n (systemd `Environment=` or the container environment), then
restart n8n once:

| Variable | Value | Why |
| --- | --- | --- |
| `N8N_CONCURRENCY_PRODUCTION_LIMIT` | `3` | Three workflow executions at once, not unlimited. Two cores plus the OS and Postgres need the rest. |
| `EXECUTIONS_DATA_PRUNE` | `true` | Removes old execution rows on a schedule. |
| `EXECUTIONS_DATA_MAX_AGE` | `168` | Seven days of history, enough for the dashboard and incident review. |
| `EXECUTIONS_DATA_SAVE_ON_SUCCESS` | `all` | Avenoris needs the success record and the stop time. Retention is bounded by the prune above. |
| `N8N_DEFAULT_BINARY_DATA_MODE` | `filesystem` | Keeps large binary payloads out of process memory. |
| `NODE_OPTIONS` | `--max-old-space-size=1024` | Caps the Node heap so a runaway workflow fails instead of taking the host down. |

Do not enable queue mode or install Redis. The brief allows queue mode only
when it is proven necessary; at three concurrent executions on one host it adds
a process and a failure mode without raising capacity.

### What five customers share

- One n8n process and one database.
- At most three concurrent workflow executions.
- Seven days of n8n execution rows.
- The Avenoris mirror keeps 300 execution rows per workspace and 288 resource
  snapshots, pruned on write.
- Each workspace has its own API connection, token, workflows and execution
  rows. A busy workflow can delay another through the concurrency limit, but it
  cannot read another tenant's data.

### Honest limits

A 4 GB host is not unlimited. A workflow that loads a large document into
memory, a wide loop with thousands of items, or five customers all firing at
the same second can still exhaust RAM. The concurrency limit and the 1 GB heap
cap bound the damage; they do not remove it. Watch the Server resources panel
and the n8n service state. Add capacity only when the measured RAM or load
stays high with the concurrency limit in place.

No VPS measurement is shown in this repository. The dashboard shows a snapshot
only after the owner runs the metrics script, and it shows no numbers before
that.
