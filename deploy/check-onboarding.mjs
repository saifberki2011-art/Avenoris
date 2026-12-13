/*
 * End-to-end onboarding, authorization and tenant-isolation checks.
 *
 * Covered journey:
 *   public request -> Agency Center review -> approval -> onboarding tenant
 *   -> single-use invitation -> customer password setup -> customer login
 *   -> isolated workspace -> owner administration -> logout.
 *
 * The Worker graph and the real migrations are used; D1 is local in-memory
 * SQLite and no network call is made.
 */
import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";

const d1 = new LocalD1();
for (const file of ["0001_multitenant.sql", "0002_onboarding.sql", "0003_business_memory.sql", "0004_workflow_runs.sql", "0005_legacy_knowledge_permissions.sql", "0006_orchestrator.sql", "0007_platform.sql", "0008_agent_policy.sql", "0009_execution.sql", "0010_agent_center.sql", "0011_agent_daily_usage.sql", "0021_ai_budget.sql", "0022_ai_minute_budget.sql"]) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");

const appOrigin = "https://avenoris.test";
const env = { DB: d1, APP_ORIGIN: appOrigin, ALLOW_ACCOUNT_ONLY_REGISTRATION: "true" };
const password = "Avenoris-Onboarding-Passphrase-2026!";
let sequence = 0;
let passed = 0;

function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

function cookieFor(setCookie) {
  return setCookie?.split(";")[0] ?? "";
}

async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin } = {},
) {
  const headers = {
    origin,
    "cf-connecting-ip": `onboarding-test-${++sequence}`,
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
    env,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json")
    ? await response.json()
    : await response.text();
  return {
    response,
    payload,
    setCookie: response.headers.get("set-cookie"),
    location: response.headers.get("location"),
  };
}

const counts = async () => ({
  users: Number((await d1.prepare("SELECT COUNT(*) AS count FROM users").first()).count),
  businesses: Number(
    (await d1.prepare("SELECT COUNT(*) AS count FROM businesses").first()).count,
  ),
});

/* ---- Platform owner -------------------------------------------------- */

const ownerRegistration = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "admin@avenoris.test",
    password,
    name: "Platform Admin",
  },
});
assert(ownerRegistration.response.status === 201, "account-only registration works for an operator");
const ownerCookie = cookieFor(ownerRegistration.setCookie);
const ownerCsrf = ownerRegistration.payload.csrfToken;
d1.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE email = ?")
  .bind("admin@avenoris.test")
  .run();
const ownerMe = await request("/api/auth/me", { cookie: ownerCookie });
assert(ownerMe.payload.user.platformRole === "platform_owner", "owner session resolves the platform role");

/* ---- 1. Public request ---------------------------------------------- */

const beforeRequest = await counts();
const publicRequest = await request("/api/public/workspace-requests", {
  method: "POST",
  body: {
    businessName: "Padra Barbershop",
    contactName: "Sam Padra",
    email: "sam@padra.test",
    businessType: "Barbershops & Salons",
    automationGoal: "Answer common booking questions and draft follow-up messages.",
    notes: "Two chairs, one location.",
  },
});
assert(publicRequest.response.status === 201, "public visitor can submit a workspace request");
assert(publicRequest.payload.request.status === "pending", "the request starts pending");
const afterRequest = await counts();
assert(
  afterRequest.users === beforeRequest.users &&
    afterRequest.businesses === beforeRequest.businesses,
  "a public request creates no account and no workspace",
);
const requestId = publicRequest.payload.request.id;

const duplicateRequest = await request("/api/public/workspace-requests", {
  method: "POST",
  body: {
    businessName: "Padra Barbershop",
    contactName: "Sam Padra",
    email: "sam@padra.test",
    businessType: "Barbershops & Salons",
    automationGoal: "Answer common booking questions and draft follow-up messages.",
  },
});
assert(duplicateRequest.response.status === 409, "a duplicate pending request is rejected");

const invalidRequest = await request("/api/public/workspace-requests", {
  method: "POST",
  body: {
    businessName: "X",
    contactName: "Y",
    email: "not-an-email",
    businessType: "Other",
    automationGoal: "short",
  },
});
assert(invalidRequest.response.status === 400, "the public form validates its input");

const foreignRequest = await request("/api/public/workspace-requests", {
  method: "POST",
  origin: "https://evil.example",
  body: {
    businessName: "Evil Co",
    contactName: "Evil Person",
    email: "evil@example.com",
    businessType: "Other",
    automationGoal: "This request comes from a foreign origin and must fail.",
  },
});
assert(foreignRequest.response.status === 403, "a foreign origin cannot submit a request");

/* ---- 2. Agency Center review ---------------------------------------- */

const unauthorizedRequests = await request("/api/owner/requests");
assert(unauthorizedRequests.response.status === 401, "requests require a session");
const customerRequests = await request("/api/owner/requests", {
  cookie: ownerCookie.replace(/session=.*/, "session=forged"),
});
assert(customerRequests.response.status === 401, "a forged session cannot read requests");

const ownerRequests = await request("/api/owner/requests", { cookie: ownerCookie });
assert(ownerRequests.response.status === 200, "platform owner can list requests");
const listed = ownerRequests.payload.requests.find((item) => item.id === requestId);
assert(Boolean(listed), "the public request appears in the Agency Center");
assert(
  listed.businessName === "Padra Barbershop" &&
    listed.contactName === "Sam Padra" &&
    listed.email === "sam@padra.test" &&
    listed.status === "pending",
  "the Agency Center receives the real submitted fields",
);

/* ---- 3. Unauthenticated surface gates -------------------------------- */

const appGate = await request("/app/");
assert(appGate.response.status === 302, "unauthenticated /app/ redirects to login");
assert(appGate.location === "/login/", "the /app/ redirect targets the login route");
const loginGate = await request("/login/");
assert(loginGate.response.status === 302, "/login/ opens the sign-in surface");
const agencyAnonymous = await request("/agency/");
assert(agencyAnonymous.response.status === 401, "anonymous /agency/ is refused by the Worker");
const overviewAnonymous = await request("/api/business/overview");
assert(overviewAnonymous.response.status === 401, "tenant data requires a session");

/* ---- 5/6. Approve request -------------------------------------------- */

const selfServiceRegistration = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "self-service@example.com",
    password,
    name: "Self Service",
    businessName: "Self Provisioned Co",
    industry: "Other",
  },
});
assert(
  selfServiceRegistration.response.status === 400 &&
    selfServiceRegistration.payload.error.code === "WORKSPACE_REQUEST_REQUIRED",
  "public registration cannot provision a workspace",
);

const beforeApproval = await counts();
const approval = await request(`/api/owner/requests/${requestId}/review`, {
  method: "POST",
  cookie: ownerCookie,
  csrf: ownerCsrf,
  body: { decision: "approve", note: "Fit for onboarding." },
});
assert(approval.response.status === 201, "platform owner can approve a request");
assert(approval.payload.request.status === "approved", "approval moves the request to approved");
assert(
  typeof approval.payload.invitation?.url === "string" &&
    approval.payload.invitation.url.startsWith(`${appOrigin}/os/#invite=`),
  "approval returns a single-use invitation URL",
);
const afterApproval = await counts();
assert(
  afterApproval.users === beforeApproval.users &&
    afterApproval.businesses === beforeApproval.businesses + 1,
  "approval creates the tenant but no customer account",
);
const businessA = approval.payload.request.businessId;
const invitationToken = approval.payload.invitation.url.split("/os/#invite=")[1];
const onboardingBusiness = await d1
  .prepare("SELECT status FROM businesses WHERE id = ?")
  .bind(businessA)
  .first();
assert(onboardingBusiness.status === "onboarding", "the approved tenant starts in onboarding");
const agentRows = await d1
  .prepare("SELECT COUNT(*) AS count FROM agents WHERE business_id = ?")
  .bind(businessA)
  .first();
assert(Number(agentRows.count) === 7, "approval provisions the seven specialists");
const userBeforeSetup = await d1
  .prepare("SELECT id FROM users WHERE email = ?")
  .bind("sam@padra.test")
  .first();
assert(!userBeforeSetup, "the invited customer has no account before setup");

const secondApproval = await request(`/api/owner/requests/${requestId}/review`, {
  method: "POST",
  cookie: ownerCookie,
  csrf: ownerCsrf,
  body: { decision: "approve" },
});
assert(secondApproval.response.status === 409, "a request cannot be approved twice");

/* ---- 7/8. Invitation setup and login --------------------------------- */

const preview = await request("/api/public/invitation", {
  method: "POST",
  body: { token: invitationToken },
});
assert(preview.response.status === 200, "the invitation link can be previewed");
assert(
  preview.payload.invitation.businessName === "Padra Barbershop" &&
    preview.payload.invitation.email === "sam@padra.test",
  "the preview exposes only the invited workspace",
);

const setup = await request("/api/public/invitation/accept", {
  method: "POST",
  body: {
    token: invitationToken,
    name: "Sam Padra",
    password,
  },
});
assert(setup.response.status === 201, "the invited customer can set a password and activate");
assert(setup.payload.activeBusiness.id === businessA, "setup signs the customer into their tenant");
assert(setup.payload.activeBusiness.role === "owner", "setup creates the business owner role");
assert(setup.setCookie?.includes("HttpOnly"), "setup issues an HttpOnly session");
const customerCookie = cookieFor(setup.setCookie);
const customerCsrf = setup.payload.csrfToken;
const activated = await d1
  .prepare("SELECT status FROM businesses WHERE id = ?")
  .bind(businessA)
  .first();
assert(activated.status === "active", "accepting the invitation activates the tenant");
const reusedInvite = await request("/api/public/invitation/accept", {
  method: "POST",
  body: { token: invitationToken, name: "Sam Padra", password },
});
assert(reusedInvite.response.status === 404, "an invitation cannot be accepted twice");

const logout = await request("/api/auth/logout", {
  method: "POST",
  cookie: customerCookie,
  csrf: customerCsrf,
});
assert(logout.response.status === 200, "the customer can sign out");
const afterLogout = await request("/api/auth/me", { cookie: customerCookie });
assert(afterLogout.response.status === 401, "logout invalidates the session");
const login = await request("/api/auth/login", {
  method: "POST",
  body: { email: "sam@padra.test", password },
});
assert(login.response.status === 200, "the customer can sign in with the new password");
assert(login.payload.activeBusiness.id === businessA, "login restores the correct tenant");
const cookieA = cookieFor(login.setCookie);
const csrfA = login.payload.csrfToken;

/* ---- 9. Own workspace ------------------------------------------------ */

const overviewA = await request("/api/business/overview", { cookie: cookieA });
assert(overviewA.response.status === 200, "customer can read their own workspace");
assert(overviewA.payload.business.id === businessA, "the overview is scoped to the session tenant");
const agentsA = await request("/api/business/agents", { cookie: cookieA });
assert(agentsA.payload.agents.length === 7, "the customer sees their seven agents");
assert(
  agentsA.payload.agents.every((agent) => agent.id),
  "agent records are real stored rows",
);

/* ---- 3/11/12. Customer cannot enter the Agency Center --------------- */

const agencyCustomer = await request("/agency/", { cookie: cookieA });
assert(agencyCustomer.response.status === 403, "a customer is refused by /agency/");
const ownerApiAsCustomer = await request("/api/owner/requests", { cookie: cookieA });
assert(ownerApiAsCustomer.response.status === 403, "a customer cannot list workspace requests");
const approveAsCustomer = await request(`/api/owner/requests/${requestId}/review`, {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { decision: "approve" },
});
assert(approveAsCustomer.response.status === 403, "a customer cannot approve requests");
const ownerBusinessAsCustomer = await request(`/api/owner/businesses/${businessA}`, {
  cookie: cookieA,
});
assert(ownerBusinessAsCustomer.response.status === 403, "a customer cannot open the cross-tenant admin view");

const roleEscalation = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "role-escalation@example.com",
    password,
    name: "Role Escalation",
    platformRole: "platform_owner",
    platform_role: "platform_owner",
    role: "platform_owner",
  },
});
assert(roleEscalation.response.status === 201, "an ignored role payload does not block account creation");
const escalatedRow = await d1
  .prepare("SELECT platform_role FROM users WHERE email = ?")
  .bind("role-escalation@example.com")
  .first();
assert(escalatedRow.platform_role === "user", "registration ignores a client-supplied platform role");

const secondTenant = await request("/api/business/onboard", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { businessName: "Second Co", industry: "Other" },
});
assert(secondTenant.response.status === 410, "a customer cannot create a second tenant directly");
const ownedBusinesses = await d1
  .prepare("SELECT COUNT(*) AS count FROM business_memberships WHERE role = 'owner' AND status = 'active'")
  .first();
assert(Number(ownedBusinesses.count) === 1, "only the approved tenant exists as an owner workspace");

/* ---- 10. Tenant B isolation ----------------------------------------- */

const requestB = await request("/api/public/workspace-requests", {
  method: "POST",
  body: {
    businessName: "Hillcrest Dental",
    contactName: "Dana Dental",
    email: "dana@dental.test",
    businessType: "Healthcare",
    automationGoal: "Triage patient questions and prepare appointment reminders.",
  },
});
const approvalB = await request(`/api/owner/requests/${requestB.payload.request.id}/review`, {
  method: "POST",
  cookie: ownerCookie,
  csrf: ownerCsrf,
  body: { decision: "approve" },
});
assert(approvalB.response.status === 201, "a second tenant can be approved");
const businessB = approvalB.payload.request.businessId;
const tokenB = approvalB.payload.invitation.url.split("/os/#invite=")[1];
const setupB = await request("/api/public/invitation/accept", {
  method: "POST",
  body: { token: tokenB, name: "Dana Dental", password },
});
assert(setupB.response.status === 201, "the second customer can activate");
const cookieB = cookieFor(setupB.setCookie);
const csrfB = setupB.payload.csrfToken;
const overviewB = await request("/api/business/overview", { cookie: cookieB });
assert(
  overviewB.payload.business.id === businessB && businessB !== businessA,
  "the second customer gets a distinct tenant",
);

const now = new Date().toISOString();
d1.prepare(
  "INSERT INTO tasks (id, business_id, user_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'needs_approval', ?, ?)",
).bind("task-b-only", businessB, setupB.payload.user.id, "B-only task", now, now).run();
const tasksA = await request("/api/business/tasks", { cookie: cookieA });
assert(
  !tasksA.payload.tasks.some((task) => task.id === "task-b-only"),
  "customer A cannot read customer B's tasks",
);
const decideB = await request("/api/business/tasks/task-b-only/decision", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { decision: "approve" },
});
assert(decideB.response.status === 404, "customer A cannot decide customer B's task");
const queryTenantB = await request(
  `/api/business/overview?businessId=${businessB}`,
  { cookie: cookieA },
);
assert(
  queryTenantB.payload.business.id === businessA,
  "a browser-supplied tenant id is ignored",
);
const switchToB = await request("/api/auth/switch-business", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { businessId: businessB },
});
assert(switchToB.response.status === 403, "customer A cannot switch into customer B");
const teamA = await request("/api/business/team", { cookie: cookieA });
assert(teamA.payload.members.length === 1, "customer A's team is tenant-scoped");

/* ---- 13. Administrator management ----------------------------------- */

d1.prepare(
  "INSERT INTO tasks (id, business_id, user_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'needs_approval', ?, ?)",
).bind("task-a-approval", businessA, login.payload.user.id, "A approval task", now, now).run();
const ownerTaskDenied = await request(
  `/api/owner/businesses/${businessA}/tasks/task-a-approval/decision`,
  {
    method: "POST",
    cookie: cookieA,
    csrf: csrfA,
    body: { decision: "approve" },
  },
);
assert(ownerTaskDenied.response.status === 403, "a customer cannot decide tasks through the admin route");
const ownerTaskDecision = await request(
  `/api/owner/businesses/${businessA}/tasks/task-a-approval/decision`,
  {
    method: "POST",
    cookie: ownerCookie,
    csrf: ownerCsrf,
    body: { decision: "approve" },
  },
);
assert(ownerTaskDecision.response.status === 200, "platform owner can decide a tenant approval task");
const decidedTask = await d1
  .prepare("SELECT status FROM tasks WHERE id = 'task-a-approval'")
  .first();
assert(decidedTask.status === "completed", "the admin task decision is persisted");

const detail = await request(`/api/owner/businesses/${businessA}`, { cookie: ownerCookie });
assert(detail.response.status === 200, "platform owner can inspect a tenant");
assert(
  detail.payload.business.id === businessA &&
    detail.payload.agents.length === 7 &&
    Array.isArray(detail.payload.tasks),
  "the admin tenant view exposes scoped agents and tasks",
);
const targetAgent = detail.payload.agents.find((agent) => agent.agent_key === "support");
const pauseAgent = await request(
  `/api/owner/businesses/${businessA}/agents/${targetAgent.id}`,
  {
    method: "PATCH",
    cookie: ownerCookie,
    csrf: ownerCsrf,
    body: { enabled: false },
  },
);
assert(pauseAgent.response.status === 200, "platform owner can pause a tenant agent");
const afterPause = await request(`/api/owner/businesses/${businessA}`, {
  cookie: ownerCookie,
});
assert(
  afterPause.payload.agents.find((agent) => agent.id === targetAgent.id).platform_disabled === 1,
  "the agent change is persisted",
);
const deactivate = await request(`/api/owner/businesses/${businessA}`, {
  method: "PATCH",
  cookie: ownerCookie,
  csrf: ownerCsrf,
  body: { status: "inactive" },
});
assert(deactivate.response.status === 200, "platform owner can deactivate a tenant");
const blockedTenant = await request("/api/business/overview", { cookie: cookieA });
assert(blockedTenant.response.status === 403, "an inactive tenant loses workspace access");
const reactivate = await request(`/api/owner/businesses/${businessA}`, {
  method: "PATCH",
  cookie: ownerCookie,
  csrf: ownerCsrf,
  body: { status: "active" },
});
assert(reactivate.response.status === 200, "platform owner can reactivate a tenant");

/* ---- 14. Final logout ------------------------------------------------ */

const finalLogout = await request("/api/auth/logout", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
});
assert(finalLogout.response.status === 200, "final logout succeeds");
const finalMe = await request("/api/auth/me", { cookie: cookieA });
assert(finalMe.response.status === 401, "the logged-out session is rejected");

const auditActions = await d1
  .prepare("SELECT action FROM audit_log ORDER BY created_at ASC")
  .all();
for (const action of [
  "public.workspace_requested",
  "platform.workspace_request_approved",
  "business.activated",
  "auth.login",
  "auth.logout",
  "platform.agent_status_changed",
  "platform.task_approval_approved",
  "platform.business_status_changed",
]) {
  assert(
    auditActions.results.some((row) => row.action === action),
    `audit log records ${action}`,
  );
}

console.log(
  `\n${passed} onboarding, authorization and tenant-isolation checks passed. D1 was local SQLite; no network call was made.`,
);
