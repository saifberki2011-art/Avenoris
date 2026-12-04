/*
 * Verify the project-local Unslop installation without network access.
 *
 * The skill files are copied from:
 *   https://github.com/heydamir/unslop/tree/620163eedb3529d9cd23a3994ed8d287d06f760d/skills/unslop
 *
 * Run `bun deploy/check-unslop.mjs` to verify the installed tree.
 * Run `bun deploy/check-unslop.mjs --write` only after deliberately updating
 * the skill to a reviewed upstream commit; it rewrites the hash manifest.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = join(root, ".agents/skills/unslop");
const manifestPath = join(skillDir, "INSTALL-MANIFEST.json");
const source = "https://github.com/heydamir/unslop";
const commit = "620163eedb3529d9cd23a3994ed8d287d06f760d";
const ignored = new Set(["INSTALL-MANIFEST.json"]);
let failed = false;
let checks = 0;

function ok(condition, label) {
  checks += 1;
  console.log(`${condition ? "PASS" : "FAIL"} ${label}`);
  if (!condition) failed = true;
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(relative(skillDir, path).split("\\").join("/"));
  }
  return files.sort();
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("usage: bun deploy/check-unslop.mjs [--write | --help]");
  console.log("  --write  rebuild INSTALL-MANIFEST.json after a reviewed skill update");
  console.log("  --help   show this help");
  process.exit(0);
}

if (!existsSync(skillDir)) {
  console.error("FAIL skill directory is missing: .agents/skills/unslop");
  process.exit(1);
}

if (args.includes("--write")) {
  const files = {};
  for (const rel of walk(skillDir)) {
    if (!ignored.has(rel)) files[rel] = sha256(join(skillDir, rel));
  }
  writeFileSync(
    manifestPath,
    `${JSON.stringify(
      {
        name: "unslop",
        source,
        commit,
        license: "CC-BY-4.0",
        author: "Damir Sokolovsky (@heydamir)",
        scope: "project-local design skill",
        installedAt: new Date().toISOString(),
        files,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Wrote ${manifestPath} (${Object.keys(files).length} files).`);
  process.exit(0);
}

ok(existsSync(join(skillDir, "SKILL.md")), "SKILL.md is installed");
ok(existsSync(manifestPath), "INSTALL-MANIFEST.json exists");

if (!existsSync(manifestPath)) {
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
ok(manifest.name === "unslop", "manifest names the skill");
ok(manifest.source === source, "manifest source is the upstream repository");
ok(manifest.commit === commit, "manifest records the reviewed upstream commit");
ok(manifest.license === "CC-BY-4.0", "manifest records the CC BY 4.0 license");

const actual = walk(skillDir).filter((file) => !ignored.has(file));
const listed = Object.keys(manifest.files || {}).sort();
ok(
  JSON.stringify(actual) === JSON.stringify(listed),
  "installed file list matches the manifest",
);

for (const file of listed) {
  const path = join(skillDir, file);
  ok(existsSync(path) && sha256(path) === manifest.files[file], `hash matches: ${file}`);
}

const skill = readFileSync(join(skillDir, "SKILL.md"), "utf8");
ok(skill.startsWith("---\n") || skill.startsWith("---\r\n"), "SKILL.md starts with frontmatter");
ok(/^name:\s*unslop\s*$/m.test(skill), "SKILL.md name is unslop");
ok(/^license:\s*CC-BY-4\.0\s*$/m.test(skill), "SKILL.md license is CC-BY-4.0");

const attribution = readFileSync(join(skillDir, "ATTRIBUTION.md"), "utf8");
ok(attribution.includes("Damir Sokolovsky"), "attribution names the author");
ok(attribution.includes(source), "attribution links the source repository");
ok(attribution.includes(commit), "attribution records the installed commit");
ok(attribution.includes("CC BY 4.0"), "attribution names the license");

const license = readFileSync(join(skillDir, "LICENSE"), "utf8");
ok(license.includes("Attribution 4.0 International"), "CC BY 4.0 license text is present");
const citation = readFileSync(join(skillDir, "CITATION.cff"), "utf8");
ok(citation.includes("license: CC-BY-4.0") && citation.includes(source), "citation has license and source");

const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
ok(agents.includes(".agents/skills/unslop/SKILL.md"), "AGENTS.md points to the exact skill path");
ok(agents.includes(".agents/skills/unslop/references/signs.md"), "AGENTS.md points to reference paths");
const usage = readFileSync(join(root, "docs/UNSLOP.md"), "utf8");
ok(usage.includes(".agents/skills/unslop/SKILL.md"), "usage documentation uses the exact skill path");
ok(usage.includes("bun deploy/check-unslop.mjs"), "usage documentation includes the verifier command");
ok(existsSync(join(root, "docs/UNSLOP.md")), "usage documentation exists");
ok(existsSync(join(root, "docs/DEMO-NAMING.md")), "demo naming documentation exists");
ok(!existsSync(join(skillDir, ".git")), "no nested git repository");

if (failed) {
  console.error(`\nUnslop installation verification failed (${checks} checks).`);
  process.exit(1);
}
console.log(`\nUnslop installation verified: ${Object.keys(manifest.files).length} files, commit ${commit}.`);
