/*
 * Backend-only smoke test. It never authenticates and never calls an AI provider.
 * Usage: bun deploy/check-live.mjs https://your-backend.example
 */
const base = process.argv[2];

if (!base) {
  console.error("Usage: bun deploy/check-live.mjs <backend-origin>");
  process.exit(1);
}

let failed = 0;

async function check(path, expectedStatus, validate = () => true) {
  const response = await fetch(new URL(path, base));
  const type = response.headers.get("content-type") ?? "";
  const payload = type.includes("application/json") ? await response.json() : null;
  const valid = response.status === expectedStatus && (await validate(payload));
  if (!valid) failed += 1;
  console.log(`${valid ? "PASS" : "FAIL"} ${path} -> ${response.status} ${type}`);
  return payload;
}

const health = await check("/api/health", 200, (payload) => {
  return (
    payload?.service === "avenoris-backend" &&
    payload?.runtime?.frontend === "external" &&
    !JSON.stringify(payload).includes("CLOUDFLARE_AI_TOKEN")
  );
});

await check("/api/ai/status", 200, (payload) => {
  return payload?.runtime?.browserReady === false && payload?.runtime?.agents?.length === 7;
});

await check("/api/business/agents", 401);
await check("/api/owner/overview", 401);
await check("/app", 404);
await check("/assets/no-such.js", 404);

if (!health?.runtime) {
  console.error("Backend health payload is incomplete.");
  failed += 1;
}

if (failed) {
  console.error(`\n${failed} backend smoke check${failed === 1 ? "" : "s"} failed.`);
  process.exit(1);
}

console.log("\nAll backend smoke checks passed.");
