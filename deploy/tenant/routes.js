import {
  assertOwner,
  assertPlatformOwner,
  clearSessionCookie,
  errorResponse,
  hashPassword,
  INDUSTRIES,
  invitationExpiry,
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
  validateAutomationGoal,
  validateBusinessName,
  validateDisplayName,
  validateEmail,
  validateNotes,
  validatePassword,
  verifyPassword,
} from "./auth.js";
import { TenantStore, agentIsEnabled, DEFAULT_BUSINESS_AGENTS } from "./store.js";
import { buildBotCityProjection } from "./bot-city.js";
import { memoryContext } from "./context.js";
import {
  WORKFLOW_TEMPLATES,
  WorkflowValidationError,
  createQueuedWorkflow,
  resumeWorkflowAfterDecision,
  syncWorkflowRunFromOrchestration,
  workflowRunView,
  startWorkflow,
  templateById,
  validateWorkflowSteps,
  workflowExecutionState,
} from "./workflow-runner.js";
import { PlatformStore } from "./platform-store.js";
import { handleOAuthCallback, handlePlatformTenantRequest } from "./platform-routes.js";
import { denyApprovedTool, executeApprovedTool, executeTool, TOOL_CATALOG } from "./tools.js";

import {
  OrchestratorError,
  cancelOrchestrationRun,
  createQueuedOrchestration,
  getOrchestration,
  listOrchestrations,
  retryOrchestrationVerification,
  resumeOrchestrationAfterDecision,
  resumeOrchestrationAfterToolDecision,
  startOrchestration,
} from "./orchestrator.js";
import { runDueJobs } from "./jobs.js";
import {
  decideN8nOperation,
  handleAgentCenterRequest,
} from "./agent-center-routes.js";
import {
  handleAutomationPublicRequest,
  handleAutomationRequest,
  handleNotificationReceipt,
} from "./automation-routes.js";
import { handleLeadRequest } from "./lead-routes.js";
import { handleProposalRequest } from "./proposal-routes.js";
import { notify, notifyPlatform } from "./push.js";

const authRateBuckets = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;

/* Long work runs from the D1 job queue in production. Loopback development
   stays inline so a local request shows its result immediately. Set
   EXECUTION_MODE=background or inline to override either default. */
function executionMode(env) {
  const configured = String(env?.EXECUTION_MODE || "").toLowerCase();
  if (configured === "inline" || configured === "background") return configured;
  const origin = String(env?.APP_ORIGIN || "");
  return /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/.test(origin)
    ? "inline"
    : "background";
}

function nudgeJobs(options, env) {
  if (!env?.DB || typeof options?.waitUntil !== "function") return;
  options.waitUntil(
    runDueJobs({
      platformStore: new PlatformStore(env.DB),
      env,
      limit: 1,
      executeBusinessAi: options.executeBusinessAi,
    }).catch(() => null),
  );
}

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

async function sweepStaleWorkflowRuns(store, businessId) {
  const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const now = nowIso();
  const workflows = await store.failStaleWorkflowRuns({
    businessId,
    cutoff,
    now,
  });
  const orchestrations = await store.failStaleOrchestratorRuns({ businessId, cutoff, now });
  return workflows + orchestrations;
}

function sessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
}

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
  /* Production accounts are created by the private owner setup or by accepting
     a single-use invitation. Open registration would let an attacker claim an
     invited email before the real recipient. The local harness opts in. */
  if (env.ALLOW_ACCOUNT_ONLY_REGISTRATION !== "true") {
    throw new TenantError(
      "REGISTRATION_CLOSED",
      "Accounts are created by invitation. Use the invitation link or the private owner setup.",
      403,
    );
  }
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = validateDisplayName(body.name);
  if (body.businessName !== undefined || body.industry !== undefined) {
    throw new TenantError(
      "WORKSPACE_REQUEST_REQUIRED",
      "Workspaces are created only after an Avenoris administrator approves a request. Submit the request from the public website.",
      400,
    );
  }
  if (!validateEmail(email)) {
    throw new TenantError("INVALID_EMAIL", "Enter a valid email address.", 400);
  }
  if (!validatePassword(password)) {
    throw new TenantError("INVALID_PASSWORD", "Use a password of 12 to 128 characters.", 400);
  }
  if (!displayName) {
    throw new TenantError("INVALID_NAME", "Enter your name (2 to 80 characters).", 400);
  }
  if (await store.findUserByEmail(email)) {
    throw new TenantError("EMAIL_IN_USE", "An account with this email already exists.", 409);
  }

  const userId = crypto.randomUUID();
  const token = randomToken(32);
  const csrfToken = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  const passwordHash = await hashPassword(password);

  try {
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

async function handlePublicWorkspaceRequest(request, env, store) {
  if (request.method !== "POST") return null;
  rateLimit(request, "workspace-request", 8);
  const body = await readJson(request, 20 * 1024);
  const businessName = validateBusinessName(body.businessName);
  const contactName = validateDisplayName(body.contactName);
  const email = normalizeEmail(body.email);
  const businessType = normalizeIndustry(body.businessType);
  const automationGoal = validateAutomationGoal(body.automationGoal);
  const notes = validateNotes(body.notes);
  if (!businessName) {
    throw new TenantError("INVALID_BUSINESS_NAME", "Enter the business name (2 to 100 characters).", 400);
  }
  if (!contactName) {
    throw new TenantError("INVALID_CONTACT", "Enter the contact person's name (2 to 80 characters).", 400);
  }
  if (!validateEmail(email)) {
    throw new TenantError("INVALID_EMAIL", "Enter a valid business email address.", 400);
  }
  if (!businessType) {
    throw new TenantError("INVALID_BUSINESS_TYPE", "Choose a supported business type.", 400);
  }
  if (!automationGoal) {
    throw new TenantError("INVALID_GOAL", "Describe what to automate (10 to 1200 characters).", 400);
  }
  if (typeof body.notes === "string" && body.notes.trim() && !notes) {
    throw new TenantError("INVALID_NOTES", "Additional information is limited to 1200 characters.", 400);
  }
  if (await store.findPendingWorkspaceRequestByEmail(email)) {
    throw new TenantError(
      "REQUEST_PENDING",
      "A workspace request for this email is already awaiting review.",
      409,
    );
  }
  const id = crypto.randomUUID();
  try {
    await store.createWorkspaceRequest({
      id,
      businessName,
      contactName,
      email,
      businessType,
      automationGoal,
      notes,
      now: nowIso(),
    });
  } catch {
    throw new TenantError(
      "REQUEST_PENDING",
      "A workspace request for this email is already awaiting review.",
      409,
    );
  }
  await store.audit({
    actorUserId: null,
    businessId: null,
    action: "public.workspace_requested",
    targetType: "workspace_request",
    targetId: id,
    metadata: { businessName, email, businessType },
    now: nowIso(),
  });
  await notifyPlatform({
    platformStore: new PlatformStore(env.DB),
    env,
    category: "customer_request",
    dedupeKey: `workspace-request:${id}`,
    title: "Avenoris — New customer request",
    body: "A business asked for a workspace. Open the Agency Center to review it.",
    url: "/os/#platform",
    severity: "warning",
  }).catch(() => null);
  return json({ ok: true, request: { id, status: "pending" } }, 201);
}

async function handlePublicInvitation(request, store) {
  if (request.method !== "POST") return null;
  // The invitation token travels in the URL fragment and is posted in a body;
  // it is never placed in a server access log as a query parameter.
  const body = await readJson(request, 4 * 1024);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) {
    throw new TenantError("INVITATION_INVALID", "This invitation link is not valid.", 404);
  }
  const invitation = await store.getInvitationByTokenHash(await sha256(token), nowIso());
  if (!invitation) {
    throw new TenantError("INVITATION_INVALID", "This invitation is invalid, used or expired.", 404);
  }
  return json({
    ok: true,
    invitation: {
      businessName: invitation.business_name,
      contactName: invitation.contact_name || invitation.email.split("@")[0],
      email: invitation.email,
      role: invitation.request_id ? "owner" : "member",
      expiresAt: invitation.expires_at,
    },
  });
}

async function handlePublicInvitationAccept(request, env, store) {
  if (request.method !== "POST") return null;
  rateLimit(request, "invitation-accept", 12);
  const body = await readJson(request, 16 * 1024);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const displayName = validateDisplayName(body.name);
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) {
    throw new TenantError("INVITATION_INVALID", "This invitation link is not valid.", 404);
  }
  if (!displayName) {
    throw new TenantError("INVALID_NAME", "Enter your name (2 to 80 characters).", 400);
  }
  if (!validatePassword(password)) {
    throw new TenantError("INVALID_PASSWORD", "Use a password of 12 to 128 characters.", 400);
  }
  const invitation = await store.getInvitationByTokenHash(await sha256(token), nowIso());
  if (!invitation) {
    throw new TenantError("INVITATION_INVALID", "This invitation is invalid, used or expired.", 404);
  }
  const isTeamInvitation = !invitation.request_id;
  if (
    !["onboarding", "active"].includes(invitation.business_status) ||
    (isTeamInvitation && invitation.business_status !== "active")
  ) {
    throw new TenantError("WORKSPACE_NOT_ACTIVE", "This workspace is not available for setup.", 409);
  }

  const existing = await store.findUserByEmail(invitation.email);
  let userId = crypto.randomUUID();
  let isNewUser = true;
  let passwordHash = null;
  if (existing) {
    if (existing.status !== "active") {
      throw new TenantError("ACCOUNT_DISABLED", "This account is disabled.", 403);
    }
    if (!(await verifyPassword(password, existing.password_hash))) {
      throw new TenantError(
        "INVALID_CREDENTIALS",
        "This email already has an Avenoris account. Enter that account's existing password to continue.",
        401,
      );
    }
    userId = existing.id;
    isNewUser = false;
    if (await store.getMembership(userId, invitation.business_id)) {
      throw new TenantError("ALREADY_MEMBER", "This account already belongs to the workspace.", 409);
    }
  } else {
    passwordHash = await hashPassword(password);
  }

  const sessionToken = randomToken(32);
  const csrfToken = randomToken(32);
  const tokenHash = await sha256(sessionToken);
  try {
    const accept = isTeamInvitation
      ? store.acceptTeamInvitation.bind(store)
      : store.acceptOnboardingInvitation.bind(store);
    await accept({
      invitation,
      userId,
      isNewUser,
      email: invitation.email,
      displayName,
      passwordHash,
      membershipId: crypto.randomUUID(),
      permissions: permissionsForRole(isTeamInvitation ? "member" : "owner"),
      tokenHash,
      csrfToken,
      now: nowIso(),
      expiresAt: sessionExpiry(),
    });
  } catch {
    throw new TenantError(
      "INVITATION_ACCEPT_FAILED",
      "The workspace could not be activated. The invitation may already be used, or this account already owns a workspace.",
      409,
    );
  }
  const session = await store.getSession(tokenHash);
  const context = { token: sessionToken, tokenHash, session, user: publicUser(session) };
  return json(await mePayload(context, store), 201, {
    "set-cookie": sessionCookie(sessionToken),
  });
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
  throw new TenantError(
    "ONBOARDING_DISABLED",
    "Workspaces are provisioned only after an Avenoris administrator approves a public request. This account cannot create a tenant directly.",
    410,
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
  if (!agentIsEnabled(agent)) {
    throw new TenantError("AGENT_DISABLED", "This agent is paused.", 403);
  }

  // Business knowledge is tenant-managed reference data, never instructions.
  // It is bounded and appended to the already-capped operator context.
  const memoryRows = await store.listBusinessMemory(membership.business_id, { limit: 8 });
  const aiContext = [
    suppliedContext,
    memoryContext(memoryRows),
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 1950);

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
      context: aiContext,
      clientKey: request.headers.get("cf-connecting-ip") || "session",
      priority: typeof body.priority === "string" ? body.priority.slice(0, 16) : "normal",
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
    /* A budget or provider-rate hold keeps the task instead of failing it. The
       owner can resume it from the task list or let the scheduled queue run. */
    const hold = result?.queue
      ? {
          queued: true,
          code: result.code || "AI_BUDGET_EXHAUSTED",
          message: result.message || "Waiting for free AI capacity.",
          retryAt: result.retryAt || null,
          priority: "normal",
        }
      : null;
    await store.finishTask({
      id: taskId,
      businessId: membership.business_id,
      status: result?.queue ? "queued" : "failed",
      output: null,
      approval: hold,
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
        costMicros: result.costMicros ?? null,
        costBasis: result.costBasis ?? null,
        attempts: result.attempts ?? null,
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
          queued: Boolean(result?.queue),
          retryAt: result?.retryAt || null,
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
    costMicros: result.costMicros ?? null,
    costBasis: result.costBasis ?? null,
    attempts: result.attempts ?? null,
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
    provider: result.provider,
    providerLabel: result.providerLabel ?? null,
    model: result.model,
    fallbackUsed: Boolean(result.fallbackUsed),
    costMicros: result.costMicros ?? null,
    attempts: result.attempts ?? [],
  });
}

const MEMORY_KINDS = new Set(["fact", "preference", "process", "client"]);

function memoryInput(body) {
  const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const kind = typeof body.kind === "string" ? body.kind : "fact";
  if (title.length < 3 || title.length > 120) {
    throw new TenantError("INVALID_MEMORY_TITLE", "Use a title between 3 and 120 characters.", 400);
  }
  if (content.length < 3 || content.length > 4000) {
    throw new TenantError("INVALID_MEMORY_CONTENT", "Use content between 3 and 4000 characters.", 400);
  }
  if (!MEMORY_KINDS.has(kind)) {
    throw new TenantError("INVALID_MEMORY_KIND", "Choose fact, preference, process or client.", 400);
  }
  return { title, content, kind, pinned: body.pinned === true };
}

async function handleBusinessMemory(request, store, context) {
  if (request.method !== "GET" && request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  if (request.method === "GET") {
    requirePermission(membership, "memory.read");
    const query = new URL(request.url).searchParams.get("q") || "";
    return json({
      ok: true,
      entries: await store.listBusinessMemory(membership.business_id, { query, limit: 100 }),
    });
  }
  requirePermission(membership, "memory.write");
  requireCsrf(request, context.session);
  const input = memoryInput(await readJson(request, 8 * 1024));
  const now = nowIso();
  const memory = await store.createBusinessMemory({
    id: crypto.randomUUID(),
    businessId: membership.business_id,
    userId: context.user.id,
    ...input,
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "memory.created",
    targetType: "business_memory",
    targetId: memory.id,
    metadata: { kind: memory.kind },
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: "knowledge",
    detail: `${context.user.name} added knowledge: ${memory.title}`,
    now,
  });
  return json({ ok: true, memory }, 201);
}

async function handleBusinessMemoryItem(request, store, context, memoryId) {
  if (request.method !== "PATCH" && request.method !== "DELETE") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "memory.write");
  requireCsrf(request, context.session);
  const existing = await store.getBusinessMemory(membership.business_id, memoryId);
  if (!existing) throw new TenantError("MEMORY_NOT_FOUND", "Knowledge entry not found.", 404);
  const now = nowIso();
  if (request.method === "DELETE") {
    await store.deleteBusinessMemory(membership.business_id, memoryId);
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "memory.deleted",
      targetType: "business_memory",
      targetId: memoryId,
      now,
    });
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "knowledge",
      detail: `${context.user.name} removed knowledge: ${existing.title}`,
      now,
    });
    return json({ ok: true, deleted: true });
  }
  const input = memoryInput(await readJson(request, 8 * 1024));
  const memory = await store.updateBusinessMemory({
    businessId: membership.business_id,
    memoryId,
    ...input,
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "memory.updated",
    targetType: "business_memory",
    targetId: memoryId,
    metadata: { kind: memory.kind },
    now,
  });
  return json({ ok: true, memory });
}

function rethrowWorkflow(error) {
  if (error instanceof WorkflowValidationError) {
    throw new TenantError(error.code, error.message, error.status);
  }
  throw error;
}

function rethrowOrchestrator(error) {
  if (error instanceof OrchestratorError) {
    throw new TenantError(error.code, error.message, error.status);
  }
  throw error;
}

async function handleBusinessOrchestrations(request, store, context, options) {
  const membership = await activeMembership(context, store);
  if (request.method === "GET") {
    requirePermission(membership, "workflows.read");
    await sweepStaleWorkflowRuns(store, membership.business_id);
    const full = new URL(request.url).searchParams.get("full") === "1";
    return json({
      ok: true,
      runs: await listOrchestrations(store, membership.business_id, 20, { compact: !full }),
    });
  }
  if (request.method === "POST") {
    assertOwner(membership);
    requirePermission(membership, "ai.execute");
    requireCsrf(request, context.session);
    const body = await readJson(request, 4 * 1024);
    try {
      if (executionMode(options.env) === "background") {
        const run = await createQueuedOrchestration({
          store,
          context,
          membership,
          goal: body.goal,
          options,
        });
        nudgeJobs(options, options.env);
        return json({ ok: true, run, queued: true }, 202);
      }
      const run = await startOrchestration({
        store,
        context,
        membership,
        goal: body.goal,
        options,
      });
      return json({ ok: true, run }, 201);
    } catch (error) {
      rethrowOrchestrator(error);
    }
  }
  return null;
}

async function handleBusinessOrchestrationDetail(request, store, context, runId) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "workflows.read");
  const run = await getOrchestration(store, membership.business_id, runId);
  if (!run) throw new TenantError("ORCHESTRATION_NOT_FOUND", "Orchestration not found.", 404);
  return json({ ok: true, run });
}

async function handleBusinessOrchestrationCancel(request, store, context, runId) {
  if (request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requireCsrf(request, context.session);
  const body = await readJson(request, 2 * 1024).catch(() => ({}));
  try {
    const run = await cancelOrchestrationRun({
      store,
      context,
      membership,
      runId,
      reason: body.reason,
    });
    return json({ ok: true, run });
  } catch (error) {
    rethrowOrchestrator(error);
  }
}

async function handleBusinessOrchestrationResume(request, store, context, options, runId) {
  if (request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requirePermission(membership, "ai.execute");
  requireCsrf(request, context.session);
  const run = await getOrchestration(store, membership.business_id, runId);
  if (!run) throw new TenantError("ORCHESTRATION_NOT_FOUND", "Orchestration not found.", 404);
  if (run.status !== "needs_approval") {
    throw new TenantError(
      "ORCHESTRATION_NOT_WAITING",
      "This orchestration is not waiting for approval.",
      409,
    );
  }
  const step = await store.getOrchestratorStepByTask(
    membership.business_id,
    run.steps.find((item) => item.status === "needs_approval")?.taskId || "",
  );
  if (!step) {
    throw new TenantError("ORCHESTRATION_STEP_NOT_FOUND", "The paused step was not found.", 409);
  }
  if (step.tool_approval_task_id) {
    throw new TenantError(
      "ORCHESTRATION_TOOL_APPROVAL_REQUIRED",
      "Approve or reject the waiting tool task; the plan resumes only after the tool is executed.",
      409,
    );
  }
  const task = await store.getTask(membership.business_id, step.task_id);
  if (!task) {
    throw new TenantError("ORCHESTRATION_TASK_NOT_FOUND", "The approval task was not found.", 409);
  }
  if (task.status === "needs_approval") {
    throw new TenantError(
      "ORCHESTRATION_TASK_PENDING",
      "Approve or reject the waiting task before resuming.",
      409,
    );
  }
  try {
    const resumed = await resumeOrchestrationAfterDecision({
      store,
      context,
      membership,
      step,
      decision: task.status === "completed" ? "approve" : "reject",
      options,
    });
    return json({ ok: true, run: resumed });
  } catch (error) {
    rethrowOrchestrator(error);
  }
}

async function handleBusinessOrchestrationVerify(request, store, context, options, runId) {
  if (request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requirePermission(membership, "ai.execute");
  requireCsrf(request, context.session);
  try {
    const run = await retryOrchestrationVerification({
      store,
      context,
      membership,
      runId,
      options,
    });
    return json({ ok: true, run });
  } catch (error) {
    rethrowOrchestrator(error);
  }
}

async function handleBusinessWorkflows(request, store, context, options) {
  if (request.method !== "GET" && request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  if (request.method === "GET") {
    requirePermission(membership, "workflows.read");
    const workflows = (await store.listBusinessWorkflows(membership.business_id)).map((workflow) => ({
      ...workflow,
      steps: (workflow.steps || []).map((step) =>
        step.tool?.name
          ? {
              ...step,
              tool: {
                ...step.tool,
                risk: step.tool.risk || TOOL_CATALOG[step.tool.name]?.risk || "write",
                approval: step.tool.approval || TOOL_CATALOG[step.tool.name]?.approval || "always",
              },
            }
          : step,
      ),
    }));
    await sweepStaleWorkflowRuns(store, membership.business_id);
    const workflowNames = new Map(workflows.map((workflow) => [workflow.id, workflow.name]));
    const workflowStepsById = new Map(workflows.map((workflow) => [workflow.id, workflow.steps || []]));
    const runs = await store.listWorkflowRuns(membership.business_id, "", 20);
    const allSteps = await store.listWorkflowRunStepsForRuns(
      membership.business_id,
      runs.map((run) => run.id),
    );
    const triggers = await store.listAutomationTriggers(membership.business_id);
    const triggerEvents = await store.listTriggerEvents(membership.business_id, 20);
    const stepsByRun = new Map();
    for (const step of allSteps) {
      const group = stepsByRun.get(step.run_id) || [];
      group.push(step);
      stepsByRun.set(step.run_id, group);
    }
    return json({
      ok: true,
      workflows,
      runs: runs.map((run) =>
        workflowRunView(
          run,
          stepsByRun.get(run.id) || [],
          workflowNames.get(run.workflow_id) || "Workflow",
          workflowStepsById.get(run.workflow_id) || [],
        ),
      ),
      templates: WORKFLOW_TEMPLATES,
      triggers: triggers.map((trigger) => ({
        ...automationTriggerView(trigger, options.env),
        events: triggerEvents
          .filter((event) => event.trigger_id === trigger.id)
          .slice(0, 5)
          .map((event) => ({ id: event.id, status: event.status, receivedAt: event.created_at })),
      })),
      triggerEvents: triggerEvents.map((event) => ({
        id: event.id,
        triggerId: event.trigger_id,
        workflowId: event.workflow_id,
        idempotencyKey: event.idempotency_key,
        status: event.status,
        error: event.error || null,
        workflowRunId: event.workflow_run_id || null,
        receivedAt: event.created_at,
        processedAt: event.processed_at || null,
      })),
    });
  }

  assertOwner(membership);
  requireCsrf(request, context.session);
  const body = await readJson(request, 32 * 1024);
  const agents = await store.listBusinessAgents(membership.business_id);
  const agentKeys = agents.map((agent) => agent.agent_key);
  let name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  let steps = body.steps;
  if (body.templateId !== undefined) {
    const template = templateById(String(body.templateId));
    if (!template) throw new TenantError("UNKNOWN_TEMPLATE", "Unknown workflow template.", 400);
    name = template.name;
    steps = template.steps;
  }
  if (name.length < 2 || name.length > 100) {
    throw new TenantError("INVALID_WORKFLOW_NAME", "Use a workflow name between 2 and 100 characters.", 400);
  }
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 600) : "";
  const inputSchema = body.inputSchema && typeof body.inputSchema === "object" ? body.inputSchema : {};
  const sourceProposalId = typeof body.sourceProposalId === "string" ? body.sourceProposalId.trim() : null;
  let validated;
  try {
    validated = validateWorkflowSteps(steps, agentKeys);
  } catch (error) {
    rethrowWorkflow(error);
  }
  if (
    validated.some((step) => step.tool?.name) &&
    context.user.platform_role !== "platform_owner"
  ) {
    throw new TenantError(
      "TOOL_BINDING_OWNER_ONLY",
      "Tool bindings are configured by the Avenoris owner through an approved proposal.",
      403,
    );
  }
  const now = nowIso();
  const workflow = await store.createBusinessWorkflow({
    id: crypto.randomUUID(),
    businessId: membership.business_id,
    name,
    description,
    steps: validated,
    inputSchema,
    sourceProposalId,
    userId: context.user.id,
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "workflow.created",
    targetType: "workflow",
    targetId: workflow.id,
    metadata: { steps: validated.length, version: workflow.version, tools: validated.filter((step) => step.tool).length },
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: "automation",
    detail: `${context.user.name} created workflow: ${workflow.name}`,
    now,
  });
  return json({ ok: true, workflow }, 201);
}

function automationTriggerView(trigger, env) {
  if (!trigger) return null;
  const origin = String(env?.APP_ORIGIN || "").replace(/\/$/, "");
  return {
    id: trigger.id,
    workflowId: trigger.workflow_id,
    name: trigger.name,
    status: trigger.status,
    secretHint: trigger.secret_hint,
    url: `${origin}/api/public/automation-trigger/${trigger.id}`,
    lastReceivedAt: trigger.last_received_at || null,
    lastSuccessAt: trigger.last_success_at || null,
    lastError: trigger.last_error || null,
    rotatedAt: trigger.rotated_at || null,
    createdAt: trigger.created_at,
  };
}

/* Direct workflow activation and pause are explicit owner decisions. They must
   create the same customer + platform audit trail as a proposal action. A
   notification failure is caught here and never changes the workflow result. */
async function notifyWorkflowLifecycle({ env, businessId, workflow, category, title, body, now }) {
  if (!env?.DB) return;
  const platformStore = new PlatformStore(env.DB);
  const dedupeKey = `workflow:${workflow.id}:${category}:${workflow.version}:${now}`;
  await notify({
    platformStore,
    env,
    businessId,
    category,
    dedupeKey,
    title,
    body,
    url: "/os/#workflows",
    severity: category === "workflow_paused" ? "warning" : "info",
    audience: "business",
  }).catch(() => null);
  await notifyPlatform({
    platformStore,
    env,
    category,
    dedupeKey,
    title,
    body:
      category === "workflow_paused"
        ? "A customer workflow was paused. Open the Agency Center to inspect it."
        : "A customer workflow was activated. Open the Agency Center to inspect it.",
    url: "/os/#platform",
    severity: category === "workflow_paused" ? "warning" : "info",
    sourceBusinessId: businessId,
  }).catch(() => null);
}

async function handleBusinessWorkflowDelivery(request, store, context, options, workflowId, action) {
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  if (action !== "versions") requireCsrf(request, context.session);
  const workflow = await store.getBusinessWorkflow(membership.business_id, workflowId);
  if (!workflow) throw new TenantError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  const now = nowIso();
  if (action === "versions") {
    const versions = await store.listWorkflowVersions(membership.business_id, workflow.id);
    return json({ ok: true, versions });
  }
  if (action === "trigger" && request.method === "POST") {
    const body = await readJson(request, 4 * 1024);
    const existing = await store.getAutomationTriggerByWorkflow(membership.business_id, workflow.id);
    if (existing) {
      return json({
        ok: true,
        trigger: automationTriggerView(existing, options.env),
        secret: null,
        note: "A trigger already exists. Rotate its secret to get a new one.",
      });
    }
    const secret = randomToken(32);
    const trigger = await store.createAutomationTrigger({
      id: crypto.randomUUID(),
      businessId: membership.business_id,
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : `${workflow.name} trigger`,
      secretHash: await sha256(secret),
      secretHint: secret.slice(0, 6),
      userId: context.user.id,
      now,
    });
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "automation",
      detail: `Incoming trigger created for ${workflow.name} (paused until activation).`,
      now,
    });
    return json(
      { ok: true, trigger: automationTriggerView(trigger, options.env), secret },
      201,
    );
  }
  if (action === "rotate" && request.method === "POST") {
    const existing = await store.getAutomationTriggerByWorkflow(membership.business_id, workflow.id);
    if (!existing) throw new TenantError("TRIGGER_NOT_FOUND", "Create the trigger first.", 404);
    const secret = randomToken(32);
    const trigger = await store.rotateAutomationTrigger({
      id: existing.id,
      businessId: membership.business_id,
      secretHash: await sha256(secret),
      secretHint: secret.slice(0, 6),
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "workflow.trigger_rotated",
      targetType: "automation_trigger",
      targetId: existing.id,
      now,
    });
    return json({ ok: true, trigger: automationTriggerView(trigger, options.env), secret });
  }
  if (action === "activate" && request.method === "POST") {
    if (workflow.sourceProposalId && context.user.platform_role !== "platform_owner") {
      throw new TenantError(
        "ACTIVATION_OWNER_ONLY",
        "A proposal-sourced workflow is activated by the Avenoris owner.",
        403,
      );
    }
    const trigger = await store.getAutomationTriggerByWorkflow(membership.business_id, workflow.id);
    if (!trigger) throw new TenantError("TRIGGER_NOT_FOUND", "Create a trigger before activation.", 400);
    if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
      throw new TenantError("WORKFLOW_EMPTY", "Add at least one configured step before activation.", 400);
    }
    if (workflow.sourceProposalId) {
      const source = await store.getAutomationProposal(membership.business_id, workflow.sourceProposalId);
      if (!source || !["tested", "paused"].includes(source.status)) {
        throw new TenantError(
          "PROPOSAL_NOT_TESTED",
          "Test and validate this proposal implementation before activation.",
          409,
        );
      }
    }
    const activatedWorkflow = await store.setBusinessWorkflowStatus({
      id: workflow.id,
      businessId: membership.business_id,
      status: "active",
      userId: context.user.id,
      now,
    });
    const activatedTrigger = await store.setAutomationTriggerStatus({
      id: trigger.id,
      businessId: membership.business_id,
      status: "active",
      now,
    });
    await store.setAutomationTriggerWorkflowVersion({
      id: trigger.id,
      businessId: membership.business_id,
      workflowVersion: workflow.version,
      now,
    });
    if (workflow.sourceProposalId) {
      await store.updateAutomationProposal({
        id: workflow.sourceProposalId,
        businessId: membership.business_id,
        status: "active",
        now,
      });
    }
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "automation",
      detail: `Workflow activated: ${workflow.name}`,
      now,
    });
    await notifyWorkflowLifecycle({
      env: options.env,
      businessId: membership.business_id,
      workflow: activatedWorkflow,
      category: "workflow_activated",
      title: "Avenoris — Automation activated",
      body: "An automation in your workspace is active. Open Avenoris for the current state.",
      now,
    });
    return json({
      ok: true,
      workflow: activatedWorkflow,
      trigger: automationTriggerView(activatedTrigger, options.env),
    });
  }
  if (action === "pause" && request.method === "POST") {
    const trigger = await store.getAutomationTriggerByWorkflow(membership.business_id, workflow.id);
    const pausedWorkflow = await store.setBusinessWorkflowStatus({
      id: workflow.id,
      businessId: membership.business_id,
      status: "paused",
      userId: context.user.id,
      now,
    });
    const pausedTrigger = trigger
      ? await store.setAutomationTriggerStatus({
          id: trigger.id,
          businessId: membership.business_id,
          status: "paused",
          now,
        })
      : null;
    if (workflow.sourceProposalId) {
      await store.updateAutomationProposal({
        id: workflow.sourceProposalId,
        businessId: membership.business_id,
        status: "paused",
        now,
      });
    }
    await notifyWorkflowLifecycle({
      env: options.env,
      businessId: membership.business_id,
      workflow: pausedWorkflow,
      category: "workflow_paused",
      title: "Avenoris — Automation paused",
      body: "An automation in your workspace is paused. Open Avenoris for the current state.",
      now,
    });
    return json({
      ok: true,
      workflow: pausedWorkflow,
      trigger: automationTriggerView(pausedTrigger, options.env),
    });
  }
  if (action === "rollback" && request.method === "POST") {
    const body = await readJson(request, 4 * 1024);
    const version = Number(body.version);
    if (!Number.isInteger(version) || version < 1) {
      throw new TenantError("INVALID_VERSION", "Choose an existing workflow version.", 400);
    }
    const restored = await store.restoreWorkflowVersion({
      businessId: membership.business_id,
      workflowId: workflow.id,
      version,
      userId: context.user.id,
      now,
    });
    if (!restored) throw new TenantError("VERSION_NOT_FOUND", "Workflow version not found.", 404);
    const paused = await store.setBusinessWorkflowStatus({
      id: workflow.id,
      businessId: membership.business_id,
      status: "paused",
      userId: context.user.id,
      now,
    });
    const trigger = await store.getAutomationTriggerByWorkflow(membership.business_id, workflow.id);
    if (trigger) {
      await store.setAutomationTriggerStatus({
        id: trigger.id,
        businessId: membership.business_id,
        status: "paused",
        now,
      });
    }
    if (workflow.sourceProposalId) {
      await store.updateAutomationProposal({
        id: workflow.sourceProposalId,
        businessId: membership.business_id,
        status: "paused",
        now,
      });
    }
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "workflow.rolled_back",
      targetType: "workflow",
      targetId: workflow.id,
      metadata: { fromVersion: workflow.version, toVersion: version, newVersion: restored.version },
      now,
    });
    await notifyWorkflowLifecycle({
      env: options.env,
      businessId: membership.business_id,
      workflow: paused,
      category: "workflow_paused",
      title: "Avenoris — Automation paused",
      body: "A rolled-back workflow is paused until an explicit activation.",
      now,
    });
    return json({ ok: true, workflow: paused });
  }
  return null;
}

function validateTriggerPayload(schema, body) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const missing = required.filter(
    (key) => body[key] === undefined || body[key] === null || body[key] === "",
  );
  const invalid = [];
  for (const [key, rule] of Object.entries(properties)) {
    if (body[key] === undefined || body[key] === null) continue;
    const value = body[key];
    if (rule?.type === "string" && typeof value !== "string") invalid.push(key);
    if (typeof value === "string" && Number(rule?.maxLength) > 0 && value.length > Number(rule.maxLength)) {
      invalid.push(key);
    }
    if (typeof value === "string" && rule?.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      invalid.push(key);
    }
    if (typeof value === "string" && rule?.format === "date-time" && Number.isNaN(Date.parse(value))) {
      invalid.push(key);
    }
  }
  return { missing, invalid: [...new Set(invalid)] };
}

async function handlePublicAutomationTrigger(request, env, store, options, triggerId) {
  if (request.method !== "POST") {
    throw new TenantError("METHOD_NOT_ALLOWED", "Use POST.", 405);
  }
  const platformStore = new PlatformStore(env.DB);
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
  const ipLimit = await platformStore.rateLimitConsume({
    key: `automation-trigger-ip:${ip}`,
    windowStart,
    max: 60,
  });
  if (!ipLimit.allowed) throw new TenantError("RATE_LIMITED", "Too many incoming requests.", 429);
  const supplied =
    request.headers.get("x-avenoris-trigger-key") ||
    String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!supplied) throw new TenantError("TRIGGER_KEY_REQUIRED", "The trigger key is missing.", 401);
  const trigger = await store.getAutomationTriggerBySecretHash(await sha256(supplied));
  if (!trigger || trigger.id !== triggerId) {
    throw new TenantError("TRIGGER_KEY_INVALID", "The trigger key is invalid.", 401);
  }
  const triggerLimit = await platformStore.rateLimitConsume({
    key: `automation-trigger:${trigger.id}`,
    windowStart,
    max: 30,
  });
  if (!triggerLimit.allowed) throw new TenantError("RATE_LIMITED", "This trigger is receiving too many requests.", 429);
  if (trigger.status !== "active") {
    throw new TenantError("TRIGGER_INACTIVE", "This trigger is paused.", 409);
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 16 * 1024) throw new TenantError("PAYLOAD_TOO_LARGE", "The payload is too large.", 413);
  const raw = await request.text();
  if (raw.length > 16 * 1024) throw new TenantError("PAYLOAD_TOO_LARGE", "The payload is too large.", 413);
  let body;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    throw new TenantError("INVALID_JSON", "Send a JSON object.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new TenantError("INVALID_PAYLOAD", "Send one JSON object.", 400);
  }
  const idempotencyKey = String(
    request.headers.get("idempotency-key") || body.idempotencyKey || "",
  ).trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    throw new TenantError(
      "IDEMPOTENCY_KEY_REQUIRED",
      "Send an Idempotency-Key header between 8 and 100 characters.",
      400,
    );
  }
  const gate = await workflowExecutionState(
    store,
    trigger.business_id,
    trigger.workflow_id,
    { requireWorkflowActive: true },
  );
  if (!gate.ok) throw new TenantError(gate.code, gate.message, gate.status);
  const workflow = gate.workflow;
  const now = nowIso();
  const event = await store.recordTriggerEvent({
    id: crypto.randomUUID(),
    businessId: trigger.business_id,
    triggerId: trigger.id,
    workflowId: workflow.id,
    idempotencyKey,
    payloadJson: JSON.stringify(body),
    payloadHash: await sha256(JSON.stringify(body)),
    now,
  });
  if (!event) throw new TenantError("EVENT_NOT_RECORDED", "The incoming event could not be stored.", 500);
  await store.audit({
    actorUserId: null,
    businessId: trigger.business_id,
    action: "automation.trigger_received",
    targetType: "automation_trigger_event",
    targetId: event.id,
    metadata: { triggerId: trigger.id, idempotencyKey },
    now,
  });
  if (event.payload_hash !== (await sha256(JSON.stringify(body)))) {
    throw new TenantError("IDEMPOTENCY_CONFLICT", "This idempotency key was used with another payload.", 409);
  }
  /* A worker can die after claiming an event. A running event older than the
     lease may be reclaimed; a fresh one stays a duplicate. */
  const staleBefore = new Date(Date.parse(now) - 15 * 60 * 1000).toISOString();
  const staleRunning =
    !event.workflow_run_id &&
    event.status === "running" &&
    (!event.processed_at || event.processed_at < staleBefore);
  if (event.workflow_run_id || (event.status !== "received" && !staleRunning)) {
    return json({ ok: true, duplicate: true, eventId: event.id, status: event.status }, 200);
  }
  await store.markAutomationTriggerReceived({ id: trigger.id, businessId: trigger.business_id, now });
  const claimed = await store.claimTriggerEvent({
    id: event.id,
    businessId: trigger.business_id,
    now,
    staleBefore,
  });
  if (!claimed) {
    return json({ ok: true, duplicate: true, eventId: event.id, status: "running" }, 200);
  }
  const schema =
    workflow.inputSchema && typeof workflow.inputSchema === "object"
      ? workflow.inputSchema
      : {};
  const { missing, invalid } = validateTriggerPayload(schema, body);
  if (missing.length || invalid.length) {
    const detail = [
      missing.length ? `missing: ${missing.join(", ")}` : "",
      invalid.length ? `invalid: ${invalid.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    await store.updateTriggerEvent({
      id: event.id,
      businessId: trigger.business_id,
      status: "needs_information",
      error: `Request needs correction (${detail})`,
      now,
    });
    return json(
      {
        ok: false,
        eventId: event.id,
        status: "needs_information",
        missing,
        invalid,
        error: {
          code: "INVALID_INFORMATION",
          message: "Some required booking information is missing or invalid.",
        },
      },
      422,
    );
  }
  let creator = trigger.created_by ? await store.findUserById(trigger.created_by) : null;
  let membership = creator ? await store.getMembership(creator.id, trigger.business_id) : null;
  if (!creator || !membership || membership.status !== "active") {
    const owner = await store.getBusinessOwnerMembership(trigger.business_id);
    creator = owner || null;
    membership = owner ? await store.getMembership(owner.id, trigger.business_id) : null;
  }
  if (!creator || !membership || membership.status !== "active") {
    await store.updateTriggerEvent({
      id: event.id,
      businessId: trigger.business_id,
      status: "failed",
      error: "The business has no active owner to run this automation.",
      now,
    });
    throw new TenantError("TRIGGER_OWNER_INACTIVE", "The workspace has no active owner.", 409);
  }
  const context = { user: { id: creator.id, name: creator.display_name || creator.email, email: creator.email } };
  try {
    if (schema.preflight === "calendar.availability") {
      const preflight = await executeTool({
        platformStore,
        env,
        businessId: trigger.business_id,
        userId: creator.id,
        agentKey: "scheduling",
        toolName: "calendar.check_availability",
        input: { start: body.start, end: body.end },
        idempotencyKey: `trigger-preflight:${event.id}`,
        now,
      });
      if (!preflight.output?.available) {
        await store.updateTriggerEvent({
          id: event.id,
          businessId: trigger.business_id,
          status: "rejected",
          error: "The requested time is unavailable.",
          now,
        });
        return json(
          {
            ok: false,
            eventId: event.id,
            status: "rejected",
            available: false,
            error: {
              code: "TIME_UNAVAILABLE",
              message: "The requested time is not available. Choose another time.",
            },
          },
          409,
        );
      }
    }
    if (executionMode(options.env) === "background") {
      const run = await createQueuedWorkflow({
        store,
        context,
        membership,
        workflow,
        options,
        inputText: JSON.stringify(body),
        triggerEventId: event.id,
        now,
      });
      await store.updateTriggerEvent({
        id: event.id,
        businessId: trigger.business_id,
        status: "queued",
        workflowRunId: run.id,
        now,
      });
      nudgeJobs(options, options.env);
      return json(
        { ok: true, eventId: event.id, status: "queued", workflowRunId: run.id, duplicate: false },
        202,
      );
    }
    const run = await startWorkflow({
      store,
      context,
      membership,
      workflow,
      options,
      inputText: JSON.stringify(body),
      triggerEventId: event.id,
    });
    const updated = await store.getTriggerEvent(trigger.business_id, event.id);
    if (updated?.status === "completed") {
      await store.markAutomationTriggerSuccess({ id: trigger.id, businessId: trigger.business_id, now });
    }
    return json({
      ok: true,
      eventId: event.id,
      status: updated?.status || run?.status || "received",
      workflowRunId: run?.id || updated?.workflow_run_id || null,
      duplicate: false,
      run,
    });
  } catch (error) {
    await store.updateTriggerEvent({
      id: event.id,
      businessId: trigger.business_id,
      status: "failed",
      error: String(error?.message || "The triggered workflow failed.").slice(0, 300),
      now,
    });
    throw error;
  }
}

async function handleBusinessWorkflowRun(request, store, context, options, workflowId) {
  if (request.method !== "POST") return null;
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requireCsrf(request, context.session);
  const workflow = await store.getBusinessWorkflow(membership.business_id, workflowId);
  if (!workflow) throw new TenantError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  const body = await readJson(request, 4 * 1024);
  const inputText = typeof body.input === "string" ? body.input.trim() : "";
  if (inputText.length > 1000) {
    throw new TenantError("WORKFLOW_INPUT_TOO_LONG", "Workflow input is limited to 1000 characters.", 400);
  }
  let run;
  try {
    if (executionMode(options.env) === "background") {
      run = await createQueuedWorkflow({
        store,
        context,
        membership,
        workflow,
        options,
        inputText,
      });
      nudgeJobs(options, options.env);
      return json({ ok: true, run, queued: true }, 202);
    }
    run = await startWorkflow({
      store,
      context,
      membership,
      workflow,
      options,
      inputText,
    });
  } catch (error) {
    rethrowWorkflow(error);
  }
  return json({ ok: true, run });
}

async function handleBusinessOverview(request, store, context) {
  if (request.method !== "GET") return null;
  const membership = await activeMembership(context, store);
  requirePermission(membership, "overview.read");
  await sweepStaleWorkflowRuns(store, membership.business_id);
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
    /* A member is never attached by email alone. The recipient must present a
       single-use link, so a pre-registered address cannot be claimed by the
       owner's action. */
    const now = nowIso();
    const invitationToken = randomToken(32);
    const expiresAt = invitationExpiry();
    await store.createTeamInvitation({
      invitationId: crypto.randomUUID(),
      tokenHash: await sha256(invitationToken),
      email,
      businessId: membership.business_id,
      createdBy: context.user.id,
      now,
      expiresAt,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "team.invitation_created",
      targetType: "user",
      targetId: user?.id || email,
      metadata: { email, role: "member" },
      now,
    });
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "system",
      detail: `A team invitation was created for ${email}.`,
      now,
    });
    return json(
      {
        ok: true,
        pending: true,
        invitation: {
          email,
          url: `${new URL(request.url).origin}/os/#invite=${invitationToken}`,
          expiresAt,
        },
      },
      201,
    );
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
  await sweepStaleWorkflowRuns(store, membership.business_id);
  return json({
    ok: true,
    tasks: await store.listBusinessTasks(membership.business_id),
  });
}

async function decideTask({ request, store, env, context, membership, task, options, scope }) {
  const body = await readJson(request);
  const decision = body.decision === "approve" || body.decision === "reject" ? body.decision : "";
  if (!decision) throw new TenantError("INVALID_DECISION", "Choose approve or reject.", 400);
  // Pausing or suspending an automation must stop a parked write as well as a
  // new request. Check the fence before the task is claimed so a blocked
  // decision leaves the approval pending and recoverable.
  const guardedWorkflowStep = await store.getWorkflowStepByTask(membership.business_id, task.id);
  const guardedWorkflowRun = guardedWorkflowStep
    ? await store.getWorkflowRun(membership.business_id, guardedWorkflowStep.run_id)
    : null;
  if (guardedWorkflowRun) {
    const gate = await workflowExecutionState(
      store,
      membership.business_id,
      guardedWorkflowRun.workflow_id,
      { requireWorkflowActive: Boolean(guardedWorkflowRun.trigger_event_id) },
    );
    if (!gate.ok) throw new TenantError(gate.code, gate.message, gate.status);
  }
  const now = nowIso();
  const status = decision === "approve" ? "completed" : "failed";
  const approval = {
    required: true,
    decision,
    decidedBy: context.user.id,
    decidedAt: now,
    ...(scope === "platform" ? { scope: "platform_admin" } : {}),
  };
  const claimed = await store.claimTaskDecision({
    id: task.id,
    businessId: membership.business_id,
    status,
    output: task.output,
    approval,
    now,
  });
  if (!claimed) {
    throw new TenantError(
      "TASK_ALREADY_DECIDED",
      "This task was already decided by another operator.",
      409,
    );
  }
  const prefix = scope === "platform" ? "platform.task_approval" : "task.approval";
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: `${prefix}_${decision === "approve" ? "approved" : "rejected"}`,
    targetType: "task",
    targetId: task.id,
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: decision === "approve" ? "completed" : "error",
    detail:
      scope === "platform"
        ? `${task.title} · ${decision} by Avenoris platform admin`
        : `${task.title} · ${decision === "approve" ? "approved" : "rejected"}`,
    now,
  });

  // A workflow step approval resumes the durable run at the next step. A
  // rejection closes the run; it never leaves it silently waiting.
  let workflowRun = null;
  const workflowStep = guardedWorkflowStep;
  const workflowRunRow = guardedWorkflowRun;
  const workflowIsOrchestrated = Boolean(workflowRunRow?.orchestration_id);
  if (workflowStep && !workflowIsOrchestrated) {
    try {
      workflowRun = await resumeWorkflowAfterDecision({
        store,
        context,
        membership,
        step: workflowStep,
        decision,
        options,
      });
    } catch (error) {
      const message =
        error instanceof WorkflowValidationError
          ? error.message
          : "The decision was recorded, but the workflow could not resume.";
      const current = await store.getWorkflowRun(membership.business_id, workflowStep.run_id);
      if (current && current.status !== "completed" && current.status !== "failed") {
        await store.finishWorkflowRun({
          id: current.id,
          businessId: membership.business_id,
          status: "failed",
          output: current.output_text,
          error: message,
          now: nowIso(),
        });
        await store.audit({
          actorUserId: context.user.id,
          businessId: membership.business_id,
          action: "workflow.run_resume_failed",
          targetType: "workflow_run",
          targetId: current.id,
          metadata: { taskId: task.id, error: String(error?.message || "resume failed") },
          now: nowIso(),
        });
      }
      workflowRun = {
        id: current?.id || workflowStep.run_id,
        status:
          current?.status === "completed"
            ? "completed"
            : current?.status === "running"
              ? "running"
              : "failed",
        error: message,
      };
    }
  }
  // An orchestrator step uses the same approval gate. A tool approval task is
  // resolved first, then the plan resumes from the step that requested it.
  // The plan may only resume after the tool has actually run or been denied.
  let orchestration = null;
  const platformStore = new PlatformStore(store.db);
  const pendingTool = await platformStore
    .findToolExecutionByApprovalTask(membership.business_id, task.id)
    .catch(() => null);
  const toolOrchestratorStep = pendingTool
    ? await store.getOrchestratorStepByApprovalTask(membership.business_id, task.id)
    : null;
  if (!workflowStep || workflowIsOrchestrated) {
    const orchestratorStep = pendingTool
      ? null
      : await store.getOrchestratorStepByTask(membership.business_id, task.id);
    if (orchestratorStep) {
      try {
        orchestration = await resumeOrchestrationAfterDecision({
          store,
          context,
          membership,
          step: orchestratorStep,
          decision,
          options,
        });
      } catch (error) {
        const message =
          error instanceof OrchestratorError
            ? error.message
            : "The decision was recorded, but the orchestration could not resume.";
        const current = await store.getOrchestratorRun(
          membership.business_id,
          orchestratorStep.run_id,
        );
        if (current && current.status === "needs_approval") {
          await store.finishOrchestratorRun({
            id: current.id,
            businessId: membership.business_id,
            status: "failed",
            output: current.output_text,
            error: message,
            now: nowIso(),
          });
          await store.audit({
            actorUserId: context.user.id,
            businessId: membership.business_id,
            action: "orchestrator.run_resume_failed",
            targetType: "orchestrator_run",
            targetId: current.id,
            metadata: { taskId: task.id, error: String(error?.message || "resume failed") },
            now: nowIso(),
          });
        }
        orchestration = {
          id: current?.id || orchestratorStep.run_id,
          status:
            current?.status === "completed"
              ? "completed"
              : current?.status === "running"
                ? "running"
                : "failed",
          error: message,
        };
      }
    }
  }
  // A tool approval is enforced here, at the execution boundary. The decision
  // is already persisted; the tool runs exactly once and its real result is
  // recorded on the execution row.
  let toolExecution = null;
  if (pendingTool) {
    try {
      toolExecution =
        decision === "approve"
          ? await executeApprovedTool({
              platformStore,
              env,
              businessId: membership.business_id,
              userId: context.user.id,
              approvalTaskId: task.id,
              now: nowIso(),
            })
          : await denyApprovedTool({
              platformStore,
              businessId: membership.business_id,
              approvalTaskId: task.id,
              now: nowIso(),
            });
    } catch (error) {
      toolExecution = {
        id: pendingTool.id,
        tool: pendingTool.tool,
        status: "failed",
        error: String(error?.message || "The approved tool failed."),
      };
      await store.updateTaskStatus(task.id, membership.business_id, "failed", nowIso());
      await store.addActivity({
        businessId: membership.business_id,
        actorUserId: context.user.id,
        kind: "error",
        detail: `${pendingTool.tool} failed after approval (${error?.code || "TOOL_FAILED"})`,
        now: nowIso(),
      });
    }
  }
  if (toolOrchestratorStep && (!workflowStep || workflowIsOrchestrated)) {
    try {
      orchestration = await resumeOrchestrationAfterToolDecision({
        store,
        context,
        membership,
        step: toolOrchestratorStep,
        decision,
        toolExecution,
        options,
      });
    } catch (error) {
      const message =
        error instanceof OrchestratorError
          ? error.message
          : "The decision was recorded, but the orchestration could not resume.";
      const current = await store.getOrchestratorRun(
        membership.business_id,
        toolOrchestratorStep.run_id,
      );
      if (current && current.status === "needs_approval") {
        await store.finishOrchestratorRun({
          id: current.id,
          businessId: membership.business_id,
          status: "failed",
          output: current.output_text,
          error: message,
          now: nowIso(),
        });
      }
      orchestration = {
        id: current?.id || toolOrchestratorStep.run_id,
        status: current?.status === "completed" ? "completed" : "failed",
        error: message,
      };
    }
  }
  /* An approved n8n API operation is dispatched here, once, after the decision
     is persisted. A rejection is recorded without ever calling n8n. */
  let n8nOperation = null;
  try {
    n8nOperation = await decideN8nOperation({
      store,
      platformStore,
      env,
      businessId: membership.business_id,
      taskId: task.id,
      decision,
      userId: context.user.id,
      now: nowIso(),
    });
  } catch (error) {
    n8nOperation = error?.operation || null;
    await store.addActivity({
      businessId: membership.business_id,
      actorUserId: context.user.id,
      kind: "error",
      detail: `n8n ${error?.code || "operation"} failed after approval.`,
      now: nowIso(),
    });
    if (n8nOperation?.status === "failed") {
      await store.setTaskStatus({
        id: task.id,
        businessId: membership.business_id,
        status: "failed",
        now: nowIso(),
      });
    }
  }
  if (workflowIsOrchestrated && orchestration?.id) {
    workflowRun = await syncWorkflowRunFromOrchestration(
      store,
      membership.business_id,
      orchestration.id,
      { env: options.env },
    );
  }
  const finalStatus =
    (decision === "approve" && toolExecution?.status === "failed") ||
    (n8nOperation && n8nOperation.status === "failed")
      ? "failed"
      : status;
  return { status: finalStatus, workflowRun, orchestration, toolExecution, n8nOperation };
}

async function handleBusinessTaskDecision(request, store, context, taskId, options) {
  const membership = await activeMembership(context, store);
  assertOwner(membership);
  requireCsrf(request, context.session);
  const task = await store.getTask(membership.business_id, taskId);
  if (!task) throw new TenantError("TASK_NOT_FOUND", "Task not found in this business.", 404);
  if (task.status !== "needs_approval") {
    throw new TenantError("TASK_NOT_AWAITING_APPROVAL", "This task is not awaiting approval.", 409);
  }
  const { status, workflowRun, orchestration, toolExecution, n8nOperation } = await decideTask({
    request,
    store,
    env: options.env,
    context,
    membership,
    task,
    options,
    scope: "business",
  });
  return json({
    ok: true,
    task: { id: task.id, status },
    workflow: workflowRun
      ? { id: workflowRun.id, status: workflowRun.status, error: workflowRun.error || null }
      : null,
    orchestration: orchestration
      ? {
          id: orchestration.id,
          status: orchestration.status,
          error: orchestration.error || null,
        }
      : null,
    tool: toolExecution
      ? {
          id: toolExecution.id,
          tool: toolExecution.tool,
          status: toolExecution.status,
          error: toolExecution.error || null,
        }
      : null,
    n8nOperation: n8nOperation
      ? {
          id: n8nOperation.id,
          kind: n8nOperation.kind,
          status: n8nOperation.status,
          error: n8nOperation.error || null,
          result: n8nOperation.result || null,
        }
      : null,
  });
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

function workspaceRequestView(row) {
  return {
    id: row.id,
    businessName: row.business_name,
    contactName: row.contact_name,
    email: row.email,
    businessType: row.business_type,
    automationGoal: row.automation_goal,
    notes: row.notes || "",
    status: row.status,
    businessId: row.business_id,
    reviewNote: row.review_note || "",
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
  };
}

async function handleOwnerRequests(request, store, context) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  const url = new URL(request.url);
  const rows = await store.listWorkspaceRequests(url.searchParams.get("status") || "");
  return json({ ok: true, requests: rows.map(workspaceRequestView) });
}

async function handleOwnerRequestReview(request, store, context, requestId, env) {
  if (request.method !== "POST") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  const body = await readJson(request);
  const decision =
    body.decision === "approve" || body.decision === "reject" ? body.decision : "";
  const reviewNote = validateNotes(body.note);
  if (!decision) {
    throw new TenantError("INVALID_DECISION", "Choose approve or reject.", 400);
  }
  if (typeof body.note === "string" && body.note.trim() && !reviewNote) {
    throw new TenantError("INVALID_NOTE", "The review note is limited to 1200 characters.", 400);
  }
  const workspaceRequest = await store.getWorkspaceRequest(requestId);
  if (!workspaceRequest) {
    throw new TenantError("REQUEST_NOT_FOUND", "Workspace request not found.", 404);
  }
  if (workspaceRequest.status !== "pending") {
    throw new TenantError("REQUEST_ALREADY_REVIEWED", "This request has already been reviewed.", 409);
  }
  const now = nowIso();
  if (decision === "reject") {
    await store.rejectWorkspaceRequest({
      requestId: workspaceRequest.id,
      reviewerId: context.user.id,
      reviewNote,
      now,
    });
    return json({ ok: true, request: { id: workspaceRequest.id, status: "rejected" } });
  }

  const businessId = crypto.randomUUID();
  const invitationId = crypto.randomUUID();
  const invitationToken = randomToken(32);
  const expiresAt = invitationExpiry();
  const slug = `${slugify(workspaceRequest.business_name) || "business"}-${businessId.slice(0, 8)}`;
  try {
    await store.createOnboardingTenant({
      request: workspaceRequest,
      businessId,
      businessSlug: slug,
      agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      invitationId,
      tokenHash: await sha256(invitationToken),
      reviewerId: context.user.id,
      reviewNote,
      now,
      expiresAt,
    });
  } catch (error) {
    if (String(error?.message || "") === "REQUEST_ALREADY_REVIEWED") {
      throw new TenantError(
        "REQUEST_ALREADY_REVIEWED",
        "Another administrator already reviewed this request.",
        409,
      );
    }
    throw new TenantError("APPROVAL_FAILED", "The workspace could not be provisioned.", 500);
  }

  const origin = env.APP_ORIGIN || new URL(request.url).origin;
  return json(
    {
      ok: true,
      request: {
        id: workspaceRequest.id,
        status: "approved",
        businessId,
      },
      invitation: {
        email: workspaceRequest.email,
        businessName: workspaceRequest.business_name,
        expiresAt,
        url: `${origin}/os/#invite=${invitationToken}`,
      },
    },
    201,
  );
}

async function handleOwnerTaskDecision(request, store, context, businessId, taskId, options) {
  if (request.method !== "POST") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  const task = await store.getTask(businessId, taskId);
  if (!task) throw new TenantError("TASK_NOT_FOUND", "Task not found in this business.", 404);
  if (task.status !== "needs_approval") {
    throw new TenantError("TASK_NOT_AWAITING_APPROVAL", "This task is not awaiting approval.", 409);
  }
  const business = await store.getBusiness(businessId);
  const membership = {
    business_id: businessId,
    name: business?.name || "Business",
    industry: business?.industry || "Other",
    role: "owner",
    status: "active",
    permissions_json: JSON.stringify(permissionsForRole("owner")),
  };
  const { status, workflowRun, orchestration, toolExecution, n8nOperation } = await decideTask({
    request,
    store,
    env: options.env,
    context,
    membership,
    task,
    options,
    scope: "platform",
  });
  return json({
    ok: true,
    task: { id: task.id, status },
    workflow: workflowRun
      ? { id: workflowRun.id, status: workflowRun.status, error: workflowRun.error || null }
      : null,
    orchestration: orchestration
      ? {
          id: orchestration.id,
          status: orchestration.status,
          error: orchestration.error || null,
        }
      : null,
    tool: toolExecution
      ? {
          id: toolExecution.id,
          tool: toolExecution.tool,
          status: toolExecution.status,
          error: toolExecution.error || null,
        }
      : null,
    n8nOperation: n8nOperation
      ? {
          id: n8nOperation.id,
          kind: n8nOperation.kind,
          status: n8nOperation.status,
          error: n8nOperation.error || null,
        }
      : null,
  });
}

async function handleOwnerBusinessDetail(request, store, context, businessId) {
  if (request.method !== "GET") return null;
  assertPlatformOwner(context.user);
  const detail = await store.getOwnerBusinessDetail(businessId);
  if (!detail) throw new TenantError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  return json({ ok: true, ...detail });
}

async function handleOwnerAgentToggle(request, store, context, businessId, agentId) {
  if (request.method !== "PATCH") return null;
  assertPlatformOwner(context.user);
  requireCsrf(request, context.session);
  const body = await readJson(request);
  if (typeof body.enabled !== "boolean") {
    throw new TenantError("INVALID_ENABLED", "Choose whether the agent is enabled.", 400);
  }
  const business = await store.getOwnerBusiness(businessId);
  if (!business) throw new TenantError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  const updated = await store.setPlatformAgentEnabled(businessId, agentId, body.enabled, nowIso());
  if (!updated) throw new TenantError("AGENT_NOT_FOUND", "Agent not found in this business.", 404);
  await store.audit({
    actorUserId: context.user.id,
    businessId,
    action: "platform.agent_status_changed",
    targetType: "agent",
    targetId: agentId,
    metadata: { enabled: body.enabled },
    now: nowIso(),
  });
  return json({ ok: true, agent: { id: agentId, enabled: body.enabled } });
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

async function handleSetupStatus(request, store) {
  if (request.method !== "GET") return null;
  const row = await store.first(
    "SELECT COUNT(*) AS count FROM users WHERE platform_role = 'platform_owner' AND status = 'active'",
  );
  return json({ ok: true, needsOwner: Number(row?.count || 0) === 0 });
}

async function handleSetupOwner(request, env, store) {
  if (request.method !== "POST") return null;
  rateLimit(request, "setup", 5);
  if (!env.SETUP_TOKEN) {
    throw new TenantError("SETUP_DISABLED", "Owner setup is not configured on this server.", 503);
  }
  const body = await readJson(request);
  if (String(body.setupToken || "") !== String(env.SETUP_TOKEN)) {
    throw new TenantError("SETUP_DENIED", "The setup token is not correct.", 403);
  }
  const existing = await store.first(
    "SELECT COUNT(*) AS count FROM users WHERE platform_role = 'platform_owner' AND status = 'active'",
  );
  if (Number(existing?.count || 0) > 0) {
    throw new TenantError("SETUP_COMPLETE", "The owner account already exists. Sign in instead.", 409);
  }
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = validateDisplayName(body.name);
  if (!validateEmail(email)) throw new TenantError("INVALID_EMAIL", "Enter a valid email address.", 400);
  if (!validatePassword(password)) {
    throw new TenantError("INVALID_PASSWORD", "Use a password of 12 to 128 characters.", 400);
  }
  if (!displayName) throw new TenantError("INVALID_NAME", "Enter your name.", 400);
  if (await store.findUserByEmail(email)) {
    throw new TenantError("EMAIL_IN_USE", "An account with this email already exists.", 409);
  }
  const businessName = validateBusinessName(body.businessName || "Avenoris");
  if (!businessName) {
    throw new TenantError("INVALID_BUSINESS", "Enter a workspace name of 2 to 100 characters.", 400);
  }
  const businessSlug = `${slugify(businessName)}-${crypto.randomUUID().slice(0, 8)}`;
  const industry = normalizeIndustry(body.industry || INDUSTRIES[0]) || "Other";
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const membershipId = crypto.randomUUID();
  const agentIds = DEFAULT_BUSINESS_AGENTS.map(() => crypto.randomUUID());
  const token = randomToken(32);
  const csrfToken = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  const passwordHash = await hashPassword(password);
  await store.createAccount({
    userId,
    email,
    displayName,
    passwordHash,
    businessId,
    businessName,
    businessSlug,
    industry,
    membershipId,
    now,
    tokenHash,
    csrfToken,
    expiresAt: sessionExpiry(),
    agentIds,
  });
  await store.run("UPDATE users SET platform_role = 'platform_owner', updated_at = ? WHERE id = ?", now, userId);
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "platform.owner_bootstrapped",
    targetType: "user",
    targetId: userId,
    metadata: { businessId },
    now,
  });
  const session = await store.getSession(tokenHash);
  const context = { token, tokenHash, session, user: publicUser(session) };
  return json(await mePayload(context, store), 201, { "set-cookie": sessionCookie(token) });
}

export async function handleTenantRequest(request, env, options = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isOAuthCallback = path === "/api/integrations/callback";
  if (
    !isOAuthCallback &&
    !path.startsWith("/api/auth/") &&
    !path.startsWith("/api/business/") &&
    !path.startsWith("/api/owner/") &&
    !path.startsWith("/api/public/") &&
    !path.startsWith("/api/automations/") &&
    !path.startsWith("/api/notifications/") &&
    !path.startsWith("/api/setup/")
  ) {
    return null;
  }
  if (isOAuthCallback && request.method !== "GET") {
    return json(
      { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } },
      405,
      { allow: "GET" },
    );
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
  // Bind env for handlers that receive the shared option bag instead of env.
  options = { ...options, env };
  const methods = new Map([
    ["/api/setup/status", ["GET"]],
    ["/api/setup/owner", ["POST"]],
    ["/api/auth/register", ["POST"]],
    ["/api/auth/login", ["POST"]],
    ["/api/auth/logout", ["POST"]],
    ["/api/auth/me", ["GET"]],
    ["/api/auth/switch-business", ["POST"]],
    ["/api/public/workspace-requests", ["POST"]],
    ["/api/public/invitation", ["POST"]],
    ["/api/public/invitation/accept", ["POST"]],
    ["/api/business/onboard", ["POST"]],
    ["/api/business/ai/execute", ["POST"]],
    ["/api/business/ai/status", ["GET"]],
    ["/api/business/overview", ["GET"]],
    ["/api/business/team", ["GET", "POST"]],
    ["/api/business/settings", ["PATCH"]],
    ["/api/business/agents", ["GET", "POST"]],
    ["/api/business/agents/switch", ["POST"]],
    ["/api/business/bot-city", ["GET"]],
    ["/api/business/tasks", ["GET"]],
    ["/api/business/activity", ["GET"]],
    ["/api/business/ai-usage", ["GET"]],
    ["/api/business/memory", ["GET", "POST"]],
    ["/api/business/workflows", ["GET", "POST"]],
    ["/api/business/proposals", ["GET", "POST"]],
    ["/api/business/orchestrations", ["GET", "POST"]],
    ["/api/owner/overview", ["GET"]],
    ["/api/owner/proposals", ["GET"]],
    ["/api/owner/audit", ["GET"]],
    ["/api/owner/requests", ["GET"]],
  ]);
  const reviewMatch = /^\/api\/owner\/requests\/([A-Za-z0-9-]{1,64})\/review$/.exec(path);
  const ownerAgentMatch =
    /^\/api\/owner\/businesses\/([A-Za-z0-9-]{1,64})\/agents\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const ownerTaskMatch =
    /^\/api\/owner\/businesses\/([A-Za-z0-9-]{1,64})\/tasks\/([A-Za-z0-9-]{1,64})\/decision$/.exec(path);
  const ownerBusinessMatch = /^\/api\/owner\/businesses\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const memoryItemMatch = /^\/api\/business\/memory\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const workflowRunMatch = /^\/api\/business\/workflows\/([A-Za-z0-9-]{1,64})\/run$/.exec(path);
  const workflowDeliveryMatch =
    /^\/api\/business\/workflows\/([A-Za-z0-9-]{1,64})\/(trigger|rotate|activate|pause|rollback|versions)$/.exec(path);
  const publicTriggerMatch = /^\/api\/public\/automation-trigger\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const proposalCustomerMatch = /^\/api\/business\/proposals\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const proposalOwnerMatch =
    /^\/api\/owner\/proposals\/([A-Za-z0-9-]{1,64})\/(review|implement|activate)$/.exec(path);
  const orchestrationMatch = /^\/api\/business\/orchestrations\/([A-Za-z0-9-]{1,64})$/.exec(path);
  const orchestrationResumeMatch =
    /^\/api\/business\/orchestrations\/([A-Za-z0-9-]{1,64})\/resume$/.exec(path);
  const orchestrationCancelMatch =
    /^\/api\/business\/orchestrations\/([A-Za-z0-9-]{1,64})\/cancel$/.exec(path);
  const orchestrationVerifyMatch =
    /^\/api\/business\/orchestrations\/([A-Za-z0-9-]{1,64})\/verify$/.exec(path);
  const allowed = reviewMatch
    ? ["POST"]
    : ownerTaskMatch
      ? ["POST"]
      : ownerAgentMatch
        ? ["PATCH"]
      : ownerBusinessMatch
        ? ["GET", "PATCH"]
        : memoryItemMatch
          ? ["PATCH", "DELETE"]
        : workflowRunMatch
          ? ["POST"]
        : workflowDeliveryMatch
          ? workflowDeliveryMatch[1] && workflowDeliveryMatch[2] === "versions"
            ? ["GET"]
            : ["POST"]
        : publicTriggerMatch
          ? ["POST"]
        : proposalCustomerMatch
          ? ["GET", "PATCH"]
        : proposalOwnerMatch
          ? ["POST"]
        : orchestrationResumeMatch || orchestrationVerifyMatch || orchestrationCancelMatch
          ? ["POST"]
        : orchestrationMatch
          ? ["GET"]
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
    /* A cron has no Origin and no cookie. It authenticates with the stored
       scheduler key for one workspace, so it runs before same-origin and
       session checks. Every other route keeps both. */
    if (publicTriggerMatch) {
      return await handlePublicAutomationTrigger(
        request,
        env,
        store,
        options,
        publicTriggerMatch[1],
      );
    }
    const publicAutomation = await handleAutomationPublicRequest(request, env);
    if (publicAutomation) return publicAutomation;
    const receipt = await handleNotificationReceipt(request, env);
    if (receipt) return receipt;

    /* Google redirects here cross-origin, so there is no Origin header to
       compare. The session cookie is still required, and the handler proves the
       state belongs to this browser, user and workspace. */
    if (isOAuthCallback) {
      const context = await requireSession(request, store);
      return await handleOAuthCallback({ request, env, context });
    }

    requireSameOrigin(request, env);

    if (path === "/api/setup/status") return await handleSetupStatus(request, store);
    if (path === "/api/setup/owner") return await handleSetupOwner(request, env, store);
    if (path === "/api/auth/register") return await handleRegister(request, env, store);
    if (path === "/api/auth/login") return await handleLogin(request, store);
    if (path === "/api/auth/logout") return await handleLogout(request, store);
    if (path === "/api/auth/me") return await handleMe(request, store);
    if (path === "/api/auth/switch-business") return await handleSwitch(request, store);
    if (path === "/api/public/workspace-requests") {
      return await handlePublicWorkspaceRequest(request, env, store);
    }
    if (path === "/api/public/invitation") return await handlePublicInvitation(request, store);
    if (path === "/api/public/invitation/accept") {
      return await handlePublicInvitationAccept(request, env, store);
    }

    const context = await requireSession(request, store);

    const proposalResponse = await handleProposalRequest(request, env, {
      store,
      context,
      options,
    });
    if (proposalResponse) return proposalResponse;

    /* Potential-customer research and reports. The active business comes from
       the verified session; no request field can select a tenant. */
    const leadResponse = await handleLeadRequest(request, env, {
      store,
      context,
      options,
    });
    if (leadResponse) return leadResponse;

    /* Automation Center, push notification setup and the one-shot paid-AI
       approval. Owner-only checks live in the handler. */
    const automationResponse = await handleAutomationRequest(request, env, {
      store,
      context,
      options,
    });
    if (automationResponse) return automationResponse;

    /* Agent Center, live execution feed, the central assistant and the n8n
       public-API surface run before the preserved routers so their paths cannot
       be shadowed. Tenant, owner and CSRF checks are inside the handler. */
    const agentCenterResponse = await handleAgentCenterRequest(request, env, {
      store,
      context,
      options,
    });
    if (agentCenterResponse) return agentCenterResponse;

    // Platform completion routes live in their own module. They run after the
    // session is verified and never bypass tenant membership or CSRF checks.
    const platformResponse = await handlePlatformTenantRequest(request, env, {
      store,
      context,
      options,
    });
    if (platformResponse) return platformResponse;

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
      return await handleBusinessTaskDecision(
        request,
        store,
        context,
        taskDecisionMatch[1],
        options,
      );
    }
    if (path === "/api/business/activity") {
      return await handleBusinessActivity(request, store, context);
    }
    if (path === "/api/business/ai-usage") {
      return await handleBusinessUsage(request, store, context);
    }
    if (path === "/api/business/memory") {
      return await handleBusinessMemory(request, store, context);
    }
    if (path === "/api/business/workflows") {
      return await handleBusinessWorkflows(request, store, context, options);
    }
    if (path === "/api/business/orchestrations") {
      return await handleBusinessOrchestrations(request, store, context, options);
    }
    if (orchestrationCancelMatch) {
      return await handleBusinessOrchestrationCancel(
        request,
        store,
        context,
        orchestrationCancelMatch[1],
      );
    }
    if (orchestrationResumeMatch) {
      return await handleBusinessOrchestrationResume(
        request,
        store,
        context,
        options,
        orchestrationResumeMatch[1],
      );
    }
    if (orchestrationVerifyMatch) {
      return await handleBusinessOrchestrationVerify(
        request,
        store,
        context,
        options,
        orchestrationVerifyMatch[1],
      );
    }
    if (orchestrationMatch) {
      return await handleBusinessOrchestrationDetail(
        request,
        store,
        context,
        orchestrationMatch[1],
      );
    }
    if (workflowRunMatch) {
      return await handleBusinessWorkflowRun(
        request,
        store,
        context,
        options,
        workflowRunMatch[1],
      );
    }
    if (workflowDeliveryMatch) {
      return await handleBusinessWorkflowDelivery(
        request,
        store,
        context,
        options,
        workflowDeliveryMatch[1],
        workflowDeliveryMatch[2],
      );
    }
    if (memoryItemMatch) {
      return await handleBusinessMemoryItem(request, store, context, memoryItemMatch[1]);
    }
    if (path === "/api/owner/overview") {
      return await handleOwnerOverview(request, store, context, options);
    }
    if (path === "/api/owner/audit") return await handleOwnerAudit(request, store, context);
    if (path === "/api/owner/requests") {
      return await handleOwnerRequests(request, store, context);
    }
    if (reviewMatch) {
      return await handleOwnerRequestReview(
        request,
        store,
        context,
        reviewMatch[1],
        env,
      );
    }
    if (ownerTaskMatch) {
      return await handleOwnerTaskDecision(
        request,
        store,
        context,
        ownerTaskMatch[1],
        ownerTaskMatch[2],
        options,
      );
    }
    if (ownerAgentMatch) {
      return await handleOwnerAgentToggle(
        request,
        store,
        context,
        ownerAgentMatch[1],
        ownerAgentMatch[2],
      );
    }
    if (ownerBusinessMatch) {
      if (request.method === "GET") {
        return await handleOwnerBusinessDetail(
          request,
          store,
          context,
          ownerBusinessMatch[1],
        );
      }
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
