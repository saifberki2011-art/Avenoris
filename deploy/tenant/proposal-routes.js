/* Automation proposal lifecycle.

   A proposal is a stored agency decision, separate from workspace approval,
   action approval and workflow activation. Customers can request and inspect
   their own proposal. Only a platform owner can review, implement and activate
   it. Implementation produces a paused workflow and a paused trigger; neither
   becomes active without the explicit owner activation step. */

import {
  assertPlatformOwner,
  json,
  randomToken,
  readJson,
  requireCsrf,
  sha256,
  TenantError,
} from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import { notify, notifyPlatform } from "./push.js";
import {
  validateWorkflowSteps,
  workflowRunView,
  WorkflowValidationError,
} from "./workflow-runner.js";

const BOOKING_FIELDS = Object.freeze({
  required: ["customerName", "email", "start", "end", "service"],
  preflight: "calendar.availability",
  properties: {
    customerName: { type: "string", maxLength: 120 },
    email: { type: "string", format: "email", maxLength: 254 },
    start: { type: "string", format: "date-time" },
    end: { type: "string", format: "date-time" },
    service: { type: "string", maxLength: 120 },
  },
});

function parseJson(value, fallback) {
  try {
    return JSON.parse(value || "");
  } catch {
    return fallback;
  }
}

function proposalView(row) {
  return {
    id: row.id,
    businessId: row.business_id,
    businessName: row.business_name || null,
    workspaceRequestId: row.workspace_request_id || null,
    title: row.title,
    problem: row.problem,
    solution: row.solution || "",
    trigger: parseJson(row.trigger_json, {}),
    steps: parseJson(row.steps_json, []),
    inputSchema: parseJson(row.input_schema_json, {}),
    integrations: parseJson(row.integrations_json, []),
    outputs: parseJson(row.outputs_json, []),
    approvals: parseJson(row.approvals_json, []),
    limitations: row.limitations || "",
    status: row.status,
    version: Number(row.version || 1),
    reviewNote: row.review_note || null,
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    submittedAt: row.submitted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function validateAutomationDelivery(store, proposal) {
  const workflow = await store.getWorkflowBySourceProposal(proposal.business_id, proposal.id);
  if (!workflow) {
    return {
      ok: false,
      workflow: null,
      trigger: null,
      checks: [{ key: "workflow", label: "Workflow implementation", ok: false, detail: "No workflow is linked to this proposal." }],
    };
  }
  const trigger = await store.getAutomationTriggerByWorkflow(proposal.business_id, workflow.id);
  const checks = [];
  let validSteps = [];
  try {
    const agents = await store.listBusinessAgents(proposal.business_id);
    validSteps = validateWorkflowSteps(
      workflow.steps || [],
      agents.map((agent) => agent.agent_key),
    );
    checks.push({
      key: "steps",
      label: "Workflow steps",
      ok: true,
      detail: `${validSteps.length} configured steps with valid agents and tools.`,
    });
  } catch (error) {
    checks.push({
      key: "steps",
      label: "Workflow steps",
      ok: false,
      detail: error.message || "The workflow steps are invalid.",
    });
  }
  checks.push({
    key: "trigger",
    label: "Incoming trigger",
    ok: Boolean(trigger),
    detail: trigger ? "A tenant-scoped trigger exists and stays paused until activation." : "Create the incoming trigger first.",
  });
  const toolNames = new Set(validSteps.map((step) => step.tool?.name).filter(Boolean));
  const platformStore = new PlatformStore(store.db);
  const connections = await platformStore.listIntegrations(proposal.business_id).catch(() => []);
  const connected = new Set(
    connections.filter((row) => row.status === "connected").map((row) => row.provider),
  );
  const requirements = [];
  if ([...toolNames].some((name) => name.startsWith("calendar."))) {
    requirements.push({ label: "Google Calendar", providers: ["google_calendar"] });
  }
  if (toolNames.has("email.send")) {
    requirements.push({ label: "Email delivery", providers: ["email_resend", "google_gmail"] });
  }
  for (const requirement of requirements) {
    const ok = requirement.providers.some((provider) => connected.has(provider));
    checks.push({
      key: `integration:${requirement.label}`,
      label: requirement.label,
      ok,
      detail: ok
        ? "A connected provider is available."
        : `Connect one of: ${requirement.providers.join(", ")} before activation.`,
    });
  }
  return {
    ok: checks.every((check) => check.ok),
    workflow,
    trigger,
    checks,
    requirements,
  };
}

function failedCheckMessage(checks) {
  const failed = checks.filter((check) => !check.ok).map((check) => `${check.label}: ${check.detail}`);
  return failed.length ? failed.join(" ") : "The automation did not pass validation.";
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

function bookingProposal(businessName, body) {
  const problem = String(body.problem || "").trim();
  return {
    title: String(body.title || `${businessName} appointment booking`).trim().slice(0, 120),
    problem,
    solution:
      "A signed inbound trigger accepts one booking request at a time. The workflow rejects incomplete requests, " +
      "checks the connected calendar in read-only mode, prepares a confirmation, and pauses before every external " +
      "write. The calendar event and customer email are created only after the owner approves those two actions.",
    trigger: {
      type: "webhook",
      authentication: "One-time trigger key in the x-avenoris-trigger-key header",
      payloadFields: BOOKING_FIELDS.required,
      idempotency: "Idempotency-Key header, 8-100 characters",
    },
    steps: [
      {
        agentKey: "operations",
        title: "Validate the booking request",
        instruction:
          "Restate the requested service, customer name and exact start/end time. Point out anything contradictory. " +
          "Do not claim the appointment exists.",
      },
      {
        agentKey: "scheduling",
        title: "Check calendar availability",
        instruction:
          "Call the calendar availability tool for the requested window and report whether the slot is free. " +
          "A conflict must be stated clearly; never invent availability.",
        tool: {
          name: "calendar.check_availability",
          input: { start: "{{event.start}}", end: "{{event.end}}" },
        },
      },
      {
        agentKey: "scheduling",
        title: "Prepare the booking summary",
        instruction:
          "Prepare a concise confirmation for {{event.customerName}} for {{event.service}} from {{event.start}} " +
          "to {{event.end}}. Do not claim the event is booked.",
      },
      {
        agentKey: "scheduling",
        title: "Create the calendar event after approval",
        instruction:
          "Create the approved calendar event only through the tool approval gate. If approval is rejected, do not write.",
        tool: {
          name: "calendar.create_event",
          input: {
            summary: "{{event.service}} - {{event.customerName}}",
            start: "{{event.start}}",
            end: "{{event.end}}",
            description: "Booking request received through the Avenoris customer trigger.",
          },
        },
      },
      {
        agentKey: "support",
        title: "Send the confirmation email after approval",
        instruction:
          "Send one confirmation email to the customer only through the email approval gate. Never claim the email was sent before the tool confirms it.",
        tool: {
          name: "email.send",
          input: {
            to: "{{event.email}}",
            subject: "Booking confirmed: {{event.service}}",
            text: "Hello {{event.customerName}}, your booking for {{event.service}} at {{event.start}} is confirmed.",
          },
        },
      },
    ],
    integrations: ["google_calendar_read", "google_calendar", "email_provider"],
    outputs: [
      "Validated request",
      "Availability result with conflicts",
      "Owner-approved calendar event",
      "Owner-approved customer confirmation email",
      "Durable execution history",
    ],
    approvals: [
      "Platform owner reviews and approves this proposal before implementation.",
      "The owner activates the workflow and its trigger explicitly.",
      "Every calendar write is paused for an action approval.",
      "Every email send is paused for an action approval.",
    ],
    limitations: String(
      body.limitations ||
        "The first release accepts one signed webhook request per booking. It does not collect payment or hold a slot before approval. " +
          "A calendar connection and an email sender must already be configured.",
    ),
    inputSchema: BOOKING_FIELDS,
  };
}

function generalProposal(businessName, body) {
  const problem = String(body.problem || "").trim();
  return {
    title: String(body.title || `${businessName} automation request`).trim().slice(0, 120),
    problem,
    solution:
      "Avenoris records the business request as a reviewable proposal. The owner must add the concrete trigger, " +
      "steps, tools and approvals before any workflow can be implemented or activated.",
    trigger: { type: "owner-defined" },
    steps: [
      {
        agentKey: "operations",
        title: "Analyze the request",
        instruction: `Analyze this request without contacting anyone or changing an external system: ${problem}`,
      },
      {
        agentKey: "operations",
        title: "Prepare the implementation outline",
        instruction:
          "List the required inputs, integrations, read and write actions, approval gates and known limitations. " +
          "Do not claim any external action was performed.",
      },
    ],
    integrations: [],
    outputs: ["Reviewed automation requirements"],
    approvals: ["Platform owner approval before implementation."],
    limitations: "The owner must configure and test all tool bindings before activation.",
    inputSchema: { required: [], properties: {} },
  };
}

async function analyzeRequest({ options, store, membership, context, body }) {
  if (body.analyze !== true || typeof options?.executeBusinessAi !== "function") return null;
  const agents = await store.listBusinessAgents(membership.business_id);
  const agent =
    agents.find((row) => row.agent_key === "operations" && row.status !== "disabled") ||
    agents.find((row) => row.status !== "disabled");
  if (!agent) return null;
  try {
    const result = await options.executeBusinessAi({
      business: {
        id: membership.business_id,
        name: membership.name,
        industry: membership.industry,
      },
      user: { id: context.user.id, name: context.user.name },
      membership: { role: membership.role, permissions: parseJson(membership.permissions_json, []) },
      agent: { id: agent.id, key: agent.agent_key, name: agent.name },
      systemPrompt:
        "You are Avenoris Operations. Analyze an automation request for a platform owner. State the problem, the safe automation steps, required integrations, read/write risk, approval gates and limitations. Do not promise that anything external was done. Return plain text, at most 250 words.",
      prompt: [
        `Business: ${membership.name} (${membership.industry || "general"})`,
        `Requested automation: ${String(body.problem || "").slice(0, 1600)}`,
        `Use case: ${String(body.preset || "general")}`,
      ].join("\n"),
      clientKey: `proposal-analysis:${membership.business_id}`,
      skipApproval: true,
    });
    if (result?.provider && result?.model && result?.requestId) {
      await store
        .recordAiUsage({
          businessId: membership.business_id,
          userId: context.user.id,
          agentId: agent.id,
          provider: result.provider,
          model: result.model,
          inputTokens: result.usage?.inputTokens ?? null,
          outputTokens: result.usage?.outputTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          latencyMs: result.latencyMs ?? null,
          status: result.ok ? "completed" : "failed",
          requestId: result.requestId,
          orchestratorRunId: null,
          costMicros: result.costMicros ?? null,
          costBasis: result.costBasis ?? null,
          attempts: result.attempts ?? null,
          now: new Date().toISOString(),
        })
        .catch(() => null);
    }
    return result?.ok && result.output ? String(result.output).trim().slice(0, 5000) : null;
  } catch {
    return null;
  }
}

async function handleCustomerProposals(request, store, context, options, env) {
  const membership = await activeMembership(context, store);
  if (request.method === "GET") {
    const proposals = await store.listAutomationProposals(membership.business_id);
    return json({ ok: true, proposals: proposals.map(proposalView) });
  }
  if (request.method !== "POST") return null;
  if (membership.role !== "owner") {
    throw new TenantError("FORBIDDEN", "Only the workspace owner can request an automation.", 403);
  }
  requireCsrf(request, context.session);
  const body = await readJson(request, 16 * 1024);
  const problem = String(body.problem || "").trim();
  if (problem.length < 10 || problem.length > 2000) {
    throw new TenantError(
      "INVALID_REQUEST",
      "Describe the automation problem in 10 to 2000 characters.",
      400,
    );
  }
  const draft =
    body.preset === "appointment_booking"
      ? bookingProposal(membership.name, body)
      : generalProposal(membership.name, body);
  const analysis = await analyzeRequest({ options, store, membership, context, body });
  const now = new Date().toISOString();
  const proposal = await store.createAutomationProposal({
    id: crypto.randomUUID(),
    businessId: membership.business_id,
    title: draft.title,
    problem,
    solution: analysis ? `${draft.solution}\n\nOperations analysis:\n${analysis}` : draft.solution,
    trigger: draft.trigger,
    steps: draft.steps,
    inputSchema: draft.inputSchema,
    integrations: draft.integrations,
    outputs: draft.outputs,
    approvals: draft.approvals,
    limitations: draft.limitations,
    userId: context.user.id,
    now,
  });
  const submitted = await store.updateAutomationProposal({
    id: proposal.id,
    businessId: membership.business_id,
    status: "in_review",
    now,
  });
  await store.audit({
    actorUserId: context.user.id,
    businessId: membership.business_id,
    action: "proposal.submitted",
    targetType: "automation_proposal",
    targetId: proposal.id,
    metadata: { preset: body.preset || "general", analyzed: Boolean(analysis) },
    now,
  });
  await store.addActivity({
    businessId: membership.business_id,
    actorUserId: context.user.id,
    kind: "automation",
    detail: `Automation proposal submitted: ${proposal.title}`,
    now,
  });
  await notifyPlatform({
    platformStore: new PlatformStore(env.DB),
    env,
    category: "proposal_review",
    dedupeKey: `proposal:${proposal.id}:review`,
    title: "Avenoris — Proposal needs review",
    body: "A customer submitted an automation proposal. Open the Agency Center to review it.",
    url: "/os/#platform",
    severity: "warning",
    sourceBusinessId: membership.business_id,
  }).catch(() => null);
  return json(
    { ok: true, proposal: proposalView(submitted) },
    201,
  );
}

async function handleCustomerProposalDetail(request, store, context, proposalId) {
  const membership = await activeMembership(context, store);
  const proposal = await store.getAutomationProposal(membership.business_id, proposalId);
  if (!proposal) throw new TenantError("PROPOSAL_NOT_FOUND", "Proposal not found.", 404);
  if (request.method === "GET") return json({ ok: true, proposal: proposalView(proposal) });
  if (request.method !== "PATCH") return null;
  if (membership.role !== "owner") {
    throw new TenantError("FORBIDDEN", "Only the workspace owner can update this request.", 403);
  }
  requireCsrf(request, context.session);
  if (!["draft", "in_review"].includes(proposal.status)) {
    throw new TenantError(
      "PROPOSAL_LOCKED",
      "This proposal is already decided and can no longer be edited by the customer.",
      409,
    );
  }
  const body = await readJson(request, 8 * 1024);
  const updated = await store.updateAutomationProposal({
    id: proposal.id,
    businessId: membership.business_id,
    problem:
      typeof body.problem === "string" && body.problem.trim().length >= 10
        ? body.problem.trim().slice(0, 2000)
        : undefined,
    now: new Date().toISOString(),
  });
  return json({ ok: true, proposal: proposalView(updated) });
}

async function handleOwnerProposalAutomation(request, store, context, proposalId) {
  assertPlatformOwner(context.user);
  if (request.method !== "GET") return null;
  const proposal = await store.getAutomationProposalAny(proposalId);
  if (!proposal) throw new TenantError("PROPOSAL_NOT_FOUND", "Proposal not found.", 404);
  const workflow = await store.getWorkflowBySourceProposal(proposal.business_id, proposal.id);
  if (!workflow) {
    return json({ ok: true, proposal: proposalView(proposal), workflow: null, trigger: null, versions: [], runs: [] });
  }
  const [trigger, versions, runs] = await Promise.all([
    store.getAutomationTriggerByWorkflow(proposal.business_id, workflow.id),
    store.listWorkflowVersions(proposal.business_id, workflow.id),
    store.listWorkflowRuns(proposal.business_id, workflow.id, 20),
  ]);
  const steps = await store.listWorkflowRunStepsForRuns(
    proposal.business_id,
    runs.map((run) => run.id),
  );
  const stepsByRun = new Map();
  for (const step of steps) {
    const group = stepsByRun.get(step.run_id) || [];
    group.push(step);
    stepsByRun.set(step.run_id, group);
  }
  return json({
    ok: true,
    proposal: proposalView(proposal),
    workflow: {
      id: workflow.id,
      name: workflow.name,
      status: workflow.status,
      version: workflow.version,
      sourceProposalId: workflow.sourceProposalId,
      steps: workflow.steps,
      inputSchema: workflow.inputSchema,
    },
    trigger: trigger
      ? {
          id: trigger.id,
          name: trigger.name,
          status: trigger.status,
          secretHint: trigger.secret_hint,
          workflowVersion: trigger.workflow_version,
          lastReceivedAt: trigger.last_received_at,
          lastSuccessAt: trigger.last_success_at,
          lastError: trigger.last_error,
        }
      : null,
    versions,
    runs: runs.map((run) =>
      workflowRunView(run, stepsByRun.get(run.id) || [], workflow.name, workflow.steps),
    ),
  });
}

async function handleOwnerProposals(request, store, context) {
  assertPlatformOwner(context.user);
  if (request.method !== "GET") return null;
  const proposals = await store.listAllAutomationProposals();
  return json({ ok: true, proposals: proposals.map(proposalView) });
}

async function handleOwnerProposalAction(request, store, context, proposalId, action, env) {
  assertPlatformOwner(context.user);
  if (request.method !== "POST") return null;
  requireCsrf(request, context.session);
  const proposal = await store.getAutomationProposalAny(proposalId);
  if (!proposal) throw new TenantError("PROPOSAL_NOT_FOUND", "Proposal not found.", 404);
  const now = new Date().toISOString();

  if (action === "review") {
    if (!["draft", "in_review"].includes(proposal.status)) {
      throw new TenantError(
        "PROPOSAL_FINALIZED",
        "This proposal is already decided. Pause the live automation instead of changing its closed proposal.",
        409,
      );
    }
    const body = await readJson(request, 32 * 1024);
    const decision = body.decision;
    if (decision !== "approve" && decision !== "reject") {
      throw new TenantError("INVALID_DECISION", "Choose approve or reject.", 400);
    }
    let editedSteps;
    if (Array.isArray(body.steps)) {
      const agents = await store.listBusinessAgents(proposal.business_id);
      try {
        editedSteps = validateWorkflowSteps(
          body.steps,
          agents.map((agent) => agent.agent_key),
        );
      } catch (error) {
        throw new TenantError(
          error.code || "INVALID_WORKFLOW",
          error.message || "The proposal steps are invalid.",
          error.status || 400,
        );
      }
    }
    const reviewed = await store.updateAutomationProposal({
      id: proposal.id,
      businessId: proposal.business_id,
      title: typeof body.title === "string" ? body.title.trim().slice(0, 120) : undefined,
      problem: typeof body.problem === "string" ? body.problem.trim().slice(0, 2000) : undefined,
      solution: typeof body.solution === "string" ? body.solution.trim().slice(0, 6000) : undefined,
      steps: editedSteps,
      inputSchema:
        body.inputSchema && typeof body.inputSchema === "object" ? body.inputSchema : undefined,
      limitations:
        typeof body.limitations === "string" ? body.limitations.trim().slice(0, 2000) : undefined,
      status: decision === "approve" ? "approved" : "rejected",
      reviewNote: String(body.note || "").trim().slice(0, 1000) || null,
      reviewedBy: context.user.id,
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: proposal.business_id,
      action: decision === "approve" ? "proposal.approved" : "proposal.rejected",
      targetType: "automation_proposal",
      targetId: proposal.id,
      metadata: { note: String(body.note || "").slice(0, 300) },
      now,
    });
    return json({ ok: true, proposal: proposalView(reviewed) });
  }

  if (action === "implement") {
    if (proposal.status !== "approved") {
      throw new TenantError(
        "PROPOSAL_NOT_APPROVED",
        "Approve the proposal before creating its workflow implementation.",
        409,
      );
    }
    const body = await readJson(request, 32 * 1024);
    const agents = await store.listBusinessAgents(proposal.business_id);
    const agentKeys = agents.map((agent) => agent.agent_key);
    let validated;
    try {
      validated = validateWorkflowSteps(
        Array.isArray(body.steps) ? body.steps : parseJson(proposal.steps_json, []),
        agentKeys,
      );
    } catch (error) {
      if (error instanceof WorkflowValidationError) {
        throw new TenantError(error.code || "INVALID_WORKFLOW", error.message, error.status || 400);
      }
      throw error;
    }
    const inputSchema =
      body.inputSchema && typeof body.inputSchema === "object"
        ? body.inputSchema
        : parseJson(proposal.input_schema_json, { required: [], properties: {} });
    const workflow = await store.createBusinessWorkflow({
      id: crypto.randomUUID(),
      businessId: proposal.business_id,
      name: proposal.title,
      description: proposal.solution.slice(0, 600),
      steps: validated,
      inputSchema,
      sourceProposalId: proposal.id,
      userId: context.user.id,
      now,
    });
    let trigger = await store.getAutomationTriggerByWorkflow(proposal.business_id, workflow.id);
    let secret = null;
    if (!trigger) {
      secret = randomToken(32);
      trigger = await store.createAutomationTrigger({
        id: crypto.randomUUID(),
        businessId: proposal.business_id,
        workflowId: workflow.id,
        workflowVersion: workflow.version,
        name: `${workflow.name} trigger`,
        secretHash: await sha256(secret),
        secretHint: secret.slice(0, 6),
        userId: context.user.id,
        now,
      });
    }
    const configured = await store.updateAutomationProposal({
      id: proposal.id,
      businessId: proposal.business_id,
      status: "configured",
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: proposal.business_id,
      action: "proposal.implemented",
      targetType: "automation_proposal",
      targetId: proposal.id,
      metadata: { workflowId: workflow.id, steps: validated.length },
      now,
    });
    return json(
      {
        ok: true,
        proposal: proposalView(configured),
        workflow,
        trigger: trigger
          ? {
              id: trigger.id,
              status: trigger.status,
              secretHint: trigger.secret_hint,
              version: trigger.workflow_version,
            }
          : null,
        secret,
        note: secret
          ? "The trigger is paused. Give the one-time secret to the customer through a secure channel, then activate explicitly."
          : "A trigger already exists. Rotate it if the customer needs a new secret.",
      },
      201,
    );
  }

  if (action === "test") {
    if (!["configured", "tested", "paused"].includes(proposal.status)) {
      throw new TenantError("PROPOSAL_NOT_TESTABLE", "Implement the workflow before testing it.", 409);
    }
    const validation = await validateAutomationDelivery(store, proposal);
    if (!validation.ok) {
      throw new TenantError("WORKFLOW_TEST_FAILED", failedCheckMessage(validation.checks), 409);
    }
    const testedWorkflow = validation.workflow;
    const tested = await store.updateAutomationProposal({
      id: proposal.id,
      businessId: proposal.business_id,
      status: "tested",
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: proposal.business_id,
      action: "proposal.tested",
      targetType: "automation_proposal",
      targetId: proposal.id,
      metadata: { workflowId: testedWorkflow.id, checks: validation.checks.length },
      now,
    });
    await notifyPlatform({
      platformStore: new PlatformStore(env.DB),
      env,
      category: "workflow_validated",
      dedupeKey: `proposal:${proposal.id}:validated:${testedWorkflow.version}:${testedWorkflow.id}`,
      title: "Avenoris — Workflow validated",
      body: "An automation passed its delivery checks and is ready for activation.",
      url: "/os/#platform",
      severity: "info",
      sourceBusinessId: proposal.business_id,
    }).catch(() => null);
    return json({
      ok: true,
      proposal: proposalView(tested),
      workflow: testedWorkflow,
      trigger: validation.trigger
        ? { id: validation.trigger.id, status: validation.trigger.status }
        : null,
      checks: validation.checks,
    });
  }

  if (action === "pause") {
    if (!["active", "tested", "paused"].includes(proposal.status)) {
      throw new TenantError("PROPOSAL_NOT_ACTIVE", "There is no active automation to pause.", 409);
    }
    const workflow = await store.getWorkflowBySourceProposal(proposal.business_id, proposal.id);
    if (!workflow) throw new TenantError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
    const trigger = await store.getAutomationTriggerByWorkflow(proposal.business_id, workflow.id);
    const pausedWorkflow = await store.setBusinessWorkflowStatus({
      id: workflow.id,
      businessId: proposal.business_id,
      status: "paused",
      userId: context.user.id,
      now,
    });
    const pausedTrigger = trigger
      ? await store.setAutomationTriggerStatus({
          id: trigger.id,
          businessId: proposal.business_id,
          status: "paused",
          now,
        })
      : null;
    const paused = await store.updateAutomationProposal({
      id: proposal.id,
      businessId: proposal.business_id,
      status: "paused",
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: proposal.business_id,
      action: "proposal.paused",
      targetType: "automation_proposal",
      targetId: proposal.id,
      metadata: { workflowId: workflow.id },
      now,
    });
    const notificationStore = new PlatformStore(env.DB);
    await notify({
      platformStore: notificationStore,
      env,
      businessId: proposal.business_id,
      category: "workflow_paused",
      dedupeKey: `proposal:${proposal.id}:paused:${workflow.version}:${now}`,
      title: "Avenoris — Automation paused",
      body: "An automation in your workspace is paused. Open Avenoris for the current state.",
      url: "/os/#workflows",
      severity: "warning",
      audience: "customer",
    }).catch(() => null);
    await notifyPlatform({
      platformStore: notificationStore,
      env,
      category: "workflow_paused",
      dedupeKey: `proposal:${proposal.id}:paused:${workflow.version}:${now}`,
      title: "Avenoris — Automation paused",
      body: "A customer automation was paused. Open the Agency Center to inspect it.",
      url: "/os/#platform",
      severity: "warning",
      sourceBusinessId: proposal.business_id,
    }).catch(() => null);
    return json({
      ok: true,
      proposal: proposalView(paused),
      workflow: pausedWorkflow,
      trigger: pausedTrigger,
    });
  }

  if (action === "activate") {
    if (!["tested", "paused"].includes(proposal.status)) {
      throw new TenantError(
        "PROPOSAL_NOT_TESTED",
        "Test and validate this implementation before activation.",
        409,
      );
    }
    const body = await readJson(request, 4 * 1024);
    const workflowId = String(body.workflowId || "").trim();
    const validation = await validateAutomationDelivery(store, proposal);
    const workflow = validation.workflow;
    if (!workflow) throw new TenantError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
    if (workflowId && workflowId !== workflow.id) {
      throw new TenantError("WORKFLOW_NOT_OWNED", "That workflow does not belong to this proposal.", 409);
    }
    if (!validation.ok) {
      throw new TenantError("WORKFLOW_TEST_FAILED", failedCheckMessage(validation.checks), 409);
    }
    const trigger = validation.trigger;
    if (!trigger) throw new TenantError("TRIGGER_NOT_FOUND", "Create the trigger first.", 409);
    await store.setBusinessWorkflowStatus({
      id: workflow.id,
      businessId: proposal.business_id,
      status: "active",
      userId: context.user.id,
      now,
    });
    const activeTrigger = await store.setAutomationTriggerStatus({
      id: trigger.id,
      businessId: proposal.business_id,
      status: "active",
      now,
    });
    await store.setAutomationTriggerWorkflowVersion({
      id: trigger.id,
      businessId: proposal.business_id,
      workflowVersion: workflow.version,
      now,
    });
    const activated = await store.updateAutomationProposal({
      id: proposal.id,
      businessId: proposal.business_id,
      status: "active",
      now,
    });
    await store.audit({
      actorUserId: context.user.id,
      businessId: proposal.business_id,
      action: "proposal.activated",
      targetType: "automation_proposal",
      targetId: proposal.id,
      metadata: { workflowId: workflow.id, triggerId: trigger.id },
      now,
    });
    const notificationStore = new PlatformStore(env.DB);
    await notify({
      platformStore: notificationStore,
      env,
      businessId: proposal.business_id,
      category: "workflow_activated",
      dedupeKey: `proposal:${proposal.id}:activated:${workflow.version}:${now}`,
      title: "Avenoris — Automation activated",
      body: "An automation in your workspace is active. Open Avenoris for the current state.",
      url: "/os/#workflows",
      severity: "info",
      audience: "customer",
    }).catch(() => null);
    await notifyPlatform({
      platformStore: notificationStore,
      env,
      category: "workflow_activated",
      dedupeKey: `proposal:${proposal.id}:activated:${workflow.version}:${now}`,
      title: "Avenoris — Automation activated",
      body: "A customer automation was activated. Open the Agency Center to inspect it.",
      url: "/os/#platform",
      severity: "info",
      sourceBusinessId: proposal.business_id,
    }).catch(() => null);
    return json({
      ok: true,
      proposal: proposalView(activated),
      workflow: await store.getBusinessWorkflow(proposal.business_id, workflow.id),
      trigger: { id: activeTrigger.id, status: activeTrigger.status },
    });
  }

  throw new TenantError("UNKNOWN_ACTION", "Unknown proposal action.", 404);
}

export async function handleProposalRequest(request, env, { store, context, options }) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/business/proposals") {
    return handleCustomerProposals(request, store, context, options, env);
  }
  const customerMatch = /^\/api\/business\/proposals\/([A-Za-z0-9-]{1,64})$/.exec(path);
  if (customerMatch) {
    return handleCustomerProposalDetail(request, store, context, customerMatch[1]);
  }
  if (path === "/api/owner/proposals") {
    return handleOwnerProposals(request, store, context);
  }
  const ownerAutomationMatch =
    /^\/api\/owner\/proposals\/([A-Za-z0-9-]{1,64})\/automation$/.exec(path);
  if (ownerAutomationMatch) {
    return handleOwnerProposalAutomation(request, store, context, ownerAutomationMatch[1]);
  }
  const ownerMatch =
    /^\/api\/owner\/proposals\/([A-Za-z0-9-]{1,64})\/(review|implement|activate|test|pause)$/.exec(path);
  if (ownerMatch) {
    return handleOwnerProposalAction(request, store, context, ownerMatch[1], ownerMatch[2], env);
  }
  return null;
}
