# Avenoris project instructions

Avenoris is an AI automation company and a complete AI Operating System for
businesses. The backend, authenticated API, tenant isolation, approvals and D1
schema are the source of truth.

## Permanent product memory — read first

Read `docs/PROJECT-MEMORY.md` at the start of every session. It records the
owner's product vision, technical constraints, security rules, business strategy
and collaboration expectations. Do not replace that vision with a generic
chatbot, a mock dashboard or invented activity.

Core invariants:

- Cloud-based on the existing Cloudflare Workers + D1 architecture; never depend
  on the owner's laptop or on local models such as Ollama/Starnet.
- Real per-customer tenant separation and server-side authorization always.
- Agents execute real, bounded work; important external actions need approval
  and every execution must be auditable.
- Never call mocked or simulated integration tests “live” or “complete”.
- Do not deploy, publish or change production or the public website without
  explicit owner permission.
- Check the current branch and `git status` before changes; work in small steps
  and preserve existing functionality.

## Design work

Every interface, dashboard, agent screen, navigation, settings page and workflow
must use the project-local **unslop** skill:

- Read `.agents/skills/unslop/SKILL.md` before making design decisions.
- Read `.agents/skills/unslop/references/signs.md` and
  `.agents/skills/unslop/references/tokens.md` for every pass.
- Read `.agents/skills/unslop/references/visuals.md` before visual work and
  `.agents/skills/unslop/references/rtl.md` for right-to-left screens.
- Follow the skill's audit, five-line direction and nine passes in order.
- Use a clean white application shell, a restrained accent, real product content
  and one purposeful visual moment per screen. It is an operating environment,
  not a marketing site.
- Do not invent agents, activity, progress, usage, costs or system state. Label
  backend gaps as unavailable.
- Keep the existing backend, authentication, CSRF, tenancy and APIs intact.
- Do not deploy, publish, migrate production data, call paid services or expose
  secrets without explicit owner authorization.

The Unslop skill is by Damir Sokolovsky, licensed CC BY 4.0. Keep the credit and
repository link in `.agents/skills/unslop/ATTRIBUTION.md` and
`docs/UNSLOP.md`. Installation and usage details live in `docs/UNSLOP.md`.
