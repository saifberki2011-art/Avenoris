# Connecting Claude Code later

No Claude Code subscription is available and nothing in this repository requires
one. This document records the exact steps and the architectural gap, so the
connection is a configuration task rather than a rewrite.

## Current state

- Claude Code is not used by the application, the tests or the build.
- No Anthropic key is stored in the repository or the Worker.
- No MCP server or skill is registered for Claude Code.
- The backend never shells out; a Cloudflare Worker cannot start a local CLI.

## Use Claude Code as a development tool (recommended first step)

1. Install and authenticate Claude Code on the development computer with the
   owner's own subscription:

   ```bash
   claude --version
   claude auth status
   ```

2. Run it from the repository root:

   ```bash
   cd <repository>
   claude
   ```

3. It reads `AGENTS.md` automatically. The project rules already state:
   - the backend, auth, tenancy and approvals are the source of truth;
   - use the project-local Unslop skill for design work;
   - do not deploy, publish, migrate production or expose secrets without
     explicit authorization;
   - do not invent agents, activity, usage or connections.

4. Give it a scoped task, for example:

   > Read docs/INTEGRATIONS.md and add a HubSpot deal-stage sync to the existing
   > tool framework. Keep the approval gate. Run `bun run check:platform`.

Claude Code is then a development agent. It is not an Avenoris runtime.

## Let Avenoris *call* Claude Code (needs a local bridge)

Claude Code runs on a computer, not inside a Worker. To make it an Avenoris agent
runtime, three pieces are needed:

1. **A local runner** on a machine the owner controls. It polls the API for
   approved jobs, starts `claude -p` with a bounded prompt in a sandboxed
   worktree, and posts the result back. It must never accept arbitrary shell
   commands from the browser.
2. **A job kind** (`claude_code.run`) in `background_jobs` with a lease, a
   timeout, an output cap and a retry policy. The existing job runner
   (`deploy/tenant/jobs.js`) is the extension point.
3. **An approval gate** before any file write, deploy or external message. The
   existing tool/approval model already provides the pattern.

What exists now:

- durable jobs, leases, retries and error records;
- an approval task with a stored execution record;
- a tool registry where a future `claude_code.run` adapter would live;
- documentation of the boundary.

What does not exist:

- the local runner itself;
- any code path that claims Claude Code executed a task;
- a sandbox or worktree manager.

Do not mark a Claude Code capability as working until the runner has executed a
real task and posted a real result.

## Credentials the owner will need

| Purpose | Variable | Where it belongs |
| --- | --- | --- |
| Claude Code developer use | the CLI's own login | the development computer only |
| Anthropic API (optional, if a runner calls the API directly) | `ANTHROPIC_API_KEY` | the runner's local environment, never the Worker |
| Avenoris runner authentication | a scoped API token (to be added) | runner secret store |

The Avenoris Worker must not receive an Anthropic key. The browser must never
receive one either.

## Safety rules for the later connection

- Run the runner under a dedicated OS account or container.
- Give it a repository worktree, not the production checkout.
- Deny `git push`, deployment and production migrations by default.
- Require a human approval task per run and keep the transcript.
- Cap runtime, output size and concurrent runs.
- Treat the repository and web content as untrusted input; the runner has its own
  prompt-injection risk.
