# CUA installation and verification

Installed on 6 December 2026 from the official `trycua/cua` release channel. No
CUA cloud account, paid plan or API key was used.

## Installed component

| Item | Value |
| --- | --- |
| Package | `cua-driver` (Rust, Windows x86_64) |
| Version | `0.73.1` |
| Release | `cua-driver-rs-v0.73.1` |
| Binary | `C:\Users\Acer\AppData\Local\Programs\Cua\cua-driver\bin\cua-driver.exe` |
| SHA-256 | `944c37c04f9d82628e5bf95f1a555e8ed0ae97c6448bee218f21427080d75aba` |
| Integrity | SHA-256 checked against `SHA256SUMS`; Authenticode signature verified |
| Autostart | **not registered** (no Scheduled Task; daemon stops at logoff) |
| Installer source | `https://cua.ai/driver/install.ps1` (inspected before running) |

The driver was installed with `-NoAutoStart -NoTest -NoConnect`, so it did not
create a persistent logon task. It runs on demand through its named-pipe daemon.

## Agent connection

No agent client is persistently connected right now. The driver itself is
installed and healthy; Claude Code is installed on the machine but deliberately
has no CUA MCP server, no CUA skill link and no login. The browser proof below
was executed earlier through the Freebuff agent's CUA session, not through
Claude Code.

```text
Freebuff agent: no persistent MCP registration; used for the earlier proof
Claude Code: installed, not authenticated, no cua-driver MCP server or skill link
Codex: not installed
Cursor: not installed
Factory Droid: not installed
```

The previous Claude Code MCP registration was removed with the official CLI,
and the CUA skill link was removed with `cua-driver skills uninstall`.
`claude mcp list` now reports no MCP servers, `cua-driver skills status` reports
Claude as not linked, and `claude auth status` reports `loggedIn:false`.
Do not run `cua-driver connect` on this machine unless you deliberately want to
re-register a desktop-capable agent; that command adds the CUA server to every
supported client it finds, including Claude Code.

Other agent clients can be configured explicitly with:

```shell
cua-driver mcp-config --client codex   # example; inspect --help first
```

When a client is explicitly configured, its model may run remotely while every
CUA action is executed by the local `cua-driver` on this computer. The model
itself does not run locally.

## Verification evidence

`cua-driver test --json`:

```json
{
  "ok": true,
  "steps": [
    { "id": "screen_read", "status": "pass", "message": "Cua Driver read your screen" },
    { "id": "pointer", "status": "pass", "message": "Cua Driver moved its own pointer" }
  ],
  "fixes": []
}
```

`cua-driver doctor` also confirmed:

- binary and release directory resolve correctly;
- session 1 has an attached interactive desktop;
- UI Automation (`CUIAutomation`) starts;
- 4 visible top-level windows are enumerable.

The official test covers screen reading and CUA's own pointer. Typing in a
document is only self-tested by CUA on macOS.

## What was and was not exercised

- **Exercised end-to-end:** install, signature/checksum verification, daemon
  health, Windows session detection, UI Automation, screen read, pointer, and
  browser observation + typing + clicking through the Freebuff agent.
- **Browser proof:** the agent launched CUA's isolated Chromium against a local
  fixture at `http://127.0.0.1:8793/`, bound the target, typed
  `Avenoris Operator`, clicked **Greet**, and re-read the page snapshot to
  confirm `Hello, Avenoris Operator.` The driver reported
  `foregrounded_window: false`, so the user's desktop focus was not stolen. The
  session was closed with `end_session`; the user's own browser profile was
  never attached or modified.
- **Not exercised:** a native-app click/type flow. A background Notepad launch
  was refused by the driver with `background_unavailable`; the only alternative
  was a foreground window swap, which would steal the user's focus. That was not
  done. The CUA browser proof is the operational evidence for screen reading,
  mouse movement, clicking and agent observation.

To run a native app test deliberately (this will briefly interact with the
desktop):

```shell
cua-driver test
```

## Operations

To drive a native app rather than just the built-in test, first connect a
specific agent client with `cua-driver mcp-config`; no client is connected by
default. Do not ask an unconfigured agent to use CUA.

```shell
BIN="$LOCALAPPDATA/Programs/Cua/cua-driver/bin/cua-driver.exe"
"$BIN" status                  # daemon state
"$BIN" stop                    # stop the current daemon
"$BIN" autostart status        # should say: not-registered
"$BIN" telemetry disable       # opt out of pseudonymous install/usage telemetry
"$BIN" update                  # check for a newer signed release
```

The installer enables pseudonymous telemetry by default (installation id and
bounded usage metadata; no prompts, tool arguments, screen contents or paths).
Disable it with `cua-driver telemetry disable`.

## Current status of the Avenoris integration (6 December 2026)

Checked on this machine during the platform completion task:

```text
cua-driver 0.73.1          installed
cua-driver status          daemon is not running (starts on demand)
cua-driver autostart       not-registered
```

The driver is healthy but idle. There is **no Avenoris agent client**, no MCP
registration for Avenoris and no tool in the Avenoris tool catalog that can
reach this driver. A Cloudflare Worker also cannot start a process on this
computer, so CUA cannot be a Worker-hosted tool. Do not describe computer use
as an Avenoris capability until the bridge below exists and has been tested.

## Proposed architecture for future computer use

The only design that fits both sides is a **local bridge** outside Cloudflare:

```text
Avenoris Worker (tenant session, tool permission, approval)
        |  outbound HTTPS, signed request, short-lived token
        v
local bridge on the operator's computer (127.0.0.1 only)
        |  cua-driver session (spawned per task, explicit target window)
        v
browser or native application
        |  structured result (text, screenshot digest, step log)
        v
Avenoris Worker stores tool_execution result + audit row
```

## Implemented Avenoris side

`deploy/tenant/cua.js` now implements the Worker side of that bridge:

1. `computer.observe` (read, still high risk) and `computer.act` (write, always
   approval) are registry tools. Only the `developer` agent has them by default;
   a tenant can remove them, never grant them to another agent.
2. Every call is tenant-scoped and passes the agent policy check before the
   bridge is contacted. `computer.act` creates an approval task; the bridge is
   not called until that task is approved.
3. The bridge URL must be HTTPS and comes only from Worker configuration. Every
   request carries `x-avenoris-bridge-secret`; no user cookie or session token
   is ever sent to the bridge.
4. Results are recursively sanitized before storage: password, cookie, token,
   secret, authorization and API-key fields are removed, and screenshot/image
   values are reduced to a digest.
5. `computer_use_sessions` records requested/running/completed/failed/timed_out
   sessions, their start time and a bounded action log. A missing bridge fails
   closed with `CUA_BRIDGE_NOT_CONFIGURED`: the request is recorded as a failed
   session with the configuration error, never as a simulated success.
6. The bridge is never auto-started by Avenoris. `CUA_BRIDGE_URL` and
   `CUA_BRIDGE_SECRET` (≥16 chars) are required; an outage returns a timeout or
   unreachable error and the session closes as `timed_out` or `failed`. Cleanup
   never rewrites a failed or timed-out session as completed.

## Bridge protocol

All requests are `POST` JSON with `x-avenoris-bridge-secret`.

| Path | Body | Response |
| --- | --- | --- |
| `/v1/sessions` | `{ requestId, tenant, agent, target, mode, input }` | `{ sessionRef }` |
| `/v1/actions` | `{ sessionRef, tenant, agent, input }` | bounded JSON observation |
| `/v1/sessions/end` | `{ sessionRef, tenant }` | `{ ok: true }` |

The bridge must listen on loopback only, verify the secret with a constant-time
comparison, map `sessionRef` to one process/profile, and reject a tenant or
agent mismatch. It must not attach to a signed-in personal browser profile
unless the operator explicitly selected that profile.

A deployed Cloudflare Worker cannot dial `127.0.0.1` on the operator's computer.
Production use therefore needs a deliberate HTTPS tunnel or a self-hosted
connector from the Worker to the loopback bridge, protected by the same bridge
secret and an allowlist. Until that connector exists, `CUA_BRIDGE_URL` is unset
and both computer tools fail closed with a recorded failed session. Do not
expose the bridge publicly without that authenticating connector.

A local bridge implementation is **not** included, because it grants real
control of this computer and needs a separate reviewed process. The Freebuff
agent did not run one. Therefore CUA is **IMPLEMENTED BUT AWAITING EXTERNAL
CONNECTION**, not operational: no Avenoris agent has yet controlled an
authorized test environment through this bridge.

## Security notes

- CUA can control native apps and browsers on this computer. No MCP client is
  registered after the Claude registration and skill link were removed. A client
  must be deliberately configured before it can use the driver; the backend
  does not depend on CUA and no CUA action runs in the background.
- The verified browser run used a driver-owned isolated Chromium profile. Do not
  attach CUA to a signed-in personal browser profile without the user's explicit
  instruction.
- The official installer is sudo-free, verifies Authenticode, and does not
  register a service. Do not enable autostart unless unattended access is
  explicitly wanted.
- No CUA credentials, tokens or screen captures are stored in this repository.
