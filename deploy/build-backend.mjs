/*
 * Builds a self-contained ESM bundle of the Avenoris Worker graph.
 * This is a validation artifact for the backend; it is not a frontend build
 * and it is not deployed by this task.
 */
import { mkdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const outdir = join(root, "build");
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

const result = await Bun.build({
  entrypoints: [join(root, "deploy/worker.js")],
  target: "bun",
  format: "esm",
  minify: false,
  outdir,
  naming: "worker.js",
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const artifact = join(outdir, "worker.js");
const size = statSync(artifact).size;
console.log(`Backend bundle: ${artifact}`);
console.log(`Size: ${(size / 1024).toFixed(1)} KiB`);
console.log("Frontend assets are served from deploy/os and are not part of this backend bundle.");
