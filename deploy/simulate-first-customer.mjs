/* First-customer end-to-end simulation.

   Runs the real Worker, the real D1 schema and the real n8n instance in an
   isolated in-memory database. It creates one clearly labelled TEST business,
   maps two real n8n workflows, runs them through the Automation Center, causes
   one controlled failure, checks tenant isolation and removes its own n8n
   workflows at the end. It never calls an AI provider, never sends a message
   and never touches production data.

   Usage:
     N8N_SIM_BASE_URL=https://n8n.example \
     N8N_SIM_API_KEY=... \
     bun deploy/simulate-first-customer.mjs [--keep]

   `--keep` leaves the n8n workflows and the credential in place for inspection.
   The in-memory Avenoris database always disappears with the process.
*/
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import {
  hashPassword,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";

const baseUrl = String(process.env.N8N_SIM_BASE_URL || "").replace(/\/+$/, "");
const apiKey = String(process.env.N8N_SIM_API_KEY || "");
const keep = process.argv.includes("--keep");
if (!baseUrl || !apiKey) {
  console.error("Set N8N_SIM_BASE_URL and N8N_SIM_API_KEY. No credential is printed.");
  process.exit(2);
}
if (!/^https:\/\//.test(baseUrl)) {
  console.error("N8N_SIM_BASE_URL must be HTTPS.");
  process.exit(2);
}

const appOrigin = "https://simulation.avenoris.test";
const runTag = randomToken(4).toLowerCase();
const testName = `TEST — Avenoris simulation ${runTag}`;
const evidence = { startedAt: new Date().toISOString(), runTag, steps: [] };
const createdWorkflows = [];

const migrationsDir = new URL("./db/migrations/", import.meta.url);
const d1 = new LocalD1();
for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
  d1.exec(readFileSync(new URL(file, migrationsDir), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const platformStore = new PlatformStore(d1);
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: "5c".repeat(32),
  CALENDAR_TIMEZONE: "Europe/Amsterdam",
};

let passed = 0;
let failed = 0;
function check(condition, label, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`ok ${passed} - ${label}`);
    evidence.steps.push({ label, result: "pass" });
    return;
  }
  failed += 1;
  console.error(`FAIL - ${label}${detail ? ` (${detail})` : ""}`);
  evidence.steps.push({ label, result: "fail", detail });
}
function step(title, data = {}) {
  console.log(`\n## ${title}`);
  evidence.steps.push({ title, ...data });
}

let sequence = 0;
async function api(path, { method = "GET", body, session } = {}) {
  const headers = {
    origin: appOrigin,
    "cf-connecting-ip": `simulation-${++sequence}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf && method !== "GET") headers["x-csrf-token"] = session.csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { raw: text };
  }
  return { status: response.status, payload };
}

async function n8n(path, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      "X-N8N-API-KEY": apiKey,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    throw new Error(
      `n8n ${method} ${path} returned ${response.status}: ${JSON.stringify(data).slice(0, 300)}`,
    );
  }
  return data;
}

async function seedTenant({ email, name, businessName, industry, profile = {} }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const now = new Date().toISOString();
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}-${businessId.slice(0, 8)}`;
  await store.createAccount({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(`Simulation-${runTag}-2026!`),
    businessId,
    businessName,
    businessSlug: slug,
    industry,
    membershipId: crypto.randomUUID(),
    now,
    tokenHash: await sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  if (Object.keys(profile).length) {
    await d1
      .prepare("UPDATE businesses SET profile_json = ? WHERE id = ?")
      .bind(JSON.stringify(profile), businessId)
      .run();
  }
  return {
    user: { id: userId, email },
    business: { id: businessId, name: businessName, industry, slug },
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

/* The provided n8n API key can manage workflows but not credentials (403).
   n8n cannot attach Header Auth without a stored credential, so these TEST
   workflows use an unguessable path and are deleted after the run. The
   production templates keep headerAuth; provisioning that credential needs an
   API key with the credential scope, or one manual step in the n8n UI. */
function webhookNode(path) {
  return {
    parameters: {
      httpMethod: "POST",
      path,
      responseMode: "responseNode",
      options: {},
      authentication: "none",
    },
    id: crypto.randomUUID(),
    name: "Avenoris webhook",
    type: "n8n-nodes-base.webhook",
    typeVersion: 2,
    position: [0, 0],
    webhookId: path,
  };
}

function codeNode(name, jsCode, position = [220, 0]) {
  return {
    parameters: { jsCode },
    id: crypto.randomUUID(),
    name,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position,
  };
}

function respondNode(position = [440, 0]) {
  return {
    parameters: {
      respondWith: "json",
      responseBody: "={{ JSON.stringify($json) }}",
    },
    id: crypto.randomUUID(),
    name: "Respond",
    type: "n8n-nodes-base.respondToWebhook",
    typeVersion: 1.1,
    position,
  };
}

function chain(names) {
  const connections = {};
  for (let index = 0; index < names.length - 1; index += 1) {
    connections[names[index]] = {
      main: [[{ node: names[index + 1], type: "main", index: 0 }]],
    };
  }
  return connections;
}

const INQUIRY_CODE = `
const body = $json.body || {};
const payload = body.payload || {};
const name = String(payload.name || "").trim();
const email = String(payload.email || "").trim().toLowerCase();
const message = String(payload.message || "").trim();
const phone = String(payload.phone || "").trim();
if (name.length < 2) throw new Error("Inquiry rejected: a customer name is required.");
if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) throw new Error("Inquiry rejected: a valid email address is required.");
if (message.length < 5) throw new Error("Inquiry rejected: a message is required.");
return [{ json: {
  executionId: body.executionId || null,
  receivedAt: new Date().toISOString(),
  validated: true,
  inquiry: { name, email, phone: phone || null, message, source: payload.source || "website form", company: payload.company || "" },
  storedIn: "Avenoris automation run and n8n execution record",
  replyDraft: "Hallo " + name + ", bedankt voor je bericht. We nemen binnen een werkdag contact op over: " + message.slice(0, 120)
} }];
`;

const BOOKING_CODE = `
const body = $json.body || {};
const payload = body.payload || {};
const start = new Date(String(payload.start || ""));
const minutes = Math.min(Math.max(Number(payload.minutes) || 30, 15), 120);
if (Number.isNaN(start.getTime())) throw new Error("Booking rejected: start must be an ISO date and time.");
const hour = start.getUTCHours();
const day = start.getUTCDay();
if (day === 0) throw new Error("Booking rejected: closed on Sunday.");
if (hour < 9 || hour + minutes / 60 > 17) throw new Error("Booking rejected: outside opening hours 09:00-17:00 UTC.");
const service = String(payload.service || "Table for two").slice(0, 80);
const seed = start.toISOString() + "|" + String(payload.email || "");
let hash = 0;
for (const character of seed) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
return [{ json: {
  executionId: body.executionId || null,
  bookingId: "BK-" + Math.abs(hash).toString(36).toUpperCase(),
  status: "confirmed",
  service,
  start: start.toISOString(),
  end: new Date(start.getTime() + minutes * 60000).toISOString(),
  capacity: "deterministic TEST rule; no external calendar is connected"
} }];
`;

const FAILURE_CODE = `
const body = $json.body || {};
throw new Error("TEST simulated CRM timeout while saving " + String((body.payload || {}).email || "the inquiry"));
`;

let inquiry = null;
let booking = null;
let failing = null;
let automationA = null;
let automationB = null;
let automationFailed = null;
const executionEvidence = [];

async function cleanup() {
  if (keep) {
    console.log("\n--keep: test workflows and credential were left in n8n.");
    return;
  }
  for (const workflow of createdWorkflows) {
    try {
      await n8n(`/workflows/${workflow.id}/deactivate`, { method: "POST" }).catch(() => null);
      /* n8n can still be unpublishing the production webhook for a moment. */
      let removed = false;
      for (let attempt = 1; attempt <= 6 && !removed; attempt += 1) {
        try {
          await n8n(`/workflows/${workflow.id}`, { method: "DELETE" });
          removed = true;
        } catch (error) {
          if (attempt === 6) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
      console.log(`cleaned n8n workflow ${workflow.id} (${workflow.name})`);
    } catch (error) {
      console.error(`cleanup failed for ${workflow.id}: ${error.message}`);
    }
  }
  try {
    const left = await n8n("/workflows?limit=100");
    const remaining = (left.data || []).filter((row) => String(row.name).startsWith("TEST — Avenoris sim"));
    check(remaining.length === 0, "cleanup leaves no TEST workflow behind", `${remaining.length} left`);
  } catch (error) {
    check(false, "cleanup could not verify n8n", error.message);
  }
}

try {
  /* ------------------------------------------------------------ phase 1 */
  step("Phase 1 — isolated environment");
  const tables = await d1
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('automations','integrations','n8n_connections','notification_events','n8n_remote_executions')")
    .all();
  check(tables.results.length === 5, "the isolated database has the automation, integration and n8n schema");
  const health = await api("/api/health");
  check(health.status === 200, "the real Worker answers health in the isolated environment");

  /* ------------------------------------------------------------ phase 2 */
  step("Phase 2 — TEST business");
  const owner = await seedTenant({
    email: `owner-${runTag}@simulation.test`,
    name: "Simulation Owner",
    businessName: testName,
    industry: "Bakery and lunchroom",
    profile: {
      testData: true,
      address: "Teststraat 1, 1011 AB Amsterdam (fictional)",
      phone: "+31 20 000 0000 (fictional)",
      openingHours: "Mon-Sat 08:00-17:00, closed Sunday",
    },
  });
  check(owner.business.name.startsWith("TEST —"), "the business name is clearly labelled TEST");
  const businesses = await d1
    .prepare("SELECT COUNT(*) AS count FROM businesses")
    .bind()
    .first();
  check(Number(businesses.count) === 1, "the test business is the only business in this database");
  const tenantView = await api("/api/business/agents", { session: owner });
  check(tenantView.status === 200, "the owner workspace answers with the test business");

  /* ------------------------------------------------------------ phase 3 */
  step("Phase 3 — integration management");
  const integrations = await api("/api/business/integrations", { session: owner });
  check(integrations.status === 200, "the integration catalog loads for the owner");
  check(Array.isArray(integrations.payload.catalog) && integrations.payload.catalog.length >= 8, "the provider catalog is real");
  check(
    integrations.payload.catalog.some((entry) => entry.id === "google_gmail" && entry.auth === "oauth2"),
    "Google OAuth is the declared method for Gmail",
  );
  check(integrations.payload.encryptionConfigured === true, "credential encryption is configured");
  check(
    Array.isArray(integrations.payload.usage),
    "the integration page reports which automations use a connection",
  );
  const oauthOnly = await api("/api/business/integrations/google_gmail/connect", {
    method: "POST",
    session: owner,
    body: {},
  });
  check(oauthOnly.status === 503, "OAuth without a configured Google app fails honestly");
  check(
    oauthOnly.payload.error?.code === "OAUTH_NOT_CONFIGURED",
    "the error names the missing OAuth app",
  );

  const secretInput = await api("/api/business/integrations/custom_api/connect", {
    method: "POST",
    session: owner,
    body: {
      credentials: { baseUrl: "https://example.com", token: `sim-${runTag}-not-a-secret` },
    },
  });
  check(
    secretInput.status === 200,
    "an API-key provider can be stored encrypted",
    JSON.stringify(secretInput.payload).slice(0, 200),
  );
  const integrationRead = await api("/api/business/integrations", { session: owner });
  const storedCustom = (integrationRead.payload.connections || []).find((row) => row.provider === "custom_api");
  check(Boolean(storedCustom) && storedCustom.hasCredentials === true, "the stored credential is reported as present");
  check(!JSON.stringify(integrationRead.payload).includes(`sim-${runTag}-not-a-secret`), "the credential value never returns to the client");
  const disconnect = await api("/api/business/integrations/custom_api/disconnect", {
    method: "POST",
    session: owner,
  });
  check(disconnect.status === 200, "the owner can revoke a connection");
  const afterDisconnect = await api("/api/business/integrations", { session: owner });
  check(
    !(afterDisconnect.payload.connections || []).some((row) => row.provider === "custom_api"),
    "the revoked credential is removed",
  );

  /* ------------------------------------------------------- n8n on VPS */
  step("Phase 3b — real n8n connection");
  const connect = await api("/api/business/n8n/connection", {
    method: "POST",
    session: owner,
    body: { baseUrl, apiKey },
  });
  check(connect.status === 200 || connect.status === 201, "Avenoris stores and verifies the real n8n connection", JSON.stringify(connect.payload).slice(0, 200));
  const webhookSecret = connect.payload.webhookSecret || connect.payload.connection?.webhookSecret;
  check(typeof webhookSecret === "string" && webhookSecret.length >= 20, "the connection issued a webhook secret once");
  check(!JSON.stringify(connect.payload.connection || {}).includes(apiKey), "the n8n API key is never returned");

  /* Prove the scope limit instead of hiding it. The workflow nodes below do
     not use Header Auth for this reason. */
  const credentialProbe = await fetch(`${baseUrl}/api/v1/credentials`, {
    method: "POST",
    headers: { "X-N8N-API-KEY": apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      name: `${testName} header auth`,
      type: "httpHeaderAuth",
      data: { name: "x-avenoris-token", value: webhookSecret },
    }),
  });
  check(
    credentialProbe.status === 403,
    "the n8n API key cannot create credentials, so Header Auth stays a manual step",
    String(credentialProbe.status),
  );
  evidence.n8nCredentialScope = credentialProbe.status;

  const inquiryPath = `avenoris-test-inquiry-${runTag}`;
  const bookingPath = `avenoris-test-booking-${runTag}`;
  const failurePath = `avenoris-test-failure-${runTag}`;

  inquiry = await n8n("/workflows", {
    method: "POST",
    body: {
      name: `${testName} · inquiry intake`,
      nodes: [
        webhookNode(inquiryPath),
        codeNode("Validate and prepare reply", INQUIRY_CODE),
        respondNode(),
      ],
      connections: chain(["Avenoris webhook", "Validate and prepare reply", "Respond"]),
      settings: { executionOrder: "v1" },
    },
  });
  createdWorkflows.push(inquiry);
  booking = await n8n("/workflows", {
    method: "POST",
    body: {
      name: `${testName} · booking request`,
      nodes: [
        webhookNode(bookingPath),
        codeNode("Check availability and book", BOOKING_CODE),
        respondNode(),
      ],
      connections: chain(["Avenoris webhook", "Check availability and book", "Respond"]),
      settings: { executionOrder: "v1" },
    },
  });
  createdWorkflows.push(booking);
  failing = await n8n("/workflows", {
    method: "POST",
    body: {
      name: `${testName} · failing CRM save`,
      nodes: [
        webhookNode(failurePath),
        codeNode("Simulated CRM timeout", FAILURE_CODE),
        respondNode(),
      ],
      connections: chain(["Avenoris webhook", "Simulated CRM timeout", "Respond"]),
      settings: { executionOrder: "v1" },
    },
  });
  createdWorkflows.push(failing);
  check(
    [inquiry, booking, failing].every((workflow) => workflow.id),
    "three real n8n workflows were created",
    createdWorkflows.map((row) => row.id).join(", "),
  );
  for (const workflow of [inquiry, booking, failing]) {
    await n8n(`/workflows/${workflow.id}/activate`, { method: "POST" });
  }
  const remoteList = await n8n("/workflows?limit=100");
  const activeIds = new Set(
    (remoteList.data || []).filter((row) => row.active).map((row) => row.id),
  );
  check(
    [inquiry, booking, failing].every((workflow) => activeIds.has(workflow.id)),
    "n8n reports the three TEST workflows as active",
  );

  /* ------------------------------------------------------------ phase 4 */
  step("Phase 4 — mapped automations");
  const mapA = await api("/api/business/n8n/workflows", {
    method: "POST",
    session: owner,
    body: {
      name: "Website inquiry intake (TEST)",
      templateKey: "business-admin",
      remoteId: inquiry.id,
      webhookPath: inquiryPath,
      mode: "webhook",
      active: true,
    },
  });
  check(mapA.status === 201, "the inquiry workflow is mapped to the test business", JSON.stringify(mapA.payload).slice(0, 200));
  const mapB = await api("/api/business/n8n/workflows", {
    method: "POST",
    session: owner,
    body: {
      name: "Booking request (TEST)",
      templateKey: "calendar-appointment",
      remoteId: booking.id,
      webhookPath: bookingPath,
      mode: "webhook",
      active: true,
    },
  });
  check(mapB.status === 201, "the booking workflow is mapped to the test business");
  const mapF = await api("/api/business/n8n/workflows", {
    method: "POST",
    session: owner,
    body: {
      name: "Failing CRM save (TEST)",
      templateKey: "customer-support",
      remoteId: failing.id,
      webhookPath: failurePath,
      mode: "webhook",
      active: true,
    },
  });
  check(mapF.status === 201, "the failure workflow is mapped to the test business");

  const gate = await api("/api/business/automations", {
    method: "POST",
    session: owner,
    body: {
      name: "Gmail brief without Google (TEST)",
      actionKind: "gmail_digest",
      enabled: true,
    },
  });
  check(gate.status === 409, "activation is refused without the required Google connection");
  check(gate.payload.error?.code === "INTEGRATION_NOT_CONNECTED", "the refusal names the missing integration");

  const createA = await api("/api/business/automations", {
    method: "POST",
    session: owner,
    body: {
      name: "Incoming customer inquiry (TEST)",
      description: "Validates a website inquiry and prepares a Dutch reply draft.",
      actionKind: "n8n_workflow",
      workflowId: mapA.payload.workflow.id,
      payload: {
        name: "Sanne de Vries",
        email: "sanne.test@example.com",
        phone: "+31 6 0000 0000",
        company: "Bakkerij Testklant",
        message: "Kunnen jullie een lunch voor 12 personen verzorgen op vrijdag?",
        source: "website form (test)",
      },
      enabled: true,
    },
  });
  check(createA.status === 201, "automation A is stored and switched on", JSON.stringify(createA.payload).slice(0, 200));
  automationA = createA.payload.automation;
  check(automationA.companyName === testName, "automation A names its business");
  check(automationA.integrationLabel.includes("n8n"), "automation A shows its connected service");
  check(automationA.enabled === true, "automation A is enabled");

  const createB = await api("/api/business/automations", {
    method: "POST",
    session: owner,
    body: {
      name: "Booking request (TEST)",
      description: "Checks the opening hours and confirms a test booking.",
      actionKind: "n8n_workflow",
      workflowId: mapB.payload.workflow.id,
      payload: {
        name: "Daan Jansen",
        email: "daan.test@example.com",
        service: "Lunch for 6",
        start: "2026-12-18T11:30:00.000Z",
        minutes: 90,
      },
      enabled: true,
    },
  });
  check(createB.status === 201, "automation B is stored and switched on");
  automationB = createB.payload.automation;

  const createF = await api("/api/business/automations", {
    method: "POST",
    session: owner,
    body: {
      name: "Failing CRM save (TEST)",
      description: "Controlled failure used to test error reporting.",
      actionKind: "n8n_workflow",
      workflowId: mapF.payload.workflow.id,
      payload: { email: "fail.test@example.com" },
      enabled: true,
    },
  });
  check(createF.status === 201, "the failure automation is stored");
  automationFailed = createF.payload.automation;

  const list = await api("/api/business/automations", { session: owner });
  check(list.status === 200, "the Automation Center lists the test automations");
  check(
    (list.payload.automations || []).some((row) => row.id === automationA.id),
    "the list includes automation A for this business",
  );

  const usage = await api("/api/business/integrations", { session: owner });
  check(
    (usage.payload.usage || []).some((row) => row.automationId === automationA.id && row.providers.includes("n8n")),
    "the integration page maps automation A to the n8n connection",
  );

  /* ------------------------------------------------------------ phase 5 */
  step("Phase 5 — real runs");
  const runA = await api(`/api/business/automations/${automationA.id}/run`, {
    method: "POST",
    session: owner,
  });
  check(runA.status === 200, "automation A runs through the real trigger path", JSON.stringify(runA.payload).slice(0, 240));
  check(runA.payload.run?.status === "completed", "automation A completed", runA.payload.run?.errorMessage);
  check(runA.payload.run?.trigger === "manual", "automation A is labelled as a manual run");
  const detailA = await api(`/api/business/automations/${automationA.id}`, { session: owner });
  check(detailA.status === 200, "automation A history opens");
  const resultA = detailA.payload.runs?.[0]?.result || {};
  const executionRowA = await d1
    .prepare("SELECT * FROM n8n_executions WHERE id = ?")
    .bind(resultA.executionId)
    .first();
  check(Boolean(executionRowA), "the n8n execution record is stored for automation A");
  const storedA = JSON.parse(executionRowA?.result_json || "{}");
  check(storedA.status === 200, "the n8n webhook answered HTTP 200", String(storedA.status));
  check(
    String(storedA.response?.inquiry?.email || "") === "sanne.test@example.com",
    "the actual inquiry data came back from n8n",
    JSON.stringify(storedA.response || {}).slice(0, 200),
  );
  check(
    String(storedA.response?.replyDraft || "").includes("Sanne"),
    "n8n returned a reply draft for the real payload",
  );

  const runB = await api(`/api/business/automations/${automationB.id}/run`, {
    method: "POST",
    session: owner,
  });
  check(runB.payload.run?.status === "completed", "automation B completed", runB.payload.run?.errorMessage);
  const detailB = await api(`/api/business/automations/${automationB.id}`, { session: owner });
  const resultB = detailB.payload.runs?.[0]?.result || {};
  const executionRowB = await d1
    .prepare("SELECT * FROM n8n_executions WHERE id = ?")
    .bind(resultB.executionId)
    .first();
  const storedB = JSON.parse(executionRowB?.result_json || "{}");
  check(String(storedB.response?.status || "") === "confirmed", "the booking was confirmed by the workflow");
  check(String(storedB.response?.bookingId || "").startsWith("BK-"), "the workflow returned a booking id", storedB.response?.bookingId);

  const executionsA = await n8n(`/executions?workflowId=${encodeURIComponent(inquiry.id)}&limit=5`);
  const execA = (executionsA.data || [])[0];
  check(Boolean(execA?.id), "n8n stored a real execution for automation A", execA?.id);
  check(execA?.status === "success" || execA?.finished === true, "the n8n execution for automation A succeeded", execA?.status);
  executionEvidence.push({
    workflow: "inquiry intake",
    workflowId: inquiry.id,
    executionId: execA?.id || null,
    status: execA?.status || null,
    inquiryEmail: storedA.response?.inquiry?.email || null,
  });
  const executionsB = await n8n(`/executions?workflowId=${encodeURIComponent(booking.id)}&limit=5`);
  const execB = (executionsB.data || [])[0];
  check(Boolean(execB?.id), "n8n stored a real execution for automation B", execB?.id);
  executionEvidence.push({
    workflow: "booking request",
    workflowId: booking.id,
    executionId: execB?.id || null,
    status: execB?.status || null,
    bookingId: storedB.response?.bookingId || null,
  });

  const sync = await api("/api/business/n8n/sync", { method: "POST", session: owner });
  check(sync.status === 200, "the workspace syncs the real n8n history");
  const mirrored = await d1
    .prepare("SELECT remote_execution_id, status FROM n8n_remote_executions WHERE business_id = ?")
    .bind(owner.business.id)
    .all();
  check(
    (mirrored.results || []).some((row) => String(row.remote_execution_id) === String(execA?.id)),
    "the Avenoris mirror stores the real n8n execution id",
  );

  /* The dashboard switch is an immediate external write. Exercise it against
     the live instance, then put the workflow back the way it was. */
  const toggleOff = await api(`/api/business/n8n/center/workflows/${encodeURIComponent(inquiry.id)}/active`, {
    method: "POST",
    session: owner,
    body: { active: false },
  });
  check(toggleOff.status === 200 && toggleOff.payload.active === false, "the dashboard switch deactivates the real workflow", JSON.stringify(toggleOff.payload).slice(0, 160));
  const afterToggle = await n8n(`/workflows/${encodeURIComponent(inquiry.id)}`);
  check(afterToggle.active === false, "n8n confirms the workflow is off");
  const toggleOn = await api(`/api/business/n8n/center/workflows/${encodeURIComponent(inquiry.id)}/active`, {
    method: "POST",
    session: owner,
    body: { active: true },
  });
  check(toggleOn.status === 200 && toggleOn.payload.active === true, "the dashboard switch activates it again");

  /* ------------------------------------------------------------ phase 6 */
  step("Phase 6 — controlled failure");
  const runF = await api(`/api/business/automations/${automationFailed.id}/run`, {
    method: "POST",
    session: owner,
  });
  check(runF.payload.run?.status === "failed", "the controlled failure is stored as failed", runF.payload.run?.status);
  check(String(runF.payload.run?.errorMessage || "").includes("HTTP"), "the stored error names the real HTTP failure", runF.payload.run?.errorMessage);
  const failureDetail = await api(`/api/business/automations/${automationFailed.id}`, { session: owner });
  check(failureDetail.payload.automation.status === "failing", "the automation is shown as failing");
  check(Boolean(failureDetail.payload.automation.lastError), "the error is visible on the automation");
  const executionsF = await n8n(`/executions?workflowId=${encodeURIComponent(failing.id)}&limit=5`);
  const execF = (executionsF.data || [])[0];
  check(Boolean(execF?.id), "n8n recorded the failing execution", execF?.id);
  check(execF?.status === "error" || execF?.status === "failed", "n8n reports the execution as failed", execF?.status);
  executionEvidence.push({
    workflow: "controlled failure",
    workflowId: failing.id,
    executionId: execF?.id || null,
    status: execF?.status || null,
  });
  const failureEvent = await d1
    .prepare("SELECT * FROM notification_events WHERE business_id = ? AND category = 'automation_failed' ORDER BY created_at DESC LIMIT 1")
    .bind(owner.business.id)
    .first();
  check(Boolean(failureEvent), "a notification event was stored for the owner");
  check(
    failureEvent?.status === "no_subscription",
    "delivery is reported honestly as no_subscription without a device",
    failureEvent?.status,
  );
  check(
    String(failureEvent?.body || "").includes("Failing CRM save (TEST)"),
    "the notification names the failed automation",
  );

  /* ------------------------------------------------------------ phase 7 */
  step("Phase 7 — management and isolation");
  const offA = await api(`/api/business/automations/${automationB.id}`, {
    method: "PATCH",
    session: owner,
    body: { enabled: false },
  });
  check(offA.status === 200 && offA.payload.automation.enabled === false, "the owner can switch an automation off");
  const offStored = await d1
    .prepare("SELECT enabled, next_run_at FROM automations WHERE id = ? AND business_id = ?")
    .bind(automationB.id, owner.business.id)
    .first();
  check(offStored?.enabled === 0 && offStored?.next_run_at === null, "the off switch is stored and clears the schedule");
  const backOn = await api(`/api/business/automations/${automationB.id}`, {
    method: "PATCH",
    session: owner,
    body: { enabled: true },
  });
  check(backOn.status === 200 && backOn.payload.automation.enabled === true, "the owner can switch it back on");

  const second = await seedTenant({
    email: `owner-b-${runTag}@simulation.test`,
    name: "Other Simulation Owner",
    businessName: `TEST — Other business ${runTag}`,
    industry: "Clinic",
  });
  const crossRead = await api(`/api/business/automations/${automationA.id}`, { session: second });
  check(crossRead.status === 404, "another business cannot open the automation");
  const crossRun = await api(`/api/business/automations/${automationA.id}/run`, {
    method: "POST",
    session: second,
  });
  check(crossRun.status === 404, "another business cannot run the automation");
  const crossWorkflow = await api(`/api/business/n8n/workflows/${mapA.payload.workflow.id}`, {
    method: "PATCH",
    session: second,
    body: { active: false },
  });
  check(crossWorkflow.status === 404, "another business cannot touch the n8n mapping");
  const secondIntegrations = await api("/api/business/integrations", { session: second });
  check(
    (secondIntegrations.payload.connections || []).length === 0,
    "the other business sees no stored credentials",
  );
  const secondN8n = await api("/api/business/n8n", { session: second });
  check(!secondN8n.payload.connection, "the other business sees no n8n connection");
  const crossRunLeak = JSON.stringify(crossRun.payload).includes(apiKey);
  check(!crossRunLeak, "no n8n key appears in a cross-tenant response");
  const ownerN8n = await api("/api/business/n8n", { session: owner });
  check(!JSON.stringify(ownerN8n.payload).includes(apiKey), "no n8n key appears in the owner view");
  check(
    !JSON.stringify(ownerN8n.payload).includes(webhookSecret),
    "the webhook secret is never returned after creation",
  );

  const automationOfOther = await api("/api/business/automations", { session: second });
  check(
    (automationOfOther.payload.automations || []).length === 0,
    "the other business has an empty automation list",
  );

  /* ------------------------------------------------------------ phase 8 */
  step("Phase 8 — server capacity");
  const metrics = await api("/api/business/vps/metrics", { session: owner });
  check(metrics.status === 200, "the metrics route answers for the workspace");
  check(metrics.payload.state === "never", "a workspace without a metrics key shows no server numbers");
  evidence.server = { n8nExecutions: [execA?.id, execB?.id, execF?.id].filter(Boolean) };
} catch (error) {
  failed += 1;
  console.error(`\nSIMULATION STOPPED: ${error?.message || error}`);
  if (error?.stack) console.error(error.stack.split("\n").slice(0, 6).join("\n"));
} finally {
  step("Cleanup");
  await cleanup();
}

evidence.summary = { passed, failed };
evidence.workflows = createdWorkflows.map((row) => ({ id: row.id, name: row.name }));
evidence.automations = [automationA, automationB, automationFailed]
  .filter(Boolean)
  .map((row) => ({ id: row.id, name: row.name, businessId: row.businessId }));
evidence.executions = executionEvidence;
evidence.finishedAt = new Date().toISOString();
const evidencePath = process.env.SIM_EVIDENCE_PATH || "";
if (evidencePath) {
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence written to ${evidencePath}`);
}

console.log(`\nSimulation: ${passed} passed, ${failed} failed.`);
if (failed) process.exit(1);
