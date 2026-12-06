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
