/*
 * Static and configuration checks for the VPS metrics installer.
 *
 * This does not contact the VPS and does not prove that a real snapshot
 * arrived. It proves that both shell scripts parse, that the installer's
 * validation accepts the real URL shape, rejects an unsafe URL/key, and never
 * prints the key. Real installation is a separate, authorized server action.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bash = process.env.BASH || "bash";
const installer = join(root, "deploy", "vps", "install-metrics.sh");
const metrics = join(root, "deploy", "vps", "avenoris-metrics.sh");
const workspace = "00000000-0000-0000-0000-000000000000";
const url = `https://example.test/api/vps/metrics?workspace=${workspace}`;
const key = "test-only-metrics-key-1234";

let passed = 0;
function assert(condition, label, result) {
  if (!condition) {
    const detail = result ? `\nstdout: ${result.stdout}\nstderr: ${result.stderr}` : "";
    throw new Error(`FAIL: ${label}${detail}`);
  }
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

function run(args, env = {}) {
  return spawnSync(bash, args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, AVENORIS_METRICS_URL: "", AVENORIS_METRICS_KEY: "", ...env },
  });
}

const installerSyntax = run(["-n", installer]);
assert(installerSyntax.status === 0, "the installer parses", installerSyntax);

const metricsSyntax = run(["-n", metrics]);
assert(metricsSyntax.status === 0, "the metrics script parses", metricsSyntax);

const metricsSource = readFileSync(metrics, "utf8");
assert(
  metricsSource.includes("memory.current") && metricsSource.includes("inactive_file"),
  "container memory comes from the cgroup, not from the init process RSS",
);
assert(
  !/N8N_PID="\$\(docker inspect/.test(metricsSource),
  "the container namespace PID is never used as the n8n memory source",
);
assert(
  /docker stats --no-stream/.test(metricsSource),
  "a readable fallback exists when the cgroup path is unknown",
);

const valid = run([installer, "--check", "--url", url], { AVENORIS_METRICS_KEY: key });
assert(valid.status === 0, "the installer accepts a valid ingest URL", valid);
assert(valid.stdout.includes(`N8N_SERVER_BUSINESS_ID=${workspace}`), "the installer prints the exact workspace UUID");
assert(!valid.stdout.includes(key) && !valid.stderr.includes(key), "the installer never prints the metrics key");

const noKey = run([installer, "--check", "--url", url]);
assert(noKey.status === 0, "the preflight does not require the metrics key", noKey);
assert(noKey.stdout.includes(`N8N_SERVER_BUSINESS_ID=${workspace}`), "the preflight prints the UUID without a key");

if (noKey.stdout.includes("not found")) {
  const hardStop = run([installer, "--url", url], { AVENORIS_METRICS_KEY: key });
  assert(
    hardStop.status !== 0 && /n8n was not found/.test(hardStop.stderr),
    "the installer stops when n8n is not detected",
    hardStop,
  );
}

const insecure = run([installer, "--check", "--url", `http://example.test/api/vps/metrics?workspace=${workspace}`], { AVENORIS_METRICS_KEY: key });
assert(insecure.status !== 0, "the installer rejects a non-HTTPS URL", insecure);

const missingWorkspace = run([installer, "--check", "--url", "https://example.test/api/vps/metrics"], { AVENORIS_METRICS_KEY: key });
assert(missingWorkspace.status !== 0, "the installer rejects a URL without a workspace UUID", missingWorkspace);

const shortKey = run([installer, "--check", "--url", url], { AVENORIS_METRICS_KEY: "short" });
assert(shortKey.status !== 0, "the installer rejects a malformed metrics key", shortKey);

const docker = run([installer, "--check", "--url", url, "--n8n-container", "n8n"], { AVENORIS_METRICS_KEY: key });
assert(
  docker.status !== 0
    ? /Docker was requested|docker command/.test(docker.stderr)
    : docker.stdout.includes("docker container n8n"),
  "the installer handles an explicit Docker container",
  docker,
);
console.log("   note: a real Docker install needs a Docker host; this check covers only explicit-container validation.");

console.log(`\nVPS metrics installer checks passed: ${passed} assertions. No VPS was contacted.`);
