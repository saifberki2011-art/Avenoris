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

const d1 = new LocalD1();
for (const file of ["0001_multitenant.sql", "0002_onboarding.sql", "0003_business_memory.sql", "0004_workflow_runs.sql", "0005_legacy_knowledge_permissions.sql", "0006_orchestrator.sql", "0007_platform.sql", "0008_agent_policy.sql", "0009_execution.sql", "0010_agent_center.sql", "0011_agent_daily_usage.sql", "0015_automations_push.sql", "0018_prospects_notifications.sql", "0021_ai_budget.sql", "0022_ai_minute_budget.sql", "0025_tenant_oauth_apps.sql", "0026_oauth_state_binding.sql", "0027_sheet_write_requests.sql", "0028_integration_revocation_status.sql"]) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);

const appOrigin = "https://avenoris.test";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
  // The local harness opts in to direct account creation; production does not.
  ALLOW_ACCOUNT_ONLY_REGISTRATION: "true",
  // Tests explicitly opt in, like an owner who clears the policy.
  AI_DISABLED_AGENTS: "",
};

// The tenant AI route is exercised against a fake provider. No request leaves
// this process; the same policy and approval gate used by the Worker applies.
const realFetch = globalThis.fetch;
let lastProviderBody = null;
globalThis.fetch = async (_url, init) => {
  try {
    lastProviderBody = JSON.parse(init?.body || "{}");
  } catch {
    lastProviderBody = null;
  }
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: "Tenant-scoped research draft." } }],
      usage: { prompt_tokens: 31, completion_tokens: 9, total_tokens: 40 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};
let sequence = 0;
let passed = 0;

function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin, requestEnv = env } = {},
) {
  const headers = {
    origin,
    "cf-connecting-ip": `tenant-test-${++sequence}`,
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
  const setCookie = response.headers.get("set-cookie");
  const payload = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, payload, setCookie };
}

function cookieFor(setCookie) {
  return setCookie?.split(";")[0] ?? "";
}

const password = "Avenoris-Strong-Passphrase-2026!";

// Tenant isolation checks start from two fully provisioned tenants. Tenant
// provisioning itself is covered end-to-end by check-onboarding.mjs through
// the public request -> owner approval -> invitation flow.
async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const tokenHash = await sha256(token);
  const now = new Date().toISOString();
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${businessId.slice(0, 8)}`;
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
    now,
    tokenHash,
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

const a = await seedTenant({
  email: "owner@padra.test",
  name: "Padra Owner",
  businessName: "Padra Barbershop",
  industry: "Barbershops & Salons",
});
const b = await seedTenant({
  email: "owner@dental.test",
  name: "Dental Owner",
  businessName: "Hillcrest Dental",
  industry: "Healthcare",
});
assert(Boolean(a.business.id && b.business.id), "two isolated tenants are provisioned");
assert(a.business.id !== b.business.id, "the two businesses have distinct ids");
assert(a.user.id !== b.user.id, "the two users have distinct ids");
assert(a.cookie.startsWith("__Host-avenoris_session="), "session cookie uses __Host prefix");
const cookieA = a.cookie;
const csrfA = a.csrf;
const businessA = a.business;
const userA = a.user;
const cookieB = b.cookie;
const csrfB = b.csrf;
const businessB = b.business;

const meA = await request("/api/auth/me", { cookie: cookieA });
assert(meA.payload.acceptCookies === undefined && meA.payload.user.id === userA.id, "A session resolves A");
const meB = await request("/api/auth/me", { cookie: cookieB });
assert(meB.payload.user.email === "owner@dental.test", "B session resolves B");

const ownerDeniedB = await request("/api/owner/overview", { cookie: cookieB });
assert(ownerDeniedB.response.status === 403, "another business cannot access platform owner");
const wrongMethod = await request("/api/auth/login");
assert(wrongMethod.response.status === 405, "known endpoints reject unsupported methods as JSON");
const evilOrigin = await request("/api/auth/login", {
  method: "POST",
  origin: "https://evil.example",
  body: { email: "owner@padra.test", password },
});
assert(evilOrigin.response.status === 403, "mutations from a foreign origin are rejected");

const overviewA = await request(`/api/business/overview?businessId=${businessB.id}`, {
  cookie: cookieA,
});
assert(overviewA.payload.business.id === businessA.id, "A cannot select B through the query string");
assert(overviewA.payload.business.name === "Padra Barbershop", "A overview is A");
const overviewB = await request(`/api/business/overview?businessId=${businessA.id}`, {
  cookie: cookieB,
});
assert(overviewB.payload.business.id === businessB.id, "B cannot select A through the query string");

const crossSwitch = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { businessId: businessB.id },
});
assert(crossSwitch.response.status === 403, "A cannot switch into B");
assert(crossSwitch.payload.error.code === "TENANT_ACCESS_DENIED", "cross-tenant switch is explicit");

const noCsrf = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: cookieA,
  body: { businessId: businessA.id },
});
assert(noCsrf.response.status === 403, "switch without CSRF is rejected");

const teamA = await request("/api/business/team", { cookie: cookieA });
assert(teamA.response.status === 200, "owner can read own team");
assert(teamA.payload.members.length === 1, "team is tenant-scoped to A");
const teamB = await request("/api/business/team", { cookie: cookieB });
assert(teamB.payload.members.length === 1, "team is tenant-scoped to B");

const agentsA = await request("/api/business/agents", { cookie: cookieA });
const agentsB = await request("/api/business/agents", { cookie: cookieB });
assert(agentsA.payload.agents.length === 7, "A receives seven agents");
assert(agentsB.payload.agents.length === 7, "B receives seven agents");
assert(
  new Set(agentsA.payload.agents.map((agent) => agent.id)).size === 7 &&
    agentsA.payload.agents.every(
      (agent) => !agentsB.payload.agents.some((other) => other.id === agent.id),
    ),
  "agent rows are isolated per business",
);

const now = new Date().toISOString();
d1.prepare(
  "INSERT INTO tasks (id, business_id, user_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)",
).bind("task-a", businessA.id, userA.id, "A-only task", now, now).run();
d1.prepare(
  "INSERT INTO tasks (id, business_id, user_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)",
).bind("task-b", businessB.id, b.user.id, "B-only task", now, now).run();
d1.prepare(
  "INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at) VALUES (?, ?, ?, 'system', ?, ?)",
).bind("activity-a", businessA.id, userA.id, "A-only event", now).run();
d1.prepare(
  "INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at) VALUES (?, ?, ?, 'system', ?, ?)",
).bind("activity-b", businessB.id, b.user.id, "B-only event", now).run();

const tasksA = await request("/api/business/tasks", { cookie: cookieA });
assert(tasksA.payload.tasks.length === 1 && tasksA.payload.tasks[0].id === "task-a", "A task list is A-only");
const tasksB = await request("/api/business/tasks", { cookie: cookieB });
assert(tasksB.payload.tasks.length === 1 && tasksB.payload.tasks[0].id === "task-b", "B task list is B-only");

/* Stored credentials, automations, conversation history and lead reports are
   tenant rows too. Seed one real A row in each and prove B can neither list,
   open nor delete it. No provider is called. */
d1.prepare(
  `INSERT INTO integrations
     (id, business_id, provider, status, config_json, credentials_enc,
      scopes_json, connected_by, last_checked_at, health_json, created_at, updated_at)
   VALUES (?, ?, 'google_calendar', 'connected', '{}', 'sealed-test-credential',
           '["https://www.googleapis.com/auth/calendar.readonly"]', ?, ?, ?, ?, ?)`,
).bind("integration-a", businessA.id, userA.id, now, '{"verified":true}', now, now).run();
d1.prepare(
  `INSERT INTO assistant_messages
     (id, business_id, user_id, role, content, mode, status, created_at)
   VALUES ('assistant-a', ?, ?, 'user', 'A-only conversation', 'answer', 'completed', ?)`,
).bind(businessA.id, userA.id, now).run();
d1.prepare(
  `INSERT INTO leads
     (id, business_id, name, normalized_name, industry, industry_label,
      source_name, source_url, source_license, possible_problem, problem_evidence,
      why_selected, dedupe_key, research_date, created_at, updated_at, created_by)
   VALUES ('lead-a', ?, 'A-only Lead', 'a-only-lead', 'salon', 'Salon',
           'Synthetic test', 'https://example.test/a', 'test', 'Test problem',
           'Test evidence', 'Tenant isolation test', 'a-only-lead', ?, ?, ?, ?)`,
).bind(businessA.id, now, now, now, userA.id).run();

const connectionsA = await request("/api/business/integrations", { cookie: cookieA });
assert(
  connectionsA.payload.connections?.some((row) => row.provider === "google_calendar"),
  "A can list its stored integration connection",
);
assert(
  !JSON.stringify(connectionsA.payload).includes("sealed-test-credential"),
  "integration credentials are never returned by the API",
);
const connectionsB = await request("/api/business/integrations", { cookie: cookieB });
assert(
  !connectionsB.payload.connections?.some((row) => row.provider === "google_calendar"),
  "B cannot list A's stored credentials",
);
const bDisconnectA = await request("/api/business/integrations/google_calendar/disconnect", {
  method: "POST",
  cookie: cookieB,
  csrf: csrfB,
});
assert(bDisconnectA.response.status === 200, "B disconnect is handled without touching A");
assert(
  Boolean(d1.prepare("SELECT id FROM integrations WHERE id = 'integration-a'").first()),
  "B cannot delete A's integration row",
);

const automationA = await request("/api/business/automations", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { name: "A-only Gmail digest", actionKind: "gmail_digest" },
});
assert(automationA.response.status === 201, "A can create a stored automation");
const automationId = automationA.payload.automation?.id;
const automationsB = await request("/api/business/automations", { cookie: cookieB });
assert(
  !(automationsB.payload.automations || []).some((row) => row.id === automationId),
  "B cannot list A's automation",
);
const automationBItem = await request(`/api/business/automations/${automationId}`, {
  cookie: cookieB,
});
assert(automationBItem.response.status === 404, "B cannot open A's automation");

const historyA = await request("/api/business/assistant/history", { cookie: cookieA });
assert(
  (historyA.payload.messages || []).some((row) => row.content === "A-only conversation"),
  "A can read its own conversation history",
);
const historyB = await request("/api/business/assistant/history", { cookie: cookieB });
assert(
  !(historyB.payload.messages || []).some((row) => row.content === "A-only conversation"),
  "B cannot read A's conversation history",
);

const leadsA = await request("/api/business/leads", { cookie: cookieA });
assert(
  (leadsA.payload.leads || []).some((row) => row.id === "lead-a"),
  "A can read its lead report list",
);
const leadsB = await request("/api/business/leads", { cookie: cookieB });
assert(
  !(leadsB.payload.leads || []).some((row) => row.id === "lead-a"),
  "B cannot list A's lead reports",
);
const leadBItem = await request("/api/business/leads/lead-a", { cookie: cookieB });
assert(leadBItem.response.status === 404, "B cannot open A's lead report");

const botCityNoAuth = await request("/api/business/bot-city");
assert(botCityNoAuth.response.status === 401, "Bot City requires a session");
const botCityA = await request("/api/business/bot-city", { cookie: cookieA });
assert(botCityA.response.status === 200, "Bot City contract is available to a member");
assert(botCityA.payload.business.id === businessA.id, "Bot City is scoped to the active business");
assert(botCityA.payload.agents.length === 7, "Bot City exposes all seven stored agents");
assert(
  botCityA.payload.agents.every(
    (agent) =>
      agent.id &&
      agent.key &&
      agent.name &&
      agent.capabilities.length > 0 &&
      agent.permissions.length > 0 &&
      !("systemPrompt" in agent),
  ),
  "Bot City exposes identity and public capabilities without system prompts",
);
assert(
  botCityA.payload.fieldAvailability.taskProgress === false &&
    botCityA.payload.fieldAvailability.agentActivityEvents === false,
  "Bot City documents unavailable measurements instead of inventing them",
);
const botCityB = await request("/api/business/bot-city", { cookie: cookieB });
assert(
  botCityB.payload.business.id === businessB.id &&
    !botCityB.payload.agents.some((agent) =>
      botCityA.payload.agents.some((other) => other.id === agent.id),
    ),
  "Bot City agent records stay tenant-isolated",
);
const botCityPolicy = await request("/api/business/bot-city", {
  cookie: cookieA,
  requestEnv: { ...env, AI_DISABLED_AGENTS: "support" },
});
const policySupport = botCityPolicy.payload.agents.find((agent) => agent.key === "support");
assert(
  policySupport?.status === "paused" &&
    policySupport.enabled === false &&
    policySupport.storedEnabled === true &&
    policySupport.policyDisabled === true,
  "Bot City reflects server AI policy without changing stored data",
);

const selfSettings = await request("/api/business/settings", {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { name: "Padra Barbershop Updated", industry: "Barbershops & Salons" },
});
assert(selfSettings.response.status === 200, "owner can update own business");
assert(selfSettings.payload.business.name === "Padra Barbershop Updated", "settings update is scoped");
const bStill = await request("/api/business/overview", { cookie: cookieB });
assert(bStill.payload.business.name === "Hillcrest Dental", "B settings were not changed by A");

const ownerDenied = await request("/api/owner/overview", { cookie: cookieA });
assert(ownerDenied.response.status === 403, "business owner cannot access platform owner");

const ownerCount = await d1
  .prepare("SELECT COUNT(*) AS count FROM users WHERE platform_role = 'platform_owner'")
  .first();
assert(ownerCount.count === 0, "no default platform owner exists");
d1.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE id = ?").bind(userA.id).run();
const owner = await request("/api/owner/overview", { cookie: cookieA });
assert(owner.response.status === 200, "promoted platform owner can read the owner dashboard");
assert(owner.payload.totals.businesses === 2, "owner sees two businesses");
assert(owner.payload.totals.users === 2, "owner sees two users");
assert(owner.payload.totals.agents === 14, "owner sees both agents sets");
assert(owner.payload.businesses.every((business) => !("prompt" in business)), "owner list has no task content");
assert(
  owner.payload.businesses.find((business) => business.id === businessA.id)?.tasks === 1,
  "owner aggregate reports A tasks",
);

const ownerAudit = await request("/api/owner/audit", { cookie: cookieA });
assert(ownerAudit.response.status === 200, "platform owner can read platform audit");
assert(ownerAudit.payload.audit.length >= 1, "owner audit is populated");

const deactivate = await request(`/api/owner/businesses/${businessB.id}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { status: "inactive" },
});
assert(deactivate.response.status === 200, "platform owner can deactivate a business");
const inactiveB = await request("/api/business/overview", { cookie: cookieB });
assert(inactiveB.response.status === 403, "an inactive business loses tenant access");
assert(inactiveB.payload.error.code === "BUSINESS_INACTIVE", "inactive access is explicit");
const stillA = await request("/api/business/overview", { cookie: cookieA });
assert(stillA.response.status === 200, "other tenants stay available");
const ownerAfterStatus = await request("/api/owner/overview", { cookie: cookieA });
assert(ownerAfterStatus.payload.totals.inactiveBusinesses === 1, "owner totals reflect inactive status");
assert(
  ownerAfterStatus.payload.audit.some((event) => event.action === "platform.business_status_changed"),
  "business status changes are audited",
);
const reactivate = await request(`/api/owner/businesses/${businessB.id}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { status: "active" },
});
assert(reactivate.response.status === 200, "platform owner can reactivate a business");
const activeBAgain = await request("/api/business/overview", { cookie: cookieB });
assert(activeBAgain.response.status === 200, "reactivated business access returns");

const closedRegistration = await request("/api/auth/register", {
  method: "POST",
  requestEnv: { ...env, ALLOW_ACCOUNT_ONLY_REGISTRATION: undefined },
  body: { email: "closed@tandartspraktijk.test", password, name: "Closed Account" },
});
assert(closedRegistration.response.status === 403, "public registration is closed without the local flag");
assert(
  closedRegistration.payload.error.code === "REGISTRATION_CLOSED",
  "closed registration names its reason",
);
const accountOnly = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@tandartspraktijk.test",
    password,
    name: "Tandarts Owner",
  },
});
assert(accountOnly.response.status === 201, "account-only registration succeeds");
assert(accountOnly.payload.memberships.length === 0, "new account starts without a tenant");
assert(accountOnly.payload.activeBusinessId === null, "new account has no active tenant yet");
const cookieC = cookieFor(accountOnly.setCookie);
const csrfC = accountOnly.payload.csrfToken;
const onboardWithoutCsrf = await request("/api/business/onboard", {
  method: "POST",
  cookie: cookieC,
  body: { businessName: "Tandartspraktijk Centrum", industry: "Healthcare" },
});
assert(onboardWithoutCsrf.response.status === 403, "onboarding requires CSRF");
const onboard = await request("/api/business/onboard", {
  method: "POST",
  cookie: cookieC,
  csrf: csrfC,
  body: {
    businessName: "Tandartspraktijk Centrum",
    industry: "Healthcare",
    profile: { website: "https://tandartspraktijk.test", city: "Utrecht" },
  },
});
assert(onboard.response.status === 410, "direct customer onboarding is disabled");
assert(onboard.payload.error.code === "ONBOARDING_DISABLED", "onboarding failure is explicit");
const stillNoTenant = await request("/api/auth/me", { cookie: cookieC });
assert(
  stillNoTenant.payload.memberships.length === 0,
  "a public account cannot self-create a tenant",
);
const businessCount = await d1
  .prepare("SELECT COUNT(*) AS count FROM businesses")
  .first();
assert(businessCount.count === 2, "no extra workspace was created by onboarding attempts");

const aiA = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "research", prompt: "Draft a local market brief for the salon team." },
});
assert(
  aiA.response.status === 200,
  `business AI execution works through a session (${aiA.response.status} ${JSON.stringify(aiA.payload).slice(0, 240)})`,
);
assert(aiA.payload.output === "Tenant-scoped research draft.", "AI output returns to the tenant");
assert(aiA.payload.status === "completed", "non-sensitive AI work completes");

const aiApproval = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "support", prompt: "Send the customer a refund confirmation." },
});
assert(aiApproval.response.status === 200, "sensitive AI work is accepted for review");
assert(aiApproval.payload.status === "needs_approval", "approval gate is retained on tenant AI");
assert(aiApproval.payload.approval?.required === true, "approval metadata is returned");
const botCityAfterApproval = await request("/api/business/bot-city", { cookie: cookieA });
const supportBot = botCityAfterApproval.payload.agents.find((agent) => agent.key === "support");
assert(
  supportBot?.status === "attention" &&
    supportBot.currentTask?.id === aiApproval.payload.taskId &&
    supportBot.approvalTask?.id === aiApproval.payload.taskId &&
    supportBot.approvalRequired === true,
  "Bot City derives attention and current task from stored approval state",
);

const usageA = await request("/api/business/ai-usage", { cookie: cookieA });
const usageB = await request("/api/business/ai-usage", { cookie: cookieB });
assert(usageA.payload.usage.length === 2, "AI usage is recorded for A");
assert(usageB.payload.usage.length === 0, "A's AI usage is not visible to B");
assert(
  usageA.payload.usage.every((row) => row.business_id === undefined || row.business_id === businessA.id),
  "AI usage rows stay tenant-scoped",
);

const aiStatus = await request("/api/business/ai/status", { cookie: cookieA });
assert(aiStatus.response.status === 200, "tenant AI status is available to members");
assert(aiStatus.payload.ai.configured === true, "tenant AI status reflects server configuration");
assert(!("apiToken" in aiStatus.payload.ai), "tenant AI status never exposes a provider secret");

const successfulProvider = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error("simulated provider outage");
};
const aiFailure = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "research", prompt: "Draft a failure-path brief." },
});
assert(aiFailure.response.status === 502, "provider failures return a safe error");
assert(aiFailure.payload.taskId, "a durable task id exists for a failed execution");
const failedTasks = await request("/api/business/tasks", { cookie: cookieA });
assert(
  failedTasks.payload.tasks.find((task) => task.id === aiFailure.payload.taskId)?.status ===
    "failed",
  "a provider failure closes its tenant task",
);
const failedUsage = await request("/api/business/ai-usage", { cookie: cookieA });
assert(failedUsage.payload.usage.length === 3, "failed provider usage is recorded");
globalThis.fetch = successfulProvider;

const aiNoAuth = await request("/api/business/ai/execute", {
  method: "POST",
  csrf: "no-session",
  body: { agentId: "research", prompt: "Hello" },
});
assert(aiNoAuth.response.status === 401, "AI execution requires a session");
const aiNoCsrf = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  body: { agentId: "research", prompt: "Hello" },
});
assert(aiNoCsrf.response.status === 403, "AI execution requires CSRF");

const addMember = await request("/api/business/team", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { email: "owner@tandartspraktijk.test" },
});
assert(addMember.response.status === 201, "owner creates a team invitation for an existing account");
assert(addMember.payload.pending === true, "the team invitation is pending until accepted");
assert(addMember.payload.members === undefined, "email alone does not add a member");
const pendingTeam = await request("/api/business/team", { cookie: cookieA });
assert(pendingTeam.payload.members.length === 1, "an unaccepted invitation grants no membership");
const prematureSwitch = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: cookieC,
  csrf: csrfC,
  body: { businessId: businessA.id },
});
assert(prematureSwitch.response.status === 403, "a pre-registered account cannot enter without the invite token");
const teamInviteToken = String(addMember.payload.invitation.url).split("/os/#invite=")[1] || "";
assert(Boolean(teamInviteToken), "the owner receives a single-use team link");
const acceptTeamInvite = await request("/api/public/invitation/accept", {
  method: "POST",
  body: { token: teamInviteToken, name: "Tandarts Owner", password },
});
assert(acceptTeamInvite.response.status === 201, "the invited account accepts the team link");
assert(
  acceptTeamInvite.payload.activeBusiness?.role === "member",
  "the accepted team invitation creates a member role",
);
const memberCookie = cookieFor(acceptTeamInvite.setCookie);
const memberCsrf = acceptTeamInvite.payload.csrfToken;
const duplicateMember = await request("/api/business/team", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { email: "owner@tandartspraktijk.test" },
});
assert(duplicateMember.response.status === 409, "duplicate membership is rejected");

const cMe = await request("/api/auth/me", { cookie: memberCookie });
assert(cMe.payload.memberships.length === 1, "member belongs to the invited business");
const cSwitchA = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: memberCookie,
  csrf: memberCsrf,
  body: { businessId: businessA.id },
});
assert(cSwitchA.response.status === 200, "member can switch to an authorised business");
const cTasks = await request("/api/business/tasks", { cookie: memberCookie });
assert(cTasks.response.status === 200, "member can read permitted tasks");
const cBotCity = await request("/api/business/bot-city", { cookie: memberCookie });
assert(
  cBotCity.response.status === 200 &&
    cBotCity.payload.business.id === businessA.id &&
    cBotCity.payload.agents.length === 7,
  "member can read the tenant Bot City projection",
);
const cTeam = await request("/api/business/team", { cookie: memberCookie });
assert(cTeam.response.status === 403, "member cannot read team administration");
const cSettings = await request("/api/business/settings", {
  method: "PATCH",
  cookie: memberCookie,
  csrf: memberCsrf,
  body: { name: "Wrong", industry: "Other" },
});
assert(cSettings.response.status === 403, "member cannot change business settings");
const cAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: memberCookie,
  csrf: memberCsrf,
  body: { agentId: "research", prompt: "Draft a brief." },
});
assert(cAi.response.status === 403, "member cannot execute AI without the permission");

const memoryCreate = await request("/api/business/memory", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: {
    title: "Holiday hours",
    content: "We are closed on 25 and 26 December and reopen on 27 December.",
    kind: "fact",
    pinned: true,
  },
});
assert(memoryCreate.response.status === 201, "owner can add tenant business knowledge");
const memoryId = memoryCreate.payload.memory.id;
const memoryA = await request("/api/business/memory", { cookie: cookieA });
assert(
  memoryA.payload.entries.some((entry) => entry.id === memoryId && entry.pinned === true),
  "business knowledge is listed for its tenant",
);
const memoryB = await request("/api/business/memory", { cookie: cookieB });
assert(
  memoryB.response.status === 200 &&
    !memoryB.payload.entries.some((entry) => entry.id === memoryId),
  "business knowledge is not visible to another tenant",
);
const crossMemory = await request(`/api/business/memory/${memoryId}`, {
  method: "PATCH",
  cookie: cookieB,
  csrf: csrfB,
  body: { title: "Stolen", content: "Cross-tenant write.", kind: "fact" },
});
assert(crossMemory.response.status === 404, "another tenant cannot update A's knowledge");
const memberMemory = await request("/api/business/memory", { cookie: memberCookie });
assert(
  memberMemory.response.status === 200 &&
    memberMemory.payload.entries.some((entry) => entry.id === memoryId),
  "a member can read the tenant knowledge base",
);
const memberMemoryWrite = await request("/api/business/memory", {
  method: "POST",
  cookie: memberCookie,
  csrf: memberCsrf,
  body: { title: "Member entry", content: "Members cannot write.", kind: "fact" },
});
assert(memberMemoryWrite.response.status === 403, "a member cannot write tenant knowledge");
const aiWithMemory = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "assistant", prompt: "Draft a holiday notice for clients." },
});
assert(aiWithMemory.response.status === 200, "AI execution still succeeds with tenant knowledge");
assert(
  JSON.stringify(lastProviderBody || {}).includes("Holiday hours"),
  "business knowledge is injected into the provider context",
);
const memoryUpdate = await request(`/api/business/memory/${memoryId}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: {
    title: "Holiday hours",
    content: "Closed 25-26 December; reopen 27 December at 09:00.",
    kind: "process",
    pinned: true,
  },
});
assert(
  memoryUpdate.response.status === 200 && memoryUpdate.payload.memory.kind === "process",
  "owner can update tenant knowledge",
);
const memorySearch = await request("/api/business/memory?q=reopen", { cookie: cookieA });
assert(
  memorySearch.payload.entries.some((entry) => entry.id === memoryId),
  "business knowledge supports a tenant-scoped search",
);
const memoryDelete = await request(`/api/business/memory/${memoryId}`, {
  method: "DELETE",
  cookie: cookieA,
  csrf: csrfA,
});
assert(memoryDelete.response.status === 200, "owner can remove tenant knowledge");
const memoryAfterDelete = await request("/api/business/memory", { cookie: cookieA });
assert(
  !memoryAfterDelete.payload.entries.some((entry) => entry.id === memoryId),
  "deleted knowledge is no longer listed",
);
const memoryAudit = await d1
  .prepare("SELECT action FROM audit_log WHERE target_id = ? ORDER BY created_at")
  .bind(memoryId)
  .all();
assert(
  ["memory.created", "memory.updated", "memory.deleted"].every((action) =>
    memoryAudit.results.some((row) => row.action === action),
  ),
  "knowledge changes are written to the audit log",
);

const tasksBeforeDecision = await request("/api/business/tasks", { cookie: cookieA });
const pendingTask = tasksBeforeDecision.payload.tasks.find(
  (task) => task.status === "needs_approval",
);
assert(Boolean(pendingTask), "sensitive AI task is waiting for a human decision");
const approveTask = await request(`/api/business/tasks/${pendingTask.id}/decision`, {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { decision: "approve" },
});
assert(approveTask.response.status === 200, "owner can approve a tenant AI task");
const tasksAfterDecision = await request("/api/business/tasks", { cookie: cookieA });
assert(
  tasksAfterDecision.payload.tasks.find((task) => task.id === pendingTask.id)?.status ===
    "completed",
  "approved task leaves the approval state",
);
const bCannotDecide = await request(`/api/business/tasks/${pendingTask.id}/decision`, {
  method: "POST",
  cookie: cookieB,
  csrf: csrfB,
  body: { decision: "approve" },
});
assert(bCannotDecide.response.status === 404, "another tenant cannot decide A's task");

const rejectionExecution = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "assistant", prompt: "Send the customer an update." },
});
assert(
  rejectionExecution.response.status === 200 &&
    rejectionExecution.payload.status === "needs_approval",
  "a second sensitive task reaches approval",
);
const rejectionDecision = await request(
  `/api/business/tasks/${rejectionExecution.payload.taskId}/decision`,
  {
    method: "POST",
    cookie: cookieA,
    csrf: csrfA,
    body: { decision: "reject" },
  },
);
assert(rejectionDecision.response.status === 200, "owner can reject a tenant task");
const botAfterRejection = await request("/api/business/bot-city", { cookie: cookieA });
const assistantBot = botAfterRejection.payload.agents.find((agent) => agent.key === "assistant");
assert(
  assistantBot.recentRejectedApprovals === 1 &&
    assistantBot.recentFailedExecutions === 0,
  "rejected approvals are not counted as execution failures",
);

const finalTasks = await request("/api/business/tasks", { cookie: cookieA });
const finalBotCity = await request("/api/business/bot-city", { cookie: cookieA });
for (const agent of finalBotCity.payload.agents) {
  const expected = finalTasks.payload.tasks
    .filter((task) => task.agent_id === agent.id)
    .reduce((latest, task) => (!latest || task.updated_at > latest ? task.updated_at : latest), null);
  assert(
    agent.lastActivityAt === expected,
    `Bot City last activity is the newest stored task update for ${agent.key}`,
  );
}

const duplicate = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@padra.test",
    password,
    name: "Duplicate",
  },
});
assert(duplicate.response.status === 409, "duplicate email registration is rejected");
const selfProvision = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "new-self-service@avenoris.test",
    password,
    name: "Self Service",
    businessName: "Self Provisioned",
    industry: "Other",
  },
});
assert(
  selfProvision.response.status === 400 &&
    selfProvision.payload.error.code === "WORKSPACE_REQUEST_REQUIRED",
  "registration refuses to create an active workspace",
);

const logout = await request("/api/auth/logout", {
  method: "POST",
  cookie: cookieB,
  csrf: csrfB,
});
assert(logout.response.status === 200, "logout succeeds");
assert(logout.setCookie?.includes("Max-Age=0"), "logout clears the session cookie");
const afterLogout = await request("/api/auth/me", { cookie: cookieB });
assert(afterLogout.response.status === 401, "logged-out session is rejected");

const wrongPassword = await request("/api/auth/login", {
  method: "POST",
  body: { email: "owner@padra.test", password: "wrong-password" },
});
assert(wrongPassword.response.status === 401, "wrong password is rejected");
const login = await request("/api/auth/login", {
  method: "POST",
  body: { email: "owner@padra.test", password },
});
assert(login.response.status === 200, "correct password logs in");
assert(login.payload.activeBusinessId === businessA.id, "login restores A's business");

const storedUser = await d1
  .prepare("SELECT password_hash FROM users WHERE id = ?")
  .bind(userA.id)
  .first();
assert(storedUser.password_hash.startsWith("pbkdf2$"), "password is stored as a PBKDF2 hash");
assert(!JSON.stringify(storedUser).includes(password), "plaintext password is never stored");
const rawCookieToken = cookieA.split("=")[1];
const storedSession = await d1
  .prepare("SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1")
  .bind(userA.id)
  .first();
assert(storedSession.token_hash !== rawCookieToken, "only the session token hash is stored");

const noDb = await worker.fetch(
  new Request(`${appOrigin}/api/auth/me`),
  { APP_ORIGIN: appOrigin },
);
assert(noDb.status === 503, "auth API fails closed without a D1 binding");

globalThis.fetch = realFetch;

console.log(`\n${passed} tenant/auth checks passed. D1 was local SQLite; the AI provider was fake and no network call was made.`);
