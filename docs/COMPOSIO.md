# Composio app integrations

**Status:** implemented in the repository, checked against a mocked Composio API.
**Live status:** not connected. No Composio account or API key is available in
this workspace, so no real OAuth screen, connection or tool call was run.
**Deployment:** not deployed.

## 1. What this layer is

Composio is the external application layer for customer-authorized apps. It is
not the identity system and not the AI system.

```
Customer browser        Owner / business dashboard        n8n
      |                          |                        |
   private link           Avenoris session          per-tenant token
      |                          |                        |
      +--------------------------+------------------------+
                                 |
                         Avenoris Worker
                    tenant lookup + permission
                    allowlist + local usage guard
                    idempotency + redacted record
                                 |
                         Composio v3.1 API
                    hosted OAuth + connected account
                                 |
                    Gmail, Calendar, Sheets, Outlook,
                    Microsoft Calendar, Slack, Notion, HubSpot
```

Avenoris keeps tenant identity, authorization, status, usage and audit records.
Composio keeps the provider OAuth tokens. Avenoris stores only the Composio
connected-account id, the app slug, status and test metadata. No provider access
token or refresh token is written to D1.

The seven existing agents stay on Groq Free. Their model execution never goes
through Composio. They can opt into the same tenant-scoped read tools through
the existing Avenoris tool boundary, and n8n can call only the read actions
below through a tenant service token.

## 2. Supported apps

| App | Toolkit slug | Test read | Scopes requested |
| --- | --- | --- | --- |
| Gmail | `gmail` | `GMAIL_GET_PROFILE` | `gmail.readonly`, `userinfo.email` |
| Google Calendar | `googlecalendar` | `GOOGLECALENDAR_LIST_CALENDARS` | `calendar.readonly`, `userinfo.email` |
| Google Sheets | `googlesheets` | `GOOGLESHEETS_GET_SPREADSHEET_INFO` | `spreadsheets.readonly`, `drive.metadata.readonly`, `userinfo.email` |
| Outlook | `outlook` | `OUTLOOK_GET_PROFILE` | `User.Read`, `Mail.Read` |
| Microsoft Calendar | `microsoft_365` | `MICROSOFT_365_LIST_CALENDARS` | `User.Read`, `Calendars.Read` |
| Slack | `slack` | `SLACK_TEST_AUTH` | no scope override; managed auth |
| Notion | `notion` | `NOTION_LIST_USERS` | no scope override; managed auth |
| HubSpot | `hubspot` | `HUBSPOT_WHO_AM_I` | no scope override; managed auth |

Only the named read tools and the extra read tools in `COMPOSIO_APPS` are
allowed. A request for any other tool is refused before a Composio call.

The agent tool boundary adds one read tool per app: `GMAIL_FETCH_EMAILS`,
`GOOGLECALENDAR_EVENTS_LIST`, `GOOGLESHEETS_GET_SHEET_NAMES`,
`OUTLOOK_LIST_MESSAGES`, `MICROSOFT_365_LIST_EVENTS`, `SLACK_LIST_ALL_CHANNELS`,
`NOTION_SEARCH_NOTION_PAGE` and `HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA`. Each is a
fixed tool, not an arbitrary Composio proxy. The agent uses the existing
`TOOL_CATALOG`, permission ceiling and `tool_executions` audit, then calls the
Composio execution boundary with `actor_type = agent`.

Google is optional. A customer can finish onboarding without Google. Google
managed apps can require verification, admin consent or an approved OAuth app
for public accounts. Avenoris reports the provider result; it does not bypass
age, OAuth, consent or verification rules. Google test-mode refresh tokens can
expire after 7 days. Microsoft tenants can also require administrator consent.

## 3. Tenant and credential model

- Every `composio_connections` row carries the real `business_id`, not a second
  customer identity.
- The Composio `user_id` is `avenoris_<business uuid>`. The callback checks that
  the returned connected-account id equals the pending row for that tenant.
- Customer links are 32-byte random tokens. Only a SHA-256 hash and a 6-character
  hint are stored. The raw token is placed in the URL fragment
  `/apps/#token`, then kept in `sessionStorage`; it is sent only in the
  `x-avenoris-apps` header.
- New links revoke older active links. A revoked or expired link returns 401 or
  410. A link exposes only its own tenant.
- n8n service tokens are random, shown once and stored only as hashes. The
  header is `x-avenoris-composio-token`, and the path carries the tenant id.
  The token must match that exact tenant.
- The Composio project key is a Worker secret named `COMPOSIO_API_KEY`. It is
  read server-side only. It must never be placed in a browser, a response, a log
  or Git.

## 4. Connection flow

1. The owner opens **Settings → App connections** and selects a customer.
2. **Create private link** returns `/apps/#<token>` once. Send it to that
   customer through a private channel.
3. The customer opens the link and chooses an app. The browser calls
   `POST /api/public/composio/connections/<toolkit>/connect`.
4. Avenoris finds or creates one managed auth config with read scopes, then calls
   Composio `POST /connected_accounts/link` with the tenant user id and a
   single-use callback URL.
5. The customer completes sign-in on Composio's hosted page.
6. The callback is checked against the hashed state and the tenant's pending
   account id. Avenoris reads the account status and runs the harmless test
   read. A connection becomes `verified` only when that read succeeds.
7. **Disconnect** removes the account at Composio first, then clears the local
   account id. **Reconnect** starts a new sign-in. A pending, failed or expired
   old account is removed before a new one starts.

Connection states: `pending`, `active` (authorized but not yet read-tested),
`verified`, `failed`, `expired`, `revoked`, `disconnected`.

Google Sheets needs a spreadsheet id before it can be verified. It stays `active`
with a clear message until the owner or customer supplies one.

## 5. API surface

All paths are same-origin. Owner and business mutations need the session CSRF
header.

| Area | Endpoint | Purpose |
| --- | --- | --- |
| Owner | `GET /api/owner/composio` | customers, health, catalog, usage, failures |
| Owner | `POST /api/owner/composio/usage` | refresh reported Composio usage |
| Owner | `POST /api/owner/composio/businesses/:id/link` | create a private customer link |
| Owner | `DELETE /api/owner/composio/businesses/:id/link` | revoke the customer link |
| Owner | `PUT /api/owner/composio/businesses/:id/limits` | set per-customer monthly caps |
| Owner | `POST /api/owner/composio/businesses/:id/service-token` | issue one n8n token, shown once |
| Owner | `DELETE /api/owner/composio/businesses/:id/service-token` | revoke the n8n token |
| Owner | `POST /api/owner/composio/businesses/:id/connections/:app/check` | read status, optionally run the test read |
| Owner | `POST /api/owner/composio/businesses/:id/connections/:app/disconnect` | remove the account |
| Business | `GET /api/business/integrations/composio` | this business's apps, health, usage |
| Business | `POST/DELETE /api/business/integrations/composio/service-token` | issue or revoke the n8n token |
| Business | `POST /api/business/integrations/composio/connections/:app/check` | check or test an app |
| Business | `POST /api/business/integrations/composio/connections/:app/disconnect` | disconnect an app |
| Public | `GET /api/public/composio` | one customer's private page data |
| Public | `POST /api/public/composio/connections/:app/connect` | start hosted sign-in |
| Public | `POST /api/public/composio/connections/:app/check` | re-check or test |
| Public | `POST /api/public/composio/connections/:app/disconnect` | disconnect |
| Public | `GET /api/public/composio/callback` | Composio OAuth return |
| Public | `POST /api/public/composio/execute/:businessId` | n8n read with the tenant service token |

`idempotencyKey` is 8–128 characters of `A-Z a-z 0-9 _ - :`. The key is unique
per tenant. A repeat returns the stored result with `duplicate: true` and makes
no second Composio call. Composio has no documented idempotency key of its own,
so Avenoris enforces this in D1.

## 6. n8n use

Create a service token in the owner or business **App connections** page. Store
it in n8n as an HTTP header credential. Do not put it in a workflow body or a
node parameter that is visible to a customer.

```bash
curl -sS -X POST "$APP_ORIGIN/api/public/composio/execute/$BUSINESS_ID" \
  -H "content-type: application/json" \
  -H "x-avenoris-composio-token: $TOKEN" \
  -d '{
    "toolSlug": "GMAIL_GET_PROFILE",
    "arguments": {},
    "idempotencyKey": "invoice-reminder-2026-12-12-0001"
  }'
```

A token for business A against the path of business B returns 401. A write tool
returns 403 before Composio is called. The response has the execution status and
redacted result. n8n needs no Composio key and no Composio dashboard access.

## 7. Usage and cost protection

- `COMPOSIO_PROJECT_MONTHLY_TOOL_LIMIT` defaults to 5,000. The owner dashboard
  can set a lower per-customer monthly tool and failure cap. The default is 500
  tool calls and 50 failures per customer per month. A reached cap returns 429
  `COMPOSIO_TENANT_LIMIT_REACHED` before a provider call.
- Local counts in `composio_usage` are the guard. Composio project usage is
  fetched from the official `/project/usage/summary` and
  `/project/usage/tool_calls` endpoints and shown as reported data. It is not the
  guard, so a delayed Composio report cannot let a tenant overspend.
- The dashboard shows monthly calls, reported project usage, usage by customer,
  usage by toolkit, failures, recent failed calls, plan limits and the local
  guard. It does not start an upgrade or a payment.
- The Composio API does not report the project plan name. `COMPOSIO_PLAN` is a
  configured label and defaults to `free`.
- Official Free limits checked on 12 December 2026: 10,000 tool calls per month
  in one shared pool, up to 3 team members, up to 10 connected accounts per app
  and $2 of one-time credits. The current page lists no separate managed-app
  call pool and no trigger-event allowance. Verify these in the Composio
  dashboard for the actual project; they are not taken from the API.
- Trigger events are not enabled in Avenoris. The dashboard shows a local count
  of zero and does not claim trigger usage from Composio.
- Five customers at the default 500 calls each use 2,500 calls per month, below
  the 10,000 Free call limit and half of the 5,000 project guard. Connections,
  OAuth sign-ins and harmless test reads also count at Composio. The exact
  Composio counting rules must be checked in the live project before a paid plan
  is considered.

## 8. Setup

1. Create a Composio project on the Free plan.
2. Create an API key for that project. Do not paste it into chat, a file that is
   committed, or a browser setting.
3. Put it in the Worker secret store as `COMPOSIO_API_KEY`. In Cloudflare this is
   **Workers → the Avenoris Worker → Settings → Variables and Secrets → Add →
   Secret**. The repository does not contain this value and will not deploy it.
4. Optional settings: `COMPOSIO_BASE_URL` (default
   `https://backend.composio.dev/api/v3.1`), `COMPOSIO_PROJECT_MONTHLY_TOOL_LIMIT`
   (default `5000`) and `COMPOSIO_PLAN` (default `free`).
5. Run the read-only live probe below. It creates no account and runs no tool.
6. Open **App connections** as the platform owner. A customer row should show
   Composio configured. If it does not, the Worker secret is missing.
7. Create a link for one synthetic test customer, connect one test account and
   run the harmless read. Do not use a real customer mailbox for the first test.
8. For Google, check the Google Cloud OAuth consent screen and the Composio
   managed-app status. The owner may need to complete Google verification or
   approve test users. Avenoris cannot do that for you.

Read-only live probe:

```bash
COMPOSIO_API_KEY=... bun deploy/check-composio-live.mjs
```

Without a key it prints `skipped` and exits 0. With a key it calls only
`GET /auth_configs`, `GET /connected_accounts` and the project usage summary. It
prints counts and HTTP statuses, never the key.

## 9. Tests and evidence

`bun run check:composio` has 110 checks and uses a real Worker, real local D1,
real sessions, real tenant lookups and the real routes. The Composio HTTP
boundary is mocked. It proves auth, two isolated customers, link creation and
revocation, Gmail and Sheets connection, callback state and account binding,
callback replay, expiry and revocation, disconnect and reconnect, blocked
reconnect cleanup, cross-tenant denial, the seven-agent Gmail tool, an n8n read,
idempotency, a write denial, a single 429 retry, persistent 429, a 500 failure,
usage sync, per-customer limits, service-token rotation and revocation,
redaction of raw provider tokens and cascade deletion. It does **not** prove that a real
Composio account, a real OAuth app, a real provider consent screen or a real
Gmail/Slack/Notion/HubSpot read works. Only the live probe and one real test
connection can prove that.

## 10. Known restrictions

- No Composio account or API key is available here. No real connection exists.
- No write action, approval flow, trigger or webhook from Composio is enabled.
  Agents can read through the fixed tools above; they cannot send, create,
  update or delete through Composio.
- One account per app per tenant. A reconnect replaces the previous account.
- The layer uses Composio-managed auth configs. A customer-specific OAuth app
  (own Google Cloud project, own Azure app) is not implemented.
- Google and Microsoft can require verification, admin consent or test-user
  approval. Avenoris reports the provider refusal and does not bypass it.
- Composio project plan and trigger counts are not exposed by the API, so those
  dashboard values are configured or local, not live assertions.
- No real n8n workflow was run against this layer. The n8n HTTP contract and
  token isolation are tested with mocks.
- Not deployed and no production D1 migration was applied. The migration is
  `deploy/db/migrations/0024_composio.sql` and is applied on the next Worker
  boot by the existing migration runner.
