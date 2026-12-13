/*
 * First-five-customers foundation checks.
 *
 * Real Worker, real local D1, real tenant scoping, encrypted credential writes.
 * n8n and customer endpoints are mocked at the fetch boundary: no external
 * service is contacted and no workflow or email is triggered.
 */
import { MIGRATIONS } from "./tenant/migrations.generated.js";
import { LocalD1 } from "./tenant/local-d1.mjs";

const origin = "http://127.0.0.1:8797";
const worker = (await import("./worker.js")).default;

let passed = 0;
function ok(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const db = new LocalD1();
for (const migration of MIGRATIONS) db.exec(migration.sql);

const fetchState = {
  webhookStatus: 200,
  apiStatus: 200,
  n8nStatus: 200,
  n8nCalls: [],
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.includes("n8n.test")) {
    fetchState.n8nCalls.push({ url: target, method: init.method || "GET" });
    if (fetchState.n8nStatus !== 200) {
      return new Response(JSON.stringify({ message: "n8n unavailable" }), {
        status: fetchState.n8nStatus,
        headers: { "content-type": "application/json" },
      });
    }
    if (target.includes("/workflows/wf-a") || target.includes("/workflows/wf-b")) {
      const id = target.includes("wf-b") ? "wf-b" : "wf-a";
      return new Response(JSON.stringify({ id, name: `Customer workflow ${id}`, active: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        data: [
          { id: "wf-a", name: "Customer workflow wf-a", active: true },
          { id: "wf-b", name: "Customer workflow wf-b", active: true },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (target.includes("hooks.customer.test")) {
    return new Response("", { status: fetchState.webhookStatus });
  }
  if (target.includes("api.customer.test")) {
    return new Response(JSON.stringify({ ok: true }), {
      status: fetchState.apiStatus,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response("not mocked", { status: 500 });
};

const env = {
  DB: db,
  APP_ORIGIN: origin,
  INTEGRATION_ENCRYPTION_KEY: "customer-foundation-test-key-32-bytes",
  N8N_BASE_URL: "https://n8n.test",
  N8N_API_KEY: "test-n8n-key",
  ALLOW_ACCOUNT_ONLY_REGISTRATION: "true",
};

let cookie = "";
let csrf = "";
function headers(extra = {}) {
  return {
    origin,
    ...(cookie ? { cookie } : {}),
    ...extra,
  };
}

async function request(path, { method = "GET", body, token, extraHeaders = {} } = {}) {
  const initHeaders = headers({
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
    ...(method !== "GET" && method !== "HEAD" ? { "x-csrf-token": csrf } : {}),
    ...(token ? { "x-avenoris-connect": token } : {}),
    ...extraHeaders,
  });
  const response = await worker.fetch(
    new Request(origin + path, {
      method,
      headers: initHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

function tokenOf(url) {
  return new URL(url).hash.replace(/^#/, "");
}

try {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: {
      email: "owner@customer-foundation.test",
      password: "Avenoris-Customer-Test-2026!",
      name: "Customer Owner",
    },
  });
  ok(registration.response.status === 201, "the platform owner account is created");
  csrf = registration.payload.csrfToken;
  db.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE email = ?")
    .bind("owner@customer-foundation.test")
    .run();

  const definitions = [
    ["Acme Roofing", "Ada Roof", "ada@acme.test", "Construction"],
    ["Borealis Studio", "Bo North", "bo@borealis.test", "Professional Services"],
    ["Cedar Clinic", "Cara Cedar", "cara@cedar.test", "Healthcare"],
    ["Delta Logistics", "Daan Delta", "daan@delta.test", "Logistics"],
    ["Elm Bakery", "Ella Elm", "ella@elm.test", "Other"],
  ];
  const created = [];
  for (const [companyName, contactName, email, industry] of definitions) {
    const result = await request("/api/owner/customers", {
      method: "POST",
      body: {
        companyName,
        contactName,
        email,
        industry,
        website: `https://${companyName.toLowerCase().replace(/[^a-z]+/g, "")}.test`,
        automationGoal: "Answer a new inquiry with an approved draft.",
      },
    });
    ok(result.response.status === 201, `customer is created: ${companyName}`);
    ok(Boolean(result.payload.onboardingUrl?.includes("/connect/#")), `onboarding URL is issued: ${companyName}`);
    ok(!JSON.stringify(result.payload).includes("link_hash"), `no link hash is returned: ${companyName}`);
    created.push({
      ...result.payload.customer,
      token: tokenOf(result.payload.onboardingUrl),
      url: result.payload.onboardingUrl,
    });
  }
  ok(new Set(created.map((row) => row.token)).size === 5, "five unique onboarding tokens are issued");

  const list = await request("/api/owner/customers");
  ok(list.response.status === 200, "the owner sees the customer list");
  ok(list.payload.customers.length === 5, "the list contains five isolated customers");
  ok(list.payload.requirements.n8nConfigured === true, "the server reports n8n configuration truthfully");
  ok(list.payload.requirements.encryptionConfigured === true, "the server reports credential encryption");

  const a = created[0];
  const b = created[1];
  const viewA = await request("/api/public/customer-connect", { token: a.token });
  ok(viewA.response.status === 200 && viewA.payload.customer.name === "Acme Roofing", "A can read its own connection page");
  ok(!JSON.stringify(viewA.payload).includes(a.token), "the public view never contains the link token");
  ok(!JSON.stringify(viewA.payload).includes("link_hash"), "the public view never contains the link hash");
  ok(viewA.payload.catalog.some((provider) => provider.id === "google_gmail_read" && provider.optional), "Google is optional, not required");

  const viewB = await request("/api/public/customer-connect", { token: b.token });
  ok(viewB.response.status === 200 && viewB.payload.customer.name === "Borealis Studio", "B can read its own connection page");
  ok(!JSON.stringify(viewB.payload).includes("Acme Roofing"), "B cannot see A in the public response");

  const wrongToken = await request("/api/public/customer-connect", { token: "not-a-real-token-xxxxxxxxxxxxxxxx" });
  ok(wrongToken.response.status === 401, "an invalid token is rejected");

  const revoked = await request(`/api/owner/customers/${a.id}/link`, { method: "DELETE" });
  ok(revoked.response.status === 200, "the owner can revoke an onboarding link");
  const afterRevoke = await request("/api/public/customer-connect", { token: a.token });
  ok(afterRevoke.response.status === 410, "a revoked link no longer works");
  const rotated = await request(`/api/owner/customers/${a.id}/link`, { method: "POST" });
  ok(rotated.response.status === 200, "the owner can regenerate an onboarding link");
  const newAToken = tokenOf(rotated.payload.onboardingUrl);
  ok(newAToken !== a.token, "regeneration replaces the token");
  const oldTokenResult = await request("/api/public/customer-connect", { token: a.token });
  ok([401, 410].includes(oldTokenResult.response.status), "the old token stays invalid");
  ok((await request("/api/public/customer-connect", { token: newAToken })).response.status === 200, "the new token works");
  a.token = newAToken;

  const profile = await request("/api/public/customer-connect/profile", {
    method: "PATCH",
    token: a.token,
    body: {
      companyName: "Acme Roofing",
      contactName: "Ada Roof",
      email: "ada@acme.test",
      phone: "+31 20 000 0000",
      website: "https://acme.test",
      automationGoal: "Draft a reply to every new roofing inquiry.",
    },
  });
  ok(profile.response.status === 200, "the customer can save the company profile");
  ok(profile.payload.customer.contactPhone === "+31 20 000 0000", "the saved phone is returned");

  const apiConnect = await request("/api/public/customer-connect/integrations/custom_api", {
    method: "POST",
    token: a.token,
    body: { baseUrl: "https://api.customer.test/v1", token: "customer-api-secret" },
  });
  ok(apiConnect.response.status === 200, "A connects a custom API");
  ok(apiConnect.payload.integration.status === "verified", "a successful real connection test is verified");
  ok(!JSON.stringify(apiConnect.payload).includes("customer-api-secret"), "the API secret is never returned");

  fetchState.webhookStatus = 500;
  const failWebhook = await request("/api/public/customer-connect/integrations/webhook", {
    method: "POST",
    token: b.token,
    body: { url: "https://hooks.customer.test/inbound" },
  });
  ok(failWebhook.response.status === 200, "B stores a webhook configuration");
  ok(failWebhook.payload.integration.status === "failed", "an HTTP 500 is not reported as connected");
  fetchState.webhookStatus = 200;
  const retest = await request("/api/public/customer-connect/integrations/webhook/test", {
    method: "POST",
    token: b.token,
  });
  ok(retest.response.status === 200 && retest.payload.integration.status === "verified", "a later successful test changes the status");

  const forwarding = await request("/api/public/customer-connect/integrations/email_forwarding", {
    method: "POST",
    token: a.token,
    body: { address: "inbox@acme.test" },
  });
  ok(forwarding.response.status === 200, "A stores an email forwarding address");
  ok(forwarding.payload.integration.status === "configured", "email forwarding is not falsely verified");

  const google = await request("/api/public/customer-connect/integrations/google_gmail_read", {
    method: "POST",
    token: a.token,
    body: {},
  });
  ok(google.response.status === 409 && google.payload.error.code === "GOOGLE_OPTIONAL", "Google is optional and not forced");

  const remote = await request(`/api/owner/customers/${a.id}/n8n-workflows`);
  ok(remote.response.status === 200 && remote.payload.workflows.length === 2, "the owner can read real n8n workflow metadata");
  ok(fetchState.n8nCalls.every((call) => call.method === "GET"), "n8n mapping uses read-only calls");

  const mappedA = await request(`/api/owner/customers/${a.id}/workflow`, {
    method: "POST",
    body: { remoteId: "wf-a" },
  });
  ok(mappedA.response.status === 200 && mappedA.payload.workflow.name === "Customer workflow wf-a", "A is mapped to its verified workflow");
  const mappedB = await request(`/api/owner/customers/${b.id}/workflow`, {
    method: "POST",
    body: { remoteId: "wf-b" },
  });
  ok(mappedB.response.status === 200, "B is mapped to a different workflow");

  const executionToken = await request(`/api/owner/customers/${a.id}/execution-token`, {
    method: "POST",
  });
  ok(executionToken.response.status === 201 && executionToken.payload.secret.length > 30, "the owner can issue an n8n execution token");
  ok(!JSON.stringify(await (await request(`/api/owner/customers/${a.id}`)).payload).includes(executionToken.payload.secret), "the execution secret is not returned by detail again");

  async function sign(secret, timestamp, body) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const bytes = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)),
    );
    return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  }
  const eventBody = JSON.stringify({
    remoteExecutionId: "exec-a-1",
    workflowId: "wf-a",
    status: "failed",
    error: "Synthetic provider failure.",
    businessId: a.id,
  });
  const timestamp = String(Date.now());
  const signed = await sign(executionToken.payload.secret, timestamp, eventBody);
  const executionEvent = await request(`/api/public/customer-executions/${a.id}`, {
    method: "POST",
    body: JSON.parse(eventBody),
    extraHeaders: { "x-avenoris-timestamp": timestamp, "x-avenoris-signature": signed },
  });
  ok(executionEvent.response.status === 202, "a signed n8n execution event is accepted");
  const duplicateTimestamp = String(Date.now());
  const executionDuplicate = await request(`/api/public/customer-executions/${a.id}`, {
    method: "POST",
    body: JSON.parse(eventBody),
    extraHeaders: {
      "x-avenoris-timestamp": duplicateTimestamp,
      "x-avenoris-signature": await sign(executionToken.payload.secret, duplicateTimestamp, eventBody),
    },
  });
  ok(executionDuplicate.response.status === 202 && executionDuplicate.payload.duplicate === true, "a repeated execution event is a duplicate");
  const eventDetail = await request(`/api/owner/customers/${a.id}`);
  ok(eventDetail.payload.executions.some((event) => event.status === "failed" && event.error === "Synthetic provider failure."), "a failed n8n execution is visible to the owner");
  ok(eventDetail.payload.executions.length === 1, "the execution mirror stores one row per remote id");
  const wrongWorkflowBody = JSON.stringify({ remoteExecutionId: "exec-a-2", workflowId: "wf-b", status: "completed" });
  const wrongWorkflowTimestamp = String(Date.now());
  const wrongWorkflow = await request(`/api/public/customer-executions/${a.id}`, {
    method: "POST",
    body: JSON.parse(wrongWorkflowBody),
    extraHeaders: {
      "x-avenoris-timestamp": wrongWorkflowTimestamp,
      "x-avenoris-signature": await sign(executionToken.payload.secret, wrongWorkflowTimestamp, wrongWorkflowBody),
    },
  });
  ok(wrongWorkflow.response.status === 409, "an execution from another workflow is rejected");
  const wrongTenantBody = JSON.stringify({ remoteExecutionId: "exec-a-3", workflowId: "wf-b", status: "completed" });
  const wrongTenantTimestamp = String(Date.now());
  const wrongTenant = await request(`/api/public/customer-executions/${b.id}`, {
    method: "POST",
    body: JSON.parse(wrongTenantBody),
    extraHeaders: {
      "x-avenoris-timestamp": wrongTenantTimestamp,
      "x-avenoris-signature": await sign(executionToken.payload.secret, wrongTenantTimestamp, wrongTenantBody),
    },
  });
  ok(wrongTenant.response.status === 409, "one customer's execution secret cannot report for another customer");

  const testA = await request(`/api/owner/customers/${a.id}/test`, { method: "POST" });
  ok(testA.response.status === 200 && testA.payload.status === "passed", "A passes the synthetic safe test");
  ok(testA.payload.output.n8nExecution === "not_triggered", "the safe test does not claim an n8n execution");
  ok(testA.payload.output.externalAction === false, "the safe test sends no external action");

  const testB = await request(`/api/owner/customers/${b.id}/test`, { method: "POST" });
  ok(testB.response.status === 200 && testB.payload.status === "passed", "B passes the synthetic safe test");

  const rejected = await request(`/api/owner/customers/${b.id}/approval`, {
    method: "POST",
    body: { decision: "reject", reason: "Synthetic follow-up needed." },
  });
  ok(rejected.response.status === 200 && rejected.payload.status === "rejected", "the owner can reject an automation");
  const cannotEnable = await request(`/api/owner/customers/${b.id}/enable`, { method: "POST" });
  ok(cannotEnable.response.status === 409, "a rejected automation cannot be enabled");

  const approved = await request(`/api/owner/customers/${a.id}/approval`, {
    method: "POST",
    body: { decision: "approve" },
  });
  ok(approved.response.status === 200 && approved.payload.status === "approved", "the owner can approve a tested automation");
  const enabled = await request(`/api/owner/customers/${a.id}/enable`, { method: "POST" });
  ok(enabled.response.status === 200 && enabled.payload.status === "enabled", "approval is required before enabling");

  const firstJob = await request("/api/public/customer-connect/jobs", {
    method: "POST",
    token: a.token,
    body: { eventId: "synthetic-event-1", payload: { synthetic: true } },
  });
  ok(firstJob.response.status === 202 && firstJob.payload.duplicate === false, "an enabled automation accepts one synthetic event");
  const secondJob = await request("/api/public/customer-connect/jobs", {
    method: "POST",
    token: a.token,
    body: { eventId: "synthetic-event-1", payload: { synthetic: true } },
  });
  ok(secondJob.response.status === 202 && secondJob.payload.duplicate === true, "a repeated webhook is a duplicate");
  const jobRows = await db.prepare("SELECT id, business_id, automation_id, event_id, status FROM customer_jobs WHERE business_id = ? AND event_id = ?")
    .bind(a.id, "synthetic-event-1").all();
  ok(jobRows.results.length === 1, "duplicate protection leaves exactly one job row");

  const crossJob = await request("/api/public/customer-connect/jobs", {
    method: "POST",
    token: b.token,
    body: { eventId: "synthetic-event-1" },
  });
  ok(crossJob.response.status === 409, "B cannot use A's enabled automation");

  const credRevoke = await request(`/api/owner/customers/${a.id}/credentials`, { method: "DELETE" });
  ok(credRevoke.response.status === 200, "the owner can revoke stored customer credentials");
  const afterCred = await request(`/api/owner/customers/${a.id}`);
  ok(afterCred.payload.customer.integrations.every((row) => row.status === "disconnected"), "revoked credentials are marked disconnected");
  const encrypted = await db.prepare("SELECT credentials_enc FROM customer_integrations WHERE business_id = ?").bind(a.id).first();
  ok(encrypted.credentials_enc === null, "revoked credentials are removed from storage");

  const detailA = await request(`/api/owner/customers/${a.id}`);
  ok(detailA.response.status === 200, "the owner can read customer detail");
  ok(!JSON.stringify(detailA.payload).includes("customer-api-secret"), "detail contains no customer secret");
  ok(detailA.payload.customer.automation.status === "enabled", "the owner sees the enabled state");

  const deleteB = await request(`/api/owner/customers/${b.id}`, {
    method: "DELETE",
    body: { confirmName: "Wrong name" },
  });
  ok(deleteB.response.status === 400, "deletion requires the exact company name");
  const deletedB = await request(`/api/owner/customers/${b.id}`, {
    method: "DELETE",
    body: { confirmName: "Borealis Studio" },
  });
  ok(deletedB.response.status === 200, "a customer without an account can be deleted");
  ok((await request("/api/public/customer-connect", { token: b.token })).response.status === 401, "deletion revokes its link");
  const gone = await db.prepare("SELECT COUNT(*) AS count FROM businesses WHERE id = ?").bind(b.id).first();
  ok(Number(gone.count) === 0, "deletion removes the tenant row");
  const goneIntegrations = await db.prepare("SELECT COUNT(*) AS count FROM customer_integrations WHERE business_id = ?").bind(b.id).first();
  ok(Number(goneIntegrations.count) === 0, "deletion removes its credentials");

  const finalList = await request("/api/owner/customers");
  ok(finalList.payload.customers.length === 4, "the portfolio reflects the deletion");
  ok(finalList.payload.customers.every((row) => row.id !== b.id), "the deleted customer is absent");

  const unauthorised = await request("/api/owner/customers", { extraHeaders: { cookie: "" } });
  ok(unauthorised.response.status === 401, "the customer page cannot read the owner API");
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${passed} customer foundation checks passed. D1 was local SQLite; n8n and provider calls were mocked.`);
