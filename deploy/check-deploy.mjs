/*
 * Runtime smoke test for the generated deployment artifact.
 * Run `bun run build:deploy` first, then `bun deploy/check-deploy.mjs`.
 * It imports the bundled Worker and exercises the public request, owner
 * approval, invitation activation, tenant access and surface gates against
 * the local D1 adapter.
 */
import { readFileSync } from "node:fs";
import { LocalD1 } from "./tenant/local-d1.mjs";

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
for (const file of ["0001_multitenant.sql", "0002_onboarding.sql", "0003_business_memory.sql", "0004_workflow_runs.sql", "0005_legacy_knowledge_permissions.sql", "0006_orchestrator.sql", "0007_platform.sql", "0008_agent_policy.sql", "0009_execution.sql", "0010_agent_center.sql", "0011_agent_daily_usage.sql", "0021_ai_budget.sql", "0022_ai_minute_budget.sql"]) {
  db.exec(
    readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"),
  );
}
const env = { DB: db, APP_ORIGIN: origin, ALLOW_ACCOUNT_ONLY_REGISTRATION: "true" };
let cookie = "";

async function request(path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (cookie) headers.set("cookie", cookie);
  const response = await worker.fetch(
    new Request(origin + path, { ...init, headers }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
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

const ownerEmail = "deploy-owner@avenoris.test";
const ownerPassword = "Avenoris-Deploy-Owner-2026!";
const ownerRegistration = await request("/api/auth/register", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ email: ownerEmail, password: ownerPassword, name: "Deploy Owner" }),
});
const ownerSession = await ownerRegistration.json();
assert(ownerRegistration.status === 201, "bundled Worker creates an account-only operator");
assert(Boolean(ownerSession.csrfToken), "registration issues a CSRF token");
db.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE email = ?")
  .bind(ownerEmail)
  .run();

const requestBody = {
  businessName: "Deploy Check Studio",
  contactName: "Deploy Customer",
  email: "deploy-check@avenoris.test",
  businessType: "Professional Services",
  automationGoal: "Qualify inbound leads and prepare the first response draft.",
  notes: "Created by the bundled Worker smoke test.",
};
const publicResponse = await request("/api/public/workspace-requests", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify(requestBody),
});
const publicPayload = await publicResponse.json();
assert(publicResponse.status === 201, "public workspace request is stored by the bundle");
assert(publicPayload.request?.status === "pending", "public request starts pending");

const ownerRequests = await request("/api/owner/requests");
const ownerRequestsPayload = await ownerRequests.json();
assert(ownerRequests.status === 200, "platform owner can read requests");
assert(
  ownerRequestsPayload.requests?.some(
    (request) => request.id === publicPayload.request.id,
  ),
  "submitted request appears in the Agency Center API",
);

const approval = await request(
  `/api/owner/requests/${publicPayload.request.id}/review`,
  {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "x-csrf-token": ownerSession.csrfToken,
    },
    body: JSON.stringify({ decision: "approve" }),
  },
);
const approvalPayload = await approval.json();
assert(approval.status === 201, "platform owner can approve a request");
assert(
  typeof approvalPayload.invitation?.url === "string" &&
    approvalPayload.invitation.url.includes("/os/#invite="),
  "approval returns a single-use invitation link",
);
const invitationToken = approvalPayload.invitation.url.split("/os/#invite=")[1];

const setup = await request("/api/public/invitation/accept", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({
    token: invitationToken,
    name: "Deploy Customer",
    password: "Avenoris-Deploy-Customer-2026!",
  }),
});
const setupPayload = await setup.json();
assert(setup.status === 201, "approved customer can activate the workspace");
assert(setupPayload.activeBusiness?.name === "Deploy Check Studio", "invitation selects the provisioned tenant");
assert(setupPayload.activeBusiness?.role === "owner", "invitation creates the business owner membership");

const overviewResponse = await request("/api/business/overview");
assert(overviewResponse.status === 200, "tenant overview is available through the bundle");
const agencyGate = await request("/agency/");
assert(agencyGate.status === 403, "customer is refused by the /agency/ surface gate");

const logoutResponse = await request("/api/auth/logout", {
  method: "POST",
  headers: { origin, "x-csrf-token": setupPayload.csrfToken },
});
assert(logoutResponse.status === 200, "logout closes the bundled-Worker session");

const loginResponse = await request("/api/auth/login", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({
    email: "deploy-check@avenoris.test",
    password: "Avenoris-Deploy-Customer-2026!",
  }),
});
const loggedIn = await loginResponse.json();
assert(loginResponse.status === 200, "bundled Worker verifies the PBKDF2 password");
assert(loggedIn.activeBusiness?.name === "Deploy Check Studio", "login restores the customer tenant");

const appGate = await request("/app/", {
  headers: { accept: "text/html" },
});
assert(appGate.status === 302, "/app/ redirects an authenticated customer into the workspace");

if (process.exitCode) {
  console.error("\nBundled Worker runtime check failed.");
  process.exit(process.exitCode);
}
console.log("\nBundled Worker runtime check passed.");
