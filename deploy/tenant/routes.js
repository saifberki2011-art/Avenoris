import {
  assertOwner,
  assertPlatformOwner,
  clearSessionCookie,
  errorResponse,
  hashPassword,
  INDUSTRIES,
  json,
  normalizeEmail,
  normalizeIndustry,
  permissionsForRole,
  randomToken,
  readJson,
  requireCsrf,
  requireSameOrigin,
  sessionCookie,
  sessionTokenFromRequest,
  sha256,
  SESSION_TTL_SECONDS,
  slugify,
  TenantError,
  validateBusinessName,
  validateDisplayName,
  validateEmail,
  validatePassword,
  verifyPassword,
} from "./auth.js";
import { TenantStore } from "./store.js";
import { buildBotCityProjection } from "./bot-city.js";

const authRateBuckets = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;

function rateLimit(request, bucket, max = 20) {
  const key = `${bucket}:${request.headers.get("cf-connecting-ip") || "unknown"}`;
  const now = Date.now();
  const existing = authRateBuckets.get(key);
  if (!existing || now - existing.startedAt >= RATE_WINDOW_MS) {
    authRateBuckets.set(key, { startedAt: now, count: 1 });
    return;
  }
  if (existing.count >= max) {
    throw new TenantError("RATE_LIMITED", "Too many attempts. Try again later.", 429);
  }
  existing.count += 1;
  if (authRateBuckets.size > 500) {
    for (const [entryKey, entry] of authRateBuckets) {
      if (now - entry.startedAt >= RATE_WINDOW_MS) authRateBuckets.delete(entryKey);
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

function sessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
}

// Constant-time comparison for the one-time platform bootstrap code. The code
// lives only in the Worker environment and is never returned to a client.
function safeEqualText(left, right) {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

const AGENCY_REQUEST_STATUSES = ["new", "contacted", "qualified", "won", "lost"];

function publicUser(row) {
  return {
    id: row.user_id ?? row.id,
    email: row.email,
    name: row.display_name,
    platformRole: row.platform_role,
  };
}

function membershipView(row) {
  return {
    id: row.business_id,
    name: row.name,
    slug: row.slug,
    industry: row.industry,
    status: row.business_status ?? "active",
    role: row.role,
    permissions: JSON.parse(row.permissions_json || "[]"),
  };
}

async function sessionContext(request, store) {
  const token = sessionTokenFromRequest(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const session = await store.getSession(tokenHash);
  if (!session) return null;
  await store.touchSession(tokenHash);
  return {
    token,
    tokenHash,
    session,
    user: publicUser(session),
  };
}

async function requireSession(request, store) {
  const context = await sessionContext(request, store);
  if (!context) throw new TenantError("UNAUTHENTICATED", "Sign in to continue.", 401);
  return context;
}

function requirePermission(membership, permission) {
  let permissions = [];
  try {
    permissions = JSON.parse(membership.permissions_json || "[]");
  } catch {
    permissions = [];
  }
  if (!Array.isArray(permissions) || !permissions.includes(permission)) {
    throw new TenantError("FORBIDDEN", `The ${permission} permission is required.`, 403);
  }
}

async function activeMembership(context, store) {
  const businessId = context.session.active_business_id;
  if (!businessId) throw new TenantError("NO_BUSINESS", "No active business is selected.", 403);
  const membership = await store.getMembership(context.user.id, businessId);
  if (!membership) throw new TenantError("TENANT_ACCESS_DENIED", "Business access denied.", 403);
  if (membership.business_status !== "active") {
    throw new TenantError("BUSINESS_INACTIVE", "This business is not active.", 403);
  }
  return membership;
}

async function mePayload(context, store) {
  const memberships = await store.getMembershipsForUser(context.user.id);
  const activeId = context.session.active_business_id;
  const active = memberships.find((item) => item.business_id === activeId) ?? null;
  return {
    ok: true,
    user: context.user,
    memberships: memberships.map(membershipView),
    activeBusiness: active ? membershipView(active) : null,
    activeBusinessId: active?.business_id ?? null,
    csrfToken: context.session.csrf_token,
    authMode: "session",
  };
}

async function issueSession({ store, userId, activeBusinessId }) {
  const token = randomToken(32);
  const csrfToken = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  await store.createSession({
    tokenHash,
    userId,
    activeBusinessId,
    csrfToken,
    createdAt: now,
    expiresAt: sessionExpiry(),
  });
  return { token, csrfToken };
}

async function handleRegister(request, env, store) {
  if (request.method !== "POST") return null;
  rateLimit(request, "register", 10);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = validateDisplayName(body.name);
  const wantsBusiness = body.businessName !== undefined || body.industry !== undefined;
  const businessName = validateBusinessName(body.businessName);
  const industry = normalizeIndustry(body.industry);
  if (!validateEmail(email)) {
    throw new TenantError("INVALID_EMAIL", "Enter a valid email address.", 400);
  }
  if (!validatePassword(password)) {
    throw new TenantError("INVALID_PASSWORD", "Use a password of 12 to 128 characters.", 400);
  }
  if (!displayName) {
    throw new TenantError("INVALID_NAME", "Enter your name (2 to 80 characters).", 400);
  }
  if (wantsBusiness && !businessName) {
    throw new TenantError("INVALID_BUSINESS_NAME", "Enter a business name (2 to 100 characters).", 400);
  }
  if (wantsBusiness && !industry) {
    throw new TenantError("INVALID_INDUSTRY", "Choose a supported industry.", 400);
  }
  if (await store.findUserByEmail(email)) {
    throw new TenantError("EMAIL_IN_USE", "An account with this email already exists.", 409);
  }

  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const membershipId = crypto.randomUUID();
  const token = randomToken(32);
  const csrfToken = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  const passwordHash = await hashPassword(password);
  const slug = `${slugify(businessName) || "business"}-${crypto.randomUUID().slice(0, 8)}`;

  try {
    if (wantsBusiness) {
      await store.createAccount({
        userId,
        email,
        displayName,
        passwordHash,
        businessId,
        businessName,
        businessSlug: slug,
        industry,
        membershipId,
        now,
        tokenHash,
        csrfToken,
        expiresAt: sessionExpiry(),
        agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      });
    } else {
      await store.createUserSession({
        userId,
        email,
        displayName,
        passwordHash,
        now,
        tokenHash,
        csrfToken,
        expiresAt: sessionExpiry(),
      });
    }
  } catch {
    // A concurrent registration can win the unique email constraint. Do not
    // distinguish that race from a normal duplicate to avoid extra probing.
    if (await store.findUserByEmail(email)) {
      throw new TenantError("EMAIL_IN_USE", "An account with this email already exists.", 409);
    }
    throw new TenantError("REGISTRATION_FAILED", "The account could not be created.", 500);
  }

  const session = await store.getSession(tokenHash);
  const context = { token, tokenHash, session, user: publicUser(session) };
  return json(await mePayload(context, store), 201, { "set-cookie": sessionCookie(token) });
}

async function handleLogin(request, store) {
  if (request.method !== "POST") return null;
  rateLimit(request, "login", 20);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const user = validateEmail(email) ? await store.findUserByEmail(email) : null;
  if (!user || user.status !== "active" || !(await verifyPassword(password, user.password_hash))) {
    throw new TenantError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401);
  }
  const memberships = await store.getMembershipsForUser(user.id);
  const firstActive = memberships.find((item) => item.business_status === "active");
  const session = await issueSession({
    store,
    userId: user.id,
    activeBusinessId: firstActive?.business_id ?? memberships[0]?.business_id ?? null,
  });
  await store.run("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), user.id);
  await store.audit({
    actorUserId: user.id,
    businessId: firstActive?.business_id ?? memberships[0]?.business_id ?? null,
    action: "auth.login",
    targetType: "user",
    targetId: user.id,
    now: nowIso(),
  });
  const context = {
    token: session.token,
    tokenHash: await sha256(session.token),
    session: await store.getSession(await sha256(session.token)),
    user: publicUser({ ...user, user_id: user.id }),
  };
  return json(await mePayload(context, store), 200, {
    "set-cookie": sessionCookie(session.token),
  });
}

async function handleLogout(request, store) {
  if (request.method !== "POST") return null;
  const context = await sessionContext(request, store);
  if (context) {
    requireCsrf(request, context.session);
    await store.deleteSession(context.tokenHash);
    await store.audit({
      actorUserId: context.user.id,
      businessId: context.session.active_business_id,
      action: "auth.logout",
      targetType: "user",
      targetId: context.user.id,
      now: nowIso(),
    });
  }
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
}

async function handleMe(request, store) {
  if (request.method !== "GET") return null;
  const context = await requireSession(request, store);
  return json(await mePayload(context, store));
}

async function handleSwitch(request, store) {
  if (request.method !== "POST") return null;
  const context = await requireSession(request, store);
  requireCsrf(request, context.session);
  const body = await readJson(request);
  const businessId = typeof body.businessId === "string" ? body.businessId : "";
  const membership = await store.getMembership(context.user.id, businessId);
  if (!membership) throw new TenantError("TENANT_ACCESS_DENIED", "Business access denied.", 403);
  if (membership.business_status !== "active") {
    throw new TenantError("BUSINESS_INACTIVE", "This business is not active.", 403);
  }
  await store.updateSessionBusiness(context.tokenHash, businessId, nowIso());
  await store.audit({
    actorUserId: context.user.id,
    businessId,
    action: "session.business_switched",
    targetType: "business",
    targetId: businessId,
    now: nowIso(),
  });
  const refreshed = await store.getSession(context.tokenHash);
  return json(
    await mePayload({ ...context, session: refreshed }, store),
  );
}

async function handleOnboard(request, store, context) {
  if (request.method !== "POST") return null;
  requireCsrf(request, context.session);
  const memberships = await store.getMembershipsForUser(context.user.id);
  if (memberships.length > 0) {
    throw new TenantError("ALREADY_ONBOARDED", "This account already has a business.", 409);
  }
  const body = await readJson(request);
  const businessName = validateBusinessName(body.businessName);
  const industry = normalizeIndustry(body.industry);
  if (!businessName) {
    throw new TenantError("INVALID_BUSINESS_NAME", "Enter a valid business name.", 400);
  }
  if (!industry) throw new TenantError("INVALID_INDUSTRY", "Choose a supported industry.", 400);
  const profile = {};
  for (const key of ["website", "city", "teamSize"]) {
    const value = body.profile?.[key];
    if (typeof value === "string" && value.trim()) profile[key] = value.trim().slice(0, 160);
  }
  const businessId = crypto.randomUUID();
  const now = nowIso();
  const slug = `${slugify(businessName) || "business"}-${crypto.randomUUID().slice(0, 8)}`;
  try {
    await store.createBusinessForUser({
      userId: context.user.id,
      businessId,
      businessName,
      businessSlug: slug,
      industry,
      membershipId: crypto.randomUUID(),
      now,
      agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      profile,
    });
  } catch {
    throw new TenantError("ALREADY_ONBOARDED", "This account already has a business.", 409);
  }
  await store.updateSessionBusiness(context.tokenHash, businessId, now);
  const refreshed = await store.getSession(context.tokenHash);
  const payload = await mePayload({ ...context, session: refreshed }, store);
  return json(
    { ...payload, onboardedBusiness: payload.activeBusiness },
    201,
  );
}

async function handleBusinessAiStatus(request, store, context, options) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "usage.read");
  if (typeof options.getBusinessAiStatus !== "function") {
    throw new TenantError("AI_NOT_CONFIGURED", "AI status is unavailable.", 503);
  }
  return json({ ok: true, ai: options.getBusinessAiStatus() });
}

async function handleBusinessAi(request, store, context, options) {
  if (request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  const permissions = JSON.parse(membership.permissions_json || "[]");
  if (!permissions.includes("ai.execute")) {
    throw new TenantError("FORBIDDEN", "AI execution permission is required.", 403);
  }
  requireCsrf(request, context.session);
  if (typeof options.executeBusinessAi !== "function") {
    throw new TenantError("AI_NOT_CONFIGURED", "AI execution is not configured.", 503);
  }
  const body = await readJson(request, 12 * 1024);
  const agentKey = typeof body.agentId === "string" ? body.agentId.trim() : "";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const suppliedContext = typeof body.context === "string" ? body.context.trim() : "";
  if (!agentKey) throw new TenantError("INVALID_AGENT", "Select an agent.", 400);
  if (!prompt) throw new TenantError("INVALID_PROMPT", "A prompt is required.", 400);
  if (prompt.length > 4000) {
    throw new TenantError("PROMPT_TOO_LONG", "Prompts are limited to 4000 characters.", 400);
  }
  if (suppliedContext.length > 2000) {
    throw new TenantError("CONTEXT_TOO_LONG", "Context is limited to 2000 characters.", 400);
  }
  const agentRows = await store.listBusinessAgents(membership.business_id);
  const agent = agentRows.find((row) => row.agent_key === agentKey);
  if (!agent) throw new TenantError("AGENT_NOT_FOUND", "This agent does not belong to the business.", 404);
  if (!agent.enabled) throw new TenantError("AGENT_DISABLED", "This agent is paused.", 403);

  // Persist the task before the provider call so a paid execution can never be
  // lost without a tenant-scoped record. Failures are closed out below.
  const taskId = crypto.randomUUID();
  const title = prompt.replace(/\s+/g, " ").slice(0, 120);
  const createdAt = nowIso();
  await store.createTask({
    id: taskId,
    businessId: membership.business_id,
    userId: context.user.id,
    agentId: agent.id,
    title,
    prompt,
    now: createdAt,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "task.ai_created",
    targetType: "task",
    targetId: taskId,
    metadata: { agent: agent.agent_key },
    now: createdAt,
  });

  let result;
  try {
    result = await options.executeBusinessAi({
      business: { id: membership.business_id, name: membership.name, industry: membership.industry },
      user: { id: context.user.id, name: context.user.name },
      membership: { role: membership.role, permissions },
      agent: { id: agent.id, key: agent.agent_key, name: agent.name },
      prompt,
      context: suppliedContext,
      clientKey: request.headers.get("cf-connecting-ip") || "session",
    });
  } catch {
    await store.finishTask({
      id: taskId,
      businessId: membership.business_id,
      status: "failed",
      output: null,
      approval: null,
      now: nowIso(),
    });
    throw new TenantError("AI_ENGINE_ERROR", "The AI engine could not complete the request.", 502);
  }

  if (!result?.ok) {
    await store.finishTask({
      id: taskId,
      businessId: membership.business_id,
      status: "failed",
      output: null,
      approval: null,
      now: nowIso(),
    });
    if (result?.requestId && result?.provider && result?.model) {
      await store.recordAiUsage({
        businessId: membership.business_id,
        userId: context.user.id,
        agentId: agent.id,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs ?? null,
        status: "failed",
        requestId: result.requestId,
        now: nowIso(),
      });
    }
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "error",
      detail: `${agent.name} · execution failed (${result?.code ?? "AI_ENGINE_ERROR"})`,
      now: nowIso(),
    });
    return json(
      {
        ok: false,
        taskId,
        error: {
          code: result?.code ?? "AI_ENGINE_ERROR",
          message: result?.message ?? "The AI engine could not complete the request.",
          retryable: Boolean(result?.retryable),
        },
      },
      result?.httpStatus ?? 502,
    );
  }

  const taskStatus = result.status === "needs_approval" ? "needs_approval" : "completed";
  await store.finishTask({
    id: taskId,
    businessId: membership.business_id,
    status: taskStatus,
    output: result.output,
    approval: result.approval,
    now: nowIso(),
  });
  await store.recordAiUsage({
    businessId: membership.business_id,
    userId: context.user.id,
    agentId: agent.id,
    provider: result.provider,
    model: result.model,
    inputTokens: result.usage?.inputTokens ?? null,
    outputTokens: result.usage?.outputTokens ?? null,
    totalTokens: result.usage?.totalTokens ?? null,
    latencyMs: result.latencyMs ?? null,
    status: taskStatus,
    requestId: result.requestId,
    now: nowIso(),
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: taskStatus === "needs_approval" ? "approval" : "completed",
    detail: `${agent.name} · ${title}`,
    now: nowIso(),
  });

  return json({
    ok: true,
    taskId,
    requestId: result.requestId,
    agent: { id: agent.id, key: agent.agent_key, name: agent.name },
    status: result.status,
    output: result.output,
    approval: result.approval ?? null,
    usage: result.usage,
    latencyMs: result.latencyMs,
  });
}

async function handleBusinessOverview(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "overview.read");
  const overview = await store.getBusinessOverview(membership.business_id, context.user.id);
  if (!overview.business) throw new TenantError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  return json({
    ok: true,
    business: overview.business,
    membership: overview.membership,
    counts: overview.counts,
    usage: overview.usage,
    activity: overview.activity,
  });
}

async function handleBusinessTeam(request, store, context) {
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  if (request.method === "GET") {
    return json({
      ok: true,
      members: await store.listBusinessMembers(membership.business_id),
    });
  }
  if (request.method === "POST") {
    requireCsrf(request, context.session);
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    if (!validateEmail(email)) {
      throw new TenantError("INVALID_EMAIL", "Enter a valid email address.", 400);
    }
    const user = await store.findUserByEmail(email);
    if (!user || user.status !== "active") {
      throw new TenantError(
        "MEMBER_ACCOUNT_NOT_FOUND",
        "That person needs an Avenoris account before they can be added.",
        404,
      );
    }
    if (user.id === context.user.id) {
      throw new TenantError("ALREADY_MEMBER", "You are already a member of this business.", 409);
    }
    const existing = await store.getMembership(user.id, membership.business_id);
    if (existing) {
      throw new TenantError("ALREADY_MEMBER", "That person is already a member.", 409);
    }
    const now = nowIso();
    const memberId = crypto.randomUUID();
    try {
      await store.addMember({
        membershipId: memberId,
        businessId: membership.business_id,
        userId: user.id,
        role: "member",
        permissions: permissionsForRole("member"),
        now,
      });
    } catch {
      throw new TenantError("ALREADY_MEMBER", "That person is already a member.", 409);
    }
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "team.member_added",
      targetType: "user",
      targetId: user.id,
      metadata: { role: "member" },
      now,
    });
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "system",
      detail: `${user.display_name} was added as a business member.`,
      now,
    });
    const members = await store.listBusinessMembers(membership.business_id);
    return json({ ok: true, members, added: user.id }, 201);
  }
  return null;
}

async function handleBusinessSettings(request, store, context) {
  if (request.method !== "PATCH") return null;
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requireCsrf(request, context.session);
  const body = await readJson(request);
  const name = validateBusinessName(body.name);
  const industry = normalizeIndustry(body.industry);
  if (!name) throw new TenantError("INVALID_BUSINESS_NAME", "Enter a valid business name.", 400);
  if (!industry) throw new TenantError("INVALID_INDUSTRY", "Choose a supported industry.", 400);
  const now = nowIso();
  await store.updateBusiness(membership.business_id, { name, industry, profile: body.profile }, now);
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "business.updated",
    targetType: "business",
    targetId: membership.business_id,
    metadata: { industry },
    now,
  });
  return json({
    ok: true,
    business: {
      id: membership.business_id,
      name,
      industry,
      status: membership.business_status,
    },
  });
}

async function handleBusinessAgents(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "agents.read");
  return json({
    ok: true,
    agents: await store.listBusinessAgents(membership.business_id),
  });
}

async function handleBusinessBotCity(request, store, context, options) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "agents.read");
  return json(await buildBotCityProjection(store, membership, options));
}

async function handleBusinessTasks(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "tasks.read");
  return json({
    ok: true,
    tasks: await store.listBusinessTasks(membership.business_id),
  });
}

async function handleBusinessTaskDecision(request, store, context, taskId) {
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requireCsrf(request, context.session);
  const task = await store.getTask(membership.business_id, taskId);
  if (!task) throw new TenantError("TASK_NOT_FOUND", "Task not found in this business.", 404);
  if (task.status !== "needs_approval") {
    throw new TenantError("TASK_NOT_AWAITING_APPROVAL", "This task is not awaiting approval.", 409);
  }
  const body = await readJson(request);
  const decision = body.decision === "approve" || body.decision === "reject" ? body.decision : "";
  if (!decision) throw new TenantError("INVALID_DECISION", "Choose approve or reject.", 400);
  const now = nowIso();
  const status = decision === "approve" ? "completed" : "failed";
  await store.finishTask({
    id: task.id,
    businessId: membership.business_id,
    status,
    output: task.output,
    approval: {
      required: true,
      decision,
      decidedBy: context.user.id,
      decidedAt: now,
    },
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: decision === "approve" ? "task.approval_approved" : "task.approval_rejected",
    targetType: "task",
    targetId: task.id,
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: decision === "approve" ? "completed" : "error",
    detail: `${task.title} · ${decision === "approve" ? "approved" : "rejected"}`,
    now,
  });
  return json({ ok: true, task: { id: task.id, status } });
}

async function handleBusinessActivity(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "activity.read");
  return json({
    ok: true,
    activity: await store.listBusinessActivity(membership.business_id),
  });
}

async function handleBusinessUsage(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "usage.read");
  return json({
    ok: true,
    usage: await store.listBusinessUsage(membership.business_id),
  });
}

/* --------------------------- public intake --------------------------- */

async function handlePublicAgencyRequest(request, store) {
  if (request.method !== "POST") return null;
  // Six submissions per IP per 15 minutes. The bucket is shared with nothing
  // else, so a busy login does not block the public form.
  rateLimit(request, "agency-request", 6);
  const body = await readJson(request, 16 * 1024);

  // Bots that fill the hidden field get the same response as a human, but no
  // row is written and no operator is notified.
  if (typeof body.website === "string" && body.website.trim()) {
    return json({ ok: true, received: true }, 201);
  }

  const company = typeof body.company === "string" ? body.company.trim().replace(/\s+/g, " ") : "";
  const contactName = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const email = normalizeEmail(body.email);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 40) : "";
  const industry = typeof body.industry === "string" ? body.industry.trim().slice(0, 80) : "";
  const teamSize = typeof body.teamSize === "string" ? body.teamSize.trim().slice(0, 40) : "";
  const services = typeof body.services === "string" ? body.services.trim().slice(0, 200) : "";

  if (company.length < 2 || company.length > 100) {
    throw new TenantError("INVALID_COMPANY", "Enter a company name (2 to 100 characters).", 400);
  }
  if (contactName.length < 2 || contactName.length > 80) {
    throw new TenantError("INVALID_NAME", "Enter your name (2 to 80 characters).", 400);
  }
  if (!validateEmail(email)) {
    throw new TenantError("INVALID_EMAIL", "Enter a valid email address.", 400);
  }
  if (message.length < 10 || message.length > 2000) {
    throw new TenantError(
      "INVALID_MESSAGE",
      "Describe the request in 10 to 2000 characters.",
      400,
    );
  }

  await store.ensureAgencySchema();
  const id = crypto.randomUUID();
  const now = nowIso();
  await store.createAgencyRequest({
    id,
    company,
    contactName,
    email,
    phone,
    industry,
    teamSize,
    services,
    message,
    now,
  });
  return json(
    {
      ok: true,
      request: { id, status: "new", createdAt: now },
      message: "The request is in the Avenoris agency inbox.",
    },
    201,
  );
}

async function handlePublicPlatformAccess(request, store, env) {
  if (request.method !== "GET") return null;
  await store.ensureAgencySchema();
  const owners = await store.countPlatformOwners();
  const configured =
    typeof env.AVENORIS_AGENCY_BOOTSTRAP_TOKEN === "string" &&
    env.AVENORIS_AGENCY_BOOTSTRAP_TOKEN.trim().length >= 24;
  return json({
    ok: true,
    bootstrapRequired: owners === 0,
    bootstrapConfigured: configured,
    platformOwnerCount: owners,
  });
}

async function handleClaimPlatformAccess(request, store, env, context) {
  if (request.method !== "POST") return null;
  requireCsrf(request, context.session);
  const code =
    typeof env.AVENORIS_AGENCY_BOOTSTRAP_TOKEN === "string"
      ? env.AVENORIS_AGENCY_BOOTSTRAP_TOKEN.trim()
      : "";
  if (code.length < 24) {
    throw new TenantError(
      "BOOTSTRAP_DISABLED",
      "Platform access bootstrap is not configured on this deployment.",
      503,
    );
  }
  if ((await store.countPlatformOwners()) > 0) {
    throw new TenantError(
      "BOOTSTRAP_CLOSED",
      "Platform access has already been claimed. Ask an existing platform owner to grant access.",
      409,
    );
  }
  const body = await readJson(request, 4 * 1024);
  const supplied = typeof body.code === "string" ? body.code.trim() : "";
  if (!safeEqualText(supplied, code)) {
    throw new TenantError("INVALID_BOOTSTRAP_CODE", "The platform access code is invalid.", 403);
  }
  await store.ensureAgencySchema();
  const claimed = await store.claimPlatformAccess({
    userId: context.user.id,
    now: nowIso(),
  });
  if (!claimed) {
    throw new TenantError(
      "BOOTSTRAP_CLOSED",
      "Platform access has already been claimed. Ask an existing platform owner to grant access.",
      409,
    );
  }
  const refreshed = await store.getSession(context.tokenHash);
  return json(
    await mePayload(
      { ...context, session: refreshed, user: publicUser(refreshed) },
      store,
    ),
  );
}

/* --------------------------- agency center --------------------------- */

async function handleOwnerAgencyRequests(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  await store.ensureAgencySchema();
  const [requests, stats] = await Promise.all([
    store.listAgencyRequests(200),
    store.agencyRequestStats(),
  ]);
  const counts = Object.fromEntries(AGENCY_REQUEST_STATUSES.map((status) => [status, 0]));
  for (const row of stats) {
    if (row.status in counts) counts[row.status] = Number(row.count ?? 0);
  }
  return json({ ok: true, requests, counts, total: requests.length });
}

async function handleOwnerAgencyRequestUpdate(request, store, context, id) {
  if (request.method !== "PATCH") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  await store.ensureAgencySchema();
  const existing = await store.getAgencyRequest(id);
  if (!existing) throw new TenantError("REQUEST_NOT_FOUND", "Request not found.", 404);
  const body = await readJson(request, 8 * 1024);
  const status = typeof body.status === "string" ? body.status.trim() : "";
  if (!AGENCY_REQUEST_STATUSES.includes(status)) {
    throw new TenantError("INVALID_STATUS", "Choose a supported request status.", 400);
  }
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : null;
  const now = nowIso();
  const updated = await store.updateAgencyRequest({
    id,
    status,
    note,
    reviewerId: context.user.id,
    now,
  });
  if (!updated) throw new TenantError("REQUEST_NOT_FOUND", "Request not found.", 404);
  await store.audit({
    actorUserId: context.user.id,
    businessId: null,
    action: "agency.request_status_changed",
    targetType: "agency_request",
    targetId: id,
    metadata: { from: existing.status, to: status },
    now,
  });
  return json({ ok: true, request: { id, status, note: note ?? existing.note ?? null } });
}

async function handleOwnerAccounts(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({ ok: true, accounts: await store.listOwnerAccounts(500) });
}

async function handleOwnerAccountUpdate(request, store, context, id) {
  if (request.method !== "PATCH") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  if (id === context.user.id) {
    throw new TenantError(
      "SELF_CHANGE_DENIED",
      "Change your own platform role or status from another platform owner account.",
      403,
    );
  }
  const body = await readJson(request, 8 * 1024);
  const platformRole = body.platformRole === undefined ? undefined : body.platformRole;
  const status = body.status === undefined ? undefined : body.status;
  if (platformRole !== undefined && !["user", "platform_owner"].includes(platformRole)) {
    throw new TenantError("INVALID_ROLE", "Choose user or platform_owner.", 400);
  }
  if (status !== undefined && !["active", "disabled"].includes(status)) {
    throw new TenantError("INVALID_STATUS", "Choose active or disabled.", 400);
  }
  if (platformRole === undefined && status === undefined) {
    throw new TenantError("NO_CHANGE", "Provide platformRole or status.", 400);
  }
  const now = nowIso();
  const result = await store.updatePlatformAccount({
    userId: id,
    platformRole,
    status,
    now,
  });
  if (!result) throw new TenantError("ACCOUNT_NOT_FOUND", "Account not found.", 404);
  if (result.error === "LAST_PLATFORM_OWNER") {
    throw new TenantError(
      "LAST_PLATFORM_OWNER",
      "Keep at least one active platform owner.",
      409,
    );
  }
  await store.audit({
    actorUserId: context.user.id,
    businessId: null,
    action: "platform.account_updated",
    targetType: "user",
    targetId: id,
    metadata: { platformRole, status },
    now,
  });
  return json({ ok: true, account: result.user });
}

async function handleOwnerAgents(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  const agents = await store.listOwnerAgents(500);
  return json({
    ok: true,
    agents: agents.map((agent) => ({
      id: agent.id,
      agentKey: agent.agent_key,
      name: agent.name,
      enabled: agent.enabled === 1,
      businessId: agent.business_id,
      businessName: agent.business_name,
      businessStatus: agent.business_status,
      createdAt: agent.created_at,
    })),
  });
}

async function handleOwnerTasks(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({ ok: true, tasks: await store.listOwnerTasks(200) });
}

async function handleOwnerWorkflows(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({ ok: true, workflows: await store.listOwnerWorkflows(200) });
}

async function handleOwnerActivity(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  const activity = await store.listOwnerActivity(200);
  return json({
    ok: true,
    activity,
    errors: activity.filter((row) => row.kind === "error").length,
  });
}

async function handleOwnerUsage(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({ ok: true, usage: await store.listOwnerUsage(200) });
}

async function handleOwnerAiEngine(request, store, context, options) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({
    ok: true,
    ai: typeof options.getBusinessAiStatus === "function" ? options.getBusinessAiStatus() : null,
    agents:
      typeof options.getAgentCatalog === "function" ? options.getAgentCatalog() : [],
    secretsExposed: false,
    message:
      "The provider key, model allowlist and disabled agents are Worker environment settings. They are read-only here.",
  });
}

async function handleOwnerOverview(request, store, context, options) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({
    ok: true,
    ...(await store.getOwnerOverview()),
    ai: typeof options.getBusinessAiStatus === "function" ? options.getBusinessAiStatus() : null,
  });
}

async function handleOwnerBusinessStatus(request, store, context, businessId) {
  if (request.method !== "PATCH") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  const business = await store.getOwnerBusiness(businessId);
  if (!business) throw new TenantError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  const body = await readJson(request);
  const status = body.status === "active" || body.status === "inactive" ? body.status : "";
  if (!status) throw new TenantError("INVALID_STATUS", "Choose active or inactive.", 400);
  const now = nowIso();
  await store.setBusinessStatus(businessId, status, now);
  await store.audit({
    actorUserId: context.user.id,
    businessId,
    action: "platform.business_status_changed",
    targetType: "business",
    targetId: businessId,
    metadata: { from: business.status, to: status },
    now,
  });
  return json({ ok: true, business: { id: businessId, name: business.name, status } });
}

async function handleOwnerAudit(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  return json({
    ok: true,
    audit: (await store.getOwnerOverview()).audit,
  });
}

export async function handleTenantRequest(request, env, options = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (
    !path.startsWith("/api/auth/") &&
    !path.startsWith("/api/business/") &&
    !path.startsWith("/api/owner/") &&
    !path.startsWith("/api/public/")
  ) {
    return null;
  }

  if (!env.DB) {
    return json(
      {
        ok: false,
        error: {
          code: "DATABASE_NOT_CONFIGURED",
          message: "The Avenoris account database is not configured.",
        },
      },
      503,
    );
  }

  const store = new TenantStore(env.DB);
  const methods = new Map([
    ["/api/auth/register", ["POST"]],
    ["/api/auth/login", ["POST"]],
    ["/api/auth/logout", ["POST"]],
    ["/api/auth/me", ["GET"]],
    ["/api/auth/switch-business", ["POST"]],
    ["/api/auth/claim-platform-access", ["POST"]],
    ["/api/public/agency-requests", ["POST"]],
    ["/api/public/platform-access", ["GET"]],
    ["/api/owner/agency-requests", ["GET"]],
    ["/api/owner/accounts", ["GET"]],
    ["/api/owner/agents", ["GET"]],
    ["/api/owner/tasks", ["GET"]],
    ["/api/owner/workflows", ["GET"]],
    ["/api/owner/activity", ["GET"]],
    ["/api/owner/ai-usage", ["GET"]],
    ["/api/owner/ai-engine", ["GET"]],
    ["/api/business/onboard", ["POST"]],
    ["/api/business/ai/execute", ["POST"]],
    ["/api/business/ai/status", ["GET"]],
    ["/api/business/overview", ["GET"]],
    ["/api/business/team", ["GET", "POST"]],
    ["/api/business/settings", ["PATCH"]],
    ["/api/business/agents", ["GET"]],
    ["/api/business/bot-city", ["GET"]],
    ["/api/business/tasks", ["GET"]],
    ["/api/business/activity", ["GET"]],
    ["/api/business/ai-usage", ["GET"]],
    ["/api/owner/overview", ["GET"]],
    ["/api/owner/audit", ["GET"]],
  ]);
  const allowed = path.startsWith("/api/owner/businesses/")
    ? ["PATCH"]
    : path.startsWith("/api/owner/agency-requests/")
      ? ["PATCH"]
      : path.startsWith("/api/owner/accounts/")
        ? ["PATCH"]
        : /^\/api\/business\/tasks\/[A-Za-z0-9-]{1,64}\/decision$/.test(path)
          ? ["POST"]
          : methods.get(path);
  if (allowed && !allowed.includes(request.method)) {
    return json(
      { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use a supported method." } },
      405,
      { allow: allowed.join(", ") },
    );
  }

  try {
    requireSameOrigin(request, env);

    // Public routes never touch a session or tenant record. The request form
    // and the bootstrap-status probe are the only anonymous API surfaces.
    if (path === "/api/public/agency-requests") {
      return await handlePublicAgencyRequest(request, store);
    }
    if (path === "/api/public/platform-access") {
      return await handlePublicPlatformAccess(request, store, env);
    }

    if (path === "/api/auth/register") return await handleRegister(request, env, store);
    if (path === "/api/auth/login") return await handleLogin(request, store);
    if (path === "/api/auth/logout") return await handleLogout(request, store);
    if (path === "/api/auth/me") return await handleMe(request, store);
    if (path === "/api/auth/switch-business") return await handleSwitch(request, store);

    const context = await requireSession(request, store);

    if (path === "/api/auth/claim-platform-access") {
      return await handleClaimPlatformAccess(request, store, env, context);
    }
    if (path === "/api/business/onboard") {
      return await handleOnboard(request, store, context);
    }
    if (path === "/api/business/ai/status") {
      return await handleBusinessAiStatus(request, store, context, options);
    }
    if (path === "/api/business/ai/execute") {
      return await handleBusinessAi(request, store, context, options);
    }
    if (path === "/api/business/overview") {
      return await handleBusinessOverview(request, store, context);
    }
    if (path === "/api/business/team") return await handleBusinessTeam(request, store, context);
    if (path === "/api/business/settings") {
      return await handleBusinessSettings(request, store, context);
    }
    if (path === "/api/business/agents") return await handleBusinessAgents(request, store, context);
    if (path === "/api/business/bot-city") {
      return await handleBusinessBotCity(request, store, context, options);
    }
    if (path === "/api/business/tasks") return await handleBusinessTasks(request, store, context);
    const taskDecisionMatch = /^\/api\/business\/tasks\/([A-Za-z0-9-]{1,64})\/decision$/.exec(path);
    if (taskDecisionMatch && request.method === "POST") {
      return await handleBusinessTaskDecision(request, store, context, taskDecisionMatch[1]);
    }
    if (path === "/api/business/activity") {
      return await handleBusinessActivity(request, store, context);
    }
    if (path === "/api/business/ai-usage") {
      return await handleBusinessUsage(request, store, context);
    }
    if (path === "/api/owner/overview") {
      return await handleOwnerOverview(request, store, context, options);
    }
    if (path === "/api/owner/audit") return await handleOwnerAudit(request, store, context);
    if (path === "/api/owner/agency-requests") {
      return await handleOwnerAgencyRequests(request, store, context);
    }
    const ownerRequestMatch = /^\/api\/owner\/agency-requests\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (ownerRequestMatch) {
      return await handleOwnerAgencyRequestUpdate(request, store, context, ownerRequestMatch[1]);
    }
    if (path === "/api/owner/accounts") {
      return await handleOwnerAccounts(request, store, context);
    }
    const ownerAccountMatch = /^\/api\/owner\/accounts\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (ownerAccountMatch) {
      return await handleOwnerAccountUpdate(request, store, context, ownerAccountMatch[1]);
    }
    if (path === "/api/owner/agents") return await handleOwnerAgents(request, store, context);
    if (path === "/api/owner/tasks") return await handleOwnerTasks(request, store, context);
    if (path === "/api/owner/workflows") {
      return await handleOwnerWorkflows(request, store, context);
    }
    if (path === "/api/owner/activity") {
      return await handleOwnerActivity(request, store, context);
    }
    if (path === "/api/owner/ai-usage") return await handleOwnerUsage(request, store, context);
    if (path === "/api/owner/ai-engine") {
      return await handleOwnerAiEngine(request, store, context, options);
    }
    const ownerBusinessMatch = /^\/api\/owner\/businesses\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (ownerBusinessMatch) {
      return await handleOwnerBusinessStatus(request, store, context, ownerBusinessMatch[1]);
    }

    if (path.startsWith("/api/owner/")) {
      assertPlatformOwner(context.user);
      return json(
        { ok: false, error: { code: "NOT_FOUND", message: "Unknown owner endpoint." } },
        404,
      );
    }
    return json(
      { ok: false, error: { code: "NOT_FOUND", message: "Unknown tenant endpoint." } },
      404,
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export { INDUSTRIES };
