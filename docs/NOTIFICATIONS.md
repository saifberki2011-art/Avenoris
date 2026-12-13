# Notification repair and phone branding

Date: 13 December 2026

Status: **locally verified; not live-push tested**

The notification flow was broken in the backend, not only in the phone layout. A
customer could not read the inbox at all, events had no recipient, read state was
shared by a whole business, and no proposal, validation, activation, completion,
disconnect or security event created a notification. This mission repairs that
flow and proves the repair against the real Worker and an isolated D1 database.

No deploy, merge, push or production migration was performed. No paid provider
was added. Groq Free, the AI budget limits and the provider exclusions are
unchanged.

## 1. Starting point and workspace

- Start commit: `df8009a4c79df1ec09a378c763e6a765f2f6d7ed`
- Branch: `mission/mobile-notifications`
- Worktree: `notification-worktree`
- Final commit: printed by `git log -1 --format=%H` after the documentation
  commit. The working tree is clean at that commit.

The existing `mission/customer-ready` worktree and every other branch and tag
were left untouched.

## 2. Root causes found

1. **Every notification route was behind `requireOwner`.** A customer received
   `403` from `GET /api/business/notifications`, so the inbox never loaded.
2. **Events had no audience or recipient.** The table was business-wide, and a
   read marker was also business-wide. An owner and a customer who shared a
   business could clear each other's badge.
3. **Only a few event sources existed.** Lead research, legacy automation
   failures, agent failures and jobs created events. A new customer request,
   proposal, validation, activation, pause, approval, completion, disconnect and
   password change did not.
4. **The client had no live surface.** There was no desktop bell, no polling, no
   query handling for a push tap, and opening an event did not mark it read.
5. **Customer notification settings were owner-gated** and read from the old
   automation settings blob instead of the notification API.
6. **The maskable icon was a rounded transparent tile.** Android's mask showed
   dark corners, and the 192 px maskable asset did not exist.
7. **Proposal notification hooks were called without `env`.** The synchronous
   `new PlatformStore(env.DB)` threw before the promise could be caught, which
   made proposal submission fail.

## 3. What changed

### Data and audience

Migration `0030_notification_delivery.sql` adds:

- `notification_events.audience` (`platform`, `customer`, `business`), with
  `platform` as the safe default for legacy rows;
- `notification_events.user_id` for a person-scoped event;
- `notification_reads` with one row per event and user;
- indexes for audience and user queries;
- a one-time backfill of the legacy `read_at` into per-user read rows.

Read state is never written back to the legacy `read_at`. `notificationView`
uses only the current user's `notification_reads` row, so one member cannot mark
another member's event read.

Platform-owner events are stored in the platform owner's own desk business,
resolved from `users.platform_role = 'platform_owner'` and an owned active
membership. They never enter a customer tenant. A customer request, proposal
review or workflow validation result therefore cannot appear in a customer
inbox.

### Notification routes

`GET /api/business/notifications` and the read, read-all, subscribe,
unsubscribe, preferences and test routes now use the authenticated membership,
not `requireOwner`. Automation create/update/run routes stay owner-only.
Mutations require CSRF. The business comes from the session, never from the
body. Test pushes target only the current user's devices.

### Event coverage

The real application paths now create events:

| Event | Audience | Source |
| --- | --- | --- |
| New customer request | platform | `POST /api/public/workspace-requests` |
| Proposal needs review | platform | customer proposal submission |
| Workflow validated | platform | proposal test/validation |
| Workflow activated | customer + platform | proposal activation |
| Workflow paused | customer + platform | proposal pause |
| Approval needed | customer + platform | Orchestrator/workflow run enters `needs_approval` |
| Automation completed | customer | workflow run completes |
| Automation failed | customer + platform | workflow run fails or automation run fails |
| Integration disconnected | customer + platform | real disconnect route |
| Security event | the affected user | password change |
| Lead found, agent blocked, repeated failure, task complete | existing categories | unchanged sources, generic previews |

A workflow run that changes state is mirrored once by
`syncWorkflowRunFromOrchestration`. A repeated state change is suppressed by its
dedupe key. A completion notification is not sent to the platform owner; a
failure or approval request is, because it needs attention.

Previews are generic. They never contain a customer name, email address, input,
output, error detail, credential or provider secret. The full detail stays in
the authenticated app.

### Client

- A top-bar bell with a live unread badge.
- A Notifications route for every member, with category, status, delivery
  counts, error reason and Open/Mark read controls.
- A Phone notifications panel on every member's settings page: explicit
  **Enable phone notifications** click, test push, device list, remove device,
  category switches and recent attempts.
- Polling every 30 seconds, a refresh when the tab becomes visible, and no full
  page refresh.
- `?notification=<id>` handling after sign-in. The app marks the event read only
  after it has verified the session, then removes the query from the address.
- Honest labels: `sent` means the push service accepted the request,
  `confirmed` means the device posted a receipt, `pending` is shown as Queued.
- Graceful fallback when push is unsupported, blocked or has no endpoint. The
  inbox remains usable.

### Service worker and install assets

- `sw.js` v26 adds the event id to the click URL and keeps the API cache-only
  exclusion. It posts a delivery receipt only after `showNotification`.
- The manifest declares 192 and 512 `any` icons and 192 and 512 `maskable`
  icons, plus Notifications and Workflows shortcuts. The maskable icons are
  full-bleed; the glyph stays inside the safe area.
- The Apple touch icon is a full-bleed 180×180 PNG. The 32×32 favicon is
  full-bleed. The SVG favicon and mask icon keep the same mark.
- The icons are generated from the existing Avenoris "A" mark. No new identity
  or dashboard screenshot was used.

## 4. Push configuration

Web Push needs HTTPS and a VAPID pair. The code supports both:

- **Deployment pair:** set both `PUSH_VAPID_PUBLIC_KEY` and
  `PUSH_VAPID_PRIVATE_KEY` as deployment secrets. The public value is a 65-byte
  uncompressed P-256 point, base64url. The private value is a 32-byte P-256
  scalar, base64url. `PUSH_VAPID_SUBJECT` is a `mailto:` or `https:` contact.
- **Fallback:** when both values are absent, the Worker generates one pair per
  workspace and seals the private half with `INTEGRATION_ENCRYPTION_KEY`.
- A partial or malformed pair fails closed instead of signing with a key the
  browser did not subscribe to.

Generate a pair locally with:

```bash
bunx web-push generate-vapid-keys
```

Keep the private value out of chat, source control and the client. Changing the
pair makes existing browser subscriptions stale; each member must enable the
device again.

**Still missing for live push:** a production HTTPS deployment, a production
VAPID pair in its secret store, and an authorized phone with permission granted
from the installed home-screen app. None of those were available in this
workspace. No live push is claimed.

## 5. Verification

Commands run in `notification-worktree`:

```bash
bun run check
bun deploy/check-pwa-city.mjs
bun deploy/check-automations.mjs
bun deploy/simulate-noordside-acceptance.mjs
```

Results:

- `bun run check`: exit 0; 2,163 assertions across backend, schema, AI, budget,
  agents, automations, leads, PWA, tenant, onboarding, workflow, Orchestrator,
  platform, n8n, acceptance, build and dashboard suites.
- PWA and 3D checks: 91 passed, 0 failed.
- Automation and push checks: 203 passed, 0 failed. This suite decrypts a real
  `aes128gcm` body with the device key, checks the VAPID header and deep link,
  marks a `410` endpoint expired, and suppresses a disabled category while still
  storing the event.
- Noordside acceptance simulation: 225 passed, 0 failed. It runs the real
  Worker against a real local D1 and mocked external providers. The notification
  section proves:
  - real customer request, proposal, validation, activation, pause, approval,
    completion, failure, disconnect and password events create rows;
  - the customer reads the inbox without owner access;
  - platform events are absent from the customer inbox and customer events are
    absent from the platform inbox;
  - a second tenant cannot read or mark the first tenant's event;
  - a repeated event is stored once;
  - each distinct pending approval creates its own notification, while a
    repeated sync of the same approval is suppressed;
  - a direct workflow pause creates its own customer and platform event;
  - two members of one business see the same event and one member's read does
    not clear the other member's state;
  - a password change creates a person-scoped security event, and another
    member of the same business cannot see it;
  - one member's read action does not clear another member's badge;
  - opening an event marks it read, a repeated read is idempotent, and the read
    survives a second fetch;
  - customer preference lists hide platform-only categories;
  - an HTTP endpoint and a loopback endpoint are refused;
  - malformed browser push keys are rejected as a client error, not a server
    crash.

Browser evidence came from the same seeded in-memory setup in Chromium:

- Desktop 1440×900: customer mission control with bell, notification inbox and
  push panel.
- Desktop 1440×900: platform owner's private inbox with owner-only events.
- Phone 390×844: no horizontal overflow (`scrollWidth` 375 at a 390 viewport),
  the mobile tab bar, readable event cards and wrapped preference text.
- UI action: opening an unread owner event marked it read, the bell went from
  10 to 9, and the state stayed at 9 after a reload and after sign-out and
  sign-in.
- Push-tap path: opening `?notification=<id>#platform` removed the query, opened
  the Agency Center and reduced the owner badge from 9 to 8.
- The four screenshots were captured on 2026-12-13 from this worktree after the
  code freeze. The capture browser has site notifications denied, so the phone
  settings screenshot shows the blocked-permission fallback. That is a browser
  setting, not an Avenoris configuration.

Screenshots are in `docs/screenshots/`:

- `notifications-desktop.png`
- `notifications-owner-desktop.png`
- `notifications-mobile-390.png`
- `notification-settings-mobile-390.png`

## 6. Security and tenant isolation

- Session business and user are the only source of tenant and recipient.
- Every read and write is checked against `business_id`, audience and optional
  `user_id` before the row is touched.
- A cross-tenant read and a platform-only read by a customer both return `404`.
- Subscription rows are per business and user. A user cannot list or remove
  another user's device.
- Subscription endpoints must be public HTTPS, at most 2,048 characters, with a
  valid 65-byte `p256dh` and 16-byte `auth`. Private, loopback and link-local
  hosts are refused.
- Push endpoints, `p256dh` and `auth` are never returned to another member.
  VAPID private material is sealed and never included in the client payload.
- Notification previews are generic. Tests assert that owner previews contain no
  customer name or email.
- A failed notification never changes the workflow or automation result.
- Existing auth, CSRF, workflow, Orchestrator, budget and provider-separation
  suites still pass.

## 7. Limitations

- **No physical phone received a push in this environment.** The push suite uses
  a mocked push service. It proves the encrypted request, VAPID signing,
  subscription lifecycle and stored state, not an operating-system display.
- No production deployment or real VAPID pair exists in this workspace.
- iOS needs 16.4 or newer and an installed home-screen app. A normal Safari tab
  does not receive Web Push. iOS uses `background_color` and the in-app boot mark
  while the installed app starts; no device-specific startup image was added.
- Receipts depend on the service worker being able to reach
  `/api/notifications/receipt`; a missed receipt leaves the event at `sent`, not
  `confirmed`, which is intentional.
- The receipt route is intentionally unauthenticated and accepts only an exact
  endpoint and event pair in one business. It does not reveal whether a mismatch
  was the event, device or business.
- Polling is 30 seconds. This is not a WebSocket or server-sent event stream.
- The platform owner's inbox contains owner-only events from all tenants. It
  never contains the customer-only copies; the customer's own inbox does.
- The customer workspace is still the customer's own operational surface. The
  private Agency Center remains platform-owner only; the customer route returns
  `403`.

## 8. Changed files

```text
.env.example
deploy/check-automations.mjs
deploy/check-pwa-city.mjs
deploy/db/migrations/0030_notification_delivery.sql
deploy/dev-server.mjs
deploy/make-pwa-icons.mjs
deploy/os/app.css
deploy/os/app.js
deploy/os/icons/apple-touch-icon.png
deploy/os/icons/favicon-32.png
deploy/os/icons/icon-192.png
deploy/os/icons/icon-512.png
deploy/os/icons/icon-maskable-192.png
deploy/os/icons/icon-maskable-512.png
deploy/os/index.html
deploy/os/manifest.webmanifest
deploy/os/sw.js
deploy/simulate-noordside-acceptance.mjs
deploy/tenant/agent-center-routes.js
deploy/tenant/automation-routes.js
deploy/tenant/automations.js
deploy/tenant/customer-foundation.js
deploy/tenant/integrations.js
deploy/tenant/jobs.js
deploy/tenant/leads.js
deploy/tenant/migrations.generated.js
deploy/tenant/n8n-sync.js
deploy/tenant/platform-routes.js
deploy/tenant/proposal-routes.js
deploy/tenant/push.js
deploy/tenant/routes.js
deploy/tenant/workflow-runner.js
docs/AUTOMATIONS.md
docs/AVENORIS-BACKEND-API.md
docs/NOTIFICATIONS.md
docs/OPERATIONS.md
docs/screenshots/notification-settings-mobile-390.png
docs/screenshots/notifications-desktop.png
docs/screenshots/notifications-mobile-390.png
docs/screenshots/notifications-owner-desktop.png
```

`deploy/tenant/migrations.generated.js` now carries 29 migrations, including
`0030_notification_delivery`.
