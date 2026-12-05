/*
 * Assembles the deployable static bundle:
 *   build/index.js          routing wrapper
 *   build/worker.js         backend bundle (built by build-backend.mjs)
 *   build/os-assets/        public site, customer workspace, agency center
 *   build/deploy.json       Sites manifest
 *
 * The backend bundle is produced first; this script never deletes it.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const build = join(root, "build");
const assets = join(build, "os-assets");

if (!readdirSync(build).includes("worker.js")) {
  console.error("build/worker.js is missing. Run deploy/build-backend.mjs first.");
  process.exit(1);
}

rmSync(assets, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });

// Public site files live at the asset root.
for (const file of ["index.html", "site.css", "site.js", "favicon.svg", "robots.txt"]) {
  cpSync(join(root, "deploy/site", file), join(assets, file));
}

// Each private surface keeps its own directory and its own asset paths.
cpSync(join(root, "deploy/app"), join(assets, "app"), { recursive: true });
cpSync(join(root, "deploy/agency"), join(assets, "agency"), { recursive: true });
// Shared type, tokens, motion and network engine used by all three surfaces.
cpSync(join(root, "deploy/shared"), join(assets, "shared"), { recursive: true });
cpSync(join(root, "deploy/index.js"), join(build, "index.js"));

writeFileSync(
  join(build, "deploy.json"),
  `${JSON.stringify(
    {
      entrypoint: "index.js",
      compatibilityDate: "2026-12-01",
      assetsDirectory: "./os-assets",
      modules: [
        { name: "index.js", type: "esm", path: "./index.js" },
        { name: "worker.js", type: "esm", path: "./worker.js" },
      ],
    },
    null,
    2,
  )}\n`,
);

console.log("Static bundle:");
for (const entry of readdirSync(assets)) console.log(`  os-assets/${entry}`);
console.log("  index.js, deploy.json");
