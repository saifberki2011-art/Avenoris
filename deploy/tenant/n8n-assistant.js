/* Deterministic n8n commands for the Assistant.

   The operator writes a normal sentence; this module decides which real n8n
   operation answers it and runs that operation. It never calls a language model
   and never invents a workflow or an execution.

   Safety:
   - read requests read the stored mirror, refreshed by one bounded API call;
   - activation and deactivation run immediately because they are reversible
     and send nothing, but only for one clearly named workflow;
   - creating a workflow goes through the existing approval gate;
   - editing ("fix") is a diagnosis only. Avenoris does not silently rewrite a
     workflow that belongs to the owner. */

import { requestN8nOperation } from "./n8n-api.js";
import {
  n8nWorkCenter,
  remoteExecutionDetail,
  setRemoteWorkflowActive,
} from "./n8n-sync.js";

function nowIso() {
  return new Date().toISOString();
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function short(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function dateTime(value) {
  if (!value) return "never";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toISOString().replace("T", " ").slice(0, 16) + " UTC"
    : "unknown";
}

function statusWord(status) {
  if (!status) return "no execution";
  if (status === "success") return "success";
  if (status === "error" || status === "crashed") return "failed";
  if (status === "running" || status === "waiting") return "running";
  return status;
}

function workflowLine(workflow) {
  return `${workflow.name} (id ${workflow.id}) — ${workflow.active ? "active" : "inactive"}, ${
    workflow.triggerLabel
  }, last run ${statusWord(workflow.lastExecutionStatus)} at ${dateTime(workflow.lastExecutionAt)}${
    workflow.lastError ? `, error: ${short(workflow.lastError, 160)}` : ""
  }`;
}

const CHANNEL_WORDS = /\b(e-?mail|slack|whatsapp|sms|telegram|discord|teams|notion|sheets)\b/i;

export function parseN8nIntent(input) {
  const text = String(input || "").trim();
  const lower = text.toLowerCase();
  if (text.length < 3) return null;
  const mentionsN8n = /\bn8n\b/.test(lower);
  const mentionsAutomation = /\b(automation|automations|workflow|workflows)\b/.test(lower);
  const mentionsExecution = /\bexecutions?|runs?\b/.test(lower);
  /* A Google brief is the existing deterministic automation. Leave it to that
     parser so "check my Gmail every morning" is not turned into an n8n call. */
  if (/\b(gmail|google calendar|calendar|agenda|inbox|morning brief)\b/.test(lower) && !mentionsN8n) {
    return null;
  }

  if (/\b(create|make|build|set up|add)\b/.test(lower) && mentionsAutomation) {
    return { kind: "create" };
  }
  if (
    /^(please\s+)?(turn|switch|set|power)\s+(off|on)\b/.test(lower) ||
    /\b(disable|enable|activate|deactivate|pause|resume)\b/.test(lower) && mentionsAutomation
  ) {
    return { kind: "toggle", on: /\b(on|enable|activate|resume)\b/.test(lower) && !/\boff\b/.test(lower) };
  }
  if (/\b(why|what)\b/.test(lower) && /\b(fail|failed|failure|error|broke|broken)\b/.test(lower)) {
    return { kind: "failure" };
  }
  if (/\bfix\b/.test(lower) && mentionsAutomation) {
    return { kind: "failure", fixRequested: true };
  }
  if (mentionsExecution && /\b(show|list|give|last|recent|get)\b/.test(lower)) {
    const count = /\b(\d{1,2})\b/.exec(lower);
    return { kind: "executions", limit: count ? Number(count[1]) : 10 };
  }
  if (mentionsN8n && /\b(status|health|connection|connected|state)\b/.test(lower)) {
    return { kind: "status" };
  }
  if (mentionsAutomation && /\b(show|list|which|what|active|all|overview)\b/.test(lower)) {
    return { kind: "list", activeOnly: /\bactive\b/.test(lower) && !/\binactive\b/.test(lower) };
  }
  if (mentionsN8n && /\b(show|list|which|what|active|all|overview)\b/.test(lower)) {
    return { kind: "list", activeOnly: false };
  }
  return null;
}

function matchWorkflows(workflows, phrase) {
  const needle = normalize(phrase)
    .replace(/\b(the|my|our|please|automation|automations|workflow|workflows|in|n8n|for|company|of|me)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!needle) return [];
  const exact = workflows.filter((workflow) => normalize(workflow.name) === needle);
  if (exact.length) return exact;
  const tokens = needle.split(" ").filter((token) => token.length > 2);
  const scored = workflows
    .map((workflow) => {
      const name = normalize(workflow.name);
      const full = name.includes(needle) ? 100 + needle.length : 0;
      const partial = tokens.filter((token) => name.includes(token)).length * 10;
      return { workflow, score: full || partial };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  if (scored.length > 1 && scored[1].score === scored[0].score) return [];
  return [scored[0].workflow];
}

function toggleTarget(instruction) {
  return String(instruction || "")
    .replace(/^\s*(please\s+)?/i, "")
    .replace(/\b(turn|switch|set|power)\s+(off|on)\b/i, " ")
    .replace(/\b(disable|enable|activate|deactivate|pause|resume)\b/i, " ")
    .replace(/\bfor\s+(company|business)\s+[^.,!?]+/i, " ")
    .replace(/[.?!]+$/, "")
    .trim();
}

function executionLine(execution) {
  const duration =
    execution.durationMs === null || execution.durationMs === undefined
      ? "duration unknown"
      : `${Math.max(1, Math.round(execution.durationMs / 1000))}s`;
  return `#${execution.id} ${statusWord(execution.status)} · ${execution.workflowName || execution.workflowId || "unknown workflow"} · ${dateTime(
    execution.startedAt,
  )} · ${duration}${execution.error ? ` · ${short(execution.error, 140)}` : ""}`;
}

function scaffoldName(instruction) {
  const quoted = /["“']([^"”']{3,80})["”']/.exec(instruction);
  if (quoted) return quoted[1].trim().slice(0, 120);
  const called = /\b(?:called|named)\s+(.+)$/i.exec(instruction);
  if (called) return called[1].replace(/[.?!]+$/, "").trim().slice(0, 120);
  return short(
    instruction
      .replace(/\b(create|make|build|set up|add)\b/gi, " ")
      .replace(/\b(an?|the)\b/gi, " ")
      .replace(/\bautomation\b|\bworkflow\b/gi, " ")
      .replace(/\b(in|with|through)\s+n8n\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim(),
    80,
  ) || "Avenoris webhook";
}

function webhookPathFor(name) {
  const base = normalize(name).replace(/\s+/g, "-").slice(0, 48) || "avenoris-webhook";
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

async function createScaffold({ store, platformStore, env, membership, user, instruction, now }) {
  const name = scaffoldName(instruction);
  const path = webhookPathFor(name);
  const requested = await requestN8nOperation({
    platformStore,
    store,
    env,
    membership,
    userId: user.id,
    kind: "create",
    input: {
      name,
      nodes: [
        {
          parameters: { httpMethod: "POST", path, responseMode: "responseNode", options: {} },
          name: "Webhook",
          type: "n8n-nodes-base.webhook",
          typeVersion: 2,
          position: [0, 0],
          webhookId: path,
        },
        {
          parameters: { respondWith: "text", responseBody: "accepted", options: {} },
          name: "Respond to Webhook",
          type: "n8n-nodes-base.respondToWebhook",
          typeVersion: 1.1,
          position: [220, 0],
        },
      ],
      connections: {
        Webhook: { main: [[{ node: "Respond to Webhook", type: "main", index: 0 }]] },
      },
      settings: {},
    },
    now,
  });
  return {
    answer: `I prepared a real n8n workflow "${name}" for ${membership.name}. It waits for an HTTPS POST on /webhook/${path} and answers "accepted". It does not notify anyone yet: no email, Slack or WhatsApp credential is connected. Approve it in Approvals to send it to n8n, then add the notification node in n8n.${
      CHANNEL_WORDS.test(instruction)
        ? " A channel was named, but Avenoris does not store that provider credential, so it did not add a node that would fail."
        : ""
    }`,
    operation: requested.operation,
    created: false,
    pendingApproval: true,
  };
}

export async function handleN8nAssistantIntent({
  store,
  platformStore,
  env,
  membership,
  user,
  instruction,
  now = nowIso(),
}) {
  const intent = parseN8nIntent(instruction);
  if (!intent) return null;
  const businessId = membership.business_id;

  const center = await n8nWorkCenter({
    platformStore,
    env,
    businessId,
    refresh: false,
    now,
  }).catch((error) => ({
    ok: false,
    error: error?.message || "The n8n read failed.",
    workflows: [],
    executions: [],
  }));

  if (!center.ok) {
    return {
      answer: `I could not read n8n: ${short(center.error || "unknown error", 220)}. Nothing was changed.`,
      blocked: true,
    };
  }
  if (!center.connection) {
    return {
      answer:
        "n8n is not connected to this workspace yet. Open Integrations, save the n8n base URL and an API key, then ask again. Nothing was created or changed.",
      blocked: true,
    };
  }

  const workflows = center.workflows || [];
  const syncNote = center.sync?.lastError
    ? ` The last sync failed: ${short(center.sync.lastError, 160)}. The list below is the last stored state.`
    : center.sync?.stale
      ? ` The mirror is from ${dateTime(center.sync.lastSyncAt)} and may be out of date.`
      : "";

  if (intent.kind === "status") {
    return {
      answer: `n8n at ${center.connection.baseUrl} reports ${center.connection.status}. Avenoris stores ${workflows.length} workflow${
        workflows.length === 1 ? "" : "s"
      } (${center.counts.active} active, ${center.counts.failing} failing). Last successful read: ${dateTime(
        center.sync?.lastSyncAt,
      )}.${center.sync?.lastError ? ` Last error: ${short(center.sync.lastError, 200)}.` : ""}${
        syncNote ? "" : " No execution data is polled on a timer."
      }`,
      n8n: { workflowCount: workflows.length, active: center.counts.active },
    };
  }

  if (intent.kind === "list") {
    const rows = intent.activeOnly ? workflows.filter((workflow) => workflow.active) : workflows;
    if (!rows.length) {
      return {
        answer: intent.activeOnly
          ? `No n8n workflow in ${membership.name} is active.${syncNote}`
          : `No n8n workflow is stored for ${membership.name} yet.${syncNote}`,
        workflows: [],
      };
    }
    return {
      answer: `${intent.activeOnly ? "Active" : "Stored"} n8n workflows in ${membership.name}:\n${rows
        .slice(0, 30)
        .map((workflow) => `· ${workflowLine(workflow)}`)
        .join("\n")}${rows.length > 30 ? `\n… and ${rows.length - 30} more.` : ""}${syncNote}`,
      workflows: rows.map((workflow) => ({ id: workflow.id, name: workflow.name, active: workflow.active })),
    };
  }

  if (intent.kind === "executions") {
    const limit = Math.min(Math.max(Number(intent.limit) || 10, 1), 25);
    const rows = (center.executions || []).slice(0, limit);
    if (!rows.length) {
      return {
        answer: `No n8n execution is stored for ${membership.name} yet. Avenoris records one after a workflow reports back or a read returns it.${syncNote}`,
        executions: [],
      };
    }
    return {
      answer: `Last ${rows.length} n8n executions in ${membership.name}:\n${rows
        .map((execution) => `· ${executionLine(execution)}`)
        .join("\n")}${syncNote}`,
      executions: rows,
    };
  }

  if (intent.kind === "failure") {
    const targetPhrase = String(instruction)
      .replace(/\b(why|what|did|does|do|my|the|this|that|an?|automation|workflow|in|n8n|fail|failed|failure|error|broke|broken|fix|please|happen(ed)?)\b/gi, " ")
      .replace(/[?.!]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    let target = matchWorkflows(workflows, targetPhrase)[0] || null;
    if (!target) {
      const failing = workflows.filter((workflow) => workflow.status === "failing");
      if (failing.length === 1) target = failing[0];
      if (failing.length > 1) {
        return {
          answer: `More than one workflow is failing: ${failing
            .map((workflow) => workflow.name)
            .join(", ")}. Name one and I will read its last execution.`,
          candidates: failing.map((workflow) => workflow.name),
        };
      }
    }
    if (!target) {
      return {
        answer: `I did not match that to a stored workflow. Stored workflows: ${
          workflows.map((workflow) => workflow.name).join(", ") || "none"
        }. Nothing was changed.`,
        candidates: workflows.map((workflow) => workflow.name),
      };
    }
    const failed = (center.executions || []).find(
      (execution) =>
        execution.workflowId === target.id && ["error", "crashed"].includes(execution.status),
    );
    if (!failed) {
      return {
        answer: `${target.name} has no stored failed execution. Its last run was ${statusWord(
          target.lastExecutionStatus,
        )} at ${dateTime(target.lastExecutionAt)}.${
          target.lastError ? ` Stored error: ${short(target.lastError, 220)}.` : ""
        } Nothing was changed.`,
      };
    }
    let detail = null;
    try {
      detail = await remoteExecutionDetail({
        platformStore,
        env,
        businessId,
        executionId: failed.id,
        now,
      });
    } catch (error) {
      detail = null;
    }
    const error = detail?.execution?.error;
    const nodeErrors = detail?.execution?.nodeErrors || [];
    return {
      answer: `${target.name} (id ${target.id}) last failed in execution #${failed.id} at ${dateTime(
        failed.startedAt,
      )}.${error?.message ? `\nError: ${short(error.message, 260)}` : failed.error ? `\nStored error: ${short(failed.error, 260)}` : ""}${
        error?.node || nodeErrors[0]?.node ? `\nFailing node: ${error?.node || nodeErrors[0]?.node}` : ""
      }${
        nodeErrors.length > 1
          ? `\nAlso reported: ${nodeErrors
              .slice(1, 4)
              .map((entry) => `${entry.node} — ${short(entry.message, 100)}`)
              .join("; ")}`
          : ""
      }${
        intent.fixRequested
          ? "\nI did not edit the workflow. A workflow is the owner's asset, and an automatic rewrite could break a working node. Fix the named node or its credential in n8n, then run it again."
          : ""
      }`,
      workflow: { id: target.id, name: target.name },
      execution: detail?.execution || failed,
    };
  }

  if (intent.kind === "toggle") {
    const phrase = toggleTarget(instruction);
    const matches = matchWorkflows(workflows, phrase);
    if (matches.length !== 1) {
      const candidates = matches.length ? matches : workflows;
      return {
        answer: matches.length
          ? `That name matches more than one workflow: ${matches
              .map((workflow) => workflow.name)
              .join(", ")}. Name one exactly. Nothing was changed.`
          : `I could not match that to one workflow. Stored workflows: ${
              candidates.map((workflow) => workflow.name).join(", ") || "none"
            }. Nothing was changed.`,
        candidates: candidates.map((workflow) => workflow.name),
      };
    }
    const target = matches[0];
    try {
      const result = await setRemoteWorkflowActive({
        platformStore,
        store,
        env,
        businessId,
        userId: user.id,
        remoteId: target.id,
        active: intent.on,
        now,
      });
      return {
        answer: `${result.name || target.name} is now ${result.active ? "active" : "inactive"} in n8n. n8n confirmed it with HTTP ${
          result.status
        }.${result.active ? "" : " New events will not start it until you switch it on again."}`,
        workflow: { id: target.id, name: target.name, active: result.active },
        changed: true,
      };
    } catch (error) {
      return {
        answer: `n8n did not accept the change for ${target.name}: ${short(
          error?.message || "unknown error",
          240,
        )}. I left the stored state unchanged.`,
        blocked: true,
      };
    }
  }

  if (intent.kind === "create") {
    if (membership.role !== "owner") {
      return {
        answer: "Only the business owner can create an n8n workflow. Nothing was created.",
        blocked: true,
      };
    }
    /* A notification needs a channel and a credential that Avenoris does not
       hold. Creating a webhook scaffold here would look like the request was
       fulfilled while nothing is sent. Ask for the channel instead. */
    if (/\bnotif/i.test(instruction) && !/\b(webhook|receive|accept|intake)\b/i.test(instruction)) {
      return {
        answer:
          "I did not create it yet. A notification needs a channel and its credential inside n8n (for example a Gmail, Slack or WhatsApp credential). Tell me which channel you want and connect that credential in n8n, then I will create the real workflow with that node.",
        blocked: false,
        pendingChannel: true,
      };
    }
    try {
      const result = await createScaffold({
        store,
        platformStore,
        env,
        membership,
        user,
        instruction,
        now,
      });
      return result;
    } catch (error) {
      return {
        answer: `n8n workflow creation could not be prepared: ${short(
          error?.message || "unknown error",
          240,
        )}. Nothing was created.`,
        blocked: true,
      };
    }
  }

  return null;
}
