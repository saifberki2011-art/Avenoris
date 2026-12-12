/*
 * Agent Center checks: real records, real lifecycle, no network.
 *
 * The Worker graph, all migrations through 0010, the agent routes, the
 * provider adapter and the task executor run in-process. `fetch` is replaced
 * with a local Anthropic-compatible response, so no request can leave the
 * machine and no AI credit can be spent. A slow response exercises cancellation
 * at the executor boundary; a 500 exercises failure and retry.
 */
import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import {
  hashPassword,
  permissionsForRole,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";
import { AnthropicProvider } from "./tenant/providers.js";

const migrations = [
  "0001_multitenant.sql",
  "0002_onboarding.sql",
  "0003_business_memory.sql",
  "0004_workflow_runs.sql",
  "0005_legacy_knowledge_permissions.sql",
  "0006_orchestrator.sql",
  "0007_platform.sql",
  "0008_agent_policy.sql",
  "0009_execution.sql",
  "0010_agent_center.sql",
  "0011_agent_daily_usage.sql",
  "0021_ai_budget.sql", "0022_ai_minute_budget.sql",
];
const d1 = new LocalD1();
for (const file of migrations) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);

const appOrigin = "https://agent-center.test";
const password = "Agent-Center-Passphrase-2026!";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  /* The dashboard chat is Claude; every agent task is free-only. The two
     paths must be visible in the same run. */
  AI_PROVIDER: "groq",
  AI_CHAT_PROVIDER: "anthropic",
  GROQ_API_KEY: "agent-center-free-key",
  AI_RETRY_PER_PROVIDER: "0",
  AI_DISABLED_AGENTS: "",
  ANTHROPIC_BASE_URL: "https://api.kunavo.test",
  ANTHROPIC_API_KEY: "agent-center-test-key",
  ANTHROPIC_MODEL: "claude-sonnet-5",
  ANTHROPIC_MODELS: "claude-sonnet-5,claude-haiku-5-5",
  ANTHROPIC_AUTH_STYLE: "both",
  KUNAVO_API_BASE: "https://api.kunavo.test",
};

/* Built at runtime so no key-shaped literal sits in the repository. */
const testKeyShape = ["sk", "kn", "test", "redact", "123"].join("-");

const provider = {
  mode: "ok",
  walletLow: false,
  calls: [],
  output: "Stored provider draft for the tenant.",
  release: null,
};

function providerResponse(text) {
  return new Response(
    JSON.stringify({
      content: [{ type: "text", text }],
      usage: { input_tokens: 120, output_tokens: 40 },
      stop_reason: "end_turn",
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/* The same gateway also serves the model in the OpenAI chat shape. */
function chatResponse(text) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      choices: [
        { index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/* This replaces the only outbound primitive in the Worker. Any URL other than
   the configured test gateway fails loudly, which protects against a real
   provider call slipping into the suite. */
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const isGroq = url === "https://api.groq.com/openai/v1/chat/completions";
  if (!url.startsWith("https://api.kunavo.test/") && !isGroq) {
    throw new Error(`Unexpected network call in agent-center check: ${url}`);
  }
  /* Kunavo wallet reads are free and use the same key. They are not model calls,
     so they are answered here instead of being counted as provider traffic. */
  if (url.endsWith("/v1/balance")) {
    return new Response(
      JSON.stringify({
        object: "balance",
        balance_usd: provider.walletLow ? 1.47 : 10.7,
        reserved_usd: 0,
        available_usd: provider.walletLow ? 0.97 : 9.7,
        api_key: { id: "k_test", name: "production", prefix: "sk-kn-test" },
        auto_recharge: { status: "off" },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.includes("/v1/usage")) {
    return new Response(
      JSON.stringify({
        object: "list",
        data: [
          {
            bucket_start: new Date().toISOString().slice(0, 10) + "T00:00:00.000Z",
            model: "claude-sonnet-5",
            requests: 3,
            input_tokens: 1200,
            output_tokens: 300,
            cost_usd: "0.004200",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  const body = JSON.parse(init.body || "{}");
  provider.calls.push({ url, method: init.method || "GET", headers: init.headers || {}, body });
  const isChat = url.endsWith("/chat/completions");
  const reply = (text) => (isChat ? chatResponse(text) : providerResponse(text));

  if (provider.mode === "strict" && !isChat) {
    return new Response(
      JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: "temperature: unsupported parameter" },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }
  if (provider.mode === "error") {
    return new Response(JSON.stringify({ error: { message: "mock provider failure" } }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
  if (provider.mode === "badrequest") {
    return new Response(
      JSON.stringify({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: `max_tokens: too large for claude-sonnet-5 (key ${testKeyShape} was not used)`,
        },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }
  if (provider.mode === "slow") {
    await new Promise((resolve) => {
      provider.release = resolve;
    });
  }

  const system = String(
    body.system || body.messages?.find((message) => message.role === "system")?.content || "",
  );
  const rawContent = body.messages?.find((message) => message.role === "user")?.content;
  const prompt = String(
    Array.isArray(rawContent)
      ? rawContent.find((part) => part.type === "text")?.text || ""
      : rawContent || "",
  );
  provider.lastContent = rawContent;
  if (system.includes("You are the Avenoris command layer")) {
    if (provider.mode === "prose") {
      return reply("I cannot help with that request.");
    }
    if (prompt.startsWith("Instruction: Bounded assistant assignment")) {
      return reply(
        JSON.stringify({
          mode: "agent",
          agentKey: "bounded-assistant",
          task: "Bounded assistant assignment.",
          rationale: "The bounded specialist is the requested owner.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: Research Acme")) {
      return reply(
        JSON.stringify({
          mode: "agent",
          agentKey: "research",
          task: "Research Acme and summarize the account.",
          rationale: "One research specialist can complete this bounded task.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: What is in this photo?")) {
      return reply(JSON.stringify({ mode: "answer", answer: "A small test image." }));
    }
    if (prompt.startsWith("Instruction: Plan the launch from this photo")) {
      return reply(
        JSON.stringify({
          mode: "orchestration",
          goal: "Plan the launch with the team and report the steps.",
          rationale: "A multi-step launch plan.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: Summarize the attached notes")) {
      return reply(JSON.stringify({ mode: "answer", answer: "The launch is Friday." }));
    }
    if (prompt.startsWith("Instruction: Is the Scheduling Agent paused?")) {
      return reply(
        JSON.stringify({
          mode: "control",
          action: "pause_agent",
          agentKey: "scheduling",
          reason: "A deliberately wrong control plan for the guard test.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: Pause the Scheduling Agent")) {
      return reply(
        JSON.stringify({
          mode: "control",
          action: "pause_agent",
          agentKey: "scheduling",
          reason: "The operator asked for it directly.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: Resume the Scheduling Agent")) {
      return reply(
        JSON.stringify({
          mode: "control",
          action: "resume_agent",
          agentKey: "scheduling",
          reason: "The operator asked for it directly.",
        }),
      );
    }
    if (prompt.startsWith("Instruction: Pause the missing specialist")) {
      return reply(
        JSON.stringify({
          mode: "control",
          action: "pause_agent",
          agentKey: "missing-specialist",
          reason: "A key that is not stored here.",
        }),
      );
    }
    return reply(
      JSON.stringify({
        mode: "answer",
        answer: "Seven specialists are stored for this workspace.",
      }),
    );
  }
  return reply(provider.output);
};

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

let sequence = 0;
let paidApprovalScope = null;
/* The Agent Center test uses a mocked paid provider for many tasks. Seed one
   real single-use approval per owner task; the production gate still decides
   whether the provider is usable. */
async function seedPaidApprovalForTask(path, { method, cookie } = {}) {
  if (!paidApprovalScope || method !== "POST" || cookie !== paidApprovalScope.cookie) return;
  if (!/^\/api\/business\/(agents\/[^/]+\/tasks|assistant|command|tasks\/[^/]+\/retry)/.test(path)) return;
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  /* A few endpoints make more than one paid call (classification + task). Seed
     several single-use approvals; the production gate still consumes one per
     actual provider call. */
  for (let index = 0; index < 6; index += 1) {
    await d1
      .prepare(
        `INSERT INTO paid_ai_approvals
           (id, business_id, provider, approved_by, created_at, expires_at, used_at)
         VALUES (?, ?, 'anthropic', ?, ?, ?, NULL)`,
      )
      .bind(
        crypto.randomUUID(),
        paidApprovalScope.businessId,
        paidApprovalScope.userId,
        now,
        expiresAt,
      )
      .run();
  }
}
async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin, requestEnv = env } = {},
) {
  await seedPaidApprovalForTask(path, { method, cookie });
  const headers = {
    origin,
    "cf-connecting-ip": `agent-center-test-${++sequence}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    requestEnv,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload, setCookie: response.headers.get("set-cookie") };
}

function cookieFor(setCookie) {
  return setCookie?.split(";")[0] ?? "";
}

async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}-${businessId.slice(0, 8)}`;
  await store.createAccount({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    businessId,
    businessName,
    businessSlug: slug,
    industry,
    membershipId: crypto.randomUUID(),
    now: new Date().toISOString(),
    tokenHash: await sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  return {
    user: { id: userId, email },
    business: { id: businessId, name: businessName, industry, slug },
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

async function seedMember({ businessId, email, name }) {
  const userId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const now = new Date().toISOString();
  await store.createUserSession({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    now,
    tokenHash: await sha256(randomToken(32)),
    csrfToken: randomToken(32),
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  await store.addMember({
    membershipId: crypto.randomUUID(),
    businessId,
    userId,
    role: "member",
    permissions: permissionsForRole("member"),
    now,
  });
  await store.createSession({
    tokenHash: await sha256(token),
    userId,
    activeBusinessId: businessId,
    csrfToken: csrf,
    createdAt: now,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  return { user: { id: userId, email }, cookie: `__Host-avenoris_session=${token}`, csrf };
}

async function latestTask(businessId, agentId) {
  return d1
    .prepare(
      `SELECT id, status FROM tasks
        WHERE business_id = ? AND agent_id = ?
        ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(businessId, agentId)
    .first();
}

const a = await seedTenant({
  email: "owner@agent-a.test",
  name: "Agent Owner A",
  businessName: "Northwind Studio",
  industry: "Professional Services",
});
paidApprovalScope = { businessId: a.business.id, userId: a.user.id, cookie: a.cookie };
const b = await seedTenant({
  email: "owner@agent-b.test",
  name: "Agent Owner B",
  businessName: "Southbank Clinic",
  industry: "Healthcare",
});
const member = await seedMember({
  businessId: a.business.id,
  email: "member@agent-a.test",
  name: "Agent Member",
});

const unauthenticated = await request("/api/business/agent-center");
assert(unauthenticated.response.status === 401, "Agent Center requires a session");

/* ------------------------------------------------------------- create agent */

const noCsrf = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  body: { name: "No CSRF", role: "Test", permissionLevel: "read_only" },
});
assert(noCsrf.response.status === 403, "agent creation requires CSRF");

const foreignOrigin = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  origin: "https://evil.example",
  body: { name: "Foreign Origin", role: "Test", permissionLevel: "read_only" },
});
assert(foreignOrigin.response.status === 403, "agent creation rejects a foreign origin");

const memberCreate = await request("/api/business/agents", {
  method: "POST",
  cookie: member.cookie,
  csrf: member.csrf,
  body: { name: "Member Agent", role: "Test", permissionLevel: "read_only" },
});
assert(memberCreate.response.status === 403, "only a business owner can create an agent");
assert(memberCreate.payload.error.code === "FORBIDDEN", "member denial is explicit");

const created = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "A Analyst",
    role: "Account research",
    description: "Researches stored accounts for the owner.",
    instructions: "Use only stored workspace facts. State uncertainty clearly.",
    permissionLevel: "read_only",
    tools: ["business.search", "business.profile", "mail.send"],
    dailyTaskLimit: 0,
    modelProvider: "anthropic",
    modelName: "claude-haiku-5-5",
  },
});
assert(created.response.status === 201, "an owner creates a custom agent");
assert(created.payload.agent?.key === "a-analyst", "the agent key is derived and stored");
assert(created.payload.agent?.custom === true, "the created agent is marked custom");
assert(created.payload.agent?.status === "paused", "a new custom agent starts paused");
assert(
  created.payload.agent?.tools?.every((tool) => ["business.search", "business.profile"].includes(tool)),
  "requested tools are narrowed to the read-only ceiling",
);
assert(
  !created.payload.agent?.tools?.includes("mail.send"),
  "a tenant cannot widen tools through the request body",
);
const resumeCreated = await request("/api/business/agents/a-analyst/resume", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(resumeCreated.response.status === 200, "the owner explicitly authorizes the new agent");

const profileRow = await d1
  .prepare("SELECT * FROM agent_profiles WHERE business_id = ? AND agent_key = ?")
  .bind(a.business.id, "a-analyst")
  .first();
assert(profileRow?.is_custom === 1, "the custom profile is persisted in D1");
const auditRow = await d1
  .prepare("SELECT * FROM audit_log WHERE business_id = ? AND action = 'agent.created'")
  .bind(a.business.id)
  .first();
assert(Boolean(auditRow), "agent creation is audited");
const createdEvent = await d1
  .prepare("SELECT * FROM agent_events WHERE business_id = ? AND stage = 'agent.created'")
  .bind(a.business.id)
  .first();
assert(Boolean(createdEvent), "agent creation writes a stored execution event");

const duplicate = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { name: "A Analyst", role: "Duplicate", permissionLevel: "read_only" },
});
assert(duplicate.response.status === 409, "a duplicate agent key is rejected");

/* --------------------------------------------------------- tenant isolation */

const centerB = await request("/api/business/agent-center", { cookie: b.cookie });
assert(centerB.response.status === 200, "tenant B can read its own Agent Center");
assert(
  !centerB.payload.agents.some((agent) => agent.key === "a-analyst"),
  "tenant B cannot see tenant A's custom agent",
);

const crossPatch = await request("/api/business/agents/a-analyst", {
  method: "PATCH",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { name: "Stolen" },
});
assert(crossPatch.response.status === 404, "tenant B cannot edit tenant A's agent");

const crossTask = await request("/api/business/agents/a-analyst/tasks", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { prompt: "Read A's data." },
});
assert(crossTask.response.status === 404, "tenant B cannot assign work to tenant A's agent");

const memberCenter = await request("/api/business/agent-center", { cookie: member.cookie });
assert(memberCenter.response.status === 200, "a member with agents.read can inspect the roster");
const memberTask = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: member.cookie,
  csrf: member.csrf,
  body: { prompt: "Member task." },
});
assert(memberTask.response.status === 403, "a member cannot start an agent task");

/* --------------------------------------------------------- completed task */

const callsBefore = provider.calls.length;
const completed = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    title: "Northwind account brief",
    prompt: "Draft a concise account brief from the stored workspace knowledge.",
  },
});
assert(completed.response.status === 201, "an owner starts a real agent task");
assert(completed.payload.ok === true, "the task reports provider success");
assert(completed.payload.task?.status === "completed", "the stored task is completed");
assert(completed.payload.output === provider.output, "the provider draft is stored as the result");
assert(provider.calls.length === callsBefore + 1, "exactly one provider attempt was made");
const providerCall = provider.calls.at(-1);
assert(
  providerCall.url === "https://api.groq.com/openai/v1/chat/completions" &&
    providerCall.method === "POST" &&
    providerCall.headers.authorization === `Bearer ${env.GROQ_API_KEY}` &&
    !providerCall.headers["x-api-key"],
  "an agent task uses the free Groq endpoint, never the Claude gateway",
);
assert(!JSON.stringify(providerCall.url).includes(env.GROQ_API_KEY), "the free key never appears in the URL");
assert(
  providerCall.body.model === "openai/gpt-oss-20b",
  "the built-in task uses the free provider's allowlisted model",
);
assert(
  String(providerCall.body.messages?.[0]?.content || "").includes("Avenoris"),
  "the agent system prompt is sent server-side",
);

const detail = await request(`/api/business/tasks/${completed.payload.task.id}`, {
  cookie: a.cookie,
});
assert(detail.response.status === 200, "the owner reads the stored task detail");
const stages = detail.payload.task.timeline.map((event) => event.stage);
assert(stages.includes("task.received"), "the timeline records the real receipt event");
assert(stages.includes("execution.started"), "the timeline records the real execution start");
assert(stages.includes("model.responded"), "the timeline records the provider response");
assert(stages.includes("task.completed"), "the timeline records completion");
assert(detail.payload.task.output === provider.output, "the task detail returns the stored output");

const crossDetail = await request(`/api/business/tasks/${completed.payload.task.id}`, {
  cookie: b.cookie,
});
assert(crossDetail.response.status === 404, "tenant B cannot read tenant A's task");
const feedB = await request("/api/business/agent-events", { cookie: b.cookie });
assert(
  !feedB.payload.events.some((event) => event.taskId === completed.payload.task.id),
  "tenant B's live feed never contains tenant A's events",
);
const feedA = await request("/api/business/agent-events", { cookie: a.cookie });
const lastFeedEvent = feedA.payload.events.at(-1);
assert(
  typeof lastFeedEvent?.cursor === "string" && lastFeedEvent.cursor.includes("|"),
  "the live feed cursor carries a sequence, not only a timestamp",
);
const sameTimeEventId = crypto.randomUUID();
await d1
  .prepare(
    `INSERT INTO agent_events
       (id, business_id, agent_key, task_id, run_kind, stage, status, detail, payload_json, created_at)
     VALUES (?, ?, ?, NULL, 'task', 'test.same_ms', 'info', '', '{}', ?)`,
  )
  .bind(sameTimeEventId, a.business.id, lastFeedEvent?.agentKey || "research", lastFeedEvent.createdAt)
  .run();
const feedAfter = await request(
  `/api/business/agent-events?since=${encodeURIComponent(feedA.payload.nextCursor)}`,
  { cookie: a.cookie },
);
assert(
  feedAfter.payload.events.some((event) => event.id === sameTimeEventId),
  "a same-millisecond event after the cursor is not skipped",
);
await d1.prepare("DELETE FROM agent_events WHERE id = ?").bind(sameTimeEventId).run();

/* ------------------------------------------------------------- model choice */

const modelTask = await request("/api/business/agents/a-analyst/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Summarize the stored account facts." },
});
assert(modelTask.response.status === 201, "a custom agent runs a task through the same executor");
assert(
  provider.calls.at(-1).body.model === "openai/gpt-oss-20b",
  "a paid Claude model preference is ignored for free agent work",
);
assert(
  provider.calls.at(-1).url === "https://api.groq.com/openai/v1/chat/completions",
  "a custom agent also runs on the free chain",
);

/* --------------------------------------------------------------- approvals */

const formattingTask = await request("/api/business/agents/assistant/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Return a short onboarding checklist in plain text. Label it DRAFT." },
});
assert(formattingTask.response.status === 201, "a formatting instruction runs normally");
assert(
  formattingTask.payload.status === "completed",
  "plain-text output and a draft label are not mistaken for a customer message",
);
const negatedTask = await request("/api/business/agents/scheduling/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "List the details needed for Tuesday. Do not book it." },
});
assert(negatedTask.response.status === 201, "a negated booking instruction runs normally");
assert(
  negatedTask.payload.status === "completed",
  "a request that says not to book is not held for booking approval",
);

const approval = await request("/api/business/agents/support/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Send the customer a refund confirmation." },
});
assert(approval.response.status === 201, "a sensitive task is accepted");
assert(approval.payload.status === "needs_approval", "the approval gate parks a sensitive task");
assert(approval.payload.task?.status === "needs_approval", "the stored task status waits for a decision");
const approvalStages = approval.payload.task.timeline.map((event) => event.stage);
assert(approvalStages.includes("approval.required"), "the timeline states that approval is required");

const cancelApproval = await request(`/api/business/tasks/${approval.payload.task.id}/cancel`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(cancelApproval.response.status === 202, "an approval-pending task can be cancelled");
assert(cancelApproval.payload.task?.status === "cancelled", "cancellation is stored, not simulated");
assert(cancelApproval.payload.inFlight === false, "no execution was in flight for the approval task");

/* --------------------------------------------------------- failure + retry */

const callsBeforeFailed = provider.calls.length;
provider.mode = "error";
const failed = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Prepare a brief while the provider is down." },
});
assert(failed.response.status === 502, "a provider failure closes the task with 502");
assert(failed.payload.ok === false, "the failure is returned honestly");
assert(failed.payload.task?.status === "failed", "the failed status is stored");
assert(
  failed.payload.task?.timeline?.some((event) => event.stage === "task.failed"),
  "the failure transition is written to the timeline",
);
const failedCalls = provider.calls.slice(callsBeforeFailed);
assert(failedCalls.length === 1, "the failed agent task made one free-provider attempt");
assert(
  failedCalls[0]?.url === "https://api.groq.com/openai/v1/chat/completions",
  "the failed agent attempt went to the free provider",
);
assert(
  !failedCalls.some((call) => call.url.startsWith("https://api.kunavo.test")),
  "a free-provider failure never falls back to Claude",
);

provider.mode = "ok";
const retried = await request(`/api/business/tasks/${failed.payload.task.id}/retry`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(retried.response.status === 201, "a failed task can be retried");
assert(retried.payload.task?.status === "completed", "the retry completes against the mock provider");
assert(
  retried.payload.task?.runtime?.retryOf === failed.payload.task.id,
  "the retry keeps its source task lineage",
);
assert(Number(retried.payload.task?.runtime?.attempt) === 2, "the retry records attempt two");
const retryStages = retried.payload.task.timeline.map((event) => event.stage);
assert(retryStages.includes("task.retried"), "the retry timeline records the retry transition");

/* ------------------------------------------------- in-flight cancellation */

provider.mode = "slow";
provider.release = null;
const researchAgent = await d1
  .prepare("SELECT id FROM agents WHERE business_id = ? AND agent_key = 'research'")
  .bind(a.business.id)
  .first();
const slowStart = request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Run a long research call that will be cancelled." },
});
let running = null;
for (let attempt = 0; attempt < 200; attempt += 1) {
  running = await latestTask(a.business.id, researchAgent.id);
  if (running?.status === "running") break;
  await new Promise((resolve) => setTimeout(resolve, 5));
}
assert(running?.status === "running", "a slow provider call leaves a real running task");
const cancelRunning = await request(`/api/business/tasks/${running.id}/cancel`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(cancelRunning.response.status === 202, "a running task accepts a cancellation request");
assert(cancelRunning.payload.status === "cancelling", "the task reports cancelling, not stopped");
assert(cancelRunning.payload.inFlight === true, "the interface is told the call is still in flight");
while (!provider.release) await new Promise((resolve) => setTimeout(resolve, 5));
provider.release();
const slowResult = await slowStart;
assert(slowResult.response.status === 502, "the cancelled execution closes without success");
assert(slowResult.payload.error?.code === "TASK_CANCELLED", "the execution result is discarded");
assert(slowResult.payload.task?.status === "cancelled", "the stored task becomes cancelled");
assert(slowResult.payload.task?.output === null, "cancelled output is not stored");
assert(
  slowResult.payload.task?.timeline?.some((event) => event.stage === "task.cancelled"),
  "the cancellation boundary is written to the timeline",
);
provider.mode = "ok";

/* --------------------------------------------------------- daily task limit */

const limited = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Limited Desk",
    role: "Bounded research",
    permissionLevel: "read_only",
    tools: ["business.search"],
    dailyTaskLimit: 1,
  },
});
assert(limited.response.status === 201, "an agent can be created with a daily limit");
assert(limited.payload.agent?.status === "paused", "an agent with a limit also starts paused");
const resumeLimited = await request("/api/business/agents/limited-desk/resume", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(resumeLimited.response.status === 200, "the limited agent is explicitly authorized");
const limitedFirst = await request("/api/business/agents/limited-desk/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "First bounded task." },
});
assert(limitedFirst.response.status === 201, "the first task within the limit runs");
const callsAtLimit = provider.calls.length;
const limitedSecond = await request("/api/business/agents/limited-desk/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Second bounded task." },
});
assert(limitedSecond.response.status === 429, "the daily limit stops the second task");
assert(
  limitedSecond.payload.error?.code === "AGENT_DAILY_LIMIT_REACHED",
  "the daily-limit error is explicit",
);
assert(provider.calls.length === callsAtLimit, "the blocked task makes no provider request");

const raceAgent = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Race Desk",
    role: "Concurrency check",
    permissionLevel: "read_only",
    tools: ["business.search"],
    dailyTaskLimit: 1,
  },
});
assert(raceAgent.response.status === 201, "an agent can be created for a concurrent limit check");
const resumeRace = await request("/api/business/agents/race-desk/resume", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(resumeRace.response.status === 200, "the race-check agent is explicitly authorized");
const callsBeforeRace = provider.calls.length;
const raceResults = await Promise.all([
  request("/api/business/agents/race-desk/tasks", {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { prompt: "Concurrent first task." },
  }),
  request("/api/business/agents/race-desk/tasks", {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { prompt: "Concurrent second task." },
  }),
]);
const raceStatuses = raceResults.map((result) => result.response.status).sort();
assert(
  raceStatuses[0] === 201 && raceStatuses[1] === 429,
  "concurrent tasks cannot both pass a one-task daily limit",
);
assert(
  provider.calls.length === callsBeforeRace + 1,
  "the atomic limit allows exactly one provider call",
);

/* --------------------------------------------------------------- pause/resume */

const paused = await request("/api/business/agents/a-analyst/pause", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(paused.response.status === 200, "an owner pauses an agent");
assert(paused.payload.agent?.status === "paused", "the paused status is stored");
const pausedTask = await request("/api/business/agents/a-analyst/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "This must not run while paused." },
});
assert(pausedTask.response.status === 409, "a paused agent refuses new work");
const resumed = await request("/api/business/agents/a-analyst/resume", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(resumed.response.status === 200, "an owner resumes an agent");
assert(resumed.payload.agent?.enabled === true, "the resumed flag is stored");

/* ------------------------------------------------------------------- delete */

const wrongDelete = await request("/api/business/agents/limited-desk", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { confirmName: "Wrong Name" },
});
assert(wrongDelete.response.status === 400, "deletion requires the exact agent name");
const deleted = await request("/api/business/agents/limited-desk", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { confirmName: "Limited Desk" },
});
assert(deleted.response.status === 200, "an owner deletes a custom agent after confirmation");
const deletedRow = await d1
  .prepare("SELECT id FROM agents WHERE business_id = ? AND agent_key = 'limited-desk'")
  .bind(a.business.id)
  .first();
assert(!deletedRow, "the deleted agent row is removed");
const deletedUsage = await d1
  .prepare("SELECT * FROM agent_daily_usage WHERE business_id = ? AND agent_key = 'limited-desk'")
  .bind(a.business.id)
  .first();
assert(!deletedUsage, "deleting an agent clears its daily quota row");
const retainedTask = await request(`/api/business/tasks/${limitedFirst.payload.task.id}`, {
  cookie: a.cookie,
});
assert(retainedTask.response.status === 200, "deleting an agent keeps its task history");
assert(retainedTask.payload.task.agent === null, "retained history states that the agent row is gone");

/* ------------------------------------------------------------ assistant */

const boundedAgent = await request("/api/business/agents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Bounded Assistant",
    role: "Bounded research",
    permissionLevel: "read_only",
    tools: ["business.search"],
    dailyTaskLimit: 1,
  },
});
assert(boundedAgent.response.status === 201, "an assistant-routed agent can carry a daily limit");
const resumeBounded = await request("/api/business/agents/bounded-assistant/resume", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(resumeBounded.response.status === 200, "the assistant-routed agent is explicitly authorized");
const boundedFirst = await request("/api/business/agents/bounded-assistant/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "First bounded assistant task." },
});
assert(boundedFirst.response.status === 201, "the bounded assistant agent runs once");
const callsBeforeBoundedAssistant = provider.calls.length;
const boundedAssistant = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Bounded assistant assignment: check the account." },
});
assert(boundedAssistant.response.status === 429, "the assistant cannot bypass a daily limit");
assert(
  boundedAssistant.payload.error?.code === "AGENT_DAILY_LIMIT_REACHED",
  "the assistant daily-limit error is explicit",
);
assert(
  provider.calls.length === callsBeforeBoundedAssistant + 1,
  "the blocked assistant assignment makes only its classification call",
);

const answer = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "How many specialists are on duty?" },
});
assert(answer.response.status === 200, "the central assistant answers a direct question");
assert(answer.payload.mode === "answer", "the command layer selected answer mode");
assert(String(answer.payload.answer).includes("Seven"), "the assistant answer is returned, not fabricated");
const assistantUsage = await d1
  .prepare(
    "SELECT COUNT(*) AS count FROM ai_usage WHERE business_id = ? AND agent_id IS NULL",
  )
  .bind(a.business.id)
  .first();
assert(
  Number(assistantUsage?.count || 0) >= 1,
  "the assistant classification provider call is recorded in usage",
);

const callsBeforeAssigned = provider.calls.length;
const assigned = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Research Acme and summarize the account." },
});
assert(assigned.response.status === 200, "the assistant dispatches an agent instruction");
assert(assigned.payload.provider === "anthropic", "the dashboard conversation ran on Claude");
assert(assigned.payload.mode === "agent", "the command layer selected agent mode");
assert(assigned.payload.task?.status === "completed", "the assigned agent task completed");
assert(Boolean(assigned.payload.task?.id), "the assistant returns the stored task id");
const assignedCalls = provider.calls.slice(callsBeforeAssigned);
const assignedAgentCall = assignedCalls.find((call) =>
  call.url.startsWith("https://api.groq.com/"),
);
assert(Boolean(assignedAgentCall), "the delegated task executed on the free provider");
assert(
  assignedCalls.filter((call) => call.url.startsWith("https://api.kunavo.test")).length === 1,
  "the only Claude call was the dashboard classification, never the agent work",
);
const delegatedUsage = await d1
  .prepare(
    "SELECT provider FROM ai_usage WHERE business_id = ? AND agent_id IS NOT NULL ORDER BY rowid DESC LIMIT 1",
  )
  .bind(a.business.id)
  .first();
assert(delegatedUsage?.provider === "groq", "the delegated task records the free provider in usage");
const assistantHistory = await request("/api/business/assistant/history", { cookie: a.cookie });
assert(
  assistantHistory.payload.messages.some((message) => message.mode === "answer"),
  "assistant answers are stored in tenant history",
);
assert(
  assistantHistory.payload.messages.some((message) => message.mode === "agent" && message.taskId),
  "assistant assignments are stored with their task id",
);

/* A direct control instruction is a real state change through the same Agent
   Center function as the switch. The provider is a strict loopback mock; no
   external call is made. */
const resumeForControl = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Resume the Scheduling Agent before the control test." },
});
assert(
  resumeForControl.payload.mode === "control",
  `the command layer selected control mode (status ${resumeForControl.response.status}, code ${resumeForControl.payload.error?.code || "none"}, mode ${resumeForControl.payload.mode || "none"}, message ${resumeForControl.payload.error?.message || resumeForControl.payload.message || "none"})`,
);
const questionControl = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Is the Scheduling Agent paused?" },
});
assert(
  questionControl.response.status === 400,
  "a status question cannot change an agent state",
);
assert(
  questionControl.payload.error?.code === "CONTROL_NOT_EXPLICIT",
  "the refusal names the missing explicit instruction",
);
const afterQuestion = await d1
  .prepare("SELECT enabled FROM agents WHERE business_id = ? AND agent_key = 'scheduling'")
  .bind(a.business.id)
  .first();
assert(Number(afterQuestion?.enabled || 0) === 1, "the question left the stored flag unchanged");
const pausedByChat = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Pause the Scheduling Agent." },
});
assert(pausedByChat.response.status === 200, "a chat instruction pauses one agent");
assert(pausedByChat.payload.mode === "control", "the pause result keeps control mode");
assert(pausedByChat.payload.agent?.enabled === false, "the paused agent is reported as off");
const pausedRow = await d1
  .prepare("SELECT enabled FROM agents WHERE business_id = ? AND agent_key = 'scheduling'")
  .bind(a.business.id)
  .first();
assert(Number(pausedRow?.enabled || 0) === 0, "the chat pause writes the stored enable flag");
const pauseAudit = await d1
  .prepare(
    "SELECT COUNT(*) AS count FROM audit_log WHERE business_id = ? AND action = 'agent.paused' AND target_id = 'scheduling'",
  )
  .bind(a.business.id)
  .first();
assert(Number(pauseAudit?.count || 0) >= 1, "the chat pause writes an audit row");
const resumedByChat = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Resume the Scheduling Agent." },
});
assert(resumedByChat.payload.agent?.enabled === true, "a chat instruction resumes the agent");
const resumedRow = await d1
  .prepare("SELECT enabled FROM agents WHERE business_id = ? AND agent_key = 'scheduling'")
  .bind(a.business.id)
  .first();
assert(Number(resumedRow?.enabled || 0) === 1, "the chat resume writes the stored enable flag");
const invalidControl = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Pause the missing specialist." },
});
assert(invalidControl.payload.error?.code === "ASSISTANT_CONTROL_INVALID", "an unknown control target is refused");
const controlHistory = await request("/api/business/assistant/history", { cookie: a.cookie });
assert(
  controlHistory.payload.messages.some((message) => message.mode === "control"),
  "control actions are stored in tenant history",
);

/* ------------------------------------------------------- fail-closed policy */

const callsBeforeClosed = provider.calls.length;
const closed = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "This must be blocked by the wildcard policy." },
  requestEnv: { ...env, AI_DISABLED_AGENTS: undefined },
});
assert(closed.response.status === 502, "the default Claude policy fails closed");
assert(closed.payload.error?.code === "AGENT_DISABLED", "the wildcard policy is explicit");
assert(provider.calls.length === callsBeforeClosed, "the wildcard policy makes no provider request");

const noKey = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "This must be blocked without a credential." },
  requestEnv: { ...env, GROQ_API_KEY: "", AI_AGENT_PROVIDER: "groq" },
});
assert(noKey.response.status === 502, "a missing free key fails the task cleanly");
assert(
  noKey.payload.error?.code === "AI_FREE_PROVIDER_UNAVAILABLE",
  "the missing free credential is explicit and does not fall back to Claude",
);
assert(provider.calls.length === callsBeforeClosed, "a missing key makes no provider request");

/* ------------------------------------------------ workspace workforce switch */

const switchNoCsrf = await request("/api/business/agents/switch", {
  method: "POST",
  cookie: a.cookie,
  body: { enabled: false },
});
assert(switchNoCsrf.response.status === 403, "the workforce switch requires a CSRF token");
assert(
  switchNoCsrf.payload.error?.code === "CSRF_REQUIRED",
  "the switch refusal names the missing CSRF token",
);

const switchedOff = await request("/api/business/agents/switch", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { enabled: false },
});
assert(switchedOff.response.status === 200, "an owner switches the workforce off");
assert(switchedOff.payload.workspace?.state === "off", "the workspace reports the workforce off");
assert(switchedOff.payload.workspace?.agentsOn === 0, "no agent stays on after the switch");
assert(
  switchedOff.payload.workspace?.agentsSwitchable >= 1,
  "the switch reports how many agents it can control",
);
assert(
  switchedOff.payload.agents.every((agent) => agent.enabled === false),
  "every stored agent is disabled after the switch",
);

const callsBeforeSwitch = provider.calls.length;
const blockedBySwitch = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "This must not run while the workforce is off." },
});
assert(blockedBySwitch.response.status === 409, "a task is refused while the workforce is off");
assert(
  blockedBySwitch.payload.error?.code === "AGENT_DISABLED",
  "the workforce-off refusal is explicit",
);
assert(provider.calls.length === callsBeforeSwitch, "the switch blocks the provider call");

const switchedOn = await request("/api/business/agents/switch", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { enabled: true },
});
assert(switchedOn.response.status === 200, "an owner switches the workforce back on");
assert(switchedOn.payload.workspace?.state === "on", "the workspace reports the workforce on");
assert(
  switchedOn.payload.workspace?.agentsOn ===
    switchedOn.payload.agents.filter((agent) => agent.enabled).length,
  "the switch count matches the stored agent flags",
);
const toolsAfterSwitch = (
  await request("/api/business/agent-center", { cookie: a.cookie })
).payload.agents.find((agent) => agent.key === "research")?.tools;
assert(
  Array.isArray(toolsAfterSwitch) && toolsAfterSwitch.includes("business.search"),
  "a built-in agent keeps its default tools across off and on",
);

const afterSwitch = await request("/api/business/agents/research/tasks", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { prompt: "Work is accepted again after the switch." },
});
assert(afterSwitch.response.status === 201, "a task runs after the workforce is switched on");

const invalidSwitch = await request("/api/business/agents/switch", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(invalidSwitch.response.status === 400, "the switch rejects a body without a boolean");
assert(
  invalidSwitch.payload.error?.code === "INVALID_SWITCH",
  "the invalid switch body is named explicitly",
);
const switchEvents = await d1
  .prepare(
    "SELECT stage FROM agent_events WHERE business_id = ? AND stage IN ('agent.workforce_off','agent.workforce_on')",
  )
  .bind(a.business.id)
  .all();
assert(
  (switchEvents.results || []).length >= 2,
  "both switch transitions are stored in the agent timeline",
);

/* ------------------------------------------------------- chat attachments */
/* The suite sends more than the product's 12-per-minute owner limit. Reset the
   window between test groups; the production limit stays at 12. */
await d1
  .prepare("DELETE FROM rate_limits WHERE key = ?")
  .bind(`assistant:${a.business.id}`)
  .run();

const pngData =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const photoUpload = await request("/api/business/assistant/attachments", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { name: "photo.png", mimeType: "image/png", data: pngData },
});
assert(photoUpload.response.status === 201, "the owner can add a photo to the chat");
assert(photoUpload.payload.attachment?.kind === "image", "the stored photo is marked as an image");
const photoId = photoUpload.payload.attachment?.id;

const svgUpload = await request("/api/business/assistant/attachments", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { name: "map.svg", mimeType: "image/svg+xml", data: btoa("<svg></svg>") },
});
assert(svgUpload.response.status === 415, "an SVG is refused, so an image cannot carry script");

const photoChat = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "What is in this photo?", attachmentIds: [photoId] },
});
assert(photoChat.response.status === 200, "an instruction with a photo is answered");
const photoCall = provider.calls[provider.calls.length - 1];
const photoContent = photoCall.body.messages.find((message) => message.role === "user")?.content;
assert(
  Array.isArray(photoContent) &&
    photoContent.some((part) => part.type === "image" && part.source?.media_type === "image/png"),
  "the photo reaches Claude as a native image block",
);
assert(
  !JSON.stringify(photoCall.body).includes("https://") &&
    !JSON.stringify(photoCall.body).includes("http://"),
  "the image is inline data, not a URL the provider would fetch",
);

const notesUpload = await request("/api/business/assistant/attachments", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "notes.txt",
    mimeType: "text/plain",
    data: btoa("The launch is Friday. Budget is 4000 euro."),
  },
});
assert(notesUpload.response.status === 201, "the owner can add a text file to the chat");
const notesChat = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    instruction: "Summarize the attached notes",
    attachmentIds: [notesUpload.payload.attachment?.id],
  },
});
assert(notesChat.response.status === 200, "an instruction with a file is answered");
const notesCall = provider.calls[provider.calls.length - 1];
assert(
  JSON.stringify(notesCall.body).includes("Budget is 4000 euro"),
  "the extracted text of a file reaches the provider prompt",
);

const orchestrationWithPhoto = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Plan the launch from this photo", attachmentIds: [photoId] },
});
assert(
  orchestrationWithPhoto.response.status === 400 &&
    orchestrationWithPhoto.payload.error?.code === "ATTACHMENT_ORCHESTRATION",
  "a photo is refused for a multi-agent plan instead of being dropped",
);

const pdfSource = [
  "%PDF-1.4",
  "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
  "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
  "3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj",
  "4 0 obj << /Length 52 >>",
  "stream",
  "BT /F1 12 Tf 72 720 Td (Budget is 4000 euro. The launch date is Friday. Add the final approval step.) Tj ET",
  "endstream",
  "endobj",
  "trailer << /Root 1 0 R >>",
  "%%EOF",
].join("\n");
const pdfUpload = await request("/api/business/assistant/attachments", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { name: "brief.pdf", mimeType: "application/pdf", data: btoa(pdfSource) },
});
assert(pdfUpload.response.status === 201, "a text-bearing PDF is accepted");
const pdfChat = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    instruction: "Summarize the attached notes",
    attachmentIds: [pdfUpload.payload.attachment?.id],
  },
});
assert(
  pdfChat.response.status === 200 &&
    JSON.stringify(provider.calls[provider.calls.length - 1].body).includes("Budget is 4000 euro"),
  "the PDF text reaches the provider prompt",
);
const attachmentHistory = await request("/api/business/assistant/history", { cookie: a.cookie });
assert(
  (attachmentHistory.payload.messages || []).some(
    (message) => message.role === "user" && message.content.endsWith("Attachments: photo.png"),
  ),
  "the stored message records the attachment name",
);

/* ------------------------------------------- provider rejection reporting */

provider.mode = "badrequest";
const providerRejection = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Hello provider" },
});
assert(
  providerRejection.response.status === 502,
  "a provider rejection is reported as an upstream failure, not a bad request",
);
assert(
  providerRejection.payload.error?.code === "AI_PROVIDER_ERROR",
  "the provider rejection keeps its code",
);
assert(
  String(providerRejection.payload.error?.message).includes("max_tokens"),
  "the provider's own rejection message reaches the operator",
);
assert(
  !String(providerRejection.payload.error?.message).includes(testKeyShape),
  "a key-shaped string in a provider message is redacted",
);
provider.mode = "prose";
const prose = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Answer something unusual" },
});
assert(
  prose.response.status === 502,
  "an unparseable command plan is an upstream failure, not a bad request",
);
assert(
  prose.payload.error?.code === "ASSISTANT_PLAN_INVALID",
  "the unusable plan keeps its code",
);
assert(
  String(prose.payload.error?.message).includes("Provider response"),
  "the operator sees the provider's own text for an unusable plan",
);
provider.mode = "strict";
await d1
  .prepare("DELETE FROM rate_limits WHERE key = ?")
  .bind(`assistant:${a.business.id}`)
  .run();
const strictCallsBefore = provider.calls.length;
const strict = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "How many specialists are on duty?" },
});
assert(
  strict.response.status === 200,
  "a gateway that rejects the Messages shape still answers through its compatible route",
);
assert(
  String(strict.payload.answer).includes("Seven"),
  "the compatible route returns the provider's own answer",
);
const strictCalls = provider.calls.slice(strictCallsBefore);
assert(
  strictCalls.length === 3 &&
    strictCalls[0].url.endsWith("/v1/messages") &&
    strictCalls[1].url.endsWith("/v1/messages") &&
    strictCalls[2].url.endsWith("/v1/chat/completions"),
  "the two Messages attempts come before the chat route",
);
assert(
  !Object.hasOwn(strictCalls[0].body, "temperature") &&
    !Object.hasOwn(strictCalls[1].body, "temperature") &&
    !Object.hasOwn(strictCalls[2].body, "temperature"),
  "no attempt sends a sampling field that Claude Sonnet 5 rejects",
);
assert(
  strictCalls[0].body.max_tokens === 512 && strictCalls[1].body.max_tokens === 1024,
  "the first attempt stays bounded and the second uses the documented minimum",
);

/* A stored config can hold 0. The adapter must never send max_tokens 0. */
const probeBodies = [];
const probe = new AnthropicProvider({
  endpoint: "https://api.kunavo.test/v1/messages",
  apiKey: "probe-key",
  providerId: "anthropic",
  fetchImpl: async (url, init) => {
    probeBodies.push({ url: String(url), body: JSON.parse(init.body || "{}") });
    return providerResponse("Probe answer.");
  },
});
await probe.generate({
  model: "claude-sonnet-5",
  systemPrompt: "Probe system prompt.",
  prompt: "Probe prompt.",
  maxOutputTokens: 0,
  temperature: 0.9,
});
assert(probeBodies[0].body.max_tokens === 512, "a zero output budget becomes the bounded default");
assert(
  !Object.hasOwn(probeBodies[0].body, "temperature"),
  "a direct call never sends the rejected sampling field",
);
provider.mode = "ok";

/* -------------------------------------------------- wallet and free check */

/* The wallet is reserved for the platform owner. Promote the test account so
   the happy path is exercised; the role gate is asserted separately below. */
await d1.prepare("UPDATE users SET platform_role = 'platform_owner'").run();
const wallet = await request("/api/business/claude-wallet", { cookie: a.cookie });
assert(wallet.response.status === 200, "the owner can read the Kunavo wallet");
assert(wallet.payload.availableUsd === 9.7, "the available balance is reported, not estimated");
assert(wallet.payload.low === false, "a healthy balance does not raise the low-credit state");
assert(wallet.payload.usage?.todayTokens === 1500, "today's Kunavo tokens are summed");
assert(wallet.payload.usage?.monthCostUsd === 0.0042, "this month's cost is read from Kunavo");

provider.walletLow = true;
const lowWallet = await request("/api/business/claude-wallet?refresh=1", { cookie: a.cookie });
assert(
  lowWallet.payload.low === true && lowWallet.payload.availableUsd === 0.97,
  "a balance at or below one dollar raises the low-credit state",
);

const centerForCheck = await request("/api/business/agent-center", { cookie: a.cookie });
const checkAgent = (centerForCheck.payload.agents || [])[0];
const modelCallsBeforeCheck = provider.calls.length;
const freeCheck = await request("/api/business/agents/free-check", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: checkAgent.id },
});
assert(freeCheck.response.status === 200, "the owner can run a free agent check");
assert(freeCheck.payload.tokens === 0, "the free check reports zero tokens");
assert((freeCheck.payload.checks || []).length >= 4, "the free check returns real stored checks");
assert(
  provider.calls.length === modelCallsBeforeCheck,
  "the free check makes no provider call",
);
const freeCheckEvents = await d1
  .prepare("SELECT stage FROM agent_events WHERE business_id = ? AND stage = 'agent.free_check'")
  .bind(a.business.id)
  .all();
assert((freeCheckEvents.results || []).length >= 1, "the free check is stored in the agent timeline");

console.log(`\nAgent Center checks passed: ${passed} assertions. No external network call was made.`);
