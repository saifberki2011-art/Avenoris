# Unslop design skill

Avenoris uses the **unslop** skill as its design review and direction system for
the future application interface. The skill is installed project-locally; it is
not a runtime dependency, a server package or a deployment artifact.

## Installation

- Location: `.agents/skills/unslop/`
- Entry point: `.agents/skills/unslop/SKILL.md`
- Source: <https://github.com/heydamir/unslop>
- Upstream commit: `620163eedb3529d9cd23a3994ed8d287d06f760d`
- License: CC BY 4.0. See `.agents/skills/unslop/LICENSE` and
  `.agents/skills/unslop/ATTRIBUTION.md`.
- Author: Damir Sokolovsky ([@heydamir](https://x.com/heydamir)).
- Canonical file hashes and source commit:
  `.agents/skills/unslop/INSTALL-MANIFEST.json`.
- Verify the installed copy at any time with `bun deploy/check-unslop.mjs`.

The copy matches the upstream `skills/unslop/` directory. The license,
citation and attribution files were added; skill instructions and assets were
not changed.

## How to invoke it

Ask for the `unslop` skill by name, for example:

```text
Use the unslop skill on the Avenoris Command Center screen.
```

In a Codex-compatible client the skill can be invoked as `$unslop`. In this
workspace, point the agent at `.agents/skills/unslop/SKILL.md`; the skill is
plain Markdown and needs no install command or package download.

The optional snapshot and story-video scripts use Playwright. They are not
installed and are not needed for design work. Start the scripts with Bun or
Node when Playwright is installed later; story videos also require `ffmpeg` on
`PATH`:

```bash
bun .agents/skills/unslop/scripts/snapshot.mjs <url-or-file> <out.html>
bun .agents/skills/unslop/scripts/story.mjs <story.html> <out.mp4>
```

Do not install Playwright, generate paid images or call an external service
unless the owner asks for it.

## Avenoris design workflow

Every future interface pass must use the installed skill, not just its visual
style:

1. Read `.agents/skills/unslop/SKILL.md`, then the relevant references:
   `.agents/skills/unslop/references/signs.md`,
   `.agents/skills/unslop/references/tokens.md`,
   `.agents/skills/unslop/references/visuals.md`,
   `.agents/skills/unslop/references/effects.md` and, for right-to-left screens,
   `.agents/skills/unslop/references/rtl.md`.
2. Inspect the screen in a browser or screenshot it; do not judge only source
   code.
3. Audit the screen against every sign in
   `.agents/skills/unslop/references/signs.md`, with locations.
4. Write the five-line direction: product, character, world, moments and
   signature. Get approval before editing unless the owner has already said to
   proceed.
5. Fix in the nine passes in order: spacing, color, icons, copy, type, layout,
   details, visuals, motion.
6. Re-render, compare against the audit and report what remains unavailable.

The skill is the design authority, but the Avenoris constraints are stricter:

- Build an operating environment, not a marketing site or a decorative
  dashboard collection.
- Use a quiet, dark neutral application shell with one restrained accent and one
  purposeful moment of visual richness per screen.
- Do not invent agents, activity, progress, costs or system state. Label backend
  data gaps as unavailable.
- Use the real authenticated API and the server-provided permissions. Never
  weaken authentication, CSRF, tenant isolation or origin checks for a design.
- Do not copy ReStructure AI source code, branding, logos or assets. Use it only
  as an architectural and interaction reference.
- No deployment, remote migration, external AI call or paid service without
  explicit owner authorization.

## Attribution

The skill is by Damir Sokolovsky, licensed under CC BY 4.0. Any copy or
adaptation must retain the author credit and link back to
<https://github.com/heydamir/unslop>. Avenoris claims no authorship of the
skill and the author does not endorse Avenoris.
