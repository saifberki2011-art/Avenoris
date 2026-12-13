/* Automation Center.

   An automation is a stored, executable definition. A scheduled automation is
   claimed by one scheduler tick, a run row is written before work starts, and
   the row is closed with the real result or error. The owner can turn an
   automation off; that clears its next run so no future tick can claim it.

   Two execution kinds are real today:
   - a deterministic read-only Google brief (Gmail and/or Calendar), no model;
   - a mapped n8n webhook workflow, executed through the existing signed path.

   Schedules are evaluated by `tickAutomations`. The Worker `scheduled()` handler
   calls it when the host supports cron; the owner can also call the tick route
   with the per-workspace scheduler key from a free external cron. The UI shows
   the last heartbeat, so a dead scheduler is visible instead of implied. */

import { briefText, calendarRead, gmailRead, GoogleReadError } from "./google-read.js";
import { executeN8nTrigger, N8nError } from "./n8n.js";
import { notify, notifyPlatform } from "./push.js";

const SCHEDULER_STALE_MS = 15 * 60 * 1000;
const RETRY_DELAY_MS = 2 * 60 * 1000;

/* Retry a temporary provider problem, not a bad recipient, missing scope or
   disconnected integration. A scheduled retry must not repeat a client error. */
function retryableAutomationFailure(error) {
  const code = String(error?.code || "");
  if (
    /EMAIL_INTEGRATION_REJECTED|INTEGRATION_NOT_CONNECTED|INTEGRATION_REAUTH|GOOGLE_REAUTH|GOOGLE_SCOPE|OAUTH/.test(
      code,
    )
  ) {
    return false;
  }
  const status = Number(error?.detail?.status || error?.status || 0);
  /* 408/425/429 are temporary even though they are 4xx. A bad recipient or a
     missing scope must not be repeated. */
  if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)) return false;
  return true;
}
const ACTION_KINDS = new Set([
  "inbox_calendar_brief",
  "gmail_digest",
  "calendar_agenda",
  "n8n_workflow",
]);

export class AutomationError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "AutomationError";
    this.code = code;
    this.status = status;
    this.detail = detail;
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

/* A stored n8n automation may carry the request body it sends on every run.
   Scheduled runs have no browser, so the input has to live with the definition.
   It is bounded, must be a JSON object and is never a place for credentials. */
function cleanPayload(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new AutomationError(
      "AUTOMATION_PAYLOAD_INVALID",
      "The workflow payload must be a JSON object.",
      400,
    );
  }
  const text = JSON.stringify(value);
  if (text.length > 4096) {
    throw new AutomationError(
      "AUTOMATION_PAYLOAD_TOO_LARGE",
      "The workflow payload must be 4 KB or smaller.",
      400,
    );
  }
  return JSON.parse(text);
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value))),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  const encoder = new TextEncoder();
  const a = encoder.encode(String(left || ""));
  const b = encoder.encode(String(right || ""));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return difference === 0;
}

/* ------------------------------------------------------------- schedules */

export function validateSchedule(schedule) {
  const type = clean(schedule?.type, 20);
  if (type === "interval") {
    const minutes = Number(schedule?.minutes);
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 1440) {
      throw new AutomationError(
        "SCHEDULE_INVALID",
        "Use an interval between 5 and 1440 minutes.",
        400,
      );
    }
    return { type: "interval", minutes: Math.round(minutes) };
  }
  if (type === "daily") {
    const time = clean(schedule?.time, 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new AutomationError("SCHEDULE_INVALID", "Use a daily time in HH:MM (UTC).", 400);
    }
    const rawDays = Array.isArray(schedule?.days) ? schedule.days : [];
    const days = [...new Set(rawDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))];
    return { type: "daily", time, days };
  }
  throw new AutomationError(
    "SCHEDULE_INVALID",
    "Choose a daily or interval schedule, or keep the automation manual.",
    400,
  );
}

export function computeNextRun(schedule, from = new Date()) {
  const start = from instanceof Date ? from : new Date(from);
  if (schedule?.type === "interval") {
    return new Date(start.getTime() + Number(schedule.minutes) * 60 * 1000).toISOString();
  }
  if (schedule?.type === "daily") {
    const [hour, minute] = String(schedule.time).split(":").map(Number);
    const days = Array.isArray(schedule.days) ? schedule.days : [];
    for (let offset = 0; offset <= 8; offset += 1) {
      const candidate = new Date(start.getTime());
      candidate.setUTCDate(candidate.getUTCDate() + offset);
      candidate.setUTCHours(hour, minute, 0, 0);
      if (days.length && !days.includes(candidate.getUTCDay())) continue;
      if (candidate.getTime() > start.getTime() + 30_000) return candidate.toISOString();
    }
  }
  return null;
}

/* ---------------------------------------------------------------- views */

export function schedulerView(row, now = Date.now()) {
  const last = row?.last_tick_at ? Date.parse(row.last_tick_at) : 0;
  const age = last ? now - last : null;
  const source = row?.last_tick_source || null;
  /* A heartbeat written by the owner's manual button is not proof that a cron
     runs while the laptop is off. Only a tick from the cron endpoint or the
     Worker scheduled handler can make the scheduler active. */
  const state = !last
    ? "never"
    : age > SCHEDULER_STALE_MS
      ? "stale"
      : source === "cron"
        ? "active"
        : "manual";
  return {
    tokenIssuedAt: row?.token_issued_at || null,
    tokenHint: row?.token_hint || null,
    lastTickAt: row?.last_tick_at || null,
    lastTickSource: source,
    tickCount: Number(row?.tick_count || 0),
    lastError: row?.last_error || null,
    state,
    ageSeconds: age === null ? null : Math.round(age / 1000),
    staleAfterSeconds: SCHEDULER_STALE_MS / 1000,
    message: !last
      ? "No scheduler heartbeat has been recorded. Scheduled automations do not run until the scheduler is connected."
      : state === "stale"
        ? "The scheduler heartbeat is stale. Scheduled automations may not run."
        : state === "manual"
          ? "The last tick was a manual check. This does not prove that cron runs while your laptop is off."
          : "Cron heartbeat is current.",
  };
}

const GOOGLE_PROVIDERS = Object.freeze({
  gmail_digest: ["google_gmail_read", "google_gmail"],
  calendar_agenda: ["google_calendar_read", "google_calendar"],
  inbox_calendar_brief: [
    "google_gmail_read",
    "google_gmail",
    "google_calendar_read",
    "google_calendar",
  ],
});

function googleConnected(connectedProviders, actionKind) {
  const needed = GOOGLE_PROVIDERS[actionKind];
  if (!needed) return null;
  return needed.some((provider) => connectedProviders.has(provider));
}

async function providerSet(platformStore, businessId) {
  const rows = await platformStore.all(
    "SELECT provider FROM integrations WHERE business_id = ? AND status = 'connected'",
    businessId,
  );
  return new Set(rows.map((row) => row.provider));
}

/* A Google action reads real mail or calendar data. Switching it on while the
   provider is missing stores a schedule that can only fail, so activation is
   refused and the owner is told which connection to add. The brief needs both
   channels because a partial read is recorded as a failed run. */
const REQUIRED_PROVIDERS = Object.freeze({
  gmail_digest: [{ label: "Gmail (read only)", any: ["google_gmail_read", "google_gmail"] }],
  calendar_agenda: [
    { label: "Google Calendar (read only)", any: ["google_calendar_read", "google_calendar"] },
  ],
  inbox_calendar_brief: [
    { label: "Gmail (read only)", any: ["google_gmail_read", "google_gmail"] },
    { label: "Google Calendar (read only)", any: ["google_calendar_read", "google_calendar"] },
  ],
});

const PROVIDERS_BY_KIND = Object.freeze({
  gmail_digest: ["google_gmail_read", "google_gmail"],
  calendar_agenda: ["google_calendar_read", "google_calendar"],
  inbox_calendar_brief: [
    "google_gmail_read",
    "google_gmail",
    "google_calendar_read",
    "google_calendar",
  ],
  n8n_workflow: ["n8n"],
});

export async function automationReadiness({ platformStore, businessId, actionKind, action }) {
  if (actionKind === "n8n_workflow") {
    const workflow = await platformStore
      .getN8nWorkflow(businessId, action?.workflowId)
      .catch(() => null);
    if (!workflow) {
      return {
        ready: false,
        code: "N8N_WORKFLOW_NOT_FOUND",
        message: "Choose a stored n8n workflow.",
        provider: "n8n",
      };
    }
    if (!Number(workflow.active)) {
      return {
        ready: false,
        code: "N8N_WORKFLOW_INACTIVE",
        message: "The mapped n8n workflow is paused. Activate it in n8n before switching this automation on.",
        provider: "n8n",
      };
    }
    /* The local mapping flag is not proof. The last sync stores what n8n
       actually reported; when a synced row exists it wins. Before the first
       sync the mapping is used, and `confirmed` tells the caller so. */
    const remote = workflow.remote_id
      ? await platformStore
          .first(
            "SELECT active, remote_missing FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = ? LIMIT 1",
            businessId,
            workflow.remote_id,
          )
          .catch(() => null)
      : null;
    if (remote && (Number(remote.active) !== 1 || Number(remote.remote_missing) === 1)) {
      return {
        ready: false,
        code: "N8N_WORKFLOW_INACTIVE",
        message:
          "n8n reports this workflow as inactive or missing. Activate it in n8n, then sync again.",
        provider: "n8n",
        confirmed: true,
      };
    }
    return { ready: true, providers: ["n8n"], confirmed: Boolean(remote) };
  }
  const groups = REQUIRED_PROVIDERS[actionKind] || [];
  if (!groups.length) return { ready: true, providers: [] };
  const connected = await providerSet(platformStore, businessId);
  const missing = groups
    .filter((group) => !group.any.some((provider) => connected.has(provider)))
    .map((group) => group.label);
  if (missing.length) {
    return {
      ready: false,
      code: "INTEGRATION_NOT_CONNECTED",
      message: `Connect ${missing.join(" and ")} in Integrations before switching this automation on.`,
      missing,
    };
  }
  return { ready: true, providers: groups.flatMap((group) => group.any) };
}

async function assertAutomationReady({ platformStore, businessId, actionKind, action }) {
  const readiness = await automationReadiness({ platformStore, businessId, actionKind, action });
  if (!readiness.ready) {
    throw new AutomationError(readiness.code, readiness.message, 409, {
      provider: readiness.provider || null,
      missing: readiness.missing || [],
      confirmed: readiness.confirmed ?? null,
    });
  }
  return readiness;
}

/* Which stored automation depends on which provider. The Integrations page
   uses this so a connection is never disconnected without seeing its users. */
export async function automationIntegrationUsage({ platformStore, businessId }) {
  const rows = await platformStore.all(
    `SELECT id, name, action_kind, enabled, integration_label
       FROM automations WHERE business_id = ? ORDER BY created_at DESC`,
    businessId,
  );
  return rows.map((row) => ({
    automationId: row.id,
    name: row.name,
    enabled: Number(row.enabled) === 1,
    integrationLabel: row.integration_label,
    providers: PROVIDERS_BY_KIND[row.action_kind] || [],
  }));
}

export function automationView(
  row,
  { lastRun = null, scheduler = null, integrationConnected = null, now = Date.now() } = {},
) {
  const schedule = parseJson(row.schedule_json, {});
  const action = parseJson(row.action_json, {});
  const connectionMissing = integrationConnected === false;
  let status = "healthy";
  if (!Number(row.enabled)) status = "paused";
  else if (row.trigger_kind === "schedule" && !row.next_run_at) status = "misconfigured";
  else if (Number(row.consecutive_failures) > 0) status = "failing";
  else if (connectionMissing) status = "needs_connection";
  else if (!row.last_run_at) status = "untested";
  else if (lastRun?.status === "running") status = "running";
  const scheduleGap = row.trigger_kind === "schedule" && scheduler && scheduler.state !== "active";
  const operational =
    Number(row.enabled) === 1 && status === "healthy" && !scheduleGap && !connectionMissing;
  const retryPending =
    status === "failing" &&
    Boolean(row.next_run_at) &&
    Number(row.consecutive_failures) < Number(row.max_attempts || 1);
  const retryDue = retryPending && Date.parse(row.next_run_at) > now;
  return {
    id: row.id,
    businessId: row.business_id,
    companyName: row.company_name || row.business_name || "",
    name: row.name,
    description: row.description,
    actionKind: row.action_kind,
    integrationLabel: row.integration_label,
    triggerKind: row.trigger_kind,
    schedule,
    action,
    enabled: Number(row.enabled) === 1,
    status,
    operational,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    lastErrorCode: row.last_error_code,
    consecutiveFailures: Number(row.consecutive_failures || 0),
    maxAttempts: Number(row.max_attempts || 1),
    retry: retryPending
      ? {
          scheduled: retryDue,
          pending: true,
          overdue: !retryDue,
          at: row.next_run_at,
          attempt: Number(row.consecutive_failures || 0) + 1,
          maxAttempts: Number(row.max_attempts || 1),
        }
      : {
          scheduled: false,
          pending: false,
          overdue: false,
          attempt: 0,
          maxAttempts: Number(row.max_attempts || 1),
        },
    lastRun: lastRun ? runView(lastRun) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    scheduleGap: scheduleGap ? scheduler.message : null,
    integrationConnected,
    connectionMissing,
    connectionNote: connectionMissing
      ? "The Google read-only connection is missing or disconnected. The next run will fail until it is reconnected in Integrations."
      : null,
  };
}

export function runView(row) {
  if (!row) return null;
  return {
    id: row.id,
    trigger: row.trigger,
    status: row.status,
    attempt: Number(row.attempt || 1),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    summary: row.summary,
    result: parseJson(row.result_json, {}),
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    createdAt: row.created_at,
  };
}

/* --------------------------------------------------------------- storage */

export async function listAutomations({ platformStore, businessId }) {
  const rows = await platformStore.all(
    `SELECT a.*, b.name AS company_name
       FROM automations a
       JOIN businesses b ON b.id = a.business_id
      WHERE a.business_id = ?
      ORDER BY a.created_at DESC`,
    businessId,
  );
  const schedulerRow = await platformStore.first(
    "SELECT * FROM automation_scheduler WHERE business_id = ? LIMIT 1",
    businessId,
  );
  const scheduler = schedulerView(schedulerRow);
  const connectedProviders = await providerSet(platformStore, businessId);
  const enriched = [];
  for (const row of rows) {
    const lastRun = await platformStore.first(
      "SELECT * FROM automation_runs WHERE business_id = ? AND automation_id = ? ORDER BY created_at DESC LIMIT 1",
      businessId,
      row.id,
    );
    enriched.push(
      automationView(row, {
        lastRun,
        scheduler,
        integrationConnected: googleConnected(connectedProviders, row.action_kind),
      }),
    );
  }
  return { automations: enriched, scheduler };
}

export async function getAutomation({ platformStore, businessId, automationId }) {
  const row = await platformStore.first(
    `SELECT a.*, b.name AS company_name
       FROM automations a
       JOIN businesses b ON b.id = a.business_id
      WHERE a.business_id = ? AND a.id = ? LIMIT 1`,
    businessId,
    automationId,
  );
  if (!row) throw new AutomationError("AUTOMATION_NOT_FOUND", "Automation not found.", 404);
  const [runs, schedulerRow, connectedProviders] = await Promise.all([
    platformStore.all(
      "SELECT * FROM automation_runs WHERE business_id = ? AND automation_id = ? ORDER BY created_at DESC LIMIT 25",
      businessId,
      automationId,
    ),
    platformStore.first(
      "SELECT * FROM automation_scheduler WHERE business_id = ? LIMIT 1",
      businessId,
    ),
    providerSet(platformStore, businessId),
  ]);
  return {
    automation: automationView(row, {
      lastRun: runs[0] || null,
      scheduler: schedulerView(schedulerRow),
      integrationConnected: googleConnected(connectedProviders, row.action_kind),
    }),
    runs: runs.map(runView),
    scheduler: schedulerView(schedulerRow),
  };
}

async function connectionLabel(platformStore, businessId, actionKind, action) {
  if (actionKind === "n8n_workflow") {
    const workflow = await platformStore.getN8nWorkflow(businessId, action.workflowId).catch(() => null);
    if (!workflow) {
      throw new AutomationError("N8N_WORKFLOW_NOT_FOUND", "Choose a stored n8n workflow.", 400);
    }
    return { label: `n8n · ${workflow.name}`, workflow };
  }
  const needed =
    actionKind === "gmail_digest"
      ? ["google_gmail_read", "google_gmail"]
      : actionKind === "calendar_agenda"
        ? ["google_calendar_read", "google_calendar"]
        : ["google_gmail_read", "google_gmail", "google_calendar_read", "google_calendar"];
  let connected = 0;
  for (const provider of needed) {
    const row = await platformStore.getIntegration(businessId, provider).catch(() => null);
    if (row && row.status === "connected") connected += 1;
  }
  return {
    label:
      actionKind === "gmail_digest"
        ? "Google Gmail (read only)"
        : actionKind === "calendar_agenda"
          ? "Google Calendar (read only)"
          : "Google Gmail + Calendar (read only)",
    connected,
    labels: ["Gmail", "Calendar"],
  };
}

export async function createAutomation({
  platformStore,
  businessId,
  userId,
  input,
  now = nowIso(),
}) {
  const name = clean(input?.name, 120);
  if (name.length < 2) {
    throw new AutomationError("AUTOMATION_NAME_INVALID", "Use a name of 2 to 120 characters.", 400);
  }
  const actionKind = clean(input?.actionKind, 40);
  if (!ACTION_KINDS.has(actionKind)) {
    throw new AutomationError("AUTOMATION_ACTION_INVALID", "Choose a supported automation type.", 400);
  }
  const scheduleInput = input?.schedule;
  const triggerKind = input?.schedule ? "schedule" : "manual";
  const schedule = triggerKind === "schedule" ? validateSchedule(scheduleInput) : {};
  const action =
    actionKind === "n8n_workflow"
      ? { workflowId: clean(input?.workflowId, 80), payload: cleanPayload(input?.payload) }
      : actionKind === "gmail_digest"
        ? { limit: Math.min(Math.max(Number(input?.limit) || 8, 1), 20) }
        : {};
  if (actionKind === "n8n_workflow" && !action.workflowId) {
    throw new AutomationError("N8N_WORKFLOW_REQUIRED", "Choose a stored n8n workflow.", 400);
  }
  const connection = await connectionLabel(platformStore, businessId, actionKind, action);
  const enabled = input?.enabled === true;
  if (enabled) {
    await assertAutomationReady({ platformStore, businessId, actionKind, action });
  }
  const nextRunAt =
    enabled && triggerKind === "schedule" ? computeNextRun(schedule, new Date(now)) : null;
  const id = crypto.randomUUID();
  const description = clean(input?.description, 500);
  await platformStore.run(
    `INSERT INTO automations
       (id, business_id, name, description, action_kind, integration_label,
        trigger_kind, schedule_json, action_json, enabled, max_attempts,
        next_run_at, consecutive_failures, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    id,
    businessId,
    name,
    description,
    actionKind,
    connection.label,
    triggerKind,
    JSON.stringify(schedule),
    JSON.stringify(action),
    enabled ? 1 : 0,
    actionKind === "n8n_workflow" ? 1 : 2,
    nextRunAt,
    userId,
    now,
    now,
  );
  return getAutomation({ platformStore, businessId, automationId: id });
}

export async function updateAutomation({
  platformStore,
  businessId,
  automationId,
  input,
  now = nowIso(),
}) {
  const row = await platformStore.first(
    "SELECT * FROM automations WHERE business_id = ? AND id = ? LIMIT 1",
    businessId,
    automationId,
  );
  if (!row) throw new AutomationError("AUTOMATION_NOT_FOUND", "Automation not found.", 404);
  const updates = [];
  const values = [];
  if (input?.name !== undefined) {
    const name = clean(input.name, 120);
    if (name.length < 2) {
      throw new AutomationError("AUTOMATION_NAME_INVALID", "Use a name of 2 to 120 characters.", 400);
    }
    updates.push("name = ?");
    values.push(name);
  }
  if (input?.description !== undefined) {
    updates.push("description = ?");
    values.push(clean(input.description, 500));
  }
  let schedule = parseJson(row.schedule_json, {});
  let triggerKind = row.trigger_kind;
  if (input?.schedule !== undefined) {
    if (input.schedule === null) {
      triggerKind = "manual";
      schedule = {};
    } else {
      triggerKind = "schedule";
      schedule = validateSchedule(input.schedule);
    }
    updates.push("trigger_kind = ?", "schedule_json = ?");
    values.push(triggerKind, JSON.stringify(schedule));
  }
  let enabled = Number(row.enabled) === 1;
  if (input?.enabled !== undefined) {
    enabled = input.enabled === true;
    updates.push("enabled = ?");
    values.push(enabled ? 1 : 0);
  }
  let action = parseJson(row.action_json, {});
  if (
    row.action_kind === "n8n_workflow" &&
    (input?.workflowId !== undefined || input?.payload !== undefined)
  ) {
    action = {
      workflowId:
        input?.workflowId === undefined ? action.workflowId : clean(input.workflowId, 80),
      payload: input?.payload === undefined ? action.payload || {} : cleanPayload(input.payload),
    };
    const connection = await connectionLabel(platformStore, businessId, row.action_kind, action);
    updates.push("action_json = ?", "integration_label = ?");
    values.push(JSON.stringify(action), connection.label);
  }
  /* Enabling is gated, and so is repointing an enabled automation to another
     workflow: otherwise a working switch could be moved onto a paused one. */
  if ((enabled && input?.enabled === true) || input?.workflowId !== undefined) {
    await assertAutomationReady({
      platformStore,
      businessId,
      actionKind: row.action_kind,
      action,
    });
  }
  const nextRunAt =
    enabled && triggerKind === "schedule"
      ? input?.nextRunAt === null
        ? null
        : computeNextRun(schedule, new Date(now))
      : null;
  updates.push("next_run_at = ?", "updated_at = ?");
  values.push(nextRunAt, now);
  values.push(businessId, automationId);
  await platformStore.run(
    `UPDATE automations SET ${updates.join(", ")} WHERE business_id = ? AND id = ?`,
    ...values,
  );
  return getAutomation({ platformStore, businessId, automationId });
}

export async function deleteAutomation({ platformStore, businessId, automationId }) {
  const result = await platformStore.run(
    "DELETE FROM automations WHERE business_id = ? AND id = ?",
    businessId,
    automationId,
  );
  if (Number(result?.meta?.changes || 0) === 0) {
    throw new AutomationError("AUTOMATION_NOT_FOUND", "Automation not found.", 404);
  }
  return { deleted: true };
}

/* -------------------------------------------------------------- scheduler */

export async function issueSchedulerToken({ platformStore, businessId, now = nowIso() }) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await sha256Hex(token);
  const hint = token.slice(-4);
  await platformStore.run(
    `INSERT INTO automation_scheduler
       (business_id, token_hash, token_hint, token_issued_at, tick_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT (business_id)
     DO UPDATE SET token_hash = excluded.token_hash, token_hint = excluded.token_hint,
                   token_issued_at = excluded.token_issued_at,
                   last_tick_at = NULL, last_tick_source = NULL, tick_count = 0,
                   last_error = NULL, updated_at = excluded.updated_at`,
    businessId,
    hash,
    hint,
    now,
    now,
    now,
  );
  return { token, hint, tickPath: "/api/automations/tick" };
}

export async function verifySchedulerToken({ platformStore, businessId, token, now = nowIso() }) {
  if (!token) return false;
  const row = await platformStore.first(
    "SELECT token_hash FROM automation_scheduler WHERE business_id = ? LIMIT 1",
    businessId,
  );
  if (!row?.token_hash) return false;
  const hash = await sha256Hex(String(token));
  return timingSafeEqual(hash, row.token_hash);
}

async function heartbeat({ platformStore, businessId, source = "cron", error = null, now }) {
  await platformStore.run(
    `INSERT INTO automation_scheduler
       (business_id, last_tick_at, last_tick_source, tick_count, last_error, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?, ?)
     ON CONFLICT (business_id)
     DO UPDATE SET last_tick_at = excluded.last_tick_at,
                   last_tick_source = excluded.last_tick_source,
                   tick_count = automation_scheduler.tick_count + 1,
                   last_error = excluded.last_error,
                   updated_at = excluded.updated_at`,
    businessId,
    now,
    source,
    error,
    now,
    now,
  );
}

async function notifyFailure({ platformStore, env, row, error, attempt, now }) {
  const episode = row.last_success_at || row.created_at || "start";
  await notify({
    platformStore,
    env,
    businessId: row.business_id,
    category: "automation_failed",
    dedupeKey: `automation:${row.id}:failure:${episode}`,
    title: "Avenoris — Automation failed",
    body: "An automation run failed. Open Avenoris to inspect the error and retry when ready.",
    url: "/os/#automations",
    severity: "warning",
    audience: "business",
  }).catch(() => null);
  await notifyPlatform({
    platformStore,
    env,
    category: "automation_failed",
    dedupeKey: `automation:${row.id}:failure:${episode}`,
    title: "Avenoris — Automation failed",
    body: "A customer automation failed. Open the Agency Center to inspect it.",
    url: "/os/#platform",
    severity: "warning",
    sourceBusinessId: row.business_id,
  }).catch(() => null);
  /* Escalate at the third failure, then once per ten further failures in the
     same unresolved episode. The attempt number is not part of the previous
     key: that paged the owner on every retry after the third. */
  const repeatDue = attempt === 3 || (attempt > 3 && attempt % 10 === 0);
  if (repeatDue) {
    await notify({
      platformStore,
      env,
      businessId: row.business_id,
      category: "automation_repeated_failure",
      dedupeKey: `automation:${row.id}:repeat:${episode}:${attempt}`,
      title: "Avenoris — Automation keeps failing",
      body: "An automation keeps failing. Open Avenoris to inspect the error.",
      url: "/os/#automations",
      severity: "critical",
      audience: "business",
    }).catch(() => null);
    await notifyPlatform({
      platformStore,
      env,
      category: "automation_repeated_failure",
      dedupeKey: `automation:${row.id}:repeat:${episode}:${attempt}`,
      title: "Avenoris — Automation keeps failing",
      body: "A customer automation keeps failing. Open the Agency Center to inspect it.",
      url: "/os/#platform",
      severity: "critical",
      sourceBusinessId: row.business_id,
    }).catch(() => null);
  }
  const code = String(error?.code || "");
  if (
    /GOOGLE_REAUTH|GOOGLE_SCOPE|INTEGRATION_NOT_CONNECTED|OAUTH|INTEGRATION_REAUTH|EMAIL_INTEGRATION_REJECTED/.test(
      code,
    )
  ) {
    await notify({
      platformStore,
      env,
      businessId: row.business_id,
      category: "integration_disconnected",
      dedupeKey: `integration:${row.integration_label}:${now.slice(0, 10)}`,
      title: "Avenoris — Integration needs attention",
      body: "A connected service needs to be reconnected. Open Integrations to repair it.",
      url: "/os/#integrations",
      severity: "critical",
      audience: "business",
    }).catch(() => null);
    await notifyPlatform({
      platformStore,
      env,
      category: "integration_disconnected",
      dedupeKey: `integration:${row.integration_label}:${now.slice(0, 10)}`,
      title: "Avenoris — Integration needs attention",
      body: "A customer integration is disconnected. Open the Agency Center to inspect it.",
      url: "/os/#platform",
      severity: "critical",
      sourceBusinessId: row.business_id,
    }).catch(() => null);
  }
}

async function executeAction({ platformStore, env, row, now, trigger }) {
  const action = parseJson(row.action_json, {});
  if (row.action_kind === "n8n_workflow") {
    const workflow = await platformStore.getN8nWorkflow(row.business_id, action.workflowId);
    if (!workflow) {
      throw new N8nError("N8N_WORKFLOW_NOT_FOUND", "The mapped n8n workflow no longer exists.", 409);
    }
    if (!Number(workflow.active)) {
      throw new N8nError("N8N_WORKFLOW_INACTIVE", "The mapped n8n workflow is paused.", 409);
    }
    const execution = await platformStore.createN8nExecution({
      id: crypto.randomUUID(),
      businessId: row.business_id,
      workflowId: workflow.id,
      trigger: trigger === "manual" ? "manual" : "schedule",
      request: {
        payload: { ...(action.payload || {}), automationId: row.id, automation: row.name },
      },
      now,
    });
    const finished = await executeN8nTrigger({
      platformStore,
      env,
      executionId: execution.id,
      now,
    });
    return {
      summary: `n8n accepted ${workflow.name} (HTTP execution ${finished.remoteExecutionId || execution.id}).`,
      result: { workflow: workflow.name, executionId: execution.id, status: finished.status },
    };
  }
  if (row.action_kind === "gmail_digest") {
    const gmail = await gmailRead({
      platformStore,
      env,
      businessId: row.business_id,
      limit: action.limit || 8,
    });
    return {
      summary: `Gmail read: ${gmail.count} important unread message${gmail.count === 1 ? "" : "s"}.`,
      result: { gmail },
    };
  }
  if (row.action_kind === "calendar_agenda") {
    const calendar = await calendarRead({ platformStore, env, businessId: row.business_id });
    return {
      summary: `Calendar read: ${calendar.count} event${calendar.count === 1 ? "" : "s"} today.`,
      result: { calendar },
    };
  }
  const [gmailResult, calendarResult] = await Promise.allSettled([
    gmailRead({ platformStore, env, businessId: row.business_id, limit: action.limit || 8 }),
    calendarRead({ platformStore, env, businessId: row.business_id }),
  ]);
  const result = {};
  const errors = [];
  if (gmailResult.status === "fulfilled") result.gmail = gmailResult.value;
  else errors.push(gmailResult.reason);
  if (calendarResult.status === "fulfilled") result.calendar = calendarResult.value;
  else errors.push(calendarResult.reason);
  if (errors.length) {
    const error = errors[0];
    error.partialResult = result;
    throw error;
  }
  result.date = new Date(now).toISOString().slice(0, 10);
  return { summary: briefText(result), result };
}

/* A manual run is an explicit owner action. A scheduled run is claimed first so
   two ticks cannot execute the same definition. */
export async function runAutomation({
  platformStore,
  env,
  businessId,
  automationId,
  trigger = "manual",
  now = nowIso(),
}) {
  const row = await platformStore.first(
    `SELECT a.*, b.name AS company_name
       FROM automations a JOIN businesses b ON b.id = a.business_id
      WHERE a.business_id = ? AND a.id = ? LIMIT 1`,
    businessId,
    automationId,
  );
  if (!row) throw new AutomationError("AUTOMATION_NOT_FOUND", "Automation not found.", 404);
  if (trigger !== "manual") {
    const schedule = parseJson(row.schedule_json, {});
    const next = computeNextRun(schedule, new Date(now));
    const claim = await platformStore.run(
      `UPDATE automations SET next_run_at = ?, updated_at = ?
        WHERE business_id = ? AND id = ? AND enabled = 1
          AND (next_run_at IS NULL OR next_run_at <= ?)`,
      next,
      now,
      businessId,
      automationId,
      now,
    );
    if (Number(claim?.meta?.changes || 0) === 0) {
      return { skipped: true, run: null, automationId };
    }
  }
  const attempt = Number(row.consecutive_failures || 0) + 1;
  const runId = crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO automation_runs
       (id, business_id, automation_id, trigger, status, attempt, started_at, created_at)
     VALUES (?, ?, ?, ?, 'running', ?, ?, ?)`,
    runId,
    businessId,
    automationId,
    trigger === "manual" ? "manual" : trigger,
    attempt,
    now,
    now,
  );
  let outcome = null;
  let failure = null;
  try {
    outcome = await executeAction({ platformStore, env, row, now, trigger });
  } catch (error) {
    failure = error;
  }
  const finishedAt = nowIso();
  const schedule = parseJson(row.schedule_json, {});
  if (failure) {
    const message = String(failure?.message || "Automation failed.").slice(0, 400);
    const code = String(failure?.code || "AUTOMATION_FAILED").slice(0, 80);
    const maxAttempts = Number(row.max_attempts || 1);
    const retryScheduled =
      row.trigger_kind === "schedule" &&
      attempt < maxAttempts &&
      row.action_kind !== "n8n_workflow" &&
      retryableAutomationFailure(failure);
    const nextRunAt = retryScheduled
      ? new Date(Date.now() + RETRY_DELAY_MS).toISOString()
      : row.trigger_kind === "schedule"
        ? computeNextRun(schedule, new Date(finishedAt))
        : null;
    await platformStore.run(
      `UPDATE automation_runs SET status = 'failed', finished_at = ?, summary = ?,
              result_json = ?, error_code = ?, error_message = ? WHERE id = ?`,
      finishedAt,
      message,
      JSON.stringify(failure?.partialResult || {}),
      code,
      message,
      runId,
    );
    await platformStore.run(
      `UPDATE automations SET last_run_at = ?, last_error = ?, last_error_code = ?,
              consecutive_failures = consecutive_failures + 1, next_run_at = ?, updated_at = ?
        WHERE business_id = ? AND id = ?`,
      finishedAt,
      message,
      code,
      nextRunAt,
      finishedAt,
      businessId,
      automationId,
    );
    await notifyFailure({
      platformStore,
      env,
      row: { ...row, last_run_at: finishedAt, consecutive_failures: attempt },
      error: failure,
      attempt,
      now: finishedAt,
    });
    return {
      skipped: false,
      automationId,
      run: runView(
        await platformStore.first("SELECT * FROM automation_runs WHERE id = ? LIMIT 1", runId),
      ),
      retryScheduled,
      nextRunAt,
      error: { code, message },
    };
  }
  await platformStore.run(
    `UPDATE automation_runs SET status = 'completed', finished_at = ?, summary = ?, result_json = ?
      WHERE id = ?`,
    finishedAt,
    outcome.summary.slice(0, 4000),
    JSON.stringify(outcome.result),
    runId,
  );
  const nextRunAt =
    row.trigger_kind === "schedule" ? computeNextRun(schedule, new Date(finishedAt)) : null;
  await platformStore.run(
    `UPDATE automations SET last_run_at = ?, last_success_at = ?, last_error = NULL,
            last_error_code = NULL, consecutive_failures = 0, next_run_at = ?, updated_at = ?
      WHERE business_id = ? AND id = ?`,
    finishedAt,
    finishedAt,
    nextRunAt,
    finishedAt,
    businessId,
    automationId,
  );
  await notify({
    platformStore,
    env,
    businessId,
    category: "automation_completed",
    dedupeKey: `automation:${automationId}:completed:${runId}`,
    title: "Avenoris — Automation completed",
    body: "An automation run finished successfully. Open Avenoris to see the result.",
    url: "/os/#automations",
    severity: "info",
    audience: "business",
  }).catch(() => null);
  return {
    skipped: false,
    automationId,
    run: runView(
      await platformStore.first("SELECT * FROM automation_runs WHERE id = ? LIMIT 1", runId),
    ),
    retryScheduled: false,
    nextRunAt,
  };
}

/* A tick is idempotent per due row: the claim moves next_run_at forward before
   execution. One failing automation does not stop the others. */
export async function tickAutomations({
  platformStore,
  env,
  businessId = null,
  limit = 10,
  source = "cron",
  now = nowIso(),
} = {}) {
  const summary = { due: 0, ran: 0, completed: 0, failed: 0, skipped: 0, errors: [] };
  const businesses = businessId
    ? [businessId]
    : (
        await platformStore.all(
          "SELECT DISTINCT business_id FROM automations WHERE enabled = 1 AND trigger_kind = 'schedule'",
        )
      ).map((row) => row.business_id);
  for (const tenant of businesses) {
    const due = await platformStore.all(
      `SELECT id, consecutive_failures FROM automations
        WHERE business_id = ? AND enabled = 1 AND trigger_kind = 'schedule'
          AND next_run_at IS NOT NULL AND next_run_at <= ?
        ORDER BY next_run_at ASC LIMIT ?`,
      tenant,
      now,
      Math.min(Math.max(limit, 1), 20),
    );
    let tenantErrors = 0;
    for (const row of due) {
      summary.due += 1;
      try {
        const result = await runAutomation({
          platformStore,
          env,
          businessId: tenant,
          automationId: row.id,
          trigger: Number(row.consecutive_failures || 0) > 0 ? "retry" : "schedule",
          now,
        });
        if (result.skipped) summary.skipped += 1;
        else {
          summary.ran += 1;
          if (result.run?.status === "completed") summary.completed += 1;
          else {
            summary.failed += 1;
            tenantErrors += 1;
            summary.errors.push({
              automationId: row.id,
              code: result.error?.code,
              message: result.error?.message,
            });
          }
        }
      } catch (error) {
        summary.failed += 1;
        tenantErrors += 1;
        summary.errors.push({
          automationId: row.id,
          code: error?.code || "AUTOMATION_TICK_FAILED",
          message: String(error?.message || "Automation run failed.").slice(0, 200),
        });
      }
    }
    await heartbeat({
      platformStore,
      businessId: tenant,
      source,
      error: tenantErrors ? `${tenantErrors} automation run(s) failed in this tick.` : null,
      now,
    });
  }
  return summary;
}

export async function tickWithToken({
  platformStore,
  env,
  businessId,
  token,
  limit = 10,
  now = nowIso(),
}) {
  const valid = await verifySchedulerToken({ platformStore, businessId, token, now });
  if (!valid) {
    throw new AutomationError(
      "SCHEDULER_KEY_INVALID",
      "The scheduler key is missing or invalid.",
      401,
    );
  }
  return tickAutomations({ platformStore, env, businessId, limit, source: "cron", now });
}

export { GoogleReadError };
