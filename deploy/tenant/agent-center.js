/* Agent Center: tenant-owned agents, real task execution, cancellation,
   retries and the append-only execution timeline.

   Every function here receives a membership resolved from the session. A
   business id is never accepted from the browser. The module never invents a
   stage: an event is written only when the executor actually reaches that
   transition. A provider failure closes the task and records the failure. */

import { PERMISSION_LEVEL_TOOLS, effectiveTools } from "./tools.js";
import { denyN8nOperation } from "./n8n-api.js";
import { MAX_QUEUED_ATTEMPTS } from "./ai-budget.js";

export class AgentCenterError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "AgentCenterError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/* A permission level is a server-side tool ceiling. A tenant may request a
   narrower tool list, never a wider one, and the platform catalog still has
   the final say. Approval requirements come from the tool catalog, so a level
   can never remove an approval gate. */
export const AGENT_PERMISSION_LEVELS = Object.freeze({
  read_only: {
    id: "read_only",
    label: "Read-only research",
    description: "Search stored business knowledge and read the business profile. No external effect.",
    tools: PERMISSION_LEVEL_TOOLS.read_only,
    approvalTriggers: ["send", "publish", "delete"],
  },
  drafting: {
    id: "drafting",
    label: "Drafting assistant",
    description: "Read tenant knowledge and produce drafts. No external effect.",
    tools: PERMISSION_LEVEL_TOOLS.drafting,
    approvalTriggers: ["send", "publish", "delete", "payment"],
  },
  workflow_operator: {
    id: "workflow_operator",
    label: "Workflow operator",
    description:
      "Draft and trigger registered n8n workflows. Every trigger requires owner approval.",
    tools: PERMISSION_LEVEL_TOOLS.workflow_operator,
    approvalTriggers: ["send", "publish", "delete", "activate", "execute"],
  },
  external_actions: {
    id: "external_actions",
    label: "External communications",
    description:
      "Email, calendar, CRM, WhatsApp and webhook tools. Each write is approval-gated.",
    tools: PERMISSION_LEVEL_TOOLS.external_actions,
    approvalTriggers: ["send", "publish", "delete", "book", "refund"],
  },
  developer: {
    id: "developer",
    label: "Developer / computer use",
    description:
      "Configured API calls and isolated computer-use sessions. High-risk actions stay approval-gated.",
    tools: PERMISSION_LEVEL_TOOLS.developer,
    approvalTriggers: ["deploy", "merge", "production", "delete", "force push"],
  },
});

export const AGENT_PERMISSION_LEVEL_IDS = Object.freeze(
  Object.keys(AGENT_PERMISSION_LEVELS),
);

export function permissionLevel(level) {
  return AGENT_PERMISSION_LEVELS[level] || AGENT_PERMISSION_LEVELS.read_only;
}

export function permissionLevelId(value) {
  return AGENT_PERMISSION_LEVEL_IDS.includes(value) ? value : "";
}

/* The effective tool list for one agent. `profile` may be a custom agent's
   stored platform ceiling; a built-in agent uses AGENT_TOOL_DEFAULTS. */
export function agentToolPolicy({ agentKey, profile, configRow }) {
  const platformAllowed = profile?.is_custom
    ? PERMISSION_LEVEL_TOOLS[profile.permission_level] || PERMISSION_LEVEL_TOOLS.read_only
    : undefined;
  return effectiveTools({ agentKey, configRow, platformAllowed });
}

function safeJson(value, fallback) {
  try {
    const parsed = JSON.parse(value ?? "");
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function taskStatusView(task, runtime) {
  if (!task) return "unknown";
  if (runtime?.cancelled_at) return "cancelled";
  if (runtime?.cancel_requested_at && task.status === "running") return "cancelling";
  return task.status;
}

function eventCursor(row) {
  if (!row?.created_at) return null;
  const seq = Number(row.event_seq);
  return Number.isFinite(seq) && seq >= 0
    ? `${row.created_at}|${String(seq).padStart(12, "0")}`
    : `${row.created_at}|000000000000`;
}

export function eventView(row) {
  return {
    id: row.id,
    agentId: row.agent_id,
    agentKey: row.agent_key,
    taskId: row.task_id,
    runKind: row.run_kind,
    runId: row.run_id,
    stage: row.stage,
    status: row.status,
    detail: row.detail,
    payload: safeJson(row.payload_json, {}),
    createdAt: row.created_at,
    cursor: eventCursor(row),
  };
}

export function taskRuntimeView(row) {
  if (!row) return null;
  return {
    attempt: Number(row.attempt || 1),
    retryOf: row.retry_of,
    parentTaskId: row.parent_task_id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    cancelRequestedAt: row.cancel_requested_at,
    cancelledAt: row.cancelled_at,
    modelProvider: row.model_provider,
    modelName: row.model_name,
    correlationId: row.correlation_id,
  };
}

export function taskView(task, runtime, approval) {
  return {
    id: task.id,
    agentId: task.agent_id,
    title: task.title,
    status: taskStatusView(task, runtime),
    rawStatus: task.status,
    output: task.output,
    approval,
    cancelled: Boolean(approval?.cancelled),
    createdAt: task.created_at,
    updatedAt: task.updated_at,
    runtime: taskRuntimeView(runtime),
  };
}

const BUILT_IN_KEYS = new Set([
  "research",
  "assistant",
  "sales",
  "operations",
  "developer",
  "support",
  "scheduling",
]);

export { BUILT_IN_KEYS };

export function agentStatus({ enabled, platformPaused, profile, tasks }) {
  if (!enabled || platformPaused) return "paused";
  const active = tasks.filter(
    (task) => task.status === "queued" || task.status === "running",
  );
  if (tasks.some((task) => task.status === "needs_approval")) return "attention";
  if (active.length) return "working";
  if (profile?.maxed) return "paused";
  return "idle";
}

export function agentCenterAgent({
  agent,
  profile,
  configRow,
  catalogEntry,
  tasks,
  events,
  usage,
  nowMs,
}) {
  const platformPaused = Number(agent.platform_disabled || 0) === 1;
  const tenantEnabled = Boolean(agent.enabled) && (configRow ? Number(configRow.enabled) !== 0 : true);
  const effectiveEnabled = tenantEnabled && !platformPaused;
  const isCustom = Boolean(profile?.is_custom) || !BUILT_IN_KEYS.has(agent.agent_key);
  const level = permissionLevel(profile?.permission_level || (isCustom ? "read_only" : "drafting"));
  const activeTask =
    tasks.find((task) => task.status === "needs_approval") ||
    tasks.find((task) => task.status === "running") ||
    tasks.find((task) => task.status === "queued") ||
    null;
  const lastEvent = events[0] || null;
  const startedAt =
    activeTask && activeTask.status === "running"
      ? activeTask.__startedAt || null
      : null;
  return {
    id: agent.id,
    key: agent.agent_key,
    name: agent.name,
    role: profile?.role_label || catalogEntry?.role || "Specialist",
    description: profile?.description || "",
    custom: isCustom,
    enabled: effectiveEnabled,
    tenantEnabled,
    platformPaused,
    status: agentStatus({
      enabled: effectiveEnabled,
      platformPaused,
      tasks,
    }),
    permissionLevel: level.id,
    permissionLabel: level.label,
    model: {
      provider: profile?.model_provider || null,
      name: profile?.model_name || null,
      policy: profile?.model_name ? "agent_override" : "platform_default",
    },
    instructions: configRow?.instructions || "",
    tools: agentToolPolicy({ agentKey: agent.agent_key, profile, configRow }),
    capabilities:
      catalogEntry?.capabilities ||
      (isCustom && profile?.description ? [profile.description] : []),
    maxDailyTasks: Number(profile?.daily_task_limit || 0),
    dailyTaskCount: Number(profile?.daily_task_count || 0),
    currentTask: activeTask
      ? {
          id: activeTask.id,
          title: activeTask.title,
          status: activeTask.status,
          startedAt,
          runningForMs: startedAt ? Math.max(0, nowMs - Date.parse(startedAt)) : null,
          stage: lastEvent?.stage || null,
        }
      : null,
    lastEvent: lastEvent ? eventView(lastEvent) : null,
    lastActivityAt: tasks[0]?.updated_at || null,
    usage: usage || { requests: 0, totalTokens: 0, costMicros: null },
    workflowCount: Number(profile?.workflow_count || 0),
  };
}

function parseApproval(task) {
  return task?.approval_json ? safeJson(task.approval_json, null) : null;
}

/* Full Agent Center payload. Everything is read from stored rows; counts are
   scoped to this tenant by the store. */
export async function buildAgentCenter({
  store,
  platformStore,
  membership,
  options = {},
}) {
  const businessId = membership.business_id;
  const now = new Date();
  const nowIso = now.toISOString();
  const dayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
  const [agents, profiles, configs, tasks, events, usageRows, workflows] = await Promise.all([
    store.listBusinessAgents(businessId),
    platformStore.listAgentProfiles(businessId).catch(() => []),
    platformStore.listAgentConfigs(businessId).catch(() => []),
    store.listBusinessTasks(businessId, 100),
    platformStore.listAgentEvents(businessId, { limit: 200 }).catch(() => []),
    store.listBusinessUsage(businessId).catch(() => []),
    store.listBusinessWorkflows(businessId).catch(() => []),
  ]);
  const catalog =
    typeof options.getAgentCatalog === "function" ? options.getAgentCatalog() : [];
  const catalogByKey = new Map((Array.isArray(catalog) ? catalog : []).map((row) => [row.id, row]));
  const profileByKey = new Map(profiles.map((row) => [row.agent_key, row]));
  const configByKey = new Map(configs.map((row) => [row.agent_key, row]));

  const eventsByKey = new Map();
  for (const event of events) {
    if (!eventsByKey.has(event.agent_key)) eventsByKey.set(event.agent_key, []);
    eventsByKey.get(event.agent_key).push(event);
  }
  const usageByKey = new Map();
  for (const row of usageRows) {
    const agent = agents.find((candidate) => candidate.id === row.agent_id);
    if (!agent) continue;
    const current = usageByKey.get(agent.agent_key) || {
      requests: 0,
      totalTokens: 0,
      costMicros: 0,
      priced: true,
    };
    current.requests += 1;
    current.totalTokens += Number(row.total_tokens || 0);
    if (Number.isFinite(Number(row.cost_micros))) current.costMicros += Number(row.cost_micros);
    usageByKey.set(agent.agent_key, current);
  }

  const taskRowsByKey = new Map();
  for (const task of tasks) {
    const agent = agents.find((candidate) => candidate.id === task.agent_id);
    if (!agent) continue;
    if (!taskRowsByKey.has(agent.agent_key)) taskRowsByKey.set(agent.agent_key, []);
    taskRowsByKey.get(agent.agent_key).push(task);
  }

  const built = [];
  for (const agent of agents) {
    const profileRow = profileByKey.get(agent.agent_key) || null;
    const createdAt = profileRow?.created_at || dayStart;
    const dayStartIso = createdAt > dayStart ? createdAt : dayStart;
    const agentTasks = (taskRowsByKey.get(agent.agent_key) || []).map((task) => {
      const approval = parseApproval(task);
      return { ...task, approval, status: taskStatusView(task, null) };
    });
    const dailyCount = await platformStore
      .countAgentTasksToday(businessId, agent.agent_key, dayStartIso)
      .catch(() => 0);
    const profile = {
      ...(profileRow || {}),
      daily_task_count: dailyCount,
      maxed:
        Number(profileRow?.daily_task_limit || 0) > 0 && dailyCount >= Number(profileRow.daily_task_limit),
      workflow_count: workflows.filter((workflow) =>
        (workflow.steps || []).some((step) => step.agentKey === agent.agent_key),
      ).length,
    };
    const currentTask = agentTasks.find(
      (task) => task.status === "running" || task.status === "queued" || task.status === "needs_approval",
    );
    let startedAt = null;
    if (currentTask && currentTask.status === "running") {
      const runtime = await platformStore.getTaskRuntime(businessId, currentTask.id).catch(() => null);
      startedAt = runtime?.started_at || null;
    }
    const view = agentCenterAgent({
      agent,
      profile,
      configRow: configByKey.get(agent.agent_key) || null,
      catalogEntry: catalogByKey.get(agent.agent_key) || null,
      tasks: agentTasks,
      events: (eventsByKey.get(agent.agent_key) || []).slice().reverse(),
      usage: usageByKey.get(agent.agent_key) || { requests: 0, totalTokens: 0, costMicros: null },
      nowMs: now.getTime(),
    });
    if (view.currentTask) view.currentTask.startedAt = startedAt;
    if (view.currentTask && !view.currentTask.startedAt) view.currentTask.runningForMs = null;
    built.push(view);
  }

  const recentEvents = events
    .slice()
    .sort((left, right) => (left.created_at < right.created_at ? 1 : -1))
    .slice(0, 60)
    .map(eventView);

  /* The workforce switch is not a second stored preference. It reports the
     same enable flags the executor reads, so the switch and the execution
     boundary can never disagree. A platform pause is never counted as on. */
  const switchable = built.filter((agent) => !agent.platformPaused);
  const onCount = switchable.filter((agent) => agent.tenantEnabled).length;

  return {
    ok: true,
    generatedAt: nowIso,
    business: {
      id: businessId,
      name: membership.name,
      slug: membership.slug,
      industry: membership.industry,
      status: membership.business_status,
    },
    agents: built,
    workspace: {
      agentsTotal: built.length,
      agentsSwitchable: switchable.length,
      agentsOn: onCount,
      state: switchable.length === 0 ? "unavailable" : onCount > 0 ? "on" : "off",
    },
    recentEvents,
    fieldAvailability: {
      agents: "stored tenant agent rows plus agent_profiles and agent_configs",
      liveStatus: "derived from stored task and execution-event rows",
      timeline: "agent_events, written by the executor only at real transitions",
      cancellation:
        "queued tasks stop immediately; a running provider call is stopped at the next execution boundary",
      progressPercent: false,
      costs: "only priced provider attempts are summed; unpriced calls are excluded",
    },
    permissionLevels: AGENT_PERMISSION_LEVEL_IDS.map((id) => ({
      ...AGENT_PERMISSION_LEVELS[id],
      tools: [...AGENT_PERMISSION_LEVELS[id].tools],
    })),
    limits: {
      maxAgents: 24,
      maxCustomAgents: 12,
      maxInstructions: 4000,
      maxDescription: 500,
    },
  };
}

/* --------------------------------------------------------------- mutations */

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function slugKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export async function createAgent({
  store,
  platformStore,
  membership,
  userId,
  input,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const name = cleanText(input?.name, 60);
  if (name.length < 2) {
    throw new AgentCenterError("INVALID_AGENT_NAME", "An agent name of 2–60 characters is required.", 400);
  }
  const roleLabel = cleanText(input?.role, 80) || "Custom specialist";
  const description = cleanText(input?.description, 500);
  const instructions = cleanText(input?.instructions, 4000);
  const levelId = permissionLevelId(input?.permissionLevel);
  if (!levelId) {
    throw new AgentCenterError(
      "INVALID_PERMISSION_LEVEL",
      `Choose one of: ${AGENT_PERMISSION_LEVEL_IDS.join(", ")}.`,
      400,
    );
  }
  const requestedKey = slugKey(input?.key) || slugKey(name);
  if (!requestedKey) {
    throw new AgentCenterError("INVALID_AGENT_KEY", "A valid agent key could not be derived.", 400);
  }
  if (BUILT_IN_KEYS.has(requestedKey)) {
    throw new AgentCenterError(
      "AGENT_KEY_RESERVED",
      "That key belongs to a platform specialist. Choose another key.",
      409,
    );
  }
  const agents = await store.listBusinessAgents(businessId);
  if (agents.length >= 24) {
    throw new AgentCenterError("AGENT_LIMIT_REACHED", "A workspace can have at most 24 agents.", 409);
  }
  if (agents.some((row) => row.agent_key === requestedKey)) {
    throw new AgentCenterError("AGENT_EXISTS", "An agent with that key already exists.", 409);
  }
  const customCount = (await platformStore.listAgentProfiles(businessId)).filter(
    (row) => Number(row.is_custom) === 1,
  ).length;
  if (customCount >= 12) {
    throw new AgentCenterError(
      "CUSTOM_AGENT_LIMIT_REACHED",
      "A workspace can have at most 12 custom agents.",
      409,
    );
  }
  const level = permissionLevel(levelId);
  const requestedTools = Array.isArray(input?.tools) ? input.tools : null;
  const tools = requestedTools
    ? level.tools.filter((tool) => requestedTools.includes(tool))
    : [...level.tools];
  const modelProvider = cleanText(input?.modelProvider, 64) || null;
  const modelName = cleanText(input?.modelName, 120) || null;
  const dailyTaskLimit = Math.min(
    Math.max(Number(input?.dailyTaskLimit) || 0, 0),
    500,
  );
  const profileId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  await store.batch([
    store.stmt(
      `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
       VALUES (?, ?, ?, ?, 0, '{}', ?)`,
      agentId,
      businessId,
      requestedKey,
      name,
      now,
    ),
    store.stmt(
      `INSERT INTO agent_configs
         (id, business_id, agent_key, instructions, allowed_tools_json, enabled, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      profileId,
      businessId,
      requestedKey,
      instructions,
      JSON.stringify(tools),
      userId,
      now,
      now,
    ),
  ]);
  await platformStore.upsertAgentProfile({
    businessId,
    agentKey: requestedKey,
    description,
    roleLabel,
    permissionLevel: levelId,
    modelProvider,
    modelName,
    dailyTaskLimit,
    isCustom: true,
    userId,
    now,
  });
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "agent.created",
    targetType: "agent",
    targetId: requestedKey,
    metadata: { name, permissionLevel: levelId, tools, enabled: false },
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId: userId,
    kind: "system",
    detail: `Agent created: ${name}`,
    now,
  });
  await platformStore.recordAgentEvent({
    businessId,
    agentId,
    agentKey: requestedKey,
    stage: "agent.created",
    status: "info",
    detail: `${name} was created with ${level.label} permissions and starts paused.`,
    payload: { permissionLevel: levelId, tools, enabled: false },
    now,
  });
  return requestedKey;
}

export async function updateAgentProfile({
  store,
  platformStore,
  membership,
  userId,
  agentKey,
  input,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const agent = (await store.listBusinessAgents(businessId)).find(
    (row) => row.agent_key === agentKey,
  );
  if (!agent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "Agent not found in this workspace.", 404);
  }
  const existingProfile = await platformStore.getAgentProfile(businessId, agentKey);
  const isCustom = Boolean(existingProfile?.is_custom) || !BUILT_IN_KEYS.has(agentKey);
  const currentLevel = permissionLevel(existingProfile?.permission_level || (isCustom ? "read_only" : "drafting"));
  const levelId = input?.permissionLevel === undefined
    ? currentLevel.id
    : permissionLevelId(input.permissionLevel);
  if (!levelId) {
    throw new AgentCenterError("INVALID_PERMISSION_LEVEL", "Choose a supported permission level.", 400);
  }
  if (!isCustom && levelId !== currentLevel.id) {
    /* A built-in specialist's platform ceiling is fixed. Widening it from the
       tenant would let a preset agent exceed its reviewed policy. */
    throw new AgentCenterError(
      "AGENT_POLICY_FIXED",
      "Built-in specialists have a fixed platform permission level. Create a custom agent for a different ceiling.",
      409,
    );
  }
  const level = permissionLevel(levelId);
  const configRow = await platformStore.getAgentConfig(businessId, agentKey);
  let storedTools = [];
  try {
    storedTools = JSON.parse(configRow?.allowed_tools_json || "[]");
  } catch {
    storedTools = [];
  }
  const requestedTools = Array.isArray(input?.tools)
    ? input.tools
    : storedTools.length
      ? storedTools
      : level.tools;
  const tools = level.tools.filter((tool) => requestedTools.includes(tool));
  const name = input?.name === undefined ? agent.name : cleanText(input.name, 60);
  if (name.length < 2) {
    throw new AgentCenterError("INVALID_AGENT_NAME", "An agent name of 2–60 characters is required.", 400);
  }
  const description =
    input?.description === undefined
      ? existingProfile?.description || ""
      : cleanText(input.description, 500);
  const roleLabel =
    input?.role === undefined
      ? existingProfile?.role_label || ""
      : cleanText(input.role, 80);
  const modelProvider =
    input?.modelProvider === undefined
      ? existingProfile?.model_provider || null
      : cleanText(input.modelProvider, 64) || null;
  const modelName =
    input?.modelName === undefined
      ? existingProfile?.model_name || null
      : cleanText(input.modelName, 120) || null;
  const dailyTaskLimit =
    input?.dailyTaskLimit === undefined
      ? Number(existingProfile?.daily_task_limit || 0)
      : Math.min(Math.max(Number(input.dailyTaskLimit) || 0, 0), 500);
  const instructions =
    input?.instructions === undefined
      ? configRow?.instructions || ""
      : cleanText(input.instructions, 4000);
  await store.run("UPDATE agents SET name = ? WHERE business_id = ? AND agent_key = ?", name, businessId, agentKey);
  await platformStore.upsertAgentConfig({
    id: configRow?.id || crypto.randomUUID(),
    businessId,
    agentKey,
    instructions,
    allowedTools: tools,
    enabled: configRow ? Number(configRow.enabled) !== 0 : Boolean(agent.enabled),
    userId,
    now,
  });
  await platformStore.upsertAgentProfile({
    businessId,
    agentKey,
    description,
    roleLabel,
    permissionLevel: levelId,
    modelProvider,
    modelName,
    dailyTaskLimit,
    isCustom,
    userId,
    now,
  });
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "agent.updated",
    targetType: "agent",
    targetId: agentKey,
    metadata: { name, permissionLevel: levelId, tools, modelName },
    now,
  });
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey,
    stage: "agent.updated",
    status: "info",
    detail: `${name} configuration was updated.`,
    payload: { permissionLevel: levelId, tools },
    now,
  });
  return agentKey;
}

export async function setAgentPaused({
  store,
  platformStore,
  membership,
  userId,
  agentKey,
  paused,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const agent = (await store.listBusinessAgents(businessId)).find(
    (row) => row.agent_key === agentKey,
  );
  if (!agent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "Agent not found in this workspace.", 404);
  }
  if (Number(agent.platform_disabled || 0) === 1) {
    throw new AgentCenterError(
      "AGENT_PLATFORM_PAUSED",
      "This agent is paused by the platform. A tenant cannot resume it.",
      409,
    );
  }
  await store.setAgentEnabled(businessId, agent.id, !paused, now);
  const configRow = await platformStore.getAgentConfig(businessId, agentKey);
  let tools = [];
  try {
    tools = JSON.parse(configRow?.allowed_tools_json || "[]");
  } catch {
    tools = [];
  }
  if (configRow) {
    await platformStore.upsertAgentConfig({
      id: configRow.id,
      businessId,
      agentKey,
      instructions: configRow.instructions || "",
      allowedTools: tools,
      enabled: !paused,
      userId,
      now,
    });
  }
  await store.audit({
    actorUserId: userId,
    businessId,
    action: paused ? "agent.paused" : "agent.resumed",
    targetType: "agent",
    targetId: agentKey,
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId: userId,
    kind: "system",
    detail: `${agent.name} ${paused ? "paused" : "resumed"}.`,
    now,
  });
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey,
    stage: paused ? "agent.paused" : "agent.resumed",
    status: "info",
    detail: `${agent.name} ${paused ? "was paused" : "was resumed"} by an operator.`,
    now,
  });
  return { agentKey, paused };
}

/* One operator action switches the whole workforce. It flips the stored
   `agents.enabled` and `agent_configs.enabled` flags, which are the two flags
   the executor already checks, and records one audit row plus one event per
   agent whose state actually changed. A platform pause is never cleared. */
export async function setWorkspacePaused({
  store,
  platformStore,
  membership,
  userId,
  enabled,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const agents = await store.listBusinessAgents(businessId);
  const switchable = agents.filter((agent) => Number(agent.platform_disabled || 0) !== 1);
  const target = Boolean(enabled);
  if (target && switchable.length === 0) {
    throw new AgentCenterError(
      "WORKFORCE_EMPTY",
      "No agent can be switched on in this workspace.",
      409,
    );
  }
  const changed = [];
  for (const agent of switchable) {
    const configRow = await platformStore.getAgentConfig(businessId, agent.agent_key);
    const configEnabled = configRow ? Number(configRow.enabled) !== 0 : true;
    const wasEnabled = Boolean(agent.enabled) && configEnabled;
    await store.setAgentEnabled(businessId, agent.id, target, now);
    if (configRow) {
      let tools = [];
      try {
        tools = JSON.parse(configRow.allowed_tools_json || "[]");
      } catch {
        tools = [];
      }
      await platformStore.upsertAgentConfig({
        id: configRow.id,
        businessId,
        agentKey: agent.agent_key,
        instructions: configRow.instructions || "",
        allowedTools: tools,
        enabled: target,
        userId,
        now,
      });
    }
    /* A built-in agent without a config row keeps its platform default tool
       policy. Creating an empty config row here would silently strip every
       tool from that agent, so this function only changes flags that exist. */
    if (wasEnabled === target) continue;
    changed.push(agent.agent_key);
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      stage: target ? "agent.workforce_on" : "agent.workforce_off",
      status: "info",
      detail: target
        ? `${agent.name} was switched on with the workspace workforce.`
        : `${agent.name} was switched off with the workspace workforce.`,
      payload: { changedBy: userId },
      now,
    });
  }
  await store.audit({
    actorUserId: userId,
    businessId,
    action: target ? "agents.workforce_on" : "agents.workforce_off",
    targetType: "business",
    targetId: businessId,
    metadata: { agents: changed.length, keys: changed },
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId: userId,
    kind: "system",
    detail: target
      ? `Agent workforce switched on: ${changed.length} agent${changed.length === 1 ? "" : "s"}.`
      : `Agent workforce switched off: ${changed.length} agent${changed.length === 1 ? "" : "s"}.`,
    now,
  });
  return { enabled: target, switched: changed };
}

export async function removeAgent({
  store,
  platformStore,
  membership,
  userId,
  agentKey,
  confirmName,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const agent = (await store.listBusinessAgents(businessId)).find(
    (row) => row.agent_key === agentKey,
  );
  if (!agent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "Agent not found in this workspace.", 404);
  }
  if (BUILT_IN_KEYS.has(agentKey)) {
    throw new AgentCenterError(
      "AGENT_BUILT_IN",
      "Platform specialists cannot be deleted. Pause the agent instead.",
      409,
    );
  }
  if (cleanText(confirmName, 80) !== agent.name) {
    throw new AgentCenterError(
      "AGENT_DELETE_CONFIRMATION_REQUIRED",
      "Type the exact agent name to confirm deletion.",
      400,
    );
  }
  const tasks = await store.listBusinessTasks(businessId, 100);
  const active = tasks.filter(
    (task) =>
      task.agent_id === agent.id &&
      (task.status === "queued" || task.status === "running" || task.status === "needs_approval"),
  );
  if (active.length) {
    throw new AgentCenterError(
      "AGENT_BUSY",
      "This agent still has queued, running or approval-pending tasks. Cancel them first.",
      409,
    );
  }
  await store.batch([
    store.stmt(
      "DELETE FROM agent_daily_usage WHERE business_id = ? AND agent_key = ?",
      businessId,
      agentKey,
    ),
    store.stmt(
      "DELETE FROM agent_configs WHERE business_id = ? AND agent_key = ?",
      businessId,
      agentKey,
    ),
    store.stmt(
      "DELETE FROM agent_profiles WHERE business_id = ? AND agent_key = ?",
      businessId,
      agentKey,
    ),
    store.stmt(
      "DELETE FROM agents WHERE business_id = ? AND agent_key = ?",
      businessId,
      agentKey,
    ),
  ]);
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "agent.deleted",
    targetType: "agent",
    targetId: agentKey,
    metadata: { name: agent.name },
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId: userId,
    kind: "system",
    detail: `Agent deleted: ${agent.name}. Its execution history is retained.`,
    now,
  });
  return { agentKey, deleted: true };
}

/* ---------------------------------------------------------- execution core */

const DEFAULT_AGENT = {
  key: "agent",
  name: "Avenoris agent",
  role: "Specialist",
  systemPrompt:
    "You are an Avenoris specialist. Produce a concise, decision-ready draft. Never claim an external action was executed without a tool result.",
};

function taskTitle(prompt) {
  return String(prompt || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export async function recordUsage(store, { businessId, userId, agentId, result, status, now }) {
  if (!result?.provider || !result?.model || !result?.requestId) return;
  await store.recordAiUsage({
    businessId,
    userId,
    agentId,
    provider: result.provider,
    model: result.model,
    inputTokens: result.usage?.inputTokens ?? null,
    outputTokens: result.usage?.outputTokens ?? null,
    totalTokens: result.usage?.totalTokens ?? null,
    latencyMs: result.latencyMs ?? null,
    status,
    requestId: result.requestId,
    costMicros: result.costMicros ?? null,
    costBasis: result.costBasis ?? null,
    attempts: result.attempts ?? null,
    now,
  });
}

/* Run one real task for one agent. The record is created before the provider
   call, every transition appends an event, and a failure is closed as failed
   with the sanitized provider code. */
function utcDayStart(value) {
  const date = value ? new Date(value) : new Date();
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Date(
    Date.UTC(safe.getUTCFullYear(), safe.getUTCMonth(), safe.getUTCDate()),
  ).toISOString();
}

async function assertAgentDailyLimit({ platformStore, businessId, agentKey, profile, now }) {
  const limit = Number(profile?.daily_task_limit || 0);
  if (!(limit > 0)) return null;
  const day = utcDayStart(now).slice(0, 10);
  /* One statement claims the slot. This is the admission boundary for direct
     tasks, assistant dispatch and retries, including concurrent requests. */
  const claimed = await platformStore.claimAgentDailyTask({
    businessId,
    agentKey,
    day,
    limit,
  });
  if (!claimed) {
    throw new AgentCenterError(
      "AGENT_DAILY_LIMIT_REACHED",
      `This agent reached its ${limit} task daily limit.`,
      429,
    );
  }
  return day;
}

export async function runAgentTask({
  store,
  platformStore,
  membership,
  user,
  agent,
  prompt,
  context = "",
  images = [],
  title = "",
  retryOf = null,
  parentTaskId = null,
  attempt = 1,
  clientKey = "session",
  priority = "normal",
  reuseTaskId = null,
  options = {},
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  /* The caller may have loaded the agent before another request deleted or
     paused it. Re-read it here so the execution boundary uses current state. */
  const liveAgent = (await store.listBusinessAgents(businessId)).find(
    (row) => row.agent_key === agent.agent_key,
  );
  if (!liveAgent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "Agent not found in this workspace.", 404);
  }
  agent = liveAgent;
  if (!agent.enabled || Number(agent.platform_disabled || 0) === 1) {
    throw new AgentCenterError(
      "AGENT_DISABLED",
      "This agent is paused. Resume it before assigning work.",
      409,
    );
  }
  /* Load admission inputs here, inside the execution boundary. A caller cannot
     pass a stale or widened profile, and a config pause is never skipped. */
  const currentProfile = await platformStore.getAgentProfile(businessId, agent.agent_key);
  const dailyClaimDay = await assertAgentDailyLimit({
    platformStore,
    businessId,
    agentKey: agent.agent_key,
    profile: currentProfile,
    now,
  });
  const effectiveConfig = await platformStore.getAgentConfig(businessId, agent.agent_key);
  const profile = currentProfile;
  const configRow = effectiveConfig;
  if (effectiveConfig && Number(effectiveConfig.enabled) === 0) {
    if (dailyClaimDay) {
      await platformStore.releaseAgentDailyTask({
        businessId,
        agentKey: agent.agent_key,
        day: dailyClaimDay,
      });
    }
    throw new AgentCenterError(
      "AGENT_DISABLED",
      "This agent is disabled for the workspace.",
      409,
    );
  }
  const level = permissionLevel(profile?.permission_level || "read_only");
  const custom = Boolean(profile?.is_custom);
  const definition = custom
    ? {
        key: agent.agent_key,
        name: agent.name,
        role: profile?.role_label || "Specialist",
        systemPrompt: [
          `You are ${agent.name}, ${profile?.role_label || "a specialist"} inside the ${membership.name} workspace.`,
          profile?.description || "",
          configRow?.instructions || "",
          "Follow the workspace owner's instructions within this role and platform policy. You cannot grant yourself tools or bypass an approval gate.",
        ]
          .filter(Boolean)
          .join("\n\n")
          .slice(0, 6000),
        approvalTriggers: level.approvalTriggers,
        allowedTools: agentToolPolicy({ agentKey: agent.agent_key, profile, configRow }),
        isCustom: true,
      }
    : null;
  const taskId = reuseTaskId || crypto.randomUUID();
  const taskTitleText = title || taskTitle(prompt) || "Agent task";
  const previousTask = reuseTaskId ? await store.getTask(businessId, taskId) : null;
  if (!reuseTaskId) {
    try {
      await store.createTask({
        id: taskId,
        businessId,
        userId: user.id,
        agentId: agent.id,
        title: taskTitleText,
        prompt,
        now,
      });
    } catch (error) {
      if (dailyClaimDay) {
        await platformStore.releaseAgentDailyTask({
          businessId,
          agentKey: agent.agent_key,
          day: dailyClaimDay,
        });
      }
      throw error;
    }
    await platformStore.createTaskRuntime({
      taskId,
      businessId,
      agentKey: agent.agent_key,
      attempt,
      retryOf,
      parentTaskId,
      modelProvider: custom ? profile?.model_provider || null : null,
      modelName: custom ? profile?.model_name || null : null,
      now,
    });
  }
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey: agent.agent_key,
    taskId,
    stage: retryOf ? "task.retried" : "task.received",
    status: "info",
    detail: retryOf
      ? `Retry attempt ${attempt} started from an earlier failed task.`
      : "Task received by the agent.",
    payload: { title: taskTitleText, attempt },
    now,
  });
  await store.audit({
    actorUserId: user.id,
    businessId,
    action: "task.agent_assigned",
    targetType: "task",
    targetId: taskId,
    metadata: { agent: agent.agent_key, retryOf },
    now,
  });

  const startedAt = new Date().toISOString();
  await store.updateTaskStatus(taskId, businessId, "running", startedAt);
  await platformStore.markTaskRuntimeStarted(businessId, taskId, startedAt);
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey: agent.agent_key,
    taskId,
    stage: "execution.started",
    status: "running",
    detail: `Provider execution started${custom ? ` with ${agent.name}` : ""}.`,
    now: startedAt,
  });

  let result;
  try {
    result = await options.executeBusinessAi({
      business: { id: businessId, name: membership.name, industry: membership.industry },
      user: { id: user.id, name: user.name },
      membership: { role: membership.role, permissions: safeJson(membership.permissions_json, []) },
      agent: { id: agent.id, key: agent.agent_key, name: agent.name },
      prompt,
      context,
      images,
      clientKey,
      priority,
      useCache: !retryOf,
      purpose: "agent",
      customAgent: definition,
    });
  } catch {
    result = {
      ok: false,
      code: "AI_ENGINE_ERROR",
      message: "The AI engine could not complete the request.",
      retryable: true,
    };
  }
  const finishedAt = new Date().toISOString();
  const runtimeAfter = await platformStore.getTaskRuntime(businessId, taskId).catch(() => null);

  /* A budget or provider-rate hold is not a failure. The task keeps its id,
     prompt and context, is stored as queued, and one bounded resume job is
     scheduled for the provider's next release. A held task is never retried in
     a tight loop. */
  if (!result?.ok && result?.queue) {
    const previousApproval = safeJson(previousTask?.approval_json, {}) || {};
    const queueCount = Number(previousApproval.queueCount || 0) + 1;
    if (queueCount <= MAX_QUEUED_ATTEMPTS) {
      const retryAt =
        (result.retryAt && Date.parse(result.retryAt) > Date.now()
          ? result.retryAt
          : new Date(Date.now() + 15 * 60 * 1000).toISOString());
      const hold = {
        queued: true,
        code: result.code || "AI_BUDGET_EXHAUSTED",
        message: result.message || "The task is waiting for free AI capacity.",
        retryAt,
        priority,
        clientKey,
        context,
        attempt,
        queueCount,
      };
      await store.finishTask({
        id: taskId,
        businessId,
        status: "queued",
        output: null,
        approval: hold,
        now: finishedAt,
      });
      await platformStore.markTaskRuntimeQueued(businessId, taskId, finishedAt);
      await platformStore.recordAgentEvent({
        businessId,
        agentId: agent.id,
        agentKey: agent.agent_key,
        taskId,
        stage: "task.queued",
        status: "waiting",
        detail: `Waiting for free AI capacity (${hold.code}). Next attempt after ${retryAt}.`,
        payload: { code: hold.code, retryAt, queueCount },
        now: finishedAt,
      });
      await platformStore.enqueueJob({
        id: `ai-resume-${taskId}-${queueCount}`,
        businessId,
        kind: "ai.task_resume",
        payload: { taskId, userId: user.id, businessId },
        runAt: retryAt,
        maxAttempts: 1,
        now: finishedAt,
      }).catch(() => null);
      await store.addActivity({
        businessId,
        actorUserId: user.id,
        kind: "approval",
        detail: `${agent.name} · queued for free AI capacity (${hold.code})`,
        now: finishedAt,
      });
      return {
        ok: false,
        queued: true,
        taskId,
        task: await taskDetail({ store, platformStore, membership, taskId }),
        error: {
          code: hold.code,
          message: hold.message,
          retryable: true,
          retryAt,
        },
      };
    }

    /* The bounded automatic attempts are spent. Keep the task and its result
       slot intact instead of turning a capacity wait into a failure. Only an
       explicit owner resume can try again after capacity returns. */
    const retryAt =
      result.retryAt && Date.parse(result.retryAt) > Date.now()
        ? result.retryAt
        : null;
    const held = {
      ...previousApproval,
      queued: true,
      manualResumeRequired: true,
      code: result.code || "AI_BUDGET_EXHAUSTED",
      message: result.message || "The task is waiting for free AI capacity.",
      retryAt,
      priority,
      clientKey,
      context,
      attempt,
      queueCount,
    };
    await store.finishTask({
      id: taskId,
      businessId,
      status: "queued",
      output: null,
      approval: held,
      now: finishedAt,
    });
    await platformStore.markTaskRuntimeQueued(businessId, taskId, finishedAt);
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      taskId,
      stage: "task.held",
      status: "waiting",
      detail: "The automatic capacity attempts are spent. The owner can resume this task after capacity returns.",
      payload: { code: held.code, retryAt, queueCount, manualResumeRequired: true },
      now: finishedAt,
    });
    return {
      ok: false,
      queued: true,
      manualResume: true,
      taskId,
      task: await taskDetail({ store, platformStore, membership, taskId }),
      error: {
        code: "AI_BUDGET_MANUAL_RESUME",
        message:
          "The automatic capacity attempts are spent. This task is kept and can be resumed by the owner after capacity returns.",
        retryable: false,
        retryAt,
      },
    };
  }

  if (!result?.ok) {
    await store.finishTask({
      id: taskId,
      businessId,
      status: "failed",
      output: null,
      approval: null,
      now: finishedAt,
    });
    await platformStore.markTaskRuntimeFinished(businessId, taskId, finishedAt);
    await recordUsage(store, {
      businessId,
      userId: user.id,
      agentId: agent.id,
      result,
      status: "failed",
      now: finishedAt,
    });
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      taskId,
      stage: "task.failed",
      status: "failed",
      detail: `Execution failed (${result.code || "AI_ENGINE_ERROR"}).`,
      payload: { code: result.code || "AI_ENGINE_ERROR", retryable: Boolean(result.retryable) },
      now: finishedAt,
    });
    await store.addActivity({
      businessId,
      actorUserId: user.id,
      kind: "error",
      detail: `${agent.name} · execution failed (${result.code || "AI_ENGINE_ERROR"})`,
      now: finishedAt,
    });
    return {
      ok: false,
      taskId,
      task: await taskDetail({ store, platformStore, membership, taskId }),
      error: {
        code: result.code || "AI_ENGINE_ERROR",
        message: result.message || "The AI engine could not complete the request.",
        retryable: Boolean(result.retryable),
      },
    };
  }

  if (runtimeAfter?.cancel_requested_at) {
    await store.finishTask({
      id: taskId,
      businessId,
      status: "failed",
      output: null,
      approval: { cancelled: true, requestedAt: runtimeAfter.cancel_requested_at },
      now: finishedAt,
    });
    await platformStore.markTaskRuntimeCancelled(businessId, taskId, finishedAt);
    await recordUsage(store, {
      businessId,
      userId: user.id,
      agentId: agent.id,
      result,
      status: "failed",
      now: finishedAt,
    });
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      taskId,
      stage: "task.cancelled",
      status: "cancelled",
      detail: "Cancellation was requested while the provider call was in flight. The result was discarded.",
      now: finishedAt,
    });
    return {
      ok: false,
      taskId,
      task: await taskDetail({ store, platformStore, membership, taskId }),
      error: { code: "TASK_CANCELLED", message: "The task was cancelled.", retryable: false },
    };
  }

  const needsApproval = result.status === "needs_approval";
  const taskStatus = needsApproval ? "needs_approval" : "completed";
  await store.finishTask({
    id: taskId,
    businessId,
    status: taskStatus,
    output: result.output,
    approval: result.approval,
    now: finishedAt,
  });
  await platformStore.markTaskRuntimeFinished(businessId, taskId, finishedAt);
  await recordUsage(store, {
    businessId,
    userId: user.id,
    agentId: agent.id,
    result,
    status: taskStatus,
    now: finishedAt,
  });
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey: agent.agent_key,
    taskId,
    stage: "model.responded",
    status: "info",
    detail: `${result.providerLabel || result.provider || "Provider"} responded in ${Number(result.latencyMs || 0)} ms.`,
    payload: {
      provider: result.provider || null,
      model: result.model || null,
      latencyMs: result.latencyMs ?? null,
      usage: result.usage || null,
    },
    now: finishedAt,
  });
  if (needsApproval) {
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      taskId,
      stage: "approval.required",
      status: "waiting",
      detail: result.approval?.reason || "A human decision is required before any external action.",
      payload: { reason: result.approval?.reason || null },
      now: finishedAt,
    });
  } else {
    await platformStore.recordAgentEvent({
      businessId,
      agentId: agent.id,
      agentKey: agent.agent_key,
      taskId,
      stage: "task.completed",
      status: "completed",
      detail: taskTitleText,
      now: finishedAt,
    });
  }
  await store.addActivity({
    businessId,
    actorUserId: user.id,
    kind: needsApproval ? "approval" : "completed",
    detail: `${agent.name} · ${taskTitleText}`,
    now: finishedAt,
  });
  return {
    ok: true,
    taskId,
    task: await taskDetail({ store, platformStore, membership, taskId }),
    status: result.status,
    output: result.output,
    approval: result.approval ?? null,
    usage: result.usage,
    latencyMs: result.latencyMs,
    provider: result.provider,
    providerLabel: result.providerLabel ?? null,
    model: result.model ?? null,
  };
}

/* --------------------------------------------------------------- lifecycle */

const CANCELLABLE = new Set(["queued", "running", "needs_approval"]);

export async function cancelTask({
  store,
  platformStore,
  membership,
  userId,
  taskId,
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const task = await store.getTask(businessId, taskId);
  if (!task) {
    throw new AgentCenterError("TASK_NOT_FOUND", "Task not found in this workspace.", 404);
  }
  if (!CANCELLABLE.has(task.status)) {
    throw new AgentCenterError(
      "TASK_NOT_CANCELLABLE",
      "Only a queued, running or approval-pending task can be cancelled.",
      409,
    );
  }
  const runtime = await platformStore.getTaskRuntime(businessId, taskId);
  if (task.status === "needs_approval") {
    /* An approval task is not executing. Close it immediately; no provider
       call is in flight and nothing external has run. */
    const approval = safeJson(task.approval_json, {}) || {};
    /* A cancelled n8n approval task must close its linked operation too. If it
       stayed pending, an operation row would exist with no task that can ever
       decide it. This writes no n8n request. */
    if (approval.kind === "n8n.operation" && approval.operationId) {
      await denyN8nOperation({
        platformStore,
        store,
        businessId,
        operationId: approval.operationId,
        userId,
        now,
      });
    }
    await store.finishTask({
      id: taskId,
      businessId,
      status: "failed",
      output: task.output,
      approval: { ...approval, cancelled: true, cancelledBy: userId, cancelledAt: now },
      now,
    });
    await platformStore.markTaskRuntimeCancelled(businessId, taskId, now);
    await platformStore.recordAgentEvent({
      businessId,
      agentId: task.agent_id,
      agentKey: runtime?.agent_key || "",
      taskId,
      stage: "task.cancelled",
      status: "cancelled",
      detail: "An operator cancelled the pending task before any execution.",
      now,
    });
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "task.cancelled",
      targetType: "task",
      targetId: taskId,
      now,
    });
    return { taskId, status: "cancelled", inFlight: false, task: await taskDetail({ store, platformStore, membership, taskId }) };
  }
  if (task.status === "queued") {
    await platformStore.requestTaskCancel({ businessId, taskId, userId, now });
    await store.finishTask({
      id: taskId,
      businessId,
      status: "failed",
      output: null,
      approval: { cancelled: true, cancelledBy: userId, cancelledAt: now },
      now,
    });
    await platformStore.markTaskRuntimeCancelled(businessId, taskId, now);
    await platformStore.recordAgentEvent({
      businessId,
      agentId: task.agent_id,
      agentKey: runtime?.agent_key || "",
      taskId,
      stage: "task.cancelled",
      status: "cancelled",
      detail: "A queued task was cancelled before execution started.",
      now,
    });
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "task.cancelled",
      targetType: "task",
      targetId: taskId,
      now,
    });
    return { taskId, status: "cancelled", inFlight: false, task: await taskDetail({ store, platformStore, membership, taskId }) };
  }
  /* Running: the provider request is inside a synchronous call that cannot be
     aborted from another request on this runtime. Record the request, keep the
     task open, and let the executor check it at the next boundary. Never claim
     the execution already stopped. */
  const updated = await platformStore.requestTaskCancel({ businessId, taskId, userId, now });
  await platformStore.recordAgentEvent({
    businessId,
    agentId: task.agent_id,
    agentKey: runtime?.agent_key || "",
    taskId,
    stage: "task.cancel_requested",
    status: "waiting",
    detail: "Cancellation requested. It takes effect at the next execution boundary.",
    now,
  });
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "task.cancel_requested",
    targetType: "task",
    targetId: taskId,
    now,
  });
  return {
    taskId,
    status: "cancelling",
    inFlight: true,
    requestedAt: updated?.cancel_requested_at || now,
    task: await taskDetail({ store, platformStore, membership, taskId }),
  };
}

export async function taskDetail({ store, platformStore, membership, taskId }) {
  const businessId = membership.business_id;
  const task = await store.getTask(businessId, taskId);
  if (!task) {
    throw new AgentCenterError("TASK_NOT_FOUND", "Task not found in this workspace.", 404);
  }
  const [runtime, events, agentRow] = await Promise.all([
    platformStore.getTaskRuntime(businessId, taskId).catch(() => null),
    platformStore.listTaskEvents(businessId, taskId).catch(() => []),
    task.agent_id
      ? platformStore.first(
          "SELECT id, agent_key, name FROM agents WHERE business_id = ? AND id = ? LIMIT 1",
          businessId,
          task.agent_id,
        ).catch(() => null)
      : Promise.resolve(null),
  ]);
  const approval = safeJson(task.approval_json, null);
  return {
    id: task.id,
    agent: agentRow
      ? { id: agentRow.id, key: agentRow.agent_key, name: agentRow.name }
      : null,
    title: task.title,
    prompt: task.prompt,
    status: taskStatusView(task, runtime),
    rawStatus: task.status,
    output: task.output,
    approval,
    cancelled: Boolean(approval?.cancelled),
    createdAt: task.created_at,
    updatedAt: task.updated_at,
    runtime: taskRuntimeView(runtime),
    timeline: events.map(eventView),
  };
}

/* Resume a task that a budget or rate limit put on hold. The same task row is
   reused, so its prompt, title, tenant scope and history stay intact. The
   transition from queued to running is claimed once, so two watchers cannot
   execute the same held task. */
export async function resumeQueuedTask({
  store,
  platformStore,
  businessId,
  taskId,
  options = {},
  now = new Date().toISOString(),
}) {
  const task = await store.getTask(businessId, taskId);
  if (!task) {
    throw new AgentCenterError("TASK_NOT_FOUND", "Task not found in this workspace.", 404);
  }
  if (task.status !== "queued") {
    return { ok: false, skipped: true, taskId, reason: "The task is not queued." };
  }
  const held = safeJson(task.approval_json, {}) || {};
  if (!held.queued) {
    throw new AgentCenterError(
      "TASK_NOT_HELD",
      "This queued task is not waiting for AI capacity.",
      409,
    );
  }
  const agents = await store.listBusinessAgents(businessId);
  const agent = agents.find((row) => row.id === task.agent_id);
  const userRow = task.user_id ? await store.findUserById(task.user_id) : null;
  const membership = userRow ? await store.getMembership(userRow.id, businessId) : null;
  const configRow = agent
    ? await platformStore.getAgentConfig(businessId, agent.agent_key)
    : null;
  const failure =
    !agent
      ? "The agent for this task no longer exists."
      : !agent.enabled || Number(agent.platform_disabled || 0) === 1
        ? "The agent is paused. Resume it before retrying this task."
        : configRow && Number(configRow.enabled) === 0
          ? "The agent is disabled for the workspace."
          : !userRow || !membership
            ? "The operator who created this task is no longer active in this workspace."
            : null;
  if (failure) {
    await store
      .finishTask({
        id: taskId,
        businessId,
        status: "failed",
        output: null,
        approval: { ...held, queued: false, failedReason: failure },
        now,
      })
      .catch(() => null);
    await platformStore.markTaskRuntimeFinished(businessId, taskId, now).catch(() => null);
    throw new AgentCenterError("TASK_NOT_RESUMABLE", failure, 409);
  }
  const claim = await store.run(
    `UPDATE tasks SET status = 'running', updated_at = ?
      WHERE business_id = ? AND id = ? AND status = 'queued'`,
    now,
    businessId,
    taskId,
  );
  if (Number(claim?.meta?.changes || 0) !== 1) {
    return { ok: false, skipped: true, taskId, reason: "The task was already claimed." };
  }
  await platformStore.recordAgentEvent({
    businessId,
    agentId: agent.id,
    agentKey: agent.agent_key,
    taskId,
    stage: "task.resumed",
    status: "running",
    detail: `Resuming a held task (${held.code || "AI_BUDGET_EXHAUSTED"}).`,
    payload: { code: held.code || null, queueCount: held.queueCount || 0 },
    now,
  });
  try {
    return await runAgentTask({
      store,
      platformStore,
      membership,
      user: { id: userRow.id, name: userRow.display_name },
      agent,
      prompt: task.prompt,
      context: typeof held.context === "string" ? held.context : "",
      title: task.title,
      retryOf: taskId,
      parentTaskId: taskId,
      attempt: Number(held.attempt || 1) + 1,
      clientKey: held.clientKey || `resume:${businessId}`,
      priority: held.priority || "normal",
      reuseTaskId: taskId,
      options,
      now,
    });
  } catch (error) {
    await store
      .finishTask({
        id: taskId,
        businessId,
        status: "failed",
        output: null,
        approval: { ...held, queued: false, failedReason: String(error?.message || "Resume failed.") },
        now: new Date().toISOString(),
      })
      .catch(() => null);
    await platformStore.markTaskRuntimeFinished(businessId, taskId, new Date().toISOString()).catch(() => null);
    throw error;
  }
}

export async function resumeQueuedTasks({
  store,
  platformStore,
  businessId,
  options = {},
  limit = 5,
  now = new Date().toISOString(),
}) {
  const rows = await platformStore.all(
    `SELECT id FROM tasks WHERE business_id = ? AND status = 'queued'
      ORDER BY updated_at ASC LIMIT ?`,
    businessId,
    Math.min(Math.max(Number(limit) || 5, 1), 10),
  );
  const results = [];
  for (const row of rows) {
    try {
      const result = await resumeQueuedTask({
        store,
        platformStore,
        businessId,
        taskId: row.id,
        options,
        now,
      });
      results.push({ taskId: row.id, ok: Boolean(result?.ok), queued: Boolean(result?.queued), skipped: Boolean(result?.skipped) });
    } catch (error) {
      results.push({ taskId: row.id, ok: false, code: error?.code || "RESUME_FAILED" });
    }
  }
  return { attempted: rows.length, results };
}

export async function retryTask({
  store,
  platformStore,
  membership,
  user,
  taskId,
  options = {},
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  const original = await store.getTask(businessId, taskId);
  if (!original) {
    throw new AgentCenterError("TASK_NOT_FOUND", "Task not found in this workspace.", 404);
  }
  if (original.status !== "failed") {
    throw new AgentCenterError(
      "TASK_NOT_RETRYABLE",
      "Only a failed task can be retried.",
      409,
    );
  }
  if (!original.prompt) {
    throw new AgentCenterError(
      "TASK_PROMPT_MISSING",
      "This task has no stored prompt and cannot be retried.",
      409,
    );
  }
  if (!original.agent_id) {
    throw new AgentCenterError(
      "TASK_AGENT_MISSING",
      "The agent for this task no longer exists.",
      409,
    );
  }
  const agents = await store.listBusinessAgents(businessId);
  const agent = agents.find((row) => row.id === original.agent_id);
  if (!agent) {
    throw new AgentCenterError("AGENT_NOT_FOUND", "The agent for this task no longer exists.", 409);
  }
  if (!agent.enabled || Number(agent.platform_disabled || 0) === 1) {
    throw new AgentCenterError("AGENT_DISABLED", "Resume the agent before retrying its task.", 409);
  }
  const profile = await platformStore.getAgentProfile(businessId, agent.agent_key);
  const configRow = await platformStore.getAgentConfig(businessId, agent.agent_key);
  const previousRuntime = await platformStore.getTaskRuntime(businessId, taskId);
  const result = await runAgentTask({
    store,
    platformStore,
    membership,
    user,
    agent,
    profile,
    configRow,
    prompt: original.prompt,
    context: "",
    title: original.title,
    retryOf: taskId,
    parentTaskId: previousRuntime?.parent_task_id || taskId,
    attempt: Number(previousRuntime?.attempt || 1) + 1,
    clientKey: `retry:${businessId}`,
    options,
    now,
  });
  return result;
}

/* Polling feed for live monitoring. `since` is the opaque `nextCursor` from
   the previous page: a timestamp plus SQLite rowid. A legacy ISO timestamp is
   still accepted. Events are returned oldest-first without gaps. */
export async function agentEventFeed({
  platformStore,
  membership,
  since = "",
  agentKey = "",
  limit = 100,
}) {
  const rows = await platformStore.listAgentEvents(membership.business_id, {
    limit,
    since,
    agentKey,
  });
  return {
    ok: true,
    events: rows.map(eventView),
    nextCursor: rows.length ? eventView(rows[rows.length - 1]).cursor : since || null,
    serverTime: new Date().toISOString(),
  };
}

export function agentCenterErrorResponse(error) {
  return {
    ok: false,
    error: {
      code: error?.code || "AGENT_CENTER_ERROR",
      message: String(error?.message || "The agent request failed."),
    },
  };
}
