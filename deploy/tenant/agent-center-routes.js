/* HTTP surface for the Agent Center, live execution feed, central assistant and
   the n8n public-API layer.

   Called only after `requireSession` has resolved a verified user, so the
   active tenant always comes from the session. Mutations additionally require
   `x-csrf-token`, an exact Origin and a business owner where the action changes
   agent policy or an external system. */

import { json, readJson, requireCsrf, TenantError } from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import {
  AgentCenterError,
  agentEventFeed,
  buildAgentCenter,
  cancelTask,
  createAgent,
  removeAgent,
  resumeQueuedTask,
  resumeQueuedTasks,
  retryTask,
  runAgentTask,
  setAgentPaused,
  setWorkspacePaused,
  taskDetail,
  updateAgentProfile,
} from "./agent-center.js";
import { budgetSnapshot, saveBudgetSettings } from "./ai-budget.js";
import {
  AssistantError,
  assistantHistory,
  handleAssistantInstruction,
  storeAssistantAttachment,
} from "./assistant.js";
import { loadClaudeWallet } from "./kunavo.js";
import {
  denyN8nOperation,
  executeN8nOperation,
  getRemoteExecutionApi,
  getRemoteWorkflowApi,
  listRemoteExecutionsApi,
  listRemoteWorkflowsApi,
  n8nApiStatus,
  n8nOperationView,
  requestN8nOperation,
} from "./n8n-api.js";
import {
  n8nWorkCenter,
  remoteExecutionDetail,
  remoteWorkflowDetail,
  setRemoteWorkflowActive,
} from "./n8n-sync.js";
import { issueMetricsToken, vpsOverview } from "./vps-metrics.js";
import { memoryContext } from "./context.js";
import { notify } from "./push.js";

const MAX_PROMPT = 4000;
const MAX_CONTEXT = 2000;

/* Only a bad instruction is a client error. A provider rejection, a rate limit,
   a timeout or an unusable plan is an upstream failure and keeps its own status,
   so a real cause is never reported as a bad request. */
const ASSISTANT_ERROR_STATUS = Object.freeze({
  AI_NOT_CONFIGURED: 503,
  AI_PROVIDER_AUTH_FAILED: 503,
  AI_PROVIDER_RATE_LIMITED: 429,
  AI_TIMEOUT: 504,
  CONTROL_NOT_EXPLICIT: 400,
  ATTACHMENT_ORCHESTRATION: 400,
  AGENT_NOT_FOUND: 404,
  AGENT_PLATFORM_PAUSED: 409,
  FORBIDDEN: 403,
});

function nowIso() {
  return new Date().toISOString();
}

async function membershipFor(store, context) {
  const businessId = context.session.active_business_id;
  if (!businessId) throw new TenantError("NO_BUSINESS", "No active business is selected.", 403);
  const membership = await store.getMembership(context.user.id, businessId);
  if (!membership) {
    throw new TenantError("TENANT_ACCESS_DENIED", "Business access denied.", 403);
  }
  if (membership.business_status !== "active") {
    throw new TenantError("BUSINESS_INACTIVE", "This business is not active.", 403);
  }
  return membership;
}

function permissionsOf(membership) {
  try {
    return JSON.parse(membership.permissions_json || "[]");
  } catch {
    return [];
  }
}

function requireOwner(membership) {
  if (membership.role !== "owner") {
    throw new TenantError("FORBIDDEN", "Business owner access is required.", 403);
  }
}

function requirePermission(membership, permission) {
  if (!permissionsOf(membership).includes(permission)) {
    throw new TenantError("FORBIDDEN", `The ${permission} permission is required.`, 403);
  }
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function limit(platformStore, key, max, windowMs = 60_000) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const result = await platformStore.rateLimitConsume({ key, windowStart, max });
  if (!result.allowed) {
    throw new TenantError("RATE_LIMITED", "Too many requests. Try again shortly.", 429);
  }
}

async function budgetView(platformStore, businessId) {
  return budgetSnapshot(platformStore, businessId);
}

function errorJson(error) {
  const status = Number(error?.status) || 500;
  const code = error?.code || "AGENT_CENTER_ERROR";
  const message =
    status >= 500 && !error?.status
      ? "The agent request could not be completed."
      : String(error?.message || "The agent request failed.");
  return json(
    {
      ok: false,
      error: { code, message, ...(error?.detail ? { detail: error.detail } : {}) },
    },
    status,
  );
}

async function runAgentTaskRoute({ store, platformStore, membership, context, options, agentKey, body }) {
  const agent = (await store.listBusinessAgents(membership.business_id)).find(
    (row) => row.agent_key === agentKey,
  );
  if (!agent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "Agent not found in this workspace.", 404);
  }
  if (!agent.enabled || Number(agent.platform_disabled || 0) === 1) {
    throw new AgentCenterError("AGENT_DISABLED", "Resume the agent before assigning work.", 409);
  }
  const profile = await platformStore.getAgentProfile(membership.business_id, agentKey);
  const configRow = await platformStore.getAgentConfig(membership.business_id, agentKey);
  if (configRow && Number(configRow.enabled) === 0) {
    throw new AgentCenterError("AGENT_DISABLED", "Resume the agent before assigning work.", 409);
  }
  const prompt = clean(body?.prompt, MAX_PROMPT);
  if (!prompt) {
    throw new AgentCenterError("INVALID_PROMPT", "A task instruction is required.", 400);
  }
  const suppliedContext = clean(body?.context, MAX_CONTEXT);
  const memoryRows = await store.listBusinessMemory(membership.business_id, { limit: 8 });
  const contextText = [suppliedContext, memoryContext(memoryRows)]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 1950);
  return runAgentTask({
    store,
    platformStore,
    membership,
    user: context.user,
    agent,
    profile,
    configRow,
    prompt,
    context: contextText,
    title: clean(body?.title, 120),
    priority: clean(body?.priority, 16) || "normal",
    clientKey: `session:${context.user.id}`,
    options,
  });
}

export async function handleAgentCenterRequest(request, env, { store, context, options }) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const isAgentCenter =
    path === "/api/business/agent-center" ||
    path === "/api/business/ai-budget" ||
    path === "/api/business/ai-budget/resume" ||
    path === "/api/business/agent-events" ||
    path === "/api/business/agents" ||
    path === "/api/business/agents/switch" ||
    path.startsWith("/api/business/agents/") ||
    path === "/api/business/assistant" ||
    path === "/api/business/assistant/attachments" ||
    path === "/api/business/claude-wallet" ||
    path === "/api/business/agents/free-check" ||
    path === "/api/business/assistant/history" ||
    path.startsWith("/api/business/tasks/") ||
    path.startsWith("/api/business/n8n/api/") ||
    path === "/api/business/n8n/operations" ||
    path.startsWith("/api/business/n8n/operations/") ||
    path === "/api/business/n8n/overview" ||
    path === "/api/business/n8n/sync" ||
    path.startsWith("/api/business/n8n/center/") ||
    path === "/api/business/vps/metrics" ||
    path === "/api/business/vps/metrics/token";
  if (!isAgentCenter) return null;

  const platformStore = new PlatformStore(store.db);
  try {
    const membership = await membershipFor(store, context);

    /* -------------------------------------------------------- agent center */

    if (path === "/api/business/agent-center" && method === "GET") {
      requirePermission(membership, "agents.read");
      return json(
        await buildAgentCenter({ store, platformStore, membership, options }),
      );
    }

    if (path === "/api/business/agent-events" && method === "GET") {
      requirePermission(membership, "agents.read");
      const since = clean(url.searchParams.get("since"), 40);
      return json(
        await agentEventFeed({
          platformStore,
          membership,
          since,
          agentKey: clean(url.searchParams.get("agent"), 64),
          limit: Number(url.searchParams.get("limit")) || 100,
        }),
      );
    }

    if (path === "/api/business/agents" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `agent-create:${membership.business_id}`, 20, 60_000);
      const body = await readJson(request);
      const key = await createAgent({
        store,
        platformStore,
        membership,
        userId: context.user.id,
        input: body,
        now: nowIso(),
      });
      const payload = await buildAgentCenter({ store, platformStore, membership, options });
      return json(
        {
          ok: true,
          agent: payload.agents.find((agent) => agent.key === key) || { key },
          agents: payload.agents,
        },
        201,
      );
    }

    /* The workforce switch is one owner action over the same stored enable
       flags the executor reads. It is handled before the per-agent matcher. */
    if (path === "/api/business/agents/switch" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      if (typeof body?.enabled !== "boolean") {
        throw new AgentCenterError(
          "INVALID_SWITCH",
          "Send enabled: true to switch the workforce on, or enabled: false to switch it off.",
          400,
        );
      }
      await setWorkspacePaused({
        store,
        platformStore,
        membership,
        userId: context.user.id,
        enabled: body.enabled,
        now: nowIso(),
      });
      const payload = await buildAgentCenter({ store, platformStore, membership, options });
      return json({ ok: true, workspace: payload.workspace, agents: payload.agents });
    }

    const agentTaskMatch = /^\/api\/business\/agents\/([A-Za-z0-9-]{1,64})\/tasks$/.exec(path);
    if (agentTaskMatch && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `agent-task:${membership.business_id}`, 20, 60_000);
      const body = await readJson(request, 16 * 1024);
      const result = await runAgentTaskRoute({
        store,
        platformStore,
        membership,
        context,
        options,
        agentKey: agentTaskMatch[1],
        body,
      });
      /* The owner is told when an agent is blocked, needs a decision or
         completed. Task completion is opt-in; failures and approvals are on by
         default. Push failure never changes the task result. */
      const task = result?.task || null;
      const taskId = task?.id || result?.taskId || agentTaskMatch[1];
      const category = !result?.ok
        ? "agent_blocked"
        : task?.status === "failed"
          ? "agent_blocked"
          : task?.status === "needs_approval"
            ? "approval_needed"
            : task?.status === "completed"
              ? "task_completed"
              : null;
      if (category) {
        await notify({
          platformStore,
          env,
          businessId: membership.business_id,
          category,
          dedupeKey: `agent_task:${taskId}:${category}`,
          title:
            category === "approval_needed"
              ? "Avenoris — Approval needed"
              : category === "task_completed"
                ? "Avenoris — Task completed"
                : "Avenoris — Agent blocked",
          body:
            category === "approval_needed"
              ? "An agent is waiting for your decision. Open Avenoris to review it."
              : category === "task_completed"
                ? "A task finished successfully. Open Avenoris to see the result."
                : "A task needs attention. Open Avenoris to inspect it.",
          url: category === "approval_needed" ? "/os/#approvals" : "/os/#agents",
          severity: category === "agent_blocked" ? "warning" : "info",
          audience: "business",
        }).catch(() => null);
      }
      return json(result, result.queued ? 202 : result.ok ? 201 : 502);
    }

    const agentPauseMatch = /^\/api\/business\/agents\/([A-Za-z0-9-]{1,64})\/(pause|resume)$/.exec(path);
    if (agentPauseMatch && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await setAgentPaused({
        store,
        platformStore,
        membership,
        userId: context.user.id,
        agentKey: agentPauseMatch[1],
        paused: agentPauseMatch[2] === "pause",
        now: nowIso(),
      });
      const payload = await buildAgentCenter({ store, platformStore, membership, options });
      return json({
        ok: true,
        agent: payload.agents.find((agent) => agent.key === agentPauseMatch[1]) || null,
      });
    }

    const agentMatch = /^\/api\/business\/agents\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (agentMatch && method === "PATCH") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      await updateAgentProfile({
        store,
        platformStore,
        membership,
        userId: context.user.id,
        agentKey: agentMatch[1],
        input: body,
        now: nowIso(),
      });
      const payload = await buildAgentCenter({ store, platformStore, membership, options });
      return json({
        ok: true,
        agent: payload.agents.find((agent) => agent.key === agentMatch[1]) || null,
      });
    }
    if (agentMatch && method === "DELETE") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      await removeAgent({
        store,
        platformStore,
        membership,
        userId: context.user.id,
        agentKey: agentMatch[1],
        confirmName: body.confirmName,
        now: nowIso(),
      });
      const payload = await buildAgentCenter({ store, platformStore, membership, options });
      return json({ ok: true, deleted: true, agents: payload.agents });
    }

    /* ------------------------------------------------------ AI budget */

    if (path === "/api/business/ai-budget" && method === "GET") {
      requirePermission(membership, "usage.read");
      return json({ ok: true, budget: await budgetView(platformStore, membership.business_id) });
    }
    if (path === "/api/business/ai-budget" && method === "PUT") {
      requireOwner(membership);
      requirePermission(membership, "settings.manage");
      requireCsrf(request, context.session);
      await limit(platformStore, `ai-budget:${membership.business_id}`, 20, 60_000);
      const body = await readJson(request, 24 * 1024);
      const saved = await saveBudgetSettings({
        platformStore,
        businessId: membership.business_id,
        userId: context.user.id,
        input: body,
        now: nowIso(),
      });
      await store.audit({
        actorUserId: context.user.id,
        businessId: membership.business_id,
        action: "ai.budget_updated",
        targetType: "ai_budget",
        targetId: membership.business_id,
        metadata: {
          dailyTokenLimit: saved.settings.dailyTokenLimit,
          dailyRequestLimit: saved.settings.dailyRequestLimit,
          minuteTokenLimit: saved.settings.minuteTokenLimit,
          minuteRequestLimit: saved.settings.minuteRequestLimit,
          monthlyTokenLimit: saved.settings.monthlyTokenLimit,
          monthlyRequestLimit: saved.settings.monthlyRequestLimit,
          urgentReservePercent: saved.settings.urgentReservePercent,
          agents: saved.settings.agents.map((agent) => ({
            key: agent.key,
            dailyTokenLimit: agent.dailyTokenLimit,
            dailyRequestLimit: agent.dailyRequestLimit,
            priority: agent.priority,
          })),
        },
        now: nowIso(),
      });
      return json({
        ok: true,
        budget: await budgetView(platformStore, membership.business_id),
        saved: { oversubscribed: saved.oversubscribed },
      });
    }
    if (path === "/api/business/ai-budget/resume" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `ai-resume:${membership.business_id}`, 10, 60_000);
      const result = await resumeQueuedTasks({
        store,
        platformStore,
        businessId: membership.business_id,
        options,
        now: nowIso(),
      });
      await store.audit({
        actorUserId: context.user.id,
        businessId: membership.business_id,
        action: "ai.queue_resumed",
        targetType: "ai_budget",
        targetId: membership.business_id,
        metadata: { attempted: result.attempted },
        now: nowIso(),
      });
      return json({
        ok: true,
        result,
        budget: await budgetView(platformStore, membership.business_id),
      });
    }
    const heldTaskResumeMatch = /^\/api\/business\/tasks\/([A-Za-z0-9-]{1,64})\/resume$/.exec(path);
    if (heldTaskResumeMatch && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `task-resume:${membership.business_id}`, 20, 60_000);
      const result = await resumeQueuedTask({
        store,
        platformStore,
        businessId: membership.business_id,
        taskId: heldTaskResumeMatch[1],
        options,
        now: nowIso(),
      });
      return json(result, result.ok ? 201 : 202);
    }

    /* ------------------------------------------------------ task lifecycle */

    const taskMatch = /^\/api\/business\/tasks\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (taskMatch && method === "GET") {
      requirePermission(membership, "tasks.read");
      return json({
        ok: true,
        task: await taskDetail({ store, platformStore, membership, taskId: taskMatch[1] }),
      });
    }
    const taskCancelMatch = /^\/api\/business\/tasks\/([A-Za-z0-9-]{1,64})\/cancel$/.exec(path);
    if (taskCancelMatch && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      return json(
        {
          ok: true,
          ...(await cancelTask({
            store,
            platformStore,
            membership,
            userId: context.user.id,
            taskId: taskCancelMatch[1],
            now: nowIso(),
          })),
        },
        202,
      );
    }
    const taskRetryMatch = /^\/api\/business\/tasks\/([A-Za-z0-9-]{1,64})\/retry$/.exec(path);
    if (taskRetryMatch && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `agent-retry:${membership.business_id}`, 20, 60_000);
      const result = await retryTask({
        store,
        platformStore,
        membership,
        user: context.user,
        taskId: taskRetryMatch[1],
        options,
        now: nowIso(),
      });
      return json(result, result.ok ? 201 : 502);
    }

    /* ------------------------------------------------------- free agent check */
    if (path === "/api/business/agents/free-check" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `free-check:${membership.business_id}`, 6, 60_000);
      const body = await readJson(request, 8 * 1024);
      const agents = await store.listBusinessAgents(membership.business_id);
      const agent = agents.find((row) => row.id === body.agentId);
      if (!agent) throw new TenantError("AGENT_NOT_FOUND", "This agent is not stored here.", 404);
      const [configs, tasks, ai] = await Promise.all([
        platformStore.listAgentConfigs(membership.business_id).catch(() => []),
        store.listBusinessTasks(membership.business_id, 100).catch(() => []),
        Promise.resolve(options.getBusinessAiStatus?.() || null),
      ]);
      const config = configs.find((row) => row.agent_key === agent.agent_key) || null;
      const aiState = ai?.ai || ai || {};
      const enabled = Boolean(agent.enabled) && Number(agent.platform_disabled || 0) === 0 &&
        (config ? Number(config.enabled) !== 0 : true);
      const failed = tasks.filter((task) => task.status === "failed").length;
      const checks = [
        { label: "Agent record", ok: true, detail: `${agent.name} · ${agent.agent_key}` },
        {
          label: "Effective state",
          ok: enabled,
          detail: enabled ? "On duty" : "Paused by workspace or platform policy",
        },
        {
          label: "AI provider",
          ok: Boolean(aiState.configured),
          detail: aiState.configured
            ? `${aiState.providerLabel || aiState.provider || "Claude"} · ${aiState.model || "default model"}`
            : "Not configured. Add the Claude key in Keys.",
        },
        {
          label: "Workspace tasks",
          ok: true,
          detail: `${tasks.length} stored · ${failed} failed`,
        },
        {
          label: "Tenant instructions",
          ok: true,
          detail: config?.instructions
            ? `${String(config.instructions).length} characters stored`
            : "No tenant instructions stored",
        },
      ];
      const now = nowIso();
      await platformStore.recordAgentEvent({
        businessId: membership.business_id,
        agentId: agent.id,
        agentKey: agent.agent_key,
        stage: "agent.free_check",
        status: "completed",
        detail: `Free check by owner: ${checks.filter((check) => check.ok).length}/${checks.length} passed. No provider call, no tokens.`,
        payload: { source: "free_check", checks },
        now,
      });
      return json({
        ok: true,
        agent: { id: agent.id, key: agent.agent_key, name: agent.name },
        checks,
        checkedAt: now,
        tokens: 0,
      });
    }

    /* ------------------------------------------------------- Claude wallet */
    if (path === "/api/business/claude-wallet" && method === "GET") {
      requireOwner(membership);
      requirePermission(membership, "settings.manage");
      /* The wallet is the agency's account-wide Kunavo balance. A customer
         workspace owner must never read it. */
      const platformOwner =
        context.user?.platform_role === "platform_owner" ||
        context.user?.platformRole === "platform_owner";
      if (!platformOwner) {
        throw new TenantError(
          "FORBIDDEN",
          "Only the platform owner can read the Claude wallet.",
          403,
        );
      }
      const wallet = await loadClaudeWallet({
        env,
        refresh: url.searchParams.get("refresh") === "1",
      });
      return json(wallet);
    }

    /* ------------------------------------------------------------ assistant */

    if (path === "/api/business/assistant/history" && method === "GET") {
      requirePermission(membership, "tasks.read");
      return json(await assistantHistory({ platformStore, membership }));
    }
    if (path === "/api/business/assistant/attachments" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `attachments:${membership.business_id}`, 20, 60_000);
      const body = await readJson(request, 4 * 1024 * 1024);
      const attachment = await storeAssistantAttachment({
        platformStore,
        membership,
        user: context.user,
        body,
        now: nowIso(),
      });
      return json({ ok: true, attachment }, 201);
    }
    if (path === "/api/business/assistant" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "ai.execute");
      requireCsrf(request, context.session);
      await limit(platformStore, `assistant:${membership.business_id}`, 12, 60_000);
      const body = await readJson(request, 12 * 1024);
      const result = await handleAssistantInstruction({
        store,
        platformStore,
        env,
        membership,
        user: context.user,
        instruction: body.instruction,
        attachmentIds: body.attachmentIds,
        options,
        now: nowIso(),
      });
      const status = result.ok ? 200 : ASSISTANT_ERROR_STATUS[result.code] || 502;
      return json(
        result.ok
          ? result
          : {
              ...result,
              error: {
                code: result.code || "AI_ENGINE_ERROR",
                message:
                  result.message || "The command layer could not complete the instruction.",
              },
            },
        status,
      );
    }

    /* ------------------------------------------- n8n Automation Center */

    if (path === "/api/business/n8n/overview" && method === "GET") {
      requirePermission(membership, "settings.manage");
      if (url.searchParams.get("refresh") === "1") {
        await limit(platformStore, `n8n-read:${membership.business_id}`, 12, 60_000);
      }
      return json(
        await n8nWorkCenter({
          platformStore,
          env,
          businessId: membership.business_id,
          refresh: url.searchParams.get("refresh") === "1",
          now: nowIso(),
        }),
      );
    }

    if (path === "/api/business/n8n/sync" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `n8n-sync:${membership.business_id}`, 6, 60_000);
      return json(
        await n8nWorkCenter({
          platformStore,
          env,
          businessId: membership.business_id,
          refresh: true,
          now: nowIso(),
        }),
      );
    }

    const centerWorkflowMatch = /^\/api\/business\/n8n\/center\/workflows\/([A-Za-z0-9_-]{1,64})$/.exec(
      path,
    );
    if (centerWorkflowMatch && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await remoteWorkflowDetail({
          platformStore,
          env,
          businessId: membership.business_id,
          remoteId: centerWorkflowMatch[1],
          now: nowIso(),
        }),
      );
    }

    const centerActiveMatch =
      /^\/api\/business\/n8n\/center\/workflows\/([A-Za-z0-9_-]{1,64})\/active$/.exec(path);
    if (centerActiveMatch && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `n8n-toggle:${membership.business_id}`, 20, 60_000);
      const body = await readJson(request, 4 * 1024);
      if (typeof body?.active !== "boolean") {
        throw new TenantError("N8N_ACTIVE_REQUIRED", "Send active: true or active: false.", 400);
      }
      return json(
        await setRemoteWorkflowActive({
          platformStore,
          store,
          env,
          businessId: membership.business_id,
          userId: context.user.id,
          remoteId: centerActiveMatch[1],
          active: body.active,
          now: nowIso(),
        }),
      );
    }

    const centerExecutionMatch =
      /^\/api\/business\/n8n\/center\/executions\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (centerExecutionMatch && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await remoteExecutionDetail({
          platformStore,
          env,
          businessId: membership.business_id,
          executionId: centerExecutionMatch[1],
          now: nowIso(),
        }),
      );
    }

    if (path === "/api/business/vps/metrics" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(await vpsOverview({ platformStore, businessId: membership.business_id }));
    }

    if (path === "/api/business/vps/metrics/token" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `metrics-token:${membership.business_id}`, 4, 60_000);
      const issued = await issueMetricsToken({
        platformStore,
        businessId: membership.business_id,
        now: nowIso(),
      });
      const origin = String(env?.APP_ORIGIN || "").replace(/\/+$/, "");
      return json({
        ok: true,
        ...issued,
        workspace: membership.business_id,
        url: `${origin}/api/vps/metrics?workspace=${membership.business_id}`,
        script: "deploy/vps/avenoris-metrics.sh",
        cron: "*/5 * * * * AVENORIS_METRICS_URL='<url>' AVENORIS_METRICS_KEY='<key>' /usr/local/bin/avenoris-metrics.sh >/dev/null 2>&1",
      });
    }

    /* ---------------------------------------------------------- n8n API */

    if (path === "/api/business/n8n/api/status" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(await n8nApiStatus({ platformStore, env, businessId: membership.business_id }));
    }

    if (path === "/api/business/n8n/operations" && method === "GET") {
      requirePermission(membership, "settings.manage");
      const rows = await platformStore.listN8nOperations(membership.business_id, 40);
      return json({ ok: true, operations: rows.map(n8nOperationView) });
    }
    const n8nOperationMatch = /^\/api\/business\/n8n\/operations\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (n8nOperationMatch && method === "GET") {
      requirePermission(membership, "settings.manage");
      const row = await platformStore.getN8nOperation(
        membership.business_id,
        n8nOperationMatch[1],
      );
      if (!row) {
        throw new TenantError("N8N_OPERATION_NOT_FOUND", "n8n operation not found.", 404);
      }
      return json({ ok: true, operation: n8nOperationView(row) });
    }

    if (path === "/api/business/n8n/api/workflows" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await listRemoteWorkflowsApi({
          platformStore,
          env,
          businessId: membership.business_id,
          cursor: clean(url.searchParams.get("cursor"), 300),
        }),
      );
    }
    if (path === "/api/business/n8n/api/workflows" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request, 256 * 1024);
      const requested = await requestN8nOperation({
        platformStore,
        store,
        env,
        membership,
        userId: context.user.id,
        kind: "create",
        input: body,
        idempotencyKey: clean(body.idempotencyKey, 120),
        now: nowIso(),
      });
      return json({ ok: true, ...requested, status: "pending_approval" }, 202);
    }

    const n8nWorkflowMatch = /^\/api\/business\/n8n\/api\/workflows\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (n8nWorkflowMatch && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await getRemoteWorkflowApi({
          platformStore,
          env,
          businessId: membership.business_id,
          workflowId: n8nWorkflowMatch[1],
        }),
      );
    }
    if (n8nWorkflowMatch && method === "PATCH") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request, 256 * 1024);
      const requested = await requestN8nOperation({
        platformStore,
        store,
        env,
        membership,
        userId: context.user.id,
        kind: "update",
        remoteId: n8nWorkflowMatch[1],
        input: body,
        now: nowIso(),
      });
      return json({ ok: true, ...requested, status: "pending_approval" }, 202);
    }
    if (n8nWorkflowMatch && method === "DELETE") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      const confirmedName = clean(body.confirmName, 120);
      if (confirmedName.length < 1) {
        throw new TenantError(
          "DELETE_CONFIRMATION_REQUIRED",
          "Type the workflow name to confirm deletion.",
          400,
        );
      }
      /* Read the live workflow before creating an approval request. A name in
         the request body is user input, so it is compared with n8n's own name,
         not stored as proof. If n8n is unreachable, deletion cannot start. */
      const remote = await getRemoteWorkflowApi({
        platformStore,
        env,
        businessId: membership.business_id,
        workflowId: n8nWorkflowMatch[1],
      });
      if (confirmedName !== String(remote.workflow?.name || "")) {
        throw new TenantError(
          "DELETE_CONFIRMATION_MISMATCH",
          "The confirmation does not match the live n8n workflow name.",
          400,
        );
      }
      const requested = await requestN8nOperation({
        platformStore,
        store,
        env,
        membership,
        userId: context.user.id,
        kind: "delete",
        remoteId: n8nWorkflowMatch[1],
        input: { confirmedName: clean(body.confirmName, 120) },
        now: nowIso(),
      });
      return json({ ok: true, ...requested, status: "pending_approval" }, 202);
    }

    const n8nWorkflowActionMatch =
      /^\/api\/business\/n8n\/api\/workflows\/([A-Za-z0-9_-]{1,64})\/(activate|deactivate|execute)$/.exec(path);
    if (n8nWorkflowActionMatch && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      const kind = n8nWorkflowActionMatch[2];
      const requested = await requestN8nOperation({
        platformStore,
        store,
        env,
        membership,
        userId: context.user.id,
        kind,
        remoteId: n8nWorkflowActionMatch[1],
        input: body,
        idempotencyKey: clean(body.idempotencyKey, 120),
        now: nowIso(),
      });
      return json({ ok: true, ...requested, status: "pending_approval" }, 202);
    }

    if (path === "/api/business/n8n/api/executions" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await listRemoteExecutionsApi({
          platformStore,
          env,
          businessId: membership.business_id,
          limit: Number(url.searchParams.get("limit")) || 25,
          workflowId: clean(url.searchParams.get("workflowId"), 64),
          status: clean(url.searchParams.get("status"), 40),
          cursor: clean(url.searchParams.get("cursor"), 300),
        }),
      );
    }
    const n8nExecutionMatch = /^\/api\/business\/n8n\/api\/executions\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (n8nExecutionMatch && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json(
        await getRemoteExecutionApi({
          platformStore,
          env,
          businessId: membership.business_id,
          executionId: n8nExecutionMatch[1],
        }),
      );
    }
    const n8nExecutionActionMatch =
      /^\/api\/business\/n8n\/api\/executions\/([A-Za-z0-9_-]{1,64})\/(retry|stop)$/.exec(path);
    if (n8nExecutionActionMatch && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      const requested = await requestN8nOperation({
        platformStore,
        store,
        env,
        membership,
        userId: context.user.id,
        kind: n8nExecutionActionMatch[2],
        remoteId: n8nExecutionActionMatch[1],
        input: body,
        now: nowIso(),
      });
      return json({ ok: true, ...requested, status: "pending_approval" }, 202);
    }

    return null;
  } catch (error) {
    if (
      error instanceof TenantError ||
      error instanceof AgentCenterError ||
      error instanceof AssistantError ||
      typeof error?.status === "number"
    ) {
      return errorJson(error);
    }
    return errorJson(
      Object.assign(new Error("The agent request could not be completed."), {
        code: "AGENT_CENTER_ERROR",
        status: 500,
      }),
    );
  }
}

/* Called from the approval decision path so an approved n8n operation runs
   exactly once, at the execution boundary, and a rejection never reaches n8n. */
export async function decideN8nOperation({
  store,
  platformStore,
  env,
  businessId,
  taskId,
  decision,
  userId,
  now = nowIso(),
}) {
  const pending = await platformStore.getN8nOperationByApprovalTask(businessId, taskId);
  if (!pending) return null;
  if (decision !== "approve") {
    return denyN8nOperation({
      platformStore,
      store,
      businessId,
      operationId: pending.id,
      userId,
      now,
    });
  }
  return executeN8nOperation({
    platformStore,
    store,
    env,
    businessId,
    operationId: pending.id,
    userId,
    now,
  });
}
