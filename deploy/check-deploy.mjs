/*
 * Runtime smoke test for the generated deployment artifact.
 * Run `bun run build:deploy` first, then `bun deploy/check-deploy.mjs`.
 * It imports the bundled Worker and exercises auth against the local D1 adapter.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LocalD1 } from "./tenant/local-d1.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const origin = "http://127.0.0.1:8790";
const workerUrl = new URL("../build/deploy/worker.js", import.meta.url);

let worker;
try {
  worker = (await import(workerUrl)).default;
} catch {
  console.error("Missing build/deploy/worker.js. Run `bun run build:deploy` first.");
  process.exit(1);
}

const db = new LocalD1();
db.exec(readFileSync(new URL("./db/migrations/0001_multitenant.sql", import.meta.url), "utf8"));
const env = { DB: db, APP_ORIGIN: origin };
let cookie = "";

async function request(path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (cookie) headers.set("cookie", cookie);
  const response = await worker.fetch(
    new Request(origin + path, { ...init, headers }),
    env,
    { waitUntil() {}, passThroughOnException() {} }
  );
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return response;
}

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL ${message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS ${message}`);
}

const healthResponse = await request("/api/health");
const health = await healthResponse.json();
assert(healthResponse.status === 200, "bundled Worker health responds 200");
assert(health.runtime?.frontend === "same-origin", "health reports the same-origin product");
assert(health.runtime?.database === "configured", "bundled Worker sees the D1 binding");

const email = "deploy-check@avenoris.test";
const password = "Avenoris-Deploy-Check-2026!";
const registration = await request("/api/auth/register", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({
    email,
    password,
    name: "Deploy Check",
    businessName: "Deploy Check Studio",
    industry: "Professional Services"
  })
});
const registered = await registration.json();
assert(registration.status === 201, "bundled Worker registers a workspace");
assert(Boolean(registered.csrfToken), "registration issues a CSRF token");

const meResponse = await request("/api/auth/me");
assert(meResponse.status === 200, "session cookie authenticates /api/auth/me");
const overviewResponse = await request("/api/business/overview");
assert(overviewResponse.status === 200, "tenant overview is available through the bundle");

const logoutResponse = await request("/api/auth/logout", {
  method: "POST",
  headers: { origin, "x-csrf-token": registered.csrfToken }
});
assert(logoutResponse.status === 200, "logout closes the bundled-Worker session");

const loginResponse = await request("/api/auth/login", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ email, password })
});
const loggedIn = await loginResponse.json();
assert(loginResponse.status === 200, "bundled Worker verifies the PBKDF2 password");
assert(Boolean(loggedIn.csrfToken), "login reissues a CSRF token");

if (process.exitCode) {
  console.error("\nBundled Worker runtime check failed.");
  process.exit(process.exitCode);
}
console.log("\nBundled Worker runtime check passed.");
