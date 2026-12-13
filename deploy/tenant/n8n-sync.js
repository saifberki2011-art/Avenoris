/* Real n8n workflow and execution mirror.

   The n8n public API has no subscription endpoint for executions. This module
   therefore uses two honest sources and no global polling loop:

   1. an on-demand read of GET /workflows and GET /executions, cached in D1 for
      a short window, so opening the dashboard does not hammer a 4 GB VPS;
   2. a signed webhook that n8n calls at the end of a run (the execution
      reporter workflow in deploy/integrations/reporters). It authenticates with the
      connection's webhook secret and is deduplicated by remote execution id.

   Nothing here reports a state that n8n did not return. A write is sent to n8n
   first and mirrored locally only after n8n accepted it. */

import { openJson } from "./crypto.js";
import {
  N8nError,
  networkReason,
  serverN8nCredentials,
  serverN8nKeyFor,
  signN8nPayload,
} from "./n8n.js";
import { notify, notifyPlatform } from "./push.js";

const TIMEOUT_MS = 15000;
const SYNC_TTL_MS = 60_000;
const MAX_PAGES = 3;
const PAGE_SIZE = 100;
const EXECUTION_WINDOW = 50;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_EXECUTIONS_STORED = 300;
const encoder = new TextEncoder();

export class N8nSyncError extends N8nError {
  constructor(code, message, status = 502, detail = null) {
    super(code, message, status, detail);
    this.name = "N8nSyncError";
  }
}

function nowIso() {
  return new Date().toISOString();
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function apiBase(baseUrl) {
  const raw = String(baseUrl || "").trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new N8nSyncError("N8N_URL_INVALID", "The stored n8n URL is not valid.", 409);
  }
  if (url.protocol !== "https:") {
    throw new N8nSyncError("N8N_URL_INVALID", "The n8n URL must use HTTPS.", 409);
  }
  const path = url.pathname.replace(/\/+$/, "");
  const root = path.endsWith("/api/v1") ? path : `${path}/api/v1`.replace(/\/+/g, "/");
  return `${url.origin}${root}`;
}

/* The key stays inside this function and is only placed in a request header. */
async function connectionFor(platformStore, env, businessId) {
  const row = await platformStore.getN8nConnection(businessId).catch(() => null);
  if (!row) {
    throw new N8nSyncError("N8N_NOT_CONNECTED", "Connect n8n before reading workflows.", 409);
  }
  if (row.status === "disabled") {
    throw new N8nSyncError("N8N_DISABLED", "This n8n connection is disabled.", 409);
  }
  const stored = row.api_key_enc ? await openJson(env, row.api_key_enc).catch(() => null) : null;
  const server = serverN8nCredentials(env);
  const serverKey = serverN8nKeyFor(env, businessId, row.base_url || server.baseUrl);
  const apiKey = stored?.apiKey || serverKey;
  if (!apiKey) {
    throw new N8nSyncError(
      "N8N_KEY_MISSING",
      "No n8n API key is available. Save an API key for this connection.",
      409,
    );
  }
  return { row, apiKey, base: await apiBase(row.base_url || (serverKey ? server.baseUrl : "")) };
}

function sanitize(text) {
  return String(text || "")
    .replace(/X-N8N-API-KEY[^\s]*/gi, "X-N8N-API-KEY [redacted]")
    .slice(0, 300);
}

async function n8nRequest(base, apiKey, path, { method = "GET", body, idempotencyKey } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const headers = { "X-N8N-API-KEY": apiKey, accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey).slice(0, 120);
  try {
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      redirect: "manual",
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    if (response.status === 401 || response.status === 403) {
      throw new N8nSyncError(
        "N8N_AUTH_FAILED",
        "n8n rejected the API key or the key lacks a required scope.",
        502,
        { status: response.status, n8nMessage: sanitize(data?.message) },
      );
    }
    if (response.status === 404) {
      throw new N8nSyncError(
        "N8N_NOT_FOUND",
        "n8n does not expose this resource or endpoint on the connected version.",
        404,
        { status: 404, n8nMessage: sanitize(data?.message) },
      );
    }
    if (response.status === 429) {
      throw new N8nSyncError("N8N_RATE_LIMITED", "n8n is rate limiting requests.", 429, {
        retryAfter: response.headers.get("retry-after"),
      });
    }
    if (!response.ok) {
      throw new N8nSyncError(
        response.status >= 500 ? "N8N_UNAVAILABLE" : "N8N_REQUEST_REJECTED",
        response.status >= 500
          ? `n8n returned HTTP ${response.status}.`
          : `n8n rejected the request (HTTP ${response.status}).`,
        response.status >= 500 ? 502 : 400,
        { status: response.status, n8nMessage: sanitize(data?.message) },
      );
    }
    return { status: response.status, data };
  } catch (error) {
    if (error instanceof N8nError) throw error;
    if (error?.name === "AbortError") {
      throw new N8nSyncError("N8N_TIMEOUT", "n8n did not answer before the timeout.", 504);
    }
    const reason = networkReason(error);
    throw new N8nSyncError("N8N_UNREACHABLE", `n8n could not be reached (${reason}).`, 502, {
      reason,
    });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------- triggering */

const TRIGGER_LABELS = Object.freeze({
  webhook: "Webhook",
  schedule: "Schedule",
  manual: "Manual start",
  error: "Error trigger",
  form: "Form submission",
  chat: "Chat message",
  workflow: "Called by another workflow",
  app: "App event or polling",
  unknown: "No trigger found",
});

function appTriggerLabel(type) {
  const last = String(type || "").split(".").pop() || "App";
  const words = last
    .replace(/Trigger$/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return words ? `${words} trigger` : "App trigger";
}

/* A workflow can hold more than one trigger node. The primary type is the one
   that describes how it usually starts; every detected trigger is returned so
   the dashboard does not hide the second one. */
export function classifyTrigger(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  const found = [];
  const add = (type, label) => {
    if (!found.some((entry) => entry.type === type)) found.push({ type, label });
  };
  for (const node of list) {
    const nodeType = String(node?.type || "").toLowerCase();
    if (!nodeType) continue;
    if (nodeType === "n8n-nodes-base.webhook") add("webhook", TRIGGER_LABELS.webhook);
    else if (nodeType === "n8n-nodes-base.scheduleTrigger".toLowerCase()) add("schedule", TRIGGER_LABELS.schedule);
    else if (nodeType === "n8n-nodes-base.cron") add("schedule", TRIGGER_LABELS.schedule);
    else if (nodeType === "n8n-nodes-base.manualTrigger".toLowerCase()) add("manual", TRIGGER_LABELS.manual);
    else if (nodeType === "n8n-nodes-base.errorTrigger".toLowerCase()) add("error", TRIGGER_LABELS.error);
    else if (nodeType === "n8n-nodes-base.formTrigger".toLowerCase()) add("form", TRIGGER_LABELS.form);
    else if (nodeType.endsWith(".chattrigger") || nodeType.endsWith("chat_trigger")) add("chat", TRIGGER_LABELS.chat);
    else if (nodeType === "n8n-nodes-base.executeworkflowtrigger") add("workflow", TRIGGER_LABELS.workflow);
    else if (nodeType.includes("trigger")) add("app", appTriggerLabel(node?.type));
  }
  const order = ["webhook", "schedule", "form", "chat", "error", "app", "workflow", "manual"];
  found.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const primary = found[0] || { type: "unknown", label: TRIGGER_LABELS.unknown };
  return {
    type: primary.type,
    label: found.length > 1 ? found.map((entry) => entry.label).join(" + ") : primary.label,
    all: found,
  };
}

export function normalizeExecutionStatus(value) {
  const raw = String(value || "").toLowerCase();
  if (raw === "success") return "success";
  if (raw === "error" || raw === "failed") return "error";
  if (raw === "crashed") return "crashed";
  if (raw === "canceled" || raw === "cancelled") return "canceled";
  if (raw === "running") return "running";
  if (raw === "waiting") return "waiting";
  if (raw === "new") return "new";
  return raw ? raw.slice(0, 20) : "unknown";
}

function executionDuration(startedAt, stoppedAt) {
  const start = Date.parse(startedAt || "");
  const stop = Date.parse(stoppedAt || "");
  if (!Number.isFinite(start) || !Number.isFinite(stop) || stop < start) return null;
  return Math.max(0, stop - start);
}

/* ------------------------------------------------------------ sync engine */

async function loadCurrentWorkflows(platformStore, businessId) {
  const rows = await platformStore.all(
    "SELECT * FROM n8n_remote_workflows WHERE business_id = ?",
    businessId,
  );
  return new Map(rows.map((row) => [String(row.remote_id), row]));
}

async function loadRecentExecutions(platformStore, businessId) {
  const rows = await platformStore.all(
    `SELECT * FROM n8n_remote_executions
      WHERE business_id = ?
      ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT 400`,
    businessId,
  );
  return new Map(rows.map((row) => [String(row.remote_execution_id), row]));
}

function workflowChanged(current, next) {
  if (!current) return true;
  return (
    String(current.name) !== next.name ||
    Number(current.active) !== Number(next.active) ||
    Number(current.archived) !== Number(next.archived) ||
    String(current.trigger_type || "") !== next.triggerType ||
    String(current.remote_updated_at || "") !== String(next.remoteUpdatedAt || "") ||
    Number(current.remote_missing || 0) !== 0 ||
    Number(current.node_count ?? -1) !== Number(next.nodeCount ?? -1)
  );
}

async function upsertWorkflow(platformStore, businessId, workflow, trigger, now) {
  await platformStore.run(
    `INSERT INTO n8n_remote_workflows
       (business_id, remote_id, name, active, archived, trigger_type, trigger_label,
        node_count, tags_json, remote_created_at, remote_updated_at, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (business_id, remote_id) DO UPDATE SET
       name = excluded.name,
       active = excluded.active,
       archived = excluded.archived,
       trigger_type = excluded.trigger_type,
       trigger_label = excluded.trigger_label,
       node_count = excluded.node_count,
       tags_json = excluded.tags_json,
       remote_created_at = COALESCE(excluded.remote_created_at, n8n_remote_workflows.remote_created_at),
       remote_updated_at = COALESCE(excluded.remote_updated_at, n8n_remote_workflows.remote_updated_at),
       remote_missing = 0,
       synced_at = excluded.synced_at`,
    businessId,
    String(workflow.id),
    String(workflow.name || "Untitled workflow").slice(0, 200),
    workflow.active ? 1 : 0,
    workflow.isArchived || workflow.archived ? 1 : 0,
    trigger.type,
    trigger.label.slice(0, 120),
    Array.isArray(workflow.nodes) ? workflow.nodes.length : null,
    JSON.stringify(
      Array.isArray(workflow.tags)
        ? workflow.tags.map((tag) => (typeof tag === "string" ? tag : tag?.name)).filter(Boolean).slice(0, 20)
        : [],
    ),
    workflow.createdAt || null,
    workflow.updatedAt || null,
    now,
  );
}

async function upsertExecution(platformStore, businessId, execution, {
  workflowName = "",
  source = "sync",
  errorMessage = null,
  now,
} = {}) {
  const startedAt = execution.startedAt || execution.started_at || null;
  const stoppedAt = execution.stoppedAt || execution.stopped_at || null;
  await platformStore.run(
    `INSERT INTO n8n_remote_executions
       (business_id, remote_execution_id, remote_workflow_id, workflow_name, status, mode,
        started_at, stopped_at, duration_ms, finished, retry_of, retry_success_id,
        error_message, source, first_seen_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (business_id, remote_execution_id) DO UPDATE SET
       remote_workflow_id = COALESCE(excluded.remote_workflow_id, n8n_remote_executions.remote_workflow_id),
       workflow_name = CASE WHEN excluded.workflow_name <> '' THEN excluded.workflow_name ELSE n8n_remote_executions.workflow_name END,
       status = excluded.status,
       mode = CASE WHEN excluded.mode <> '' THEN excluded.mode ELSE n8n_remote_executions.mode END,
       started_at = COALESCE(excluded.started_at, n8n_remote_executions.started_at),
       stopped_at = COALESCE(excluded.stopped_at, n8n_remote_executions.stopped_at),
       duration_ms = COALESCE(excluded.duration_ms, n8n_remote_executions.duration_ms),
       finished = excluded.finished,
       retry_of = COALESCE(excluded.retry_of, n8n_remote_executions.retry_of),
       retry_success_id = COALESCE(excluded.retry_success_id, n8n_remote_executions.retry_success_id),
       error_message = COALESCE(excluded.error_message, n8n_remote_executions.error_message),
       source = CASE WHEN excluded.source = 'webhook' THEN 'webhook' ELSE n8n_remote_executions.source END,
       updated_at = excluded.updated_at`,
    businessId,
    String(execution.id ?? execution.executionId ?? ""),
    execution.workflowId ? String(execution.workflowId) : null,
    String(workflowName || "").slice(0, 200),
    normalizeExecutionStatus(execution.status),
    String(execution.mode || "").slice(0, 40),
    startedAt,
    stoppedAt,
    executionDuration(startedAt, stoppedAt),
    execution.finished ? 1 : stoppedAt ? 1 : 0,
    execution.retryOf ? String(execution.retryOf) : null,
    execution.retrySuccessId ? String(execution.retrySuccessId) : null,
    errorMessage ? String(errorMessage).slice(0, 400) : null,
    source,
    now,
    now,
  );
}

/* Recompute what the dashboard shows for one workflow from stored executions.
   This never guesses: a value is copied from a row that exists. */
export async function refreshWorkflowAggregates(platformStore, businessId, remoteWorkflowId) {
  if (!remoteWorkflowId) return;
  const rows = await platformStore.all(
    `SELECT status, started_at, stopped_at, error_message
       FROM n8n_remote_executions
      WHERE business_id = ? AND remote_workflow_id = ?
      ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT 100`,
    businessId,
    String(remoteWorkflowId),
  );
  if (!rows.length) return;
  const latest = rows[0];
  const success = rows.find((row) => row.status === "success");
  const failure = rows.find((row) => row.status === "error" || row.status === "crashed");
  await platformStore.run(
    `UPDATE n8n_remote_workflows
        SET last_execution_at = ?, last_execution_status = ?, last_success_at = ?,
            last_error = ?, last_error_at = ?
      WHERE business_id = ? AND remote_id = ?`,
    latest.started_at || null,
    latest.status,
    success ? success.stopped_at || success.started_at : null,
    failure && (!success || String(failure.started_at || "") > String(success.stopped_at || success.started_at || ""))
      ? failure.error_message || "n8n reported a failed execution."
      : null,
    failure ? failure.started_at || null : null,
    businessId,
    String(remoteWorkflowId),
  );
}

/* A failed execution read without includeData has no error text. Fetch at most
   three error details per sync so the owner sees the real reason, and cap the
   work on a small VPS. A detail failure never fails the whole sync. */
function errorFromExecutionPayload(execution) {
  const resultData = execution?.data?.resultData || execution?.resultData || {};
  const direct = resultData.error || execution?.error;
  if (direct?.message) return String(direct.message).slice(0, 400);
  for (const runs of Object.values(resultData.runData || {})) {
    for (const run of Array.isArray(runs) ? runs : []) {
      if (run?.error?.message) return String(run.error.message).slice(0, 400);
    }
  }
  return null;
}

async function hydrateExecutionErrors({ platformStore, base, apiKey, businessId, now, limit = 3 }) {
  const rows = await platformStore.all(
    `SELECT remote_execution_id FROM n8n_remote_executions
      WHERE business_id = ? AND error_message IS NULL AND status IN ('error', 'crashed')
      ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT ?`,
    businessId,
    limit,
  ).catch(() => []);
  for (const row of rows) {
    try {
      const detail = await n8nRequest(
        base,
        apiKey,
        `/executions/${encodeURIComponent(row.remote_execution_id)}?includeData=true`,
      );
      const message = errorFromExecutionPayload(detail.data);
      if (message) {
        await platformStore.run(
          "UPDATE n8n_remote_executions SET error_message = ?, updated_at = ? WHERE business_id = ? AND remote_execution_id = ?",
          message,
          now,
          businessId,
          row.remote_execution_id,
        );
      }
    } catch {
      /* The list is still valid. The next read or the reporter can supply it. */
    }
  }
}

export async function syncN8nWorkspace({
  platformStore,
  env,
  businessId,
  force = false,
  maxAgeMs = SYNC_TTL_MS,
  now = nowIso(),
}) {
  const state = await platformStore.first(
    "SELECT * FROM n8n_sync_state WHERE business_id = ? LIMIT 1",
    businessId,
  );
  const age = state?.last_sync_at ? Date.now() - Date.parse(state.last_sync_at) : Number.POSITIVE_INFINITY;
  /* A failed read is not retried on every page load. A short backoff protects a
     small VPS from a retry loop while n8n is down or rate limiting. */
  const attemptAge = state?.last_attempt_at
    ? Date.now() - Date.parse(state.last_attempt_at)
    : Number.POSITIVE_INFINITY;
  if (!force && state?.last_error && attemptAge >= 0 && attemptAge < 15_000) {
    throw new N8nSyncError("N8N_SYNC_BACKOFF", state.last_error, 503);
  }
  if (!force && state?.last_sync_at && age >= 0 && age < maxAgeMs) {
    return {
      ok: true,
      cached: true,
      lastSyncAt: state.last_sync_at,
      lastError: state.last_error || null,
      workflowCount: Number(state.workflow_count || 0),
      executionCount: Number(state.execution_count || 0),
    };
  }

  const { base, apiKey, row } = await connectionFor(platformStore, env, businessId);

  try {
    /* Read the workflow list with a hard page cap. Five customers share this
       instance, so the dashboard must not walk an unbounded collection. */
    const workflows = [];
    let cursor = "";
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor) params.set("cursor", cursor);
      const result = await n8nRequest(base, apiKey, `/workflows?${params.toString()}`);
      const rows = Array.isArray(result.data?.data) ? result.data.data : [];
      workflows.push(...rows);
      cursor = result.data?.nextCursor || "";
      if (!cursor) break;
    }

    const current = await loadCurrentWorkflows(platformStore, businessId);
    let workflowWrites = 0;
    const byId = new Map();
    for (const workflow of workflows) {
      if (!workflow?.id) continue;
      const trigger = classifyTrigger(workflow.nodes);
      const next = {
        name: String(workflow.name || "Untitled workflow").slice(0, 200),
        active: Boolean(workflow.active),
        archived: Boolean(workflow.isArchived ?? workflow.archived),
        triggerType: trigger.type,
        remoteUpdatedAt: workflow.updatedAt || null,
        nodeCount: Array.isArray(workflow.nodes) ? workflow.nodes.length : null,
      };
      byId.set(String(workflow.id), { workflow, trigger });
      if (workflowChanged(current.get(String(workflow.id)), next)) {
        await upsertWorkflow(platformStore, businessId, workflow, trigger, now);
        workflowWrites += 1;
      }
    }

    /* A workflow that n8n no longer returns is kept and marked, not deleted: a
       run history belongs to the owner. The mark is skipped when pagination was
       truncated, because an unread page is not proof of deletion. */
    if (!cursor) {
      for (const [id, row] of current) {
        if (!byId.has(id) && Number(row.remote_missing) === 0) {
          await platformStore.run(
            "UPDATE n8n_remote_workflows SET remote_missing = 1, synced_at = ? WHERE business_id = ? AND remote_id = ?",
            now,
            businessId,
            id,
          );
        }
      }
    }

    /* One execution read for the whole workspace. includeData=false keeps the
       response small; node output is fetched only for one opened execution. */
    const executionParams = new URLSearchParams({
      limit: String(EXECUTION_WINDOW),
      includeData: "false",
    });
    const executionResult = await n8nRequest(
      base,
      apiKey,
      `/executions?${executionParams.toString()}`,
    );
    const executions = Array.isArray(executionResult.data?.data) ? executionResult.data.data : [];
    const stored = await loadRecentExecutions(platformStore, businessId);
    let executionWrites = 0;
    const touched = new Set();
    for (const execution of executions) {
      if (!execution?.id) continue;
      const id = String(execution.id);
      const previous = stored.get(id);
      const nextStatus = normalizeExecutionStatus(execution.status);
      const changed =
        !previous ||
        previous.status !== nextStatus ||
        String(previous.stopped_at || "") !== String(execution.stoppedAt || "") ||
        String(previous.remote_workflow_id || "") !== String(execution.workflowId || "");
      if (changed) {
        await upsertExecution(platformStore, businessId, execution, {
          workflowName: byId.get(String(execution.workflowId || ""))?.workflow?.name || previous?.workflow_name || "",
          source: "sync",
          errorMessage: previous?.error_message || null,
          now,
        });
        executionWrites += 1;
      }
      if (execution.workflowId) touched.add(String(execution.workflowId));
    }
    await hydrateExecutionErrors({ platformStore, base, apiKey, businessId, now });
    for (const workflowId of touched) {
      await refreshWorkflowAggregates(platformStore, businessId, workflowId);
    }

    /* Keep the mirror bounded: the dashboard never needs thousands of rows. */
    await platformStore.run(
      `DELETE FROM n8n_remote_executions
        WHERE business_id = ? AND remote_execution_id NOT IN (
          SELECT remote_execution_id FROM n8n_remote_executions
           WHERE business_id = ?
           ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT ?
        )`,
      businessId,
      businessId,
      MAX_EXECUTIONS_STORED,
    );

    await platformStore.run(
      `INSERT INTO n8n_sync_state
         (business_id, last_attempt_at, last_sync_at, last_error, workflow_count,
          execution_count, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?)
       ON CONFLICT (business_id) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_sync_at = excluded.last_sync_at,
         last_error = NULL,
         workflow_count = excluded.workflow_count,
         execution_count = excluded.execution_count,
         updated_at = excluded.updated_at`,
      businessId,
      now,
      now,
      workflows.length,
      executions.length,
      now,
    );

    if (row.status !== "connected") {
      await platformStore.updateN8nConnection({
        businessId,
        status: "connected",
        health: {
          verified: true,
          checkedAt: now,
          note: "n8n answered the workflow API during sync.",
        },
        lastCheckedAt: now,
        now,
      }).catch(() => null);
    }

    return {
      ok: true,
      cached: false,
      lastSyncAt: now,
      workflowCount: workflows.length,
      executionCount: executions.length,
      workflowWrites,
      executionWrites,
      truncatedWorkflows: Boolean(cursor),
    };
  } catch (error) {
    await platformStore.run(
      `INSERT INTO n8n_sync_state
         (business_id, last_attempt_at, last_sync_at, last_error, workflow_count,
          execution_count, updated_at)
       VALUES (?, ?, NULL, ?, 0, 0, ?)
       ON CONFLICT (business_id) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`,
      businessId,
      now,
      String(error?.message || "The n8n sync failed.").slice(0, 300),
      now,
    ).catch(() => null);
    throw error;
  }
}

/* --------------------------------------------------------------- read model */

function workflowState(row) {
  if (Number(row.remote_missing) === 1) return "missing";
  if (!Number(row.active)) return "paused";
  if (row.last_execution_status === "running" || row.last_execution_status === "waiting") return "running";
  if (row.last_execution_status === "error" || row.last_execution_status === "crashed") return "failing";
  if (row.last_execution_status === "success") return "healthy";
  return "idle";
}

export function remoteWorkflowView(row, companyName = "") {
  const missing = Number(row.remote_missing) === 1;
  return {
    id: String(row.remote_id),
    companyName,
    name: row.name,
    /* A workflow that n8n no longer returns cannot be active. The last known
       flag stays in the row, but the view does not claim a live state. */
    active: Number(row.active) === 1 && !missing,
    archived: Number(row.archived) === 1,
    triggerType: row.trigger_type,
    triggerLabel: row.trigger_label,
    missing,
    nodeCount: row.node_count === null ? null : Number(row.node_count),
    tags: parseJson(row.tags_json, []),
    status: workflowState(row),
    lastExecutionAt: row.last_execution_at || null,
    lastExecutionStatus: row.last_execution_status || null,
    lastSuccessAt: row.last_success_at || null,
    lastError: row.last_error || null,
    lastErrorAt: row.last_error_at || null,
    remoteUpdatedAt: row.remote_updated_at || null,
    syncedAt: row.synced_at,
  };
}

export function remoteExecutionView(row) {
  return {
    id: String(row.remote_execution_id),
    workflowId: row.remote_workflow_id,
    workflowName: row.workflow_name,
    status: row.status,
    mode: row.mode,
    startedAt: row.started_at,
    stoppedAt: row.stopped_at,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    finished: Number(row.finished) === 1,
    retryOf: row.retry_of,
    retrySuccessId: row.retry_success_id,
    error: row.error_message,
    source: row.source,
    updatedAt: row.updated_at,
  };
}

export async function n8nWorkCenter({ platformStore, env, businessId, refresh = false, now = nowIso() }) {
  const company = await platformStore.first(
    "SELECT name FROM businesses WHERE id = ? LIMIT 1",
    businessId,
  ).catch(() => null);
  const connection = await platformStore.getN8nConnection(businessId).catch(() => null);
  let sync = await platformStore.first(
    "SELECT * FROM n8n_sync_state WHERE business_id = ? LIMIT 1",
    businessId,
  ).catch(() => null);
  let syncError = null;

  const server = serverN8nCredentials(env);
  const hasKey = Boolean(
    connection?.api_key_enc ||
      serverN8nKeyFor(env, businessId, connection?.base_url || server.baseUrl),
  );
  if (connection && hasKey) {
    try {
      const result = await syncN8nWorkspace({
        platformStore,
        env,
        businessId,
        force: refresh,
        now,
      });
      sync = await platformStore.first(
        "SELECT * FROM n8n_sync_state WHERE business_id = ? LIMIT 1",
        businessId,
      );
      sync = { ...(sync || {}), cached: Boolean(result.cached) };
    } catch (error) {
      syncError = { code: error?.code || "N8N_SYNC_FAILED", message: String(error?.message || "") };
    }
  }

  const [workflows, executions] = await Promise.all([
    platformStore.all(
      `SELECT * FROM n8n_remote_workflows
        WHERE business_id = ?
        ORDER BY active DESC, name COLLATE NOCASE ASC`,
      businessId,
    ),
    platformStore.all(
      `SELECT * FROM n8n_remote_executions
        WHERE business_id = ?
        ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT 25`,
      businessId,
    ),
  ]);

  const views = workflows.map((row) => remoteWorkflowView(row, company?.name || ""));
  return {
    ok: true,
    company: { id: businessId, name: company?.name || "" },
    checkedAt: now,
    connection: connection
      ? {
          status: connection.status,
          baseUrl: connection.base_url,
          hasApiKey: Boolean(connection.api_key_enc),
          lastCheckedAt: connection.last_checked_at,
          health: parseJson(connection.health_json, {}),
        }
      : null,
    sync: {
      lastAttemptAt: sync?.last_attempt_at || null,
      lastSyncAt: sync?.last_sync_at || null,
      lastError: syncError?.message || sync?.last_error || null,
      errorCode: syncError?.code || null,
      cached: Boolean(sync?.cached),
      workflowCount: Number(sync?.workflow_count || views.length),
      executionCount: Number(sync?.execution_count || 0),
      stale: Boolean(
        !sync?.last_sync_at || Date.now() - Date.parse(sync.last_sync_at) > SYNC_TTL_MS * 5,
      ),
    },
    counts: {
      total: views.length,
      active: views.filter((row) => row.active).length,
      failing: views.filter((row) => row.status === "failing").length,
      running: views.filter((row) => row.status === "running").length,
      neverRun: views.filter((row) => !row.lastExecutionAt).length,
      missing: views.filter((row) => row.missing).length,
    },
    workflows: views,
    executions: executions.map(remoteExecutionView),
    reporter: reporterContract({ env, connection, businessId }),
  };
}

/* Read one definition live. It is not stored because a node graph can be large
   and can change between reads; the dashboard reports the time of this read. */
export async function remoteWorkflowDetail({ platformStore, env, businessId, remoteId, now = nowIso() }) {
  const id = clean(remoteId, 64);
  if (!id) throw new N8nSyncError("N8N_REMOTE_ID_REQUIRED", "A workflow id is required.", 400);
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const result = await n8nRequest(base, apiKey, `/workflows/${encodeURIComponent(id)}`);
  const workflow = result.data || {};
  const trigger = classifyTrigger(workflow.nodes);
  const nodes = (Array.isArray(workflow.nodes) ? workflow.nodes : []).map((node) => ({
    name: String(node?.name || "").slice(0, 120),
    type: String(node?.type || "").slice(0, 160),
    typeVersion: node?.typeVersion ?? null,
    disabled: Boolean(node?.disabled),
    hasCredentials: Boolean(node?.credentials && Object.keys(node.credentials).length),
  }));
  await platformStore.run(
    `UPDATE n8n_remote_workflows
        SET name = ?, active = ?, archived = ?, trigger_type = ?, trigger_label = ?,
            node_count = ?, remote_missing = 0, detail_synced_at = ?, synced_at = ?
      WHERE business_id = ? AND remote_id = ?`,
    String(workflow.name || "Untitled workflow").slice(0, 200),
    workflow.active ? 1 : 0,
    workflow.isArchived || workflow.archived ? 1 : 0,
    trigger.type,
    trigger.label.slice(0, 120),
    nodes.length,
    now,
    now,
    businessId,
    id,
  ).catch(() => null);

  /* The global sync window can be filled by one busy workflow. When an owner
     opens a workflow, read that workflow's own last 30 executions so its
     history is complete and other workflows cannot hide it. */
  try {
    const params = new URLSearchParams({
      workflowId: id,
      limit: "30",
      includeData: "false",
    });
    const executionResult = await n8nRequest(
      base,
      apiKey,
      `/executions?${params.toString()}`,
    );
    const rows = Array.isArray(executionResult.data?.data) ? executionResult.data.data : [];
    for (const execution of rows) {
      if (!execution?.id) continue;
      await upsertExecution(platformStore, businessId, execution, {
        workflowName: String(workflow.name || ""),
        source: "sync",
        now,
      });
    }
    await refreshWorkflowAggregates(platformStore, businessId, id);
  } catch {
    /* The definition is still readable. Stored history is shown instead. */
  }

  const [stored, row] = await Promise.all([
    platformStore.all(
      `SELECT * FROM n8n_remote_executions
        WHERE business_id = ? AND remote_workflow_id = ?
        ORDER BY COALESCE(started_at, first_seen_at) DESC LIMIT 30`,
      businessId,
      id,
    ),
    platformStore.first(
      "SELECT * FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = ?",
      businessId,
      id,
    ),
  ]);
  return {
    ok: true,
    fetchedAt: now,
    workflow: {
      id,
      name: String(workflow.name || "Untitled workflow"),
      active: Boolean(workflow.active),
      archived: Boolean(workflow.isArchived ?? workflow.archived),
      createdAt: workflow.createdAt || null,
      updatedAt: workflow.updatedAt || null,
      trigger,
      nodes,
      connections: Object.keys(workflow.connections || {}).length,
      settings: {
        executionOrder: workflow.settings?.executionOrder || null,
        errorWorkflow: workflow.settings?.errorWorkflow ? "configured" : "not set",
        saveDataSuccessExecution: workflow.settings?.saveDataSuccessExecution || null,
        saveDataErrorExecution: workflow.settings?.saveDataErrorExecution || null,
      },
    },
    executions: stored.map(remoteExecutionView),
    stored: row ? remoteWorkflowView(row) : null,
  };
}

/* One execution with its error detail. includeData is requested only here, and
   only the error fields are returned: node output and payloads stay in n8n. */
export async function remoteExecutionDetail({
  platformStore,
  env,
  businessId,
  executionId,
  now = nowIso(),
}) {
  const id = clean(String(executionId || ""), 64);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new N8nSyncError("N8N_EXECUTION_ID_REQUIRED", "A valid execution id is required.", 400);
  }
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const result = await n8nRequest(
    base,
    apiKey,
    `/executions/${encodeURIComponent(id)}?includeData=true`,
  );
  const execution = result.data || {};
  const resultData = execution.data?.resultData || execution.resultData || {};
  const error = resultData.error || execution.error || null;
  const nodeErrors = [];
  for (const [nodeName, runs] of Object.entries(resultData.runData || {})) {
    for (const run of Array.isArray(runs) ? runs : []) {
      if (run?.error?.message) {
        nodeErrors.push({
          node: nodeName.slice(0, 120),
          message: String(run.error.message).slice(0, 400),
        });
      }
    }
  }
  const message = clean(String(error?.message || nodeErrors[0]?.message || ""), 400);
  if (message) {
    await platformStore.run(
      `UPDATE n8n_remote_executions
          SET error_message = ?, status = ?, updated_at = ?
        WHERE business_id = ? AND remote_execution_id = ?`,
      message,
      normalizeExecutionStatus(execution.status),
      now,
      businessId,
      id,
    ).catch(() => null);
  }
  return {
    ok: true,
    fetchedAt: now,
    execution: {
      id,
      workflowId: execution.workflowId ? String(execution.workflowId) : null,
      status: normalizeExecutionStatus(execution.status),
      mode: execution.mode || null,
      startedAt: execution.startedAt || null,
      stoppedAt: execution.stoppedAt || null,
      lastNodeExecuted: resultData.lastNodeExecuted || null,
      error: message
        ? {
            message,
            node: error?.node?.name || nodeErrors[0]?.node || null,
            stack: clean(String(error?.stack || ""), 900) || null,
          }
        : null,
      nodeErrors: nodeErrors.slice(0, 8),
    },
  };
}

/* --------------------------------------------------- activation ON / OFF */

/* Activation is the one external write that runs immediately. It is
   reversible, sends no message and changes no data. Every other write keeps
   the approval gate in n8n-api.js. */
export async function setRemoteWorkflowActive({
  platformStore,
  store,
  env,
  businessId,
  userId,
  remoteId,
  active,
  now = nowIso(),
}) {
  const id = clean(remoteId, 64);
  if (!id) throw new N8nSyncError("N8N_REMOTE_ID_REQUIRED", "A workflow id is required.", 400);
  if (typeof active !== "boolean") {
    throw new N8nSyncError("N8N_ACTIVE_REQUIRED", "Send active: true or active: false.", 400);
  }
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const modern = active ? "publish" : "unpublish";
  const legacy = active ? "activate" : "deactivate";
  let result;
  try {
    result = await n8nRequest(base, apiKey, `/workflows/${encodeURIComponent(id)}/${modern}`, {
      method: "POST",
      body: {},
    });
  } catch (error) {
    /* n8n before 1.63 only has activate/deactivate, and a proxy can reject the
       newer path. Any client-side rejection of that path is a version or route
       difference, so the documented older path is tried once. */
    if (![400, 404, 405, 415].includes(Number(error?.status))) throw error;
    result = await n8nRequest(base, apiKey, `/workflows/${encodeURIComponent(id)}/${legacy}`, {
      method: "POST",
      body: {},
    });
  }
  let remote = result.data || {};
  let reported = typeof remote.active === "boolean" ? remote.active : null;
  /* A publish response does not always echo the workflow. Read it once so the
     switch shows evidence, not an assumption. */
  if (reported === null) {
    const check = await n8nRequest(base, apiKey, `/workflows/${encodeURIComponent(id)}`);
    remote = check.data || {};
    reported = typeof remote.active === "boolean" ? remote.active : null;
  }
  if (reported === null) {
    throw new N8nSyncError(
      "N8N_ACTIVATION_NOT_CONFIRMED",
      "n8n accepted the request but did not report the workflow state. Avenoris did not change its stored state.",
      502,
    );
  }
  if (reported !== active) {
    throw new N8nSyncError(
      "N8N_ACTIVATION_NOT_CONFIRMED",
      `n8n reports active=${reported} after the request. Avenoris did not change its stored state.`,
      502,
    );
  }
  await platformStore.run(
    `UPDATE n8n_remote_workflows
        SET active = ?, remote_updated_at = COALESCE(?, remote_updated_at), synced_at = ?
      WHERE business_id = ? AND remote_id = ?`,
    active ? 1 : 0,
    remote.updatedAt || null,
    now,
    businessId,
    id,
  );
  if (store?.audit) {
    await store.audit({
      actorUserId: userId,
      businessId,
      action: active ? "n8n.workflow_activated" : "n8n.workflow_deactivated",
      targetType: "n8n_workflow",
      targetId: id,
      metadata: { via: "automation_center_toggle" },
      now,
    }).catch(() => null);
  }
  await platformStore.addIntegrationEvent({
    businessId,
    provider: "n8n",
    kind: active ? "workflow.activated" : "workflow.deactivated",
    detail: `${String(remote.name || id).slice(0, 120)} is now ${active ? "active" : "inactive"} in n8n (HTTP ${result.status}).`,
    now,
  }).catch(() => null);
  return {
    ok: true,
    remoteId: id,
    active,
    confirmedByN8n: true,
    status: result.status,
    name: remote.name || null,
    updatedAt: remote.updatedAt || null,
    changedAt: now,
  };
}

/* --------------------------------------------- execution reporter webhook */

function timingSafeEqual(left, right) {
  const a = encoder.encode(String(left || ""));
  const b = encoder.encode(String(right || ""));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |=
      (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return difference === 0;
}

/* n8n can send an HMAC (preferred) or the connection's high-entropy webhook
   token. The token path stays authenticated over TLS and is idempotent, so a
   replay cannot create a second execution row. */
async function reporterAuthorized(secret, rawBody, headers) {
  const timestamp = headers.get("x-avenoris-timestamp") || "";
  const signature = headers.get("x-avenoris-signature") || "";
  if (timestamp && signature) {
    const at = Number(timestamp);
    if (!Number.isFinite(at) || Math.abs(Date.now() - at) > CLOCK_SKEW_MS) return false;
    const expected = await signN8nPayload(secret, timestamp, rawBody);
    return timingSafeEqual(expected, signature);
  }
  const token = headers.get("x-avenoris-token") || "";
  return Boolean(token) && timingSafeEqual(secret, token);
}

export async function receiveN8nExecutionEvent({
  platformStore,
  env,
  connectionId,
  rawBody,
  headers,
  now = nowIso(),
}) {
  const connection = await platformStore.first(
    "SELECT * FROM n8n_connections WHERE id = ? LIMIT 1",
    connectionId,
  );
  if (!connection) {
    throw new N8nSyncError("N8N_CONNECTION_UNKNOWN", "Unknown n8n webhook connection.", 404);
  }
  if (!connection.webhook_secret_enc) {
    throw new N8nSyncError(
      "N8N_SECRET_MISSING",
      "This connection has no webhook secret, so the reporter cannot authenticate.",
      409,
    );
  }
  const { webhookSecret } = await openJson(env, connection.webhook_secret_enc);
  if (!(await reporterAuthorized(webhookSecret, rawBody, headers))) {
    throw new N8nSyncError(
      "N8N_REPORTER_UNAUTHORIZED",
      "The execution event is not signed or does not carry the connection token.",
      401,
    );
  }
  let payload;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch {
    throw new N8nSyncError("N8N_PAYLOAD_INVALID", "The execution event is not valid JSON.", 400);
  }
  const executionId = clean(
    String(payload.executionId ?? payload.id ?? payload["execution.id"] ?? ""),
    64,
  );
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(executionId)) {
    throw new N8nSyncError(
      "N8N_EXECUTION_ID_REQUIRED",
      "The event must include a numeric n8n execution id.",
      400,
    );
  }
  const businessId = connection.business_id;
  const workflowId = clean(String(payload.workflowId ?? payload["workflow.id"] ?? ""), 64) || null;
  const workflowName = clean(String(payload.workflowName ?? payload["workflow.name"] ?? ""), 200);
  const previous = await platformStore.first(
    "SELECT * FROM n8n_remote_executions WHERE business_id = ? AND remote_execution_id = ? LIMIT 1",
    businessId,
    executionId,
  );
  const status = normalizeExecutionStatus(payload.status);
  const errorMessage = clean(
    String(payload.error ?? payload.errorMessage ?? payload["execution.error.message"] ?? ""),
    400,
  ) || null;
  /* A re-delivery of the identical final state is a duplicate, not a new run. */
  if (previous && previous.status === status && (previous.error_message || null) === errorMessage && payload.final !== false) {
    return { ok: true, duplicate: true, executionId, status };
  }
  await upsertExecution(
    platformStore,
    businessId,
    {
      id: executionId,
      workflowId,
      status,
      mode: payload.mode,
      startedAt: payload.startedAt || payload["execution.startedAt"],
      stoppedAt: payload.stoppedAt || payload["execution.stoppedAt"],
      finished: payload.finished ?? (payload.final !== false && status !== "running" && status !== "waiting"),
      retryOf: payload.retryOf,
      retrySuccessId: payload.retrySuccessId,
    },
    { workflowName, source: "webhook", errorMessage, now },
  );
  await refreshWorkflowAggregates(platformStore, businessId, workflowId).catch(() => null);

  if (status === "error" || status === "crashed") {
    await notify({
      platformStore,
      env,
      businessId,
      category: "automation_failed",
      dedupeKey: `n8n:${workflowId || "unknown"}:${executionId}`,
      title: "Avenoris — n8n workflow failed",
      body: "An n8n workflow failed. Open Avenoris to inspect the execution.",
      url: "/os/#automations",
      severity: "warning",
      audience: "business",
    }).catch(() => null);
    await notifyPlatform({
      platformStore,
      env,
      category: "automation_failed",
      dedupeKey: `n8n:${workflowId || "unknown"}:${executionId}`,
      title: "Avenoris — n8n workflow failed",
      body: "A customer n8n workflow failed. Open the Agency Center to inspect it.",
      url: "/os/#platform",
      severity: "warning",
      sourceBusinessId: businessId,
    }).catch(() => null);
  }

  await platformStore.addIntegrationEvent({
    businessId,
    provider: "n8n",
    kind: `execution.${status}`,
    detail: `Execution ${executionId} ${status}${workflowName ? ` for ${workflowName}` : ""}.`,
    now,
  }).catch(() => null);

  return { ok: true, duplicate: false, executionId, status, workflowId };
}

/* The signing material an owner needs to configure the reporter workflow.
   The secret itself is never returned here; it was shown once at connection. */
export function reporterContract({ env, connection, businessId }) {
  const origin = String(env?.APP_ORIGIN || "").replace(/\/+$/, "");
  return {
    url: connection?.id ? `${origin}/api/webhooks/n8n/executions/${connection.id}` : null,
    workspace: businessId,
    auth: {
      preferred: "x-avenoris-timestamp + x-avenoris-signature (HMAC-SHA256 hex of timestamp.body)",
      fallback: "x-avenoris-token with the connection webhook secret",
    },
    body: {
      executionId: "{{ $json.execution.id }}",
      workflowId: "{{ $json.workflow.id }}",
      workflowName: "{{ $json.workflow.name }}",
      status: "{{ $json.execution.status }}",
      startedAt: "{{ $json.execution.startedAt }}",
      stoppedAt: "{{ $json.execution.stoppedAt }}",
      error: "{{ $json.execution.error?.message }}",
    },
    note: "Place this HTTP Request node in the workflow's error workflow or at the end of the graph. Avenoris never polls for execution changes on a schedule.",
  };
}
