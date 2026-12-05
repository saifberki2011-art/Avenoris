/*
 * Builds the deployable Avenoris artifact:
 *   build/deploy/worker.js      one self-contained ESM Worker (no bare imports)
 *   build/deploy/public/os/*    the product client, served at /os/
 *   build/deploy/public/index.html  root redirect to /os/
 *   build/deploy/public/docs/*      public API contract used by the client
 *
 * sites.manifest.json points at these generated paths. Run this before
 * sites_deploy; build/ is generated and git-ignored.
 */
import { cpSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "build/deploy");
const publicDir = join(out, "public");

rmSync(out, { recursive: true, force: true });
mkdirSync(join(publicDir, "os"), { recursive: true });

const result = await Bun.build({
  entrypoints: [join(root, "deploy/worker.js")],
  target: "browser",
  format: "esm",
  minify: true,
  outdir: out,
  naming: "worker.js"
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

cpSync(join(root, "deploy/os"), join(publicDir, "os"), { recursive: true });
mkdirSync(join(publicDir, "docs"), { recursive: true });
cpSync(
  join(root, "docs/AVENORIS-BACKEND-API.md"),
  join(publicDir, "docs/AVENORIS-BACKEND-API.md")
);
writeFileSync(
  join(publicDir, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0; url=/os/">
  <title>Avenoris</title>
</head>
<body>
  <p><a href="/os/">Open Avenoris</a></p>
</body>
</html>
`
);

const worker = join(out, "worker.js");
console.log(`Deployable Worker: ${worker} (${(statSync(worker).size / 1024).toFixed(1)} KiB)`);
console.log(`Static assets: ${join(publicDir, "os")}`);
console.log("Manifest: sites.manifest.json -> build/deploy");
