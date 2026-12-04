import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";

const d1 = new LocalD1();
const schema = readFileSync(
  new URL("./db/migrations/0001_multitenant.sql", import.meta.url),
  "utf8",
);
d1.exec("PRAGMA foreign_keys = ON");
d1.exec(schema);

const appOrigin = "https://avenoris.test";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
};

// The tenant AI route is exercised against a fake provider. No request leaves
// this process; the same policy and approval gate used by the Worker applies.
const realFetch = globalThis.fetch;
globalThis.fetch = async () =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: "Tenant-scoped research draft." } }],
      usage: { prompt_tokens: 31, completion_tokens: 9, total_tokens: 40 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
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

const a = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@padra.test",
    password,
    name: "Padra Owner",
    businessName: "Padra Barbershop",
    industry: "Barbershops & Salons",
  },
});
assert(a.response.status === 201, "business A registration succeeds");
assert(a.payload.activeBusiness.name === "Padra Barbershop", "A receives its own business");
assert(a.payload.memberships.length === 1, "A has one membership");
assert(a.setCookie?.includes("HttpOnly"), "session cookie is HttpOnly");
assert(a.setCookie?.includes("Secure"), "session cookie is Secure");
assert(a.setCookie?.includes("SameSite=Lax"), "session cookie is SameSite=Lax");
assert(a.setCookie?.includes("__Host-avenoris_session"), "session cookie uses __Host prefix");
const cookieA = cookieFor(a.setCookie);
const csrfA = a.payload.csrfToken;
const businessA = a.payload.activeBusiness;
const userA = a.payload.user;

const b = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@dental.test",
    password,
    name: "Dental Owner",
    businessName: "Hillcrest Dental",
    industry: "Healthcare",
  },
});
assert(b.response.status === 201, "business B registration succeeds");
const cookieB = cookieFor(b.setCookie);
const csrfB = b.payload.csrfToken;
const businessB = b.payload.activeBusiness;
assert(businessA.id !== businessB.id, "the two businesses have distinct ids");
assert(a.payload.user.id !== b.payload.user.id, "the two users have distinct ids");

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
).bind("task-b", businessB.id, b.payload.user.id, "B-only task", now, now).run();
d1.prepare(
  "INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at) VALUES (?, ?, ?, 'system', ?, ?)",
).bind("activity-a", businessA.id, userA.id, "A-only event", now).run();
d1.prepare(
  "INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at) VALUES (?, ?, ?, 'system', ?, ?)",
).bind("activity-b", businessB.id, b.payload.user.id, "B-only event", now).run();

const tasksA = await request("/api/business/tasks", { cookie: cookieA });
assert(tasksA.payload.tasks.length === 1 && tasksA.payload.tasks[0].id === "task-a", "A task list is A-only");
const tasksB = await request("/api/business/tasks", { cookie: cookieB });
assert(tasksB.payload.tasks.length === 1 && tasksB.payload.tasks[0].id === "task-b", "B task list is B-only");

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
assert(onboard.response.status === 201, "onboarding creates the tenant");
assert(onboard.payload.activeBusiness.name === "Tandartspraktijk Centrum", "onboarding selects the new tenant");
assert(onboard.payload.memberships[0].role === "owner", "onboarding makes the creator business owner");
const secondOnboard = await request("/api/business/onboard", {
  method: "POST",
  cookie: cookieC,
  csrf: csrfC,
  body: { businessName: "Another Business", industry: "Other" },
});
assert(secondOnboard.response.status === 409, "an account cannot self-create extra tenants");

const cSettingsOwner = await request("/api/business/settings", {
  method: "PATCH",
  cookie: cookieC,
  csrf: csrfC,
  body: { name: "Tandartspraktijk Centrum", industry: "Healthcare" },
});
assert(cSettingsOwner.response.status === 200, "tenant owner can save settings");
const cOverview = await request("/api/business/overview", { cookie: cookieC });
assert(
  cOverview.payload.business.profile.website === "https://tandartspraktijk.test",
  "settings save preserves onboarding profile data",
);

const raceAccount = await request("/api/auth/register", {
  method: "POST",
  body: { email: "race@avenoris.test", password, name: "Race Owner" },
});
const raceCookie = cookieFor(raceAccount.setCookie);
const raceCsrf = raceAccount.payload.csrfToken;
const raceResults = await Promise.all([
  request("/api/business/onboard", {
    method: "POST",
    cookie: raceCookie,
    csrf: raceCsrf,
    body: { businessName: "Race Business", industry: "Other" },
  }),
  request("/api/business/onboard", {
    method: "POST",
    cookie: raceCookie,
    csrf: raceCsrf,
    body: { businessName: "Race Business", industry: "Other" },
  }),
]);
assert(
  raceResults.map((result) => result.response.status).sort().join(",") === "201,409",
  "concurrent onboarding is idempotent",
);
const raceOwned = await d1
  .prepare("SELECT COUNT(*) AS count FROM business_memberships WHERE user_id = ? AND role = 'owner'")
  .bind(raceAccount.payload.user.id)
  .first();
assert(raceOwned.count === 1, "concurrent onboarding creates only one owned business");

const aiA = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { agentId: "research", prompt: "Draft a local market brief for the salon team." },
});
assert(aiA.response.status === 200, "business AI execution works through a session");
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
assert(addMember.response.status === 201, "owner can add an existing account as member");
assert(addMember.payload.members.length === 2, "new member appears in the tenant team");
const duplicateMember = await request("/api/business/team", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { email: "owner@tandartspraktijk.test" },
});
assert(duplicateMember.response.status === 409, "duplicate membership is rejected");

const cMe = await request("/api/auth/me", { cookie: cookieC });
assert(cMe.payload.memberships.length === 2, "member can belong to multiple businesses");
const cSwitchA = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: cookieC,
  csrf: csrfC,
  body: { businessId: businessA.id },
});
assert(cSwitchA.response.status === 200, "member can switch to an authorised business");
const cTasks = await request("/api/business/tasks", { cookie: cookieC });
assert(cTasks.response.status === 200, "member can read permitted tasks");
const cBotCity = await request("/api/business/bot-city", { cookie: cookieC });
assert(
  cBotCity.response.status === 200 &&
    cBotCity.payload.business.id === businessA.id &&
    cBotCity.payload.agents.length === 7,
  "member can read the tenant Bot City projection",
);
const cTeam = await request("/api/business/team", { cookie: cookieC });
assert(cTeam.response.status === 403, "member cannot read team administration");
const cSettings = await request("/api/business/settings", {
  method: "PATCH",
  cookie: cookieC,
  csrf: csrfC,
  body: { name: "Wrong", industry: "Other" },
});
assert(cSettings.response.status === 403, "member cannot change business settings");
const cAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: cookieC,
  csrf: csrfC,
  body: { agentId: "research", prompt: "Draft a brief." },
});
assert(cAi.response.status === 403, "member cannot execute AI without the permission");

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
    businessName: "Duplicate Business",
    industry: "Other",
  },
});
assert(duplicate.response.status === 409, "duplicate email registration is rejected");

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
