import worker from "./worker.js";

// This test never reaches the internet. The provider fetch is replaced with a
// fake before any execution request is made.
const baseEnv = {
  DB: {},
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
  AVENORIS_AI_TOKEN: "fake-operator-token",
  AVENORIS_LEGACY_AI_ENABLED: "true",
};

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

async function request(path, init = {}, env = baseEnv) {
  return worker.fetch(new Request(`https://avenoris.test${path}`, init), env);
}

let executeSequence = 0;
function execute(body, headers = {}, env = baseEnv) {
  return request(
    "/api/ai/execute",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${baseEnv.AVENORIS_AI_TOKEN}`,
        // Keep the policy tests independent of the in-memory rate bucket.
        "cf-connecting-ip": `test-client-${++executeSequence}`,
        ...headers,
      },
      body: JSON.stringify(body),
    },
    env,
  );
}

const status = await request("/api/ai/status");
const statusJson = await status.json();
assert(status.status === 200, "status endpoint returns 200");
assert(
  statusJson.runtime.browserReady === true &&
    statusJson.runtime.browserSessionAuthConfigured === true &&
    statusJson.runtime.browserEndpoint === "/api/business/ai/execute",
  "authenticated browser execution is reported as ready when configured",
);
assert(statusJson.runtime.runtimeReady === true, "operator runtime reports ready with fake config");
assert(
  statusJson.runtime.configGaps.provider === false &&
    statusJson.runtime.configGaps.model === false &&
    statusJson.runtime.configGaps.operator === false,
  "status separates provider, model and operator gaps",
);
assert(statusJson.runtime.agents.length === 7, "all seven agents are exposed as safe summaries");
assert(
  statusJson.runtime.agents.every(
    (agent) => agent.allowedTools.length === 0 && agent.permissions.length > 0,
  ),
  "agents have explicit empty tools and declared permissions",
);

const legacyOff = await execute(
  { agentId: "research", prompt: "Draft a brief." },
  {},
  { ...baseEnv, AVENORIS_LEGACY_AI_ENABLED: "false" },
);
assert(legacyOff.status === 410, "tenant-less legacy AI is disabled by default");

let providerCalls = [];
let providerDelayMs = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  providerCalls.push({ url: String(url), init });
  if (providerDelayMs) await new Promise((resolve) => setTimeout(resolve, providerDelayMs));
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: "Fake provider draft for test." } }],
      usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

try {
  const normal = await execute({
    agentId: "research",
    prompt: "Summarise the account landscape.",
    taskId: "T-TEST-1",
    idempotencyKey: "T-TEST-1",
  });
  const normalJson = await normal.json();
  assert(normal.status === 200, "an allowlisted agent can execute");
  assert(normalJson.status === "completed", "a non-sensitive prompt completes");
  assert(normalJson.agent.capabilities.length > 0, "result includes agent capabilities");
  assert(normalJson.usage.totalTokens === 17, "token usage is passed through");
  assert(
    providerCalls.length === 1 &&
      providerCalls[0].url.includes("/accounts/fake-account/ai/v1/chat/completions"),
    "the fake provider receives the Cloudflare REST request",
  );
  assert(
    providerCalls[0].init.headers.authorization === "Bearer fake-provider-token",
    "the provider token is read server-side",
  );
  const providerBody = JSON.parse(providerCalls[0].init.body);
  assert(providerBody.model.includes("llama-3.3-70b"), "the server allowlist selects the model");
  assert(providerBody.max_tokens <= 512, "output tokens are capped");

  const approval = await execute({
    agentId: "research",
    prompt: "Send an email to a prospect.",
    taskId: "T-TEST-2",
    idempotencyKey: "T-TEST-2",
  });
  const approvalJson = await approval.json();
  assert(approval.status === 200, "a sensitive draft request is accepted for review");
  assert(approvalJson.status === "needs_approval", "send actions are gated for every agent");
  assert(approvalJson.approval?.required === true, "approval metadata is present");

  for (const [index, prompt] of [
    "Email the prospect about pricing.",
    "Reply to the customer with the policy.",
    "Update the CRM record for Acme.",
    "Reach out to the prospect.",
    "Ping the customer.",
    "Forward this to the team.",
    "Remind the team about the meeting.",
    "Open a ticket for the customer.",
    "Reserve a room for the meeting.",
    "Ship the order tomorrow.",
    "Text the customer.",
    "DM the team.",
    "Move the deal to closed.",
    "Cancel the subscription.",
    "Approve the refund.",
  ].entries()) {
    const gated = await execute({
      agentId: "research",
      prompt,
      idempotencyKey: `T-GATED-${index}`,
    });
    const gatedJson = await gated.json();
    assert(gated.status === 200, `external-intent prompt ${index + 1} is accepted`);
    assert(
      gatedJson.status === "needs_approval",
      `external-intent prompt ${index + 1} never reports completed`,
    );
  }

  const boundary = await execute({
    agentId: "research",
    prompt: "Map the market and list open questions.",
    idempotencyKey: "T-BOUNDARY",
  });
  const boundaryJson = await boundary.json();
  assert(boundaryJson.status === "completed", "word-boundary matching avoids false positives");

  const emptyStatus = await (await request("/api/ai/status", {}, {})).json();
  assert(
    emptyStatus.runtime.runtimeReady === false &&
      emptyStatus.runtime.browserReady === false &&
      emptyStatus.runtime.browserSessionAuthConfigured === true &&
      !JSON.stringify(emptyStatus).includes("fake-provider-token"),
    "unconfigured status is disabled and secret-free",
  );
  const noDbStatus = await (
    await request("/api/ai/status", {}, { ...baseEnv, DB: undefined })
  ).json();
  assert(
    noDbStatus.runtime.browserReady === false &&
      noDbStatus.runtime.browserExecutionReason === "database-not-configured",
    "browser readiness includes the D1 prerequisite",
  );
  const unconfigured = await execute(
    { agentId: "research", prompt: "Summarise this." },
    {},
    {},
  );
  assert(unconfigured.status === 503, "execution is disabled without configuration");

  const invalidModelEnv = { ...baseEnv, AI_MODEL: "not-on-the-allowlist" };
  const invalidModelStatus = await (
    await request("/api/ai/status", {}, invalidModelEnv)
  ).json();
  assert(invalidModelStatus.runtime.configGaps.model === true, "invalid models are reported");
  const invalidModel = await execute(
    { agentId: "research", prompt: "Summarise this." },
    {},
    invalidModelEnv,
  );
  assert(invalidModel.status === 503, "invalid models are rejected before execution");

  const invalidJson = await request(
    "/api/ai/execute",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${baseEnv.AVENORIS_AI_TOKEN}`,
      },
      body: "{",
    },
    baseEnv,
  );
  assert(invalidJson.status === 400, "invalid JSON is rejected");

  const oversized = await request(
    "/api/ai/execute",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${baseEnv.AVENORIS_AI_TOKEN}`,
      },
      body: JSON.stringify({ agentId: "research", prompt: "x".repeat(13_000) }),
    },
    baseEnv,
  );
  assert(oversized.status === 413, "oversized request bodies are rejected");

  const disabledEnv = { ...baseEnv, AI_DISABLED_AGENTS: "research" };
  const disabledStatus = await (
    await request("/api/ai/status", {}, disabledEnv)
  ).json();
  assert(
    disabledStatus.runtime.agents.find((agent) => agent.id === "research")?.enabled === false,
    "server configuration can disable an agent",
  );
  const disabledAgent = await execute(
    { agentId: "research", prompt: "Summarise this." },
    {},
    disabledEnv,
  );
  assert(disabledAgent.status === 403, "a server-disabled agent cannot execute");

  const rateStatuses = [];
  for (let index = 0; index < 21; index += 1) {
    const response = await execute(
      { agentId: "research", prompt: "Summarise the same view." },
      { "cf-connecting-ip": "rate-test-client" },
    );
    rateStatuses.push(response.status);
  }
  assert(
    rateStatuses.slice(0, 20).every((status) => status === 200) &&
      rateStatuses[20] === 429,
    "the per-client rate limit rejects the 21st request",
  );

  providerDelayMs = 40;
  const duplicateKey = "T-TEST-DUPLICATE";
  const duplicateResults = await Promise.all([
    execute({ agentId: "operations", prompt: "Summarise the queue.", idempotencyKey: duplicateKey }),
    execute({ agentId: "operations", prompt: "Summarise the queue.", idempotencyKey: duplicateKey }),
  ]);
  const duplicateStatuses = duplicateResults.map((response) => response.status).sort();
  assert(
    duplicateStatuses[0] === 200 && duplicateStatuses[1] === 409,
    "concurrent duplicate execution is rejected",
  );
  providerDelayMs = 0;

  const browser = await execute(
    { agentId: "research", prompt: "Summarise this." },
    { origin: "https://avenoris.test" },
  );
  const browserJson = await browser.json();
  assert(browser.status === 403, "browser-origin execution is rejected");
  assert(
    browserJson.error.code === "BROWSER_EXECUTION_DISABLED",
    "browser rejection has an explicit code",
  );

  const unauthorized = await execute(
    { agentId: "research", prompt: "Summarise this." },
    { authorization: "Bearer wrong-token" },
  );
  assert(unauthorized.status === 401, "a wrong operator token is rejected");

  const invalidAgent = await execute({ agentId: "not-an-agent", prompt: "test" });
  assert(invalidAgent.status === 400, "unknown agents are rejected before execution");

  const unknown = await request("/api/ai/unknown");
  assert(unknown.status === 404, "unknown AI routes return 404");

  const appGate = await request("/app");
  assert(
    appGate.status === 302 && appGate.headers.get("location") === "/login/",
    "anonymous /app/ is redirected to the sign-in route",
  );
  const health = await request("/api/health");
  const healthJson = await health.json();
  assert(
    health.status === 200 &&
      healthJson.service === "avenoris-backend" &&
      healthJson.runtime.frontend === "same-origin",
    "health endpoint identifies the same-origin product service",
  );

  const after = await (await request("/api/ai/status")).json();
  assert(
    after.telemetry.requests === providerCalls.length,
    "telemetry counts only provider executions",
  );
  assert(
    after.telemetry.successes === providerCalls.length,
    "telemetry counts successful executions",
  );
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${passed} checks passed. No external provider was called.`);
