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

`cua-driver connect` detected the installed agents:

```text
Claude Code: connected
Codex: not installed
Cursor: not installed
Factory Droid: not installed
```

Claude Code 2.1.318 is installed via WinGet. Its MCP health check reports:

```text
cua-driver: C:/Users/Acer/AppData/Local/Programs/Cua/cua-driver/bin/cua-driver.exe mcp - ✔ Connected
```

The MCP transport is connected to Claude Code. The agent itself was **not
authenticated** in this environment: `claude -p` answers “Not logged in · Please
run /login”. Logging in requires the user's Anthropic account and was not
performed, so no autonomous CUA-driven agent session was executed. Other agents
can be added with:

```shell
cua-driver mcp-config --client <claude|codex|cursor|...>
```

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

- **Exercised:** install, signature/checksum verification, daemon health, Windows
  session detection, UI Automation, screen read, pointer, MCP transport health.
- **Not exercised:** an authenticated agent session (Claude Code is not logged in),
  and a full click/type automation of a native app. A background
  Notepad launch was refused by the driver with `background_unavailable`; the
  only alternative was a foreground window swap, which would steal the user's
  focus. That was not done. The driver was left with the desktop untouched.
- Browser automation through CUA was not exercised because this machine already
  has the Freebuff preview browser, and CUA would attach to the user's browser.

To run a real app test deliberately (this will briefly interact with the
desktop):

```shell
cua-driver test
# or ask Claude Code: "Use Cua Driver to open Calculator and work out 17 times 23."
```

## Operations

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

- CUA can control native apps and browsers on this computer. Its MCP server is
  connected to Claude Code, so an agent session can act with the user's desktop
  permissions.
- The official installer is sudo-free, verifies Authenticode, and does not
  register a service. Do not enable autostart unless unattended access is
  explicitly wanted.
- No CUA credentials, tokens or screen captures are stored in this repository.
