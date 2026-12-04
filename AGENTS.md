# Avenoris project instructions

Avenoris is a backend-first AI Operating System. The backend, authenticated API,
tenant isolation, approvals and D1 schema are the source of truth.

## Design work

Every interface, dashboard, agent screen, navigation, settings page and workflow
must use the project-local **unslop** skill:

- Read `.agents/skills/unslop/SKILL.md` before making design decisions.
- Read `.agents/skills/unslop/references/signs.md` and
  `.agents/skills/unslop/references/tokens.md` for every pass.
- Read `.agents/skills/unslop/references/visuals.md` before visual work and
  `.agents/skills/unslop/references/rtl.md` for right-to-left screens.
- Follow the skill's audit, five-line direction and nine passes in order.
- Use a quiet dark application shell, a restrained accent, real product content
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
