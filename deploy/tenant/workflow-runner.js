/* Tenant-scoped workflow execution.
   A run executes each step through the same server-side AI engine as a direct
   directive. Every step and task is persisted before/after the provider call;
   a sensitive step pauses the run and resumes only after an owner decision. */

import { memoryContext, stepContext } from "./context.js";
import { agentIsEnabled } from "./store.js";
import { PlatformStore } from "./platform-store.js";
import { startOrchestration } from "./orchestrator.js";
import { notify, notifyPlatform } from "./push.js";
import { TOOL_CATALOG } from "./tools.js";

export const MAX_WORKFLOW_STEPS = 6;

export class WorkflowValidationError extends Error {
  constructor(message, status = 400, code = "INVALID_WORKFLOW") {
    super(message);
    this.name = "WorkflowValidationError";
    this.status = status;
    this.code = code;
  }
}

export const WORKFLOW_TEMPLATES = Object.freeze([
  {
    id: "client-follow-up",
    name: "Client follow-up",
    description: "Review a client, draft a follow-up and close out the internal next actions.",
    steps: [
      {
        agentKey: "research",
        title: "Review the client",
        instruction:
          "Summarize the known client context, recent work and open questions. Keep it factual and note any gaps. Do not invent details.",
      },
      {
        agentKey: "assistant",
        title: "Draft the follow-up",
        instruction:
          "Draft a concise, professional follow-up note for the client using only the supplied context. Do not claim an action was taken.",
      },
      {
        agentKey: "operations",
        title: "Next internal actions",
        instruction:
          "List the concrete internal next actions with an owner and a due date. Mark anything that needs human confirmation.",
      },
    ],
  },
  {
    id: "content-pipeline",
    name: "Content pipeline",
    description: "Research, draft and technically review one piece of content.",
    steps: [
      {
        agentKey: "research",
        title: "Collect source material",
        instruction:
          "Collect the relevant source material and key claims for the requested topic. Separate verified facts from assumptions.",
      },
      {
        agentKey: "assistant",
        title: "Draft the brief",
        instruction:
          "Draft a structured content brief with a working title, audience, key points and a next step. Do not make it public.",
      },
      {
        agentKey: "developer",
        title: "Technical review",
        instruction:
          "Review the brief for technical accuracy and implementation risks. Flag unsupported claims and suggest fixes.",
      },
    ],
  },
  {
    id: "lead-qualification",
    name: "Lead qualification",
    description: "Qualify a lead and propose the next commercial step.",
    steps: [
      {
        agentKey: "research",
        title: "Research the lead",
        instruction:
          "Summarize the lead and the available public context. Identify the likely need and any missing qualification data.",
      },
      {
        agentKey: "sales",
        title: "Qualification note",
        instruction:
          "Write a qualification note with fit, risks, budget signals and the next question to ask. Never invent a commitment.",
      },
      {
        agentKey: "scheduling",
        title: "Propose slots",
        instruction:
          "Propose two meeting windows and a short agenda. Do not hold or finalize a meeting.",
      },
    ],
  },
]);

export function templateById(templateId) {
  return WORKFLOW_TEMPLATES.find((template) => template.id === templateId) || null;
}

function readInputData(inputText) {
  const text = String(inputText || "").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function templateValue(value, data) {
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*(?:event|input)\.([A-Za-z0-9_.-]{1,80})\s*\}\}$/);
    if (exact) {
      return data[exact[1]] ?? null;
    }
    return value.replace(/\{\{\s*(?:event|input)\.([A-Za-z0-9_.-]{1,80})\s*\}\}/g, (_, key) => {
      const found = data[key];
      return found === undefined || found === null ? "" : String(found);
    });
  }
  if (Array.isArray(value)) return value.map((entry) => templateValue(entry, data));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, templateValue(entry, data)]),
    );
  }
  return value;
}

function missingTemplateFields(value) {
  if (typeof value === "string") return /\{\{/.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((entry) => missingTemplateFields(entry));
  if (value && typeof value === "object") {
    return Object.values(value).flatMap((entry) => missingTemplateFields(entry));
  }
  return [];
}

/* One execution fence for every entry point. A suspended business may never
   execute an automation. A triggered or approval-resumed run also requires the
   workflow to still be active; a manual test may run on a paused workflow but
   its write approvals remain blocked until the workflow is active. */
export async function workflowExecutionState(
  store,
  businessId,
  workflowId,
  { requireWorkflowActive = true } = {},
) {
  const [business, workflow] = await Promise.all([
    store.getBusiness(businessId).catch(() => null),
    store.getBusinessWorkflow(businessId, workflowId).catch(() => null),
  ]);
  if (!business || business.status !== "active") {
    return {
      ok: false,
      status: 409,
      code: "BUSINESS_INACTIVE",
      message: "This workspace is not active.",
    };
  }
  if (!workflow) {
    return {
      ok: false,
      status: 404,
      code: "WORKFLOW_NOT_FOUND",
      message: "The workflow no longer exists.",
    };
  }
  if (requireWorkflowActive && workflow.status !== "active") {
    return {
      ok: false,
      status: 409,
      code: "WORKFLOW_INACTIVE",
      message: "The workflow is paused. Activate it before this action can run.",
    };
  }
  return { ok: true, business, workflow };
}

export function workflowPlan(workflow, inputText = "") {
  const data = readInputData(inputText);
  const steps = (workflow.steps || []).map((step, index) => {
    let tool = null;
    if (step.tool?.name) {
      const input = templateValue(step.tool.input || {}, data);
      const missing = missingTemplateFields(input);
      if (missing.length) {
        throw new WorkflowValidationError(
          `Step ${index + 1} is missing mapped input: ${missing[0].slice(0, 80)}`,
          400,
          "WORKFLOW_INPUT_MISSING",
        );
      }
      const definition = TOOL_CATALOG[step.tool.name];
      tool = {
        name: step.tool.name,
        input,
        risk: step.tool.risk || definition?.risk || "write",
        approval: step.tool.approval || definition?.approval || "always",
      };
    }
    const explicit = Array.isArray(step.dependsOn) ? step.dependsOn : [];
    return {
      agentKey: step.agentKey,
      title: step.title,
      instruction: templateValue(step.instruction, data),
      dependsOn: explicit.length
        ? explicit
        : Array.from({ length: index }, (_, previous) => previous).slice(-3),
      tool,
    };
  });
  return {
    summary: workflow.description || workflow.name || "Configured workflow",
    mode: "workflow",
    input: data,
    steps,
  };
}

function workflowStatusForOrchestration(status) {
  if (status === "completed") return "completed";
  if (status === "failed" || status === "cancelled") return "failed";
  if (status === "needs_approval" || status === "needs_review") return "needs_approval";
  return "running";
}

/* One notification per state transition, never one per internal step. A failed
   push must not change the automation result, so every call is isolated. */
async function notifyWorkflowState({ env, businessId, runId, status, previousStatus, attentionId = "" }) {
  if (!env?.DB || !runId) return;
  if (!["completed", "failed", "needs_approval"].includes(status)) return;
  if (status === previousStatus && !(status === "needs_approval" && attentionId)) return;
  const platformStore = new PlatformStore(env.DB);
  const generic = {
    completed: {
      category: "automation_completed",
      title: "Avenoris — Automation completed",
      body: "An automation run finished successfully. Open Avenoris to see the result.",
      url: "/os/#workflows",
      severity: "info",
    },
    failed: {
      category: "automation_failed",
      title: "Avenoris — Automation failed",
      body: "An automation run failed. Open Avenoris to inspect the error.",
      url: "/os/#workflows",
      severity: "critical",
    },
    needs_approval: {
      category: "approval_needed",
      title: "Avenoris — Approval needed",
      body: "An automation is waiting for your decision. Open Avenoris to review it.",
      url: "/os/#approvals",
      severity: "warning",
    },
  }[status];
  /* A run can pause for more than one write. Each distinct pending task gets
     one notification; syncing the same task again stays a duplicate. */
  const dedupeKey =
    status === "needs_approval" && attentionId
      ? `workflow-run:${runId}:${status}:${attentionId}`
      : `workflow-run:${runId}:${status}`;
  try {
    await notify({
      platformStore,
      env,
      businessId,
      category: generic.category,
      dedupeKey,
      title: generic.title,
      body: generic.body,
      url: generic.url,
      severity: generic.severity,
      audience: "business",
    });
    if (status !== "completed") {
      await notifyPlatform({
        platformStore,
        env,
        category: generic.category,
        dedupeKey,
        title: generic.title,
        body: "A customer automation needs owner attention. Open the Agency Center to inspect it.",
        url: "/os/#platform",
        severity: generic.severity,
        sourceBusinessId: businessId,
      });
    }
  } catch {
    /* Delivery never changes the workflow result. */
  }
}

/* Mirror the one authoritative Orchestrator run onto the workflow wrapper.
   This keeps the workflow view durable without creating a second executor or a
   second approval task. */
export async function syncWorkflowRunFromOrchestration(store, businessId, orchestrationId, { env = null } = {}) {
  const run = await store.getWorkflowRunByOrchestration(businessId, orchestrationId);
  if (!run) return null;
  const orchestration = await store.getOrchestratorRun(businessId, orchestrationId);
  const orchestrationSteps = await store.listOrchestratorSteps(businessId, orchestrationId);
  const workflowSteps = await store.listWorkflowRunSteps(businessId, run.id);
  const now = new Date().toISOString();
  for (const step of workflowSteps) {
    const source = orchestrationSteps.find((row) => row.step_index === step.step_index);
    if (!source) continue;
    const status =
      source.status === "skipped" ? "failed" : source.status === "needs_review" ? "needs_approval" : source.status;
    const taskId =
      source.status === "needs_approval"
        ? source.tool_approval_task_id || source.task_id || null
        : source.task_id || null;
    await store.updateWorkflowStepExecution({
      id: step.id,
      businessId,
      status,
      taskId,
      output: source.output || null,
      error: source.status === "skipped" ? source.error || "Skipped after a failure." : source.error || null,
      now,
    });
  }
  const finished = workflowSteps
    .map((step, index) => {
      const source = orchestrationSteps[index];
      if (!source || source.status !== "completed" || !source.output) return null;
      return `### ${step.title}\n${source.output}`;
    })
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 12000);
  const status = workflowStatusForOrchestration(orchestration?.status);
  const previousStatus = run.status;
  await store.finishWorkflowRun({
    id: run.id,
    businessId,
    status,
    output: finished || null,
    error: orchestration?.error || null,
    now,
  });
  const pendingApproval = orchestrationSteps.find((row) => row.status === "needs_approval");
  await notifyWorkflowState({
    env,
    businessId,
    runId: run.id,
    status,
    previousStatus,
    attentionId: pendingApproval?.tool_approval_task_id || pendingApproval?.task_id || pendingApproval?.id || "",
  });
  if (status === "failed" && run.status !== "failed") {
    await store.audit({
      actorUserId: run.started_by || null,
      businessId,
      action: "workflow.run_failed",
      targetType: "workflow_run",
      targetId: run.id,
      metadata: { orchestrationId, error: orchestration?.error || null },
      now,
    });
    await store.addActivity({
      businessId,
      actorUserId: run.started_by || null,
      kind: "error",
      detail: `Workflow run failed: ${String(orchestration?.error || "execution failed").slice(0, 180)}`,
      now,
    });
  }
  if (status === "completed" && run.status !== "completed") {
    await store.audit({
      actorUserId: run.started_by || null,
      businessId,
      action: "workflow.run_completed",
      targetType: "workflow_run",
      targetId: run.id,
      metadata: { orchestrationId, steps: workflowSteps.length },
      now,
    });
  }
  if (run.trigger_event_id) {
    const triggerEvent = await store.getTriggerEvent(businessId, run.trigger_event_id);
    const eventStatus =
      status === "completed"
        ? "completed"
        : status === "failed"
          ? "failed"
          : status === "needs_approval"
            ? "running"
            : "running";
    await store.updateTriggerEvent({
      id: run.trigger_event_id,
      businessId,
      status: eventStatus,
      workflowRunId: run.id,
      error: orchestration?.error || null,
      now,
    });
    const trigger = await store.getAutomationTrigger(businessId, triggerEvent?.trigger_id || "");
    if (trigger) {
      if (eventStatus === "completed") {
        await store.markAutomationTriggerSuccess({ id: trigger.id, businessId, now });
      }
      await store.setAutomationTriggerStatus({
        id: trigger.id,
        businessId,
        status: trigger.status,
        error: eventStatus === "failed" ? orchestration?.error || "Triggered workflow failed." : null,
        now,
      });
    }
  }
  return store.getWorkflowRun(businessId, run.id);
}

export function validateWorkflowSteps(steps, agentKeys) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > MAX_WORKFLOW_STEPS) {
    throw new WorkflowValidationError(
      `Use between 1 and ${MAX_WORKFLOW_STEPS} workflow steps.`,
    );
  }
  const allowed = new Set(agentKeys);
  return steps.map((step, index) => {
    const agentKey = typeof step?.agentKey === "string" ? step.agentKey.trim() : "";
    const title =
      typeof step?.title === "string" ? step.title.trim().replace(/\s+/g, " ") : "";
    const instruction =
      typeof step?.instruction === "string" ? step.instruction.trim() : "";
    if (!allowed.has(agentKey)) {
      throw new WorkflowValidationError(`Step ${index + 1} must use a provisioned agent.`);
    }
    if (title.length < 2 || title.length > 120) {
      throw new WorkflowValidationError(
        `Step ${index + 1} needs a title between 2 and 120 characters.`,
      );
    }
    if (instruction.length < 10 || instruction.length > 1500) {
      throw new WorkflowValidationError(
        `Step ${index + 1} needs an instruction between 10 and 1500 characters.`,
      );
    }
    const rawDependencies = Array.isArray(step?.dependsOn) ? step.dependsOn : [];
    const dependsOn = [];
    for (const dependency of rawDependencies) {
      if (
        !Number.isInteger(dependency) ||
        dependency < 0 ||
        dependency >= index ||
        dependsOn.includes(dependency)
      ) {
        throw new WorkflowValidationError(
          `Step ${index + 1} has a dependency that is not an earlier step.`,
        );
      }
      dependsOn.push(dependency);
    }
    let tool = null;
    if (step?.tool !== undefined && step.tool !== null) {
      const name = typeof step.tool?.name === "string" ? step.tool.name.trim() : "";
      if (!name) {
        throw new WorkflowValidationError(`Step ${index + 1} needs a tool name.`);
      }
      const definition = TOOL_CATALOG[name];
      if (!definition) {
        throw new WorkflowValidationError(`Step ${index + 1} uses an unknown tool.`);
      }
      const input = step.tool.input;
      if (input !== undefined && (typeof input !== "object" || Array.isArray(input))) {
        throw new WorkflowValidationError(`Step ${index + 1} tool input must be an object.`);
      }
      if (JSON.stringify(input || {}).length > 8000) {
        throw new WorkflowValidationError(`Step ${index + 1} tool input is too large.`);
      }
      tool = {
        name,
        input: input || {},
        risk: definition.risk,
        approval: definition.approval,
      };
    }
    return { agentKey, title, instruction, dependsOn, tool };
  });
}

function parsePermissions(membership) {
  try {
    return JSON.parse(membership.permissions_json || "[]");
  } catch {
    return [];
  }
}

export function workflowRunView(run, steps = [], workflowName = "Workflow", workflowSteps = []) {
      return {
      id: run.id,
      workflowId: run.workflow_id,
      workflowName,
      workflowVersion: Number(run.workflow_version || 1),
      orchestrationId: run.orchestration_id || null,
      triggerEventId: run.trigger_event_id || null,
      status: run.status,
      input: run.input_text,
      output: run.output_text,
      error: run.error,
      startedBy: run.started_by,
      createdAt: run.created_at,
    updatedAt: run.updated_at,
    completedAt: run.completed_at,
    steps: steps.map((step) => ({
      id: step.id,
      index: step.step_index,
      agentKey: step.agent_key,
      title: step.title,
      instruction: step.instruction,
      status: step.status,
      taskId: step.task_id,
      tool: (() => {
        const planned = workflowSteps[step.step_index]?.tool;
        if (!planned?.name) return null;
        const status =
          step.status === "needs_approval"
            ? "pending_approval"
            : step.status === "completed"
              ? "completed"
              : step.status === "failed"
                ? "failed"
                : "planned";
        return {
          name: planned.name,
          risk: planned.risk || (planned.name.startsWith("calendar.check") ? "read" : "write"),
          status,
          approvalTaskId: status === "pending_approval" ? step.task_id : null,
        };
      })(),
      output: step.output,
      error: step.error,
      createdAt: step.created_at,
      updatedAt: step.updated_at,
    })),
  };
}

async function detail(store, businessId, runId) {
  const run = await store.getWorkflowRun(businessId, runId);
  if (!run) return null;
  const [steps, workflow] = await Promise.all([
    store.listWorkflowRunSteps(businessId, runId),
    store.getBusinessWorkflow(businessId, run.workflow_id),
  ]);
  return workflowRunView(run, steps, workflow?.name || "Workflow", workflow?.steps || []);
}

async function failRun({ store, run, businessId, error, completedSteps, options }) {
  const now = new Date().toISOString();
  const previousStatus = run.status;
  await store.finishWorkflowRun({
    id: run.id,
    businessId,
    status: "failed",
    output: completedSteps.join("\n\n").slice(0, 12000) || null,
    error,
    now,
  });
  const actorUserId = options.actorUserId || run.started_by;
  await store.audit({
    actorUserId,
    businessId,
    action: "workflow.run_failed",
    targetType: "workflow_run",
    targetId: run.id,
    metadata: { error },
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId,
    kind: "error",
    detail: `Workflow run failed: ${error}`,
    now,
  });
  await notifyWorkflowState({
    env: options.env,
    businessId,
    runId: run.id,
    status: "failed",
    previousStatus,
  });
  return detail(store, businessId, run.id);
}

async function executeSteps({
  store,
  context,
  membership,
  workflow,
  run,
  startIndex,
  options,
  inputText,
  priorOutputs,
}) {
  const businessId = membership.business_id;
  const agents = await store.listBusinessAgents(businessId);
  const byKey = new Map(agents.map((agent) => [agent.agent_key, agent]));
  const memoryRows = await store.listBusinessMemory(businessId, { limit: 8 });
  const memory = memoryContext(memoryRows);
  const outputs = [...priorOutputs];
  const permissions = parsePermissions(membership);
  const leaseToken = crypto.randomUUID();
  const leased = await store.acquireExecutionLease({
    kind: "workflow",
    runId: run.id,
    businessId,
    token: leaseToken,
    until: new Date(Date.now() + 300 * 1000).toISOString(),
    now: new Date().toISOString(),
  });
  if (!leased) return detail(store, businessId, run.id);
  const heartbeat = setInterval(() => {
    store
      .renewExecutionLease({
        kind: "workflow",
        runId: run.id,
        businessId,
        token: leaseToken,
        until: new Date(Date.now() + 300 * 1000).toISOString(),
        now: new Date().toISOString(),
      })
      .catch(() => null);
  }, 60_000);

  try {
  for (let index = startIndex; index < workflow.steps.length; index += 1) {
    const step = workflow.steps[index];
    const agent = byKey.get(step.agentKey);
    const now = new Date().toISOString();
    const renewed = await store
      .renewExecutionLease({
        kind: "workflow",
        runId: run.id,
        businessId,
        token: leaseToken,
        until: new Date(Date.now() + 300 * 1000).toISOString(),
        now,
      })
      .catch(() => false);
    if (!renewed) return detail(store, businessId, run.id);
    if (!agent) {
      return failRun({
        store,
        run,
        businessId,
        error: `Agent ${step.agentKey} is not provisioned.`,
        completedSteps: outputs,
        options,
      });
    }
    if (!agentIsEnabled(agent)) {
      return failRun({
        store,
        run,
        businessId,
        error: `Agent ${agent.name} is paused.`,
        completedSteps: outputs,
        options,
      });
    }

    const taskId = crypto.randomUUID();
    const stepId = crypto.randomUUID();
    await store.createTask({
      id: taskId,
      businessId,
      userId: context.user.id,
      agentId: agent.id,
      title: step.title,
      prompt: step.instruction,
      now,
    });
    await store.updateTaskStatus(taskId, businessId, "running", now);
    await store.createWorkflowStep({
      id: stepId,
      runId: run.id,
      businessId,
      stepIndex: index,
      agentKey: step.agentKey,
      title: step.title,
      instruction: step.instruction,
      taskId,
      now,
    });

    let result;
    try {
      result = await options.executeBusinessAi({
        business: {
          id: membership.business_id,
          name: membership.name,
          industry: membership.industry,
        },
        user: { id: context.user.id, name: context.user.name },
        membership: { role: membership.role, permissions },
        agent: { id: agent.id, key: agent.agent_key, name: agent.name },
        prompt: step.instruction,
        context: stepContext({ inputText, memory, outputs }),
        clientKey: `workflow:${businessId}`,
      });
    } catch {
      result = {
        ok: false,
        code: "AI_ENGINE_ERROR",
        message: "The AI engine could not complete this workflow step.",
      };
    }

    if (result?.requestId && result.provider && result.model) {
      await store.recordAiUsage({
        businessId,
        userId: context.user.id,
        agentId: agent.id,
        provider: result.provider,
        model: result.model,
        inputTokens: result.usage?.inputTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        totalTokens: result.usage?.totalTokens ?? null,
        latencyMs: result.latencyMs ?? null,
        status: result.ok
          ? result.status === "needs_approval"
            ? "needs_approval"
            : "completed"
          : "failed",
        requestId: result.requestId,
        now,
      });
    }

    if (!result?.ok) {
      const error = result?.message || "The AI engine could not complete this workflow step.";
      await store.finishTask({
        id: taskId,
        businessId,
        status: "failed",
        output: null,
        approval: null,
        now,
      });
      await store.updateWorkflowStep({
        id: stepId,
        businessId,
        status: "failed",
        output: null,
        error,
        now,
      });
      return failRun({ store, run, businessId, error, completedSteps: outputs, options });
    }

    if (result.status === "needs_approval") {
      await store.finishTask({
        id: taskId,
        businessId,
        status: "needs_approval",
        output: result.output,
        approval: result.approval,
        now,
      });
      await store.updateWorkflowStep({
        id: stepId,
        businessId,
        status: "needs_approval",
        output: result.output,
        error: null,
        now,
      });
      await store.finishWorkflowRun({
        id: run.id,
        businessId,
        status: "needs_approval",
        output: null,
        error: null,
        now,
      });
      await store.audit({
        actorUserId: context.user.id,
        businessId,
        action: "workflow.step_approval_requested",
        targetType: "workflow_run",
        targetId: run.id,
        metadata: { step: index, taskId, agent: agent.agent_key },
        now,
      });
      await store.addActivity({
        businessId,
        actorUserId: context.user.id,
        kind: "approval",
        detail: `${workflow.name} · ${step.title} is waiting for approval`,
        now,
      });
      return detail(store, businessId, run.id);
    }

    await store.finishTask({
      id: taskId,
      businessId,
      status: "completed",
      output: result.output,
      approval: null,
      now,
    });
    await store.updateWorkflowStep({
      id: stepId,
      businessId,
      status: "completed",
      output: result.output,
      error: null,
      now,
    });
    outputs.push(`### ${step.title}\n${result.output}`);
    await store.addActivity({
      businessId,
      actorUserId: context.user.id,
      kind: "completed",
      detail: `${workflow.name} · ${step.title} completed`,
      now,
    });
  }

  const now = new Date().toISOString();
  await store.finishWorkflowRun({
    id: run.id,
    businessId,
    status: "completed",
    output: outputs.join("\n\n").slice(0, 12000),
    error: null,
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId,
    action: "workflow.run_completed",
    targetType: "workflow_run",
    targetId: run.id,
    metadata: { steps: workflow.steps.length },
    now,
  });
  await store.addActivity({
    businessId,
    actorUserId: context.user.id,
    kind: "completed",
    detail: `${workflow.name} completed`,
    now,
  });
  await notifyWorkflowState({
    env: options.env,
    businessId,
    runId: run.id,
    status: "completed",
    previousStatus: run.status,
  });
  return detail(store, businessId, run.id);
  } finally {
    clearInterval(heartbeat);
    await store
      .releaseExecutionLease({
        kind: "workflow",
        runId: run.id,
        businessId,
        token: leaseToken,
      })
      .catch(() => null);
  }
}

export async function createQueuedWorkflow({
  store,
  context,
  membership,
  workflow,
  options,
  inputText = "",
  triggerEventId = null,
  now = new Date().toISOString(),
}) {
  if (typeof options?.executeBusinessAi !== "function") {
    throw new WorkflowValidationError(
      "The AI engine is not configured for workflow execution.",
      503,
      "AI_NOT_CONFIGURED",
    );
  }
  if (!options?.env?.DB) {
    throw new WorkflowValidationError(
      "Durable execution is not configured.",
      503,
      "JOB_RUNTIME_UNAVAILABLE",
    );
  }
  const run = await store.createWorkflowRun({
    id: crypto.randomUUID(),
    businessId: membership.business_id,
    workflowId: workflow.id,
    inputText: String(inputText || "").slice(0, 8000),
    userId: context.user.id,
    workflowVersion: workflow.version || 1,
    triggerEventId,
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "workflow.run_started",
    targetType: "workflow_run",
    targetId: run.id,
    metadata: { workflowId: workflow.id, steps: workflow.steps.length },
    now,
  });
  await new PlatformStore(options.env.DB).enqueueJob({
    id: crypto.randomUUID(),
    businessId: membership.business_id,
    kind: "workflow.start",
    payload: { runId: run.id },
    runAt: now,
    maxAttempts: 1,
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: "automation",
    detail: `Workflow queued: ${workflow.name}`,
    now,
  });
  return detail(store, membership.business_id, run.id);
}

async function markTriggeredEventFailed(store, businessId, run, error, now) {
  if (!run?.trigger_event_id) return;
  await store.updateTriggerEvent({
    id: run.trigger_event_id,
    businessId,
    status: "failed",
    workflowRunId: run.id,
    error: String(error || "The triggered workflow failed.").slice(0, 300),
    now,
  });
  const event = await store.getTriggerEvent(businessId, run.trigger_event_id);
  const trigger = event ? await store.getAutomationTrigger(businessId, event.trigger_id) : null;
  if (trigger) {
    await store.setAutomationTriggerStatus({
      id: trigger.id,
      businessId,
      status: trigger.status,
      error: String(error || "The triggered workflow failed.").slice(0, 300),
      now,
    });
  }
}

/* Called by the durable job runner for a workflow.start job. */
export async function startQueuedWorkflow({
  store,
  env,
  businessId,
  runId,
  executeBusinessAi,
  now = new Date().toISOString(),
}) {
  const run = await store.getWorkflowRun(businessId, runId);
  if (!run) return { status: "missing", started: false };
  if (!["queued", "running"].includes(run.status)) {
    return { status: run.status, started: false };
  }
  const user = run.started_by ? await store.findUserById(run.started_by) : null;
  const membership = user ? await store.getMembership(user.id, businessId) : null;
  if (!membership) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: run.output_text || null,
      error: "The operator who started this workflow is no longer an active member.",
      now,
    });
    await markTriggeredEventFailed(
      store,
      businessId,
      run,
      "The operator who started this workflow is no longer an active member.",
      now,
    );
    return { status: "failed", started: false, reason: "membership_missing" };
  }
  const gate = await workflowExecutionState(store, businessId, run.workflow_id, {
    requireWorkflowActive: Boolean(run.trigger_event_id),
  });
  if (!gate.ok) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: run.output_text || null,
      error: gate.message,
      now,
    });
    await markTriggeredEventFailed(store, businessId, run, gate.message, now);
    return { status: "failed", started: false, reason: gate.code };
  }
  const workflow = gate.workflow;
  try {
    const result = await startWorkflow({
      store,
      context: { user: { id: user.id, name: user.name, email: user.email } },
      membership,
      workflow,
      options: { env, executeBusinessAi },
      inputText: run.input_text,
      existingRun: run,
    });
    return { status: result?.status || "unknown", started: true };
  } catch (error) {
    const failure = String(error?.message || "Queued workflow failed.").slice(0, 300);
    const failedRun = await store.getWorkflowRun(businessId, run.id);
    await markTriggeredEventFailed(store, businessId, failedRun || run, failure, now);
    return failRun({
      store,
      run: failedRun || run,
      businessId,
      error: failure,
      completedSteps: [],
      options: { env, executeBusinessAi },
    });
  }
}

export async function startWorkflow({
  store,
  context,
  membership,
  workflow,
  options,
  inputText = "",
  existingRun = null,
  triggerEventId = null,
}) {
  if (typeof options.executeBusinessAi !== "function") {
    throw new WorkflowValidationError(
      "The AI engine is not configured for workflow execution.",
      503,
      "AI_NOT_CONFIGURED",
    );
  }
  const gate = await workflowExecutionState(store, membership.business_id, workflow.id, {
    requireWorkflowActive: Boolean(triggerEventId),
  });
  if (!gate.ok) {
    throw new WorkflowValidationError(gate.message, gate.status, gate.code);
  }
  const now = new Date().toISOString();
  let run;
  if (existingRun) {
    run = existingRun;
    if (!["queued", "running"].includes(run.status)) {
      return detail(store, membership.business_id, run.id);
    }
  } else {
    run = await store.createWorkflowRun({
      id: crypto.randomUUID(),
      businessId: membership.business_id,
      workflowId: workflow.id,
      inputText: String(inputText || "").slice(0, 8000),
      userId: context.user.id,
      workflowVersion: workflow.version || 1,
      triggerEventId,
      now,
    });
  }
  const existingSteps = await store.listWorkflowRunSteps(membership.business_id, run.id);
  if (!existingSteps.length) {
    for (let index = 0; index < workflow.steps.length; index += 1) {
      const step = workflow.steps[index];
      await store.createPlannedWorkflowStep({
        id: crypto.randomUUID(),
        runId: run.id,
        businessId: membership.business_id,
        stepIndex: index,
        agentKey: step.agentKey,
        title: step.title,
        instruction: step.instruction,
        now,
      });
    }
  }
  let plan;
  try {
    plan = workflowPlan(workflow, run.input_text);
  } catch (error) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId: membership.business_id,
      status: "failed",
      output: null,
      error: String(error?.message || "The workflow input is incomplete.").slice(0, 300),
      now,
    });
    throw error;
  }
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "workflow.run_started",
    targetType: "workflow_run",
    targetId: run.id,
    metadata: {
      workflowId: workflow.id,
      version: workflow.version || 1,
      steps: workflow.steps.length,
      tools: workflow.steps.filter((step) => step.tool?.name).length,
      triggerEventId,
    },
    now,
  });
  try {
    const orchestration = await startOrchestration({
      store,
      context,
      membership,
      goal: `${workflow.name}: ${run.input_text || "manual run"}`.slice(0, 1800),
      options,
      presetPlan: plan,
      workflowRunId: run.id,
    });
    await syncWorkflowRunFromOrchestration(store, membership.business_id, orchestration.id, {
      env: options.env,
    });
  } catch (error) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId: membership.business_id,
      status: "failed",
      output: null,
      error: String(error?.message || "The workflow could not start.").slice(0, 300),
      now: new Date().toISOString(),
    });
    throw error;
  }
  return detail(store, membership.business_id, run.id);
}

/* Resume a workflow whose request died between steps. A step that was already
   in flight is not replayed blindly: the run closes as interrupted when an
   incomplete step exists, because repeating an unspecified provider call could
   duplicate work. Completed steps are reused as structured prior output. */
export async function recoverWorkflow({
  store,
  env,
  businessId,
  runId,
  executeBusinessAi,
  now = new Date().toISOString(),
}) {
  const run = await store.getWorkflowRun(businessId, runId);
  if (!run) return { status: "missing", recovered: false };
  if (["completed", "failed", "cancelled", "needs_approval"].includes(run.status)) {
    return { status: run.status, recovered: false };
  }
  const user = run.started_by ? await store.findUserById(run.started_by) : null;
  const membership = user ? await store.getMembership(user.id, businessId) : null;
  if (!membership) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: run.output_text || null,
      error: "The operator who started this workflow is no longer an active member.",
      now,
    });
    return { status: "failed", recovered: false, reason: "membership_missing" };
  }
  const gate = await workflowExecutionState(store, businessId, run.workflow_id, {
    requireWorkflowActive: Boolean(run.trigger_event_id),
  });
  if (!gate.ok) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: run.output_text || null,
      error: gate.message,
      now,
    });
    await markTriggeredEventFailed(store, businessId, run, gate.message, now);
    return { status: "failed", recovered: false, reason: gate.code };
  }
  const workflow = gate.workflow;
  const steps = await store.listWorkflowRunSteps(businessId, run.id);
  const incomplete = steps.find((step) => !["completed", "skipped"].includes(step.status));
  if (incomplete) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: steps
        .filter((step) => step.status === "completed" && step.output)
        .map((step) => `### ${step.title} (${step.agent_key})\n${step.output}`)
        .join("\n\n")
        .slice(0, 12000) || null,
      error: `The workflow was interrupted while step ${incomplete.step_index + 1} was in flight. Start it again; completed output is preserved.`,
      now,
    });
    return { status: "failed", recovered: false, reason: "incomplete_step" };
  }
  const claimed = await store.claimStaleWorkflowRun({
    id: run.id,
    businessId,
    cutoff: new Date(Date.now() - 90 * 1000).toISOString(),
    now,
  });
  if (!claimed) return { status: "running", recovered: false, reason: "not_stale" };
  if (typeof executeBusinessAi !== "function") {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: run.output_text || null,
      error: "The workflow could not resume because the AI runtime is unavailable.",
      now,
    });
    return { status: "failed", recovered: false, reason: "ai_unavailable" };
  }
  const context = { user: { id: user.id, name: user.name, email: user.email } };
  await store.addActivity({
    businessId,
    actorUserId: null,
    kind: "automation",
    detail: `Recovered an interrupted workflow from step ${steps.length + 1}.`,
    now,
  });
  try {
    const result = await executeSteps({
      store,
      context,
      membership,
      workflow,
      run: await store.getWorkflowRun(businessId, run.id),
      startIndex: steps.length,
      options: { env, executeBusinessAi },
      inputText: run.input_text,
      priorOutputs: steps
        .filter((step) => step.status === "completed" && step.output)
        .map((step) => `### ${step.title}\n${step.output}`),
    });
    return { status: result?.status || "unknown", recovered: true };
  } catch (error) {
    await store.finishWorkflowRun({
      id: run.id,
      businessId,
      status: "failed",
      output: null,
      error: String(error?.message || "Recovered workflow failed.").slice(0, 300),
      now: new Date().toISOString(),
    });
    return { status: "failed", recovered: true };
  }
}

export async function resumeWorkflowAfterDecision({
  store,
  context,
  membership,
  step,
  decision,
  options,
}) {
  const run = await store.getWorkflowRun(membership.business_id, step.run_id);
  if (!run) throw new WorkflowValidationError("Workflow run not found.", 404, "RUN_NOT_FOUND");
  if (run.status !== "needs_approval") {
    throw new WorkflowValidationError(
      "This workflow run is not waiting for approval.",
      409,
      "RUN_NOT_WAITING",
    );
  }
  const workflow = await store.getBusinessWorkflow(membership.business_id, run.workflow_id);
  if (!workflow) throw new WorkflowValidationError("Workflow not found.", 404, "WORKFLOW_NOT_FOUND");
  const now = new Date().toISOString();
  if (decision !== "approve") {
    await store.updateWorkflowStep({
      id: step.id,
      businessId: membership.business_id,
      status: "failed",
      output: step.output,
      error: "Rejected by the business owner.",
      now,
    });
    await store.finishWorkflowRun({
      id: run.id,
      businessId: membership.business_id,
      status: "failed",
      output: null,
      error: "A workflow step was rejected by the business owner.",
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: membership.business_id,
      action: "workflow.run_rejected",
      targetType: "workflow_run",
      targetId: run.id,
      metadata: { step: step.step_index },
      now,
    });
    return detail(store, membership.business_id, run.id);
  }

  await store.updateWorkflowStep({
    id: step.id,
    businessId: membership.business_id,
    status: "completed",
    output: step.output,
    error: null,
    now,
  });
  await store.finishWorkflowRun({
    id: run.id,
    businessId: membership.business_id,
    status: "running",
    output: null,
    error: null,
    now,
  });
  const allSteps = await store.listWorkflowRunSteps(membership.business_id, run.id);
  // Include the step just approved: it is completed output and later steps must
  // be able to use it. The final run output must also contain it.
  const priorOutputs = allSteps
    .filter((row) => row.step_index <= step.step_index && row.output)
    .map((row) => `### ${row.title}\n${row.output}`);
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "workflow.run_resumed",
    targetType: "workflow_run",
    targetId: run.id,
    metadata: { step: step.step_index },
    now,
  });
  if (options.env?.DB) {
    await new PlatformStore(options.env.DB)
      .enqueueJob({
        id: crypto.randomUUID(),
        businessId: membership.business_id,
        kind: "workflow.watch",
        payload: { runId: run.id },
        runAt: new Date(Date.now() + 90 * 1000).toISOString(),
        maxAttempts: 8,
        now: new Date().toISOString(),
      })
      .catch(() => null);
  }
  return executeSteps({
    store,
    context,
    membership,
    workflow,
    run,
    startIndex: step.step_index + 1,
    options,
    inputText: run.input_text,
    priorOutputs,
  });
}
