/* Read-only Bot City projection built exclusively from stored tenant data.
   It never moves agents, invents progress or exposes prompts/provider secrets. */

import { agentIsEnabled } from "./store.js";

function agentCatalogById(options) {
  if (typeof options.getAgentCatalog !== "function") return new Map();
  const catalog = options.getAgentCatalog();
  return new Map((Array.isArray(catalog) ? catalog : []).map((agent) => [agent.id, agent]));
}

function botCityStatus(enabled, agentTasks) {
  if (!enabled) return "paused";
  if (agentTasks.some((task) => task.status === "needs_approval")) return "attention";
  if (agentTasks.some((task) => task.status === "queued" || task.status === "running")) {
    return "working";
  }
  return "idle";
}

function taskApproval(task) {
  if (!task?.approval_json) return null;
  try {
    return JSON.parse(task.approval_json);
  } catch {
    return null;
  }
}

function botCityTask(task) {
  if (!task) return null;
  const approval = taskApproval(task);
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    approval,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
  };
}

export async function buildBotCityProjection(store, membership, options) {
  const [agents, tasks, activity] = await Promise.all([
    store.listBusinessAgents(membership.business_id),
    store.listBusinessTasks(membership.business_id, 100),
    store.listBusinessActivity(membership.business_id, 12),
  ]);
  const catalog = agentCatalogById(options);
  const agentsPayload = agents.map((agent) => {
    const agentTasks = tasks.filter((task) => task.agent_id === agent.id);
    const profile = catalog.get(agent.agent_key) ?? {};
    const platformPaused = Number(agent.platform_disabled || 0) === 1;
    const effectiveEnabled = agentIsEnabled(agent) && profile.enabled !== false;
    const approvalTask = agentTasks.find((task) => task.status === "needs_approval");
    const activeTask =
      approvalTask ??
      agentTasks.find((task) => task.status === "queued" || task.status === "running");
    const lastActivityAt = agentTasks.reduce(
      (latest, task) => (!latest || task.updated_at > latest ? task.updated_at : latest),
      null,
    );
    return {
      id: agent.id,
      key: agent.agent_key,
      name: agent.name,
      role: profile.role ?? null,
      enabled: effectiveEnabled,
      storedEnabled: Boolean(agent.enabled),
      platformPaused,
      policyDisabled: profile.policyDisabled === true,
      status: botCityStatus(effectiveEnabled, agentTasks),
      available: effectiveEnabled,
      capabilities: Array.isArray(profile.capabilities) ? profile.capabilities : [],
      permissions: Array.isArray(profile.permissions) ? profile.permissions : [],
      currentTask: botCityTask(activeTask),
      approvalTask: botCityTask(approvalTask),
      recentTasks: agentTasks.slice(0, 5).map(botCityTask),
      approvalRequired: Boolean(approvalTask),
      recentFailedExecutions: agentTasks.filter(
        (task) => task.status === "failed" && taskApproval(task)?.decision !== "reject",
      ).length,
      recentRejectedApprovals: agentTasks.filter(
        (task) => task.status === "failed" && taskApproval(task)?.decision === "reject",
      ).length,
      lastActivityAt,
      taskCountInWindow: agentTasks.length,
    };
  });

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    business: {
      id: membership.business_id,
      name: membership.name,
      slug: membership.slug,
      industry: membership.industry,
      status: membership.business_status,
    },
    historyWindow: 100,
    fieldAvailability: {
      agentIdentity: true,
      agentNamesAndRoles: true,
      agentStatus: "derived from stored enabled state, server policy and task statuses",
      currentTask:
        "the approval task when attention is required, otherwise the newest queued or running task",
      taskProgress: false,
      capabilities: "from the server-side agent registry",
      executionHistory: "recent tasks in the 100-row tenant task window",
      agentActivityEvents: false,
      availability: "derived from stored enabled state plus server AI policy",
      agentManagement: false,
      approvalRequiredEvents: "derived from stored needs_approval tasks",
      failedExecutions:
        "provider/engine failures within the 100-row task window; rejected approvals are counted separately",
      businessOwnership: true,
    },
    agents: agentsPayload,
    recentActivity: activity.map((event) => ({
      id: event.id,
      kind: event.kind,
      detail: event.detail,
      createdAt: event.created_at,
      agentId: null,
    })),
  };
}
