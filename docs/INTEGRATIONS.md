# Integrations, tools and n8n

This document describes what is implemented, what is only connection-ready and
what is deliberately not claimed. Credentials for every provider were mocked in
the automated suite; no live provider was called.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `not_connected` | No usable credentials are stored for this tenant. |
| `connected` | A provider read succeeded with the stored credentials. |
| `error` | Credentials exist but the last health check failed, or a webhook endpoint is configured but cannot be pre-verified. |
| `pending` | Only used for an n8n connection row before a successful check. |

The API never reports `connected` from the presence of a database row alone.
`GET /api/business/integrations` returns the catalog, the tenant connections,
the last 15 connection events and a `usage` list. Each entry names an automation
and the providers it depends on, so a connection is never disconnected without
seeing which automations would stop. The Integrations page shows the same table.

n8n workflow credentials need the `credential:create` scope on the n8n API key.
A key without it returns 403; the Header Auth credential then has to be created
once in the n8n interface. Avenoris reports that as a step, not as a success.

## Credential encryption

- Master key: `INTEGRATION_ENCRYPTION_KEY` (32 random bytes as base64/hex, or a
  passphrase that is hashed once with SHA-256).
- Cipher: AES-256-GCM, random 12-byte IV, versioned envelope `v1:<iv>:<ciphertext>`.
- Stored columns: `integrations.credentials_enc`, `n8n_connections.api_key_enc`,
  `n8n_connections.webhook_secret_enc`, `oauth_states.verifier_enc`.
- The API never returns a stored secret. An export removes `credentials_enc`,
  `api_key_enc`, `webhook_secret_enc`, `content_b64` and password/session hashes.
- A different key cannot decrypt existing rows. Rotating the key requires
  reading each row with the old key and re-sealing it with the new one; there is
  no automatic rotation job.

## Provider catalog

| Provider | Auth | Capabilities | App credentials |
| --- | --- | --- | --- |
| `google_calendar` | OAuth 2.0 + PKCE | calendar read/create | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| `google_gmail` | OAuth 2.0 + PKCE | email send/read | same Google app |
| `google_sheets_read` | OAuth 2.0 + PKCE | Sheets read only | same Google app |
| `google_sheets_write` | OAuth 2.0 + PKCE | Sheets append, approval-gated | same Google app |
| `email_resend` | API key | email send | none; tenant key |
| `whatsapp_cloud` | API key | WhatsApp template send | none; tenant token + phone number id |
| `hubspot` | API key / OAuth | CRM read/upsert | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` for OAuth; private token otherwise |
| `pipedrive` | API key | CRM read/upsert | none; tenant token |
| `custom_api` | Bearer token | HTTP request to a fixed host | none |
| `webhook` | HMAC signing secret | outbound signed events | none |

OAuth redirects use the exact URL returned by the API:

```
${APP_ORIGIN}/api/integrations/callback
```

Register that URL in the provider's OAuth application. The callback validates a
single-use state stored in `oauth_states` (10-minute expiry) and a PKCE
`S256` verifier, then exchanges the code server-side. The browser never sees a
client secret or a refresh token.

Each state is also bound to the browser that started it. The start response sets
`__Secure-avenoris_oauth_&lt;state&gt;` with `Path=/api/integrations/callback`,
`Max-Age=600`, `HttpOnly`, `Secure` and `SameSite=Lax`. Only a SHA-256 hash of the
binding is stored. The callback runs only with a signed-in session and requires
the same cookie, user, active workspace and owner membership. A missing,
expired, replayed, forged or cross-user state is refused before the code is
exchanged. The callback returns to `#google-connection` and clears the cookie.

The scope set is fixed per catalogue entry. Gmail read and Calendar read ask only
for their read scopes. Sheets read asks for `spreadsheets.readonly`; Sheets write
is a separate connection with `spreadsheets`. `include_granted_scopes` is not
requested, and a connection whose granted scopes do not include every scope its
operations need is not marked healthy.

A missing OAuth app returns `503 OAUTH_NOT_CONFIGURED` with the exact missing
environment variables and the callback URL. It does not redirect anywhere.

### Connect a provider

API key / token providers:

```bash
curl -X POST "$ORIGIN/api/business/integrations/email_resend/connect" \
  -H "origin: $ORIGIN" -H "cookie: $SESSION" -H "x-csrf-token: $CSRF" \
  -H "content-type: application/json" \
  -d '{"credentials":{"apiKey":"re_...","fromAddress":"ai@example.com"}}'
```

OAuth providers:

```bash
curl -X POST "$ORIGIN/api/business/integrations/google_calendar/connect" \
  -H "origin: $ORIGIN" -H "cookie: $SESSION" -H "x-csrf-token: $CSRF" \
  -H "content-type: application/json" -d '{}'
# Response: { "authorizationUrl": "https://accounts.google.com/..." }
```

Open that URL in a browser. On return, the connection is stored and the UI shows
`connected` only after a provider read succeeds.

### Health and refresh

`POST /api/business/integrations/:provider/health` performs a real provider
read. OAuth access tokens within 60 seconds of expiry are refreshed with the
stored refresh token before the check. A rotated refresh token replaces the
stored one. A failed check marks the row `error` and stores a sanitized note.

An expired access token with no refresh token returns
`INTEGRATION_REAUTH_REQUIRED`; a stale token is never returned as usable. A
Google `invalid_grant` refresh failure maps to the same reconnect-required
state. The old credential is kept so the owner can disconnect it, but the
connection is not described as working.

### Disconnect

`POST /api/business/integrations/:provider/disconnect` asks Google to revoke
the stored token before deleting the encrypted credentials. A confirmed or
absent remote grant is deleted locally. If Google rejects the revocation, the
local credential is kept and the connection is marked `error`, so the owner can
retry. Every outcome writes an audit row and an integration event.

## Tool framework

Tools are the only execution boundary. The AI runtime itself has no tools.

| Tool | Risk | Approval | Connected system |
| --- | --- | --- | --- |
| `business.search` | read | never | tenant memory + document chunks |
| `business.profile` | read | never | tenant profile + counts |
| `webhook.send` | write | always | outbound webhook |
| `email.send` | write | always | Resend or Gmail |
| `calendar.check_availability` | read | never | Google Calendar |
| `calendar.create_event` | write | always | Google Calendar |
| `crm.upsert_contact` | write | always | HubSpot or Pipedrive |
| `whatsapp.send_template` | write | always | WhatsApp Cloud API |
| `n8n.trigger` | write | always | tenant-mapped n8n workflow |
| `http.request` | high | always | `custom_api` host only |
| `computer.observe` | high | never | local CUA bridge, read-only observation |
| `computer.act` | high | always | local CUA bridge, one allowlisted action |

Platform policy per agent lives in `AGENT_TOOL_DEFAULTS`
(`deploy/tenant/tools.js`). A tenant configuration can only narrow that list.
Read tools run immediately and are recorded. A write tool creates:

1. a `tool_executions` row in `pending_approval`,
2. a task in `needs_approval` with the tool, risk and input,
3. an activity event.

Approving the task executes the tool once and stores the real result; rejecting
it marks the execution `denied` and the task `failed`. A tool failure after
approval is recorded and the task is closed as `failed`, never as completed.

Every tool call is tenant-scoped and supports an idempotency key per agent.
Tenant-supplied outbound URLs (webhook, custom API, n8n) must be public HTTPS:
loopback, private, link-local and metadata hosts are rejected, and redirects are
disabled. DNS rebinding remains a residual risk.
Computer use has a separate platform policy: only the `developer` agent has
`computer.observe` and `computer.act` by default, and there is no generic path
that lets another agent request them. Both fail closed without
`CUA_BRIDGE_URL` and `CUA_BRIDGE_SECRET`. See [CUA-SETUP.md](./CUA-SETUP.md).

## n8n

n8n owns the automation graph. Avenoris owns the tenant mapping, the trigger,
the approval decision and the execution record.

### Connect

`POST /api/business/n8n/connection`

```json
{ "baseUrl": "https://n8n.example.com", "apiKey": "...", "webhookSecret": "optional" }
```

- The base URL must be HTTPS and must not contain credentials.
- If an API key is supplied, Avenoris calls
  `GET /api/v1/workflows?limit=1` and stores `connected` only if n8n accepts it.
- A webhook secret is generated when none is supplied. The create response
  returns it once as `webhookSecret` so it can be configured on the receiving
  workflow; later reads return only its presence, never the value.
- The API key and secret are encrypted with the server key.

`POST /api/business/n8n/connection/test` re-runs the check.

A key can also come from the deploy secrets (`N8N_BASE_URL`, `N8N_API_KEY`).
That key is bound to the single business in `N8N_SERVER_BUSINESS_ID` and to
`N8N_BASE_URL`; any other business or custom base URL must save its own key.
Set `N8N_SERVER_BUSINESS_ID` to the exact owner workspace UUID. The metrics key
URL shows the same UUID after `?workspace=`; that is a safe source. If the ID is
missing or names another business, the deploy key is not offered to any tenant,
and the owner's per-tenant key remains the only path. Do not guess the ID or
copy a test id. The key is never returned to the browser. `GET /api/business/n8n` shows it as a
pending `source: "server"` connection for that bound business, and one
`POST /connection/test` stores it encrypted and verifies it. `GET /api/business/n8n/reachability` performs a
keyless probe and reports the HTTP status, the time and the network cause. A
failed probe still stores the key, with status `error` and the reason in
`health.note`.

### Map a workflow

`POST /api/business/n8n/workflows`

```json
{
  "name": "Email automation",
  "templateKey": "email-automation",
  "webhookPath": "avenoris-email-automation",
  "mode": "webhook"
}
```

- `templateKey` must be one of the six prepared templates.
- `mode: "webhook"` needs a webhook path. `mode: "api"` is refused with
  `N8N_API_MODE_UNAVAILABLE`; webhook delivery is the only supported path.
- No n8n workflow id is hardcoded in application code.
- `GET /api/business/n8n/workflows/remote` lists the tenant's n8n workflows.

### Trigger

`POST /api/business/n8n/workflows/:id/run` creates an `n8n_executions` row and a
durable `background_jobs` row. The job posts the signed payload to:

```
${baseUrl}/webhook/${webhookPath}
```

or, in API mode, attempts `${baseUrl}/api/v1/workflows/${remoteId}/run`. A
non-2xx response closes the execution as `failed` with the HTTP status. A 2xx
response stores the returned execution id and closes it as `completed`.

The job retries up to three times with a growing delay. A lease older than two
minutes is requeued by the next pump, so a killed invocation cannot strand it.

### Inbound webhook

n8n calls:

```
POST ${APP_ORIGIN}/api/webhooks/n8n/:connectionId
```

Headers:

| Header | Value |
| --- | --- |
| `x-avenoris-timestamp` | Unix milliseconds |
| `x-avenoris-signature` | Raw HMAC-SHA256 hex of `${timestamp}.${rawBody}` (no `sha256=` prefix) |
| `x-avenoris-event` | Optional event label |
| `content-type` | `application/json` |

- The timestamp must be within five minutes.
- The signature is compared in constant time.
- The body is capped at 256 KiB and the route is rate-limited per IP.
- `(business_id, provider, event_id)` is unique, so a retry with the same
  `eventId` / `executionId` returns `duplicate: true` and changes nothing.
- A matching local execution is updated with the result.

There is no inbound WhatsApp or generic provider webhook yet; only the n8n
receiver is implemented.

### Diagnostics

`GET /api/business/n8n/diagnostics` returns the stored connection view, whether
the webhook signing secret is present, the six template mappings, recent
executions and counts of queued/failed trigger jobs. `live` is true only after a
successful n8n API health check; a saved webhook-only connection reports
`webhookReady`, not `live`.

### Connection updates

Saving a connection again with the base URL only keeps the stored API key and
keeps the existing webhook secret; a secret is generated once, on first
connection, and is not rotated by an unrelated edit. Supply a new value only
when you intend to replace it.

The generated signing secret is returned **once** in the create response (the
product shows it in the n8n panel) so it can be configured on the receiving
workflow. A connection without an API key is stored as `pending`, not `error`:
webhook mode does not need the n8n API. Two controls protect the public webhook
path:

1. **n8n Header Auth (mandatory).** Every template's Webhook node uses
   `authentication: "headerAuth"`. Create an n8n Header Auth credential named
   `x-avenoris-token` with the connection's webhook secret as its value, and
   select it on the Webhook node. n8n rejects an unauthenticated request before
   any workflow node runs.
2. **HMAC signature.** Avenoris also sends `x-avenoris-timestamp` and
   `x-avenoris-signature` = raw hex `HMAC-SHA256(secret, timestamp + "." +
   rawBody)`. A reverse proxy or a Crypto node can verify it in addition to the
   Header Auth credential. Avenoris verifies the same scheme on callbacks.

Triggers are **at-most-once**: because a 15-second timeout is ambiguous (n8n may
already have sent the email or created the event), Avenoris does not retry an
n8n trigger automatically. Retry a failed execution deliberately after checking
the n8n execution list. The execution id is sent in the body and the
`x-avenoris-execution` header for correlation.

### Remote n8n API management

Avenoris also uses the n8n public API v1 for remote management, separate from
the webhook trigger path. The connection key stays server-side and is stored
encrypted. Reads run immediately. These actions always wait for an owner
approval task:

- create, update or delete a workflow;
- activate or deactivate a workflow;
- run a workflow;
- retry or stop an execution.

Every request and result is audited. Deletion also compares the typed name with
the live n8n workflow name on the server. If n8n is unreachable, deletion
cannot start. A repeated idempotency key returns the stored operation instead of
creating a second task. A rejected operation never reaches n8n.

The operation input is stored for audit and is visible to workspace owners. Do
not put credentials in workflow node parameters; create an n8n credential and
reference it. The operation table is an audit log, not a secret vault.

Remote execution uses `POST /workflows/:id/run`. This endpoint needs a recent
n8n release and the matching API scope. If the connected version does not
expose it, the operation fails with an explicit error; Avenoris does not claim
that the workflow ran.

### Why webhook trigger mode has no API-run mode

n8n's public API run endpoint requires a recent n8n release, an API scope and a
destination node, and it does not accept a plain business payload the way a
webhook does. The webhook trigger path therefore supports webhook triggers only
and refuses `mode: "api"` with `N8N_API_MODE_UNAVAILABLE` instead of pretending
the workflow ran. Every template in `deploy/integrations/n8n/` starts with a
Webhook node. To run an existing workflow through the API, use the separate
approval-gated route above.

### Templates

Importable starting points live in `deploy/integrations/n8n/`:

| File | Webhook path | Purpose |
| --- | --- | --- |
| `email-automation.json` | `avenoris-email-automation` | Webhook → SMTP send |
| `calendar-appointment.json` | `avenoris-calendar-appointment` | Webhook → Google Calendar create |
| `whatsapp-followup.json` | `avenoris-whatsapp-followup` | Webhook → Meta Cloud API template |
| `crm-update.json` | `avenoris-crm-update` | Webhook → HubSpot contact upsert |
| `customer-support.json` | `avenoris-support-triage` | Webhook → refund routing branch (routes to a human queue; it does not create a ticket by itself) |
| `business-admin.json` | `avenoris-business-admin` | Webhook → bookkeeping API entry |

`bun run check:n8n` validates all six files: unique Avenoris webhook path,
`POST` + node response, mandatory Header Auth, an `executionId` normalisation
field, a JSON response that echoes the execution id, resolvable connections,
canvas positions and no embedded credentials or live secrets.

In n8n: **Workflows → Import from File**, create the `x-avenoris-token` Header
Auth credential, select it on the Webhook node, set the provider credential and
publish the workflow. These files were statically validated and were **not**
imported into a live n8n instance because none is connected. Avenoris verifies
the signed callback it receives. The template's provider action is not
simulated: if the provider credential is absent the n8n execution fails and no
success is claimed.

## Customer automation delivery

A customer automation is a stored proposal, a tenant-scoped workflow and a
secret inbound trigger, executed by the same Orchestrator and tool boundary:

- `POST /api/business/proposals` records the request. The workspace owner may
  optionally run the configured free AI agent for an analysis, but the proposal
  is structured and stored before an agency review.
- `/api/owner/proposals` is platform-owner only. Review, edit, approve, reject,
  implement and activate are separate decisions with separate audit rows.
- Implementation creates a **paused** workflow and **paused** trigger. A
  workflow is never live because its configuration was saved.
- The Agency Center can test the implementation. Test validation checks every
  step, the trigger and the connected integrations, stores a separate `tested`
  decision and keeps the workflow paused. Activation requires that decision and
  reruns the same checks; a disconnected integration blocks activation.
- `POST /api/public/automation-trigger/:id` requires
  `x-avenoris-trigger-key` and `Idempotency-Key`. The secret is stored as a
  SHA-256 hash only, the trigger must belong to the workflow server-side and a
  duplicate idempotency key is acknowledged without a second run.
- A trigger is accepted only when its tenant and workflow are active. A paused
  workflow also pauses its trigger, and a parked triggered approval cannot
  resume after pause or tenant deactivation.
- Availability is checked read-only before a booking request is accepted. The
  calendar write and email send remain separate approval tasks on the same
  Orchestrator run.
- Version activation, pause, rollback and secret rotation are audited. A
  rollback creates a new paused version; the owner must activate it explicitly.
  Activating a version retires the previous active version.
- Agent Center inspection returns safe workflow, trigger, version and run
  metadata. It never returns a trigger secret or integration credentials.

The first supported inbound channel is this native HTTPS webhook. It needs no
paid provider. Inbound email, SMS and WhatsApp provider webhooks are not built;
the n8n webhook path remains a separate, owner-configured option.

## Google Sheets data

Sheets read and write are separate connections with separate scopes:

| Connection | Scope | Capability |
| --- | --- | --- |
| `google_sheets_read` | `spreadsheets.readonly` | Read values |
| `google_sheets_write` | `spreadsheets` | Append values after approval |

Both use the same Google OAuth app as Gmail and Calendar. The owner must enable
the Google Sheets API and add the scope for the connection they choose. A read
connection never upgrades to write. The connection start asks for a test
spreadsheet id and range; the health check performs a real Sheets values read
against that spreadsheet. It does not use the OAuth userinfo endpoint.

After the read connection succeeds, an owner can call:

- `POST /api/business/integrations/google_sheets_read/read` with
  `spreadsheetId` and an optional `range`.

A write is two explicit steps:

1. `POST /api/business/integrations/google_sheets_write/request` with
   `spreadsheetId`, a range and `values` stores only a SHA-256 hash of the
   payload and returns `requestId`. It does not call Google.
2. `POST /api/business/integrations/google_sheets_write/approve` (or `execute`
   for an already approved request) with the same payload calls Google only if
   the hash matches and the request is approved, unexpired and unused.

All actions are owner-only and CSRF protected. They accept a spreadsheet id and
a range, never a URL. Values are limited to 100 rows and 26 columns; a cell above
1000 characters is refused, never truncated. A failed call returns `SHEETS_*`
or `GOOGLE_*`; it never returns an empty sheet as success. The OAuth token stays
on the server. The Integrations page shows separate read and write forms only
while each connection is healthy.

## OAuth failure and disconnect behavior

OAuth start, success, failure, refresh failure and reauthentication-required
events are audited with the user and workspace when available. Audit records
never store access tokens, refresh tokens, authorization codes, PKCE verifiers
or client secrets.

A failed Google revocation keeps the local credential with status
`revocation_pending`, and the owner can retry. If stored credentials cannot be
decrypted, the integration is kept and marked blocked with
`INTEGRATION_CREDENTIALS_BLOCKED`; it is not deleted. Removing a tenant Google
app is refused with `GOOGLE_APP_IN_USE` while any Google integration still has
stored credentials.

## n8n credentials: the safe setup

Do not give Avenoris an n8n key with `credential:create` when a manual step is
enough. The safe order is:

1. In n8n, create one Header Auth credential named `x-avenoris-token` with a
   long random value. Keep it in n8n; do not paste it into Avenoris.
2. Attach that credential to the Webhook node of each imported template.
3. Give Avenoris an API key with workflow scopes only. It creates, activates and
deletes workflows, and learns the webhook path from n8n's response.

A key with `credential:create` is only needed if Avenoris must create the
credential itself. The live key used during the simulation did not have that
scope (HTTP 403), and activating a workflow that needs a missing credential
fails honestly. Avenoris never shows a credential value in a response.

## What is not implemented

- Direct business creation from the owner dashboard. A business is created when
  the owner approves a workspace request and the customer accepts the invite.
- A scheduled token-refresh job (refresh happens lazily on use).
- Inbound email, SMS and WhatsApp provider webhooks. The native HTTPS automation trigger is available; n8n webhooks are separate.
- Conflict handling for CRM updates (create-or-match only).
- A visual n8n workflow editor. The remote API panel accepts a workflow name and
  JSON definition; it is not a canvas.
- A built-in automation action that reads or appends Google Sheets. The
  connection and the two data actions exist; no action template uses them yet.
