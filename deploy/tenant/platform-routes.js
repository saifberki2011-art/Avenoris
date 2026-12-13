/* HTTP surface for the completed platform layer.

   Kept separate from the preserved account/tenant router so the original
   handlers stay unchanged. `handlePlatformTenantRequest` is called only after
   the session has been verified; the OAuth callback is session-bound and
   `handlePlatformPublicRequest` handles only the public webhook and metrics
   endpoints, which verify their own signatures. */

import {
  assertPlatformOwner,
  clearSessionCookie,
  hashPassword,
  json,
  readJson,
  requireCsrf,
  TenantError,
  validatePassword,
  verifyPassword,
} from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import { automationIntegrationUsage } from "./automations.js";
import { processDocument, searchBusinessBrain, storeUpload } from "./documents.js";
import { encryptionConfigured, openJson, sealJson } from "./crypto.js";
import {
  INTEGRATION_CATALOG,
  beginOAuth,
  checkIntegrationHealth,
  clearOAuthStateCookie,
  completeOAuth,
  connectWithCredentials,
  disconnectIntegration,
  getIntegrationConnection,
  integrationCallbackUrl,
  listIntegrationConnections,
  oauthStateBinding,
  providerCatalogView,
} from "./integrations.js";
import {
  approveSheetWrite,
  executeApprovedSheetWrite,
  requestSheetWrite,
  sheetsRead,
} from "./google-sheets.js";
import { checkAnthropicCredential } from "./providers.js";
import { resetOwnerSecretCache } from "./owner-secrets.js";
import { notify, platformOwnerBusinessId } from "./push.js";

/* A security change must not fail because its informational notification could
   not be stored. The audit row remains the authoritative record. */
async function notifySecurityEvent({
  platformStore,
  env,
  context,
  dedupeKey,
  title,
  body,
  url = "/os/#settings",
  severity = "critical",
  now = nowIso(),
}) {
  const isPlatformOwner =
    (context.user.platformRole || context.user.platform_role) === "platform_owner";
  /* A platform-owner event belongs to the owner desk even when the owner is
     currently active in a customer workspace. A client tenant must never store
     or show the platform owner's security event. */
  const businessId = isPlatformOwner
    ? await platformOwnerBusinessId(platformStore).catch(() => null)
    : context.session.active_business_id;
  if (!businessId) return;
  await notify({
    platformStore,
    env,
    businessId,
    category: "security_event",
    dedupeKey,
    title,
    body,
    url,
    severity,
    audience: isPlatformOwner ? "platform" : "business",
    userId: context.user.id,
  }).catch(() => null);
}
import {
  handleOwnerCustomerRequest,
  handlePublicCustomerExecutionRequest,
  handlePublicCustomerRequest,
} from "./customer-foundation.js";
import {
  N8N_TEMPLATES,
  connectionView,
  disconnectN8n,
  listN8nExecutions,
  listN8nRemoteWorkflows,
  listN8nWorkflows,
  n8nDiagnostics,
  probeN8nHost,
  queueN8nTrigger,
  receiveN8nWebhook,
  recheckN8nConnection,
  registerN8nWorkflow,
  saveN8nConnection,
  serverN8nCredentials,
  serverN8nKeyFor,
  updateN8nWorkflow,
} from "./n8n.js";
import {
  AGENT_TOOL_DEFAULTS,
  TOOL_CATALOG,
  effectiveTools,
  executeTool,
  listToolExecutions,
  toolCatalogView,
} from "./tools.js";
import { receiveN8nExecutionEvent } from "./n8n-sync.js";
import { ingestVpsMetrics, verifyMetricsToken } from "./vps-metrics.js";
import { businessMonitoring, ownerMonitoring } from "./monitor.js";
import { runDueJobs } from "./jobs.js";
import {
  UsageLimitError,
  monthUsage,
  normalizeLimit,
  usageLimitView,
  usageLimits,
} from "./limits.js";

const MAX_UPLOAD_JSON = 7 * 1024 * 1024;

function nowIso() {
  return new Date().toISOString();
}

function errorJson(error) {
  const status = Number(error?.status) || 500;
  const code = error?.code || "PLATFORM_ERROR";
  const message =
    status >= 500 && !error?.status
      ? "The platform request could not be completed."
      : String(error?.message || "The request failed.");
  return json(
    {
      ok: false,
      error: { code, message, ...(error?.detail ? { detail: error.detail } : {}) },
    },
    status,
  );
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

function requireOwner(membership) {
  if (membership.role !== "owner") {
    throw new TenantError("FORBIDDEN", "Business owner access is required.", 403);
  }
}

function permissionsOf(membership) {
  try {
    return JSON.parse(membership.permissions_json || "[]");
  } catch {
    return [];
  }
}

function requirePermission(membership, permission) {
  if (!permissionsOf(membership).includes(permission)) {
    throw new TenantError("FORBIDDEN", `The ${permission} permission is required.`, 403);
  }
}

async function limit(platformStore, key, max, windowMs = 60_000) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const result = await platformStore.rateLimitConsume({ key, windowStart, max });
  if (!result.allowed) {
    throw new TenantError("RATE_LIMITED", "Too many requests. Try again shortly.", 429);
  }
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

const GOOGLE_CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{8,198}\.apps\.googleusercontent\.com$/;
const GOOGLE_CLIENT_SECRET_PATTERN = /^[A-Za-z0-9._~-]{10,200}$/;

function googleAppView(row) {
  return {
    app: "google",
    configured: Boolean(row),
    clientId: row?.client_id || "",
    hasClientSecret: Boolean(row?.client_secret_enc),
    testStatus: row?.test_status || "untested",
    testDetail: row?.test_detail || "",
    testedAt: row?.tested_at || null,
    updatedAt: row?.updated_at || null,
  };
}

function googleAppCredentials(body) {
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const clientSecret = typeof body?.clientSecret === "string" ? body.clientSecret.trim() : "";
  if (!GOOGLE_CLIENT_ID_PATTERN.test(clientId)) {
    throw new TenantError(
      "INVALID_GOOGLE_CLIENT_ID",
      "Enter a Google OAuth client id that ends with .apps.googleusercontent.com.",
      400,
    );
  }
  if (!GOOGLE_CLIENT_SECRET_PATTERN.test(clientSecret)) {
    throw new TenantError(
      "INVALID_GOOGLE_CLIENT_SECRET",
      "Enter a client secret of 10 to 200 characters with no spaces.",
      400,
    );
  }
  return { clientId, clientSecret };
}

async function auditTenantOAuthApp(platformStore, {
  actorUserId,
  businessId,
  action,
  clientId,
  detail,
  now,
}) {
  await platformStore.run(
    `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, 'tenant_oauth_app', 'google', ?, ?)`,
    crypto.randomUUID(),
    actorUserId,
    businessId,
    action,
    JSON.stringify({ clientId: clientId || null, detail: detail || null }),
    now,
  );
}

function documentView(row) {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    storage: row.storage,
    status: row.status,
    textChars: row.text_chars,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function agentView(agent, config) {
  const platformTools = AGENT_TOOL_DEFAULTS[agent.agent_key] || [];
  const platformPaused = Number(agent.platform_disabled || 0) === 1;
  return {
    key: agent.agent_key,
    name: agent.name,
    enabled: !platformPaused && Boolean(agent.enabled) && (config ? Number(config.enabled) !== 0 : true),
    tenantEnabled: Boolean(agent.enabled),
    platformPaused,
    platformTools,
    allowedTools: effectiveTools({ agentKey: agent.agent_key, configRow: config }),
    instructions: config?.instructions || "",
    configUpdatedAt: config?.updated_at || null,
  };
}

function isSecretExportKey(key) {
  /* Drop credentials, not ordinary measurements. Token counters and budget
     limits must survive; a bare /token/ match removed them. */
  return (
    /^(credentials?_enc|content_b64|vapid_private_enc|p256dh|auth|authorization|bearer|password_hash|token_hash|secret_enc|api_key_enc)$/i.test(
      key,
    ) ||
    /(^|_)(credentials?|password|secret)(_|$)/i.test(key) ||
    /(^|_)(access|refresh|api|auth|session|webhook|vapid|id)_?token$/i.test(key) ||
    /Token$/i.test(key) ||
    /(^|_)api_?key$/i.test(key) ||
    /_hash$/i.test(key) ||
    /_enc$/i.test(key)
  );
}

function sanitizeExportValue(value) {
  if (typeof value === "string" && value.length <= 100_000) {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return JSON.stringify(sanitizeExportValue(JSON.parse(trimmed)));
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(sanitizeExportValue);
  if (value && typeof value === "object") {
    const clean = {};
    for (const [key, nested] of Object.entries(value)) {
      if (!isSecretExportKey(key)) clean[key] = sanitizeExportValue(nested);
    }
    return clean;
  }
  return value;
}

function sanitizeExportRow(row) {
  const clean = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (!isSecretExportKey(key)) clean[key] = sanitizeExportValue(value);
  }
  return clean;
}

export async function handlePlatformTenantRequest(request, env, { store, context, options }) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const isBusiness = path.startsWith("/api/business/");
  const isOwner = path.startsWith("/api/owner/");
  const isAuthExtra =
    path === "/api/auth/sessions" ||
    path === "/api/auth/password" ||
    path.startsWith("/api/auth/sessions/");
  const knownBusiness =
    path === "/api/business/integrations" ||
    path.startsWith("/api/business/integrations/") ||
    path === "/api/business/documents" ||
    path.startsWith("/api/business/documents/") ||
    path === "/api/business/knowledge/search" ||
    path === "/api/business/tools" ||
    path === "/api/business/tools/execute" ||
    path === "/api/business/tools/executions" ||
    path.startsWith("/api/business/agents/") ||
    path === "/api/business/monitoring" ||
    path === "/api/business/usage-limits" ||
    path === "/api/business/computer-sessions" ||
    path === "/api/business/errors" ||
    path === "/api/business/n8n" ||
    path.startsWith("/api/business/n8n/") ||
    path === "/api/business/export" ||
    path === "/api/business/workspace";
  if (!isBusiness && !isOwner && !isAuthExtra) return null;
  if (isBusiness && !knownBusiness) return null;

  const platformStore = new PlatformStore(store.db);
  try {
    if (isAuthExtra) {
      if (path === "/api/auth/sessions" && method === "GET") {
        const rows = await platformStore.listUserSessions(context.user.id, nowIso());
        return json({
          ok: true,
          sessions: rows.map((row) => ({
            id: row.token_hash.slice(0, 12),
            current: row.token_hash === context.tokenHash,
            activeBusinessId: row.active_business_id,
            createdAt: row.created_at,
            expiresAt: row.expires_at,
            lastSeenAt: row.last_seen_at,
          })),
        });
      }
      if (path.startsWith("/api/auth/sessions/") && method === "DELETE") {
        if (!encryptionConfigured(env)) {
          // Session revocation does not need encryption; this branch only keeps
          // the check out of the credential paths.
        }
        requireCsrf(request, context.session);
        const prefix = path.slice("/api/auth/sessions/".length);
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(prefix)) {
          throw new TenantError("INVALID_SESSION", "Invalid session id.", 400);
        }
        const rows = await platformStore.listUserSessions(context.user.id, nowIso());
        const target = rows.find((row) => row.token_hash.startsWith(prefix));
        if (!target) {
          throw new TenantError("SESSION_NOT_FOUND", "Session not found.", 404);
        }
        if (target.token_hash === context.tokenHash) {
          throw new TenantError(
            "CURRENT_SESSION",
            "Use sign out to end the session you are using.",
            409,
          );
        }
        const removed = await platformStore.deleteUserSession(context.user.id, target.token_hash);
        const revokedAt = nowIso();
        await platformStore.run(
          `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
           VALUES (?, ?, NULL, 'auth.session_revoked', 'session', ?, '{}', ?)`,
          crypto.randomUUID(),
          context.user.id,
          prefix,
          revokedAt,
        );
        await notifySecurityEvent({
          platformStore,
          env,
          context,
          dedupeKey: `security:session:${context.user.id}:${prefix}:${revokedAt}`,
          title: "Avenoris — Session signed out",
          body: "One other session was signed out from your account. If this was not you, change your password now.",
          severity: "warning",
          now: revokedAt,
        });
        return json({ ok: true, revoked: removed });
      }
      if (path === "/api/auth/password" && method === "POST") {
        requireCsrf(request, context.session);
        await limit(platformStore, `password:${context.user.id}`, 5, 15 * 60 * 1000);
        const body = await readJson(request);
        const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
        const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
        if (!currentPassword) {
          throw new TenantError("CURRENT_PASSWORD_REQUIRED", "Enter your current password.", 400);
        }
        if (!validatePassword(newPassword)) {
          throw new TenantError(
            "WEAK_PASSWORD",
            "The new password must be 12 to 128 characters.",
            400,
          );
        }
        const user = await store.findUserById(context.user.id);
        if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
          throw new TenantError("CURRENT_PASSWORD_INVALID", "The current password is incorrect.", 403);
        }
        const now = nowIso();
        await store.run(
          "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
          await hashPassword(newPassword),
          now,
          context.user.id,
        );
        const revoked = await platformStore.deleteOtherUserSessions(context.user.id, context.tokenHash);
        await platformStore.run(
          `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
           VALUES (?, ?, NULL, 'auth.password_changed', 'user', ?, ?, ?)`,
          crypto.randomUUID(),
          context.user.id,
          context.user.id,
          JSON.stringify({ otherSessionsRevoked: revoked }),
          now,
        );
        await notifySecurityEvent({
          platformStore,
          env,
          context,
          dedupeKey: `security:password:${context.user.id}:${now}`,
          title: "Avenoris — Password changed",
          body: `Your password changed and ${revoked} other session${revoked === 1 ? "" : "s"} were signed out. If this was not you, contact the platform owner now.`,
          now,
        });
        return json({ ok: true, otherSessionsRevoked: revoked });
      }
      return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use a supported method." } }, 405);
    }

    if (isOwner) {
      assertPlatformOwner(context.user);
      if (path === "/api/owner/ai/credential") {
        if (method === "GET") {
          const row = await platformStore.getOwnerSecret("anthropic_api_key").catch(() => null);
          return json({
            ok: true,
            configured: Boolean(row?.secret_enc),
            baseUrl: env.ANTHROPIC_BASE_URL || null,
            model: env.ANTHROPIC_MODEL || null,
            updatedAt: row?.updated_at || null,
            note: "The key is stored encrypted and is never returned. Saving it does not call the provider.",
          });
        }
        if (method === "POST" || method === "PUT" || method === "DELETE") {
          requireCsrf(request, context.session);
          if (method === "DELETE") {
            await platformStore.deleteOwnerSecret("anthropic_api_key");
            resetOwnerSecretCache();
            await store.audit({
              actorUserId: context.user.id,
              businessId: null,
              action: "platform.ai_credential_deleted",
              targetType: "owner_secret",
              targetId: "anthropic_api_key",
              metadata: {},
              now: nowIso(),
            });
            return json({ ok: true, configured: false });
          }
          if (!encryptionConfigured(env)) {
            throw new TenantError(
              "ENCRYPTION_KEY_MISSING",
              "INTEGRATION_ENCRYPTION_KEY is not configured on the server.",
              503,
            );
          }
          const body = await readJson(request, 8 * 1024);
          const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
          if (apiKey.length < 10 || apiKey.length > 512) {
            throw new TenantError(
              "INVALID_CREDENTIAL",
              "Enter a key of 10 to 512 characters.",
              400,
            );
          }
          const secretEnc = await sealJson(env, { apiKey });
          const row = await platformStore.upsertOwnerSecret({
            name: "anthropic_api_key",
            secretEnc,
            userId: context.user.id,
            now: nowIso(),
          });
          resetOwnerSecretCache();
          await store.audit({
            actorUserId: context.user.id,
            businessId: null,
            action: "platform.ai_credential_saved",
            targetType: "owner_secret",
            targetId: "anthropic_api_key",
            metadata: { provider: "anthropic" },
            now: nowIso(),
          });
          return json({
            ok: true,
            configured: true,
            updatedAt: row?.updated_at || null,
            note: "Key stored encrypted. No provider request was made.",
          }, 201);
        }
        return json(
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use GET, POST or DELETE." } },
          405,
          { allow: "GET, POST, DELETE" },
        );
      }
      const customerResponse = await handleOwnerCustomerRequest({
        request,
        env,
        platformStore,
        context,
        store,
        now: nowIso(),
      });
      if (customerResponse) return customerResponse;
      if (path === "/api/owner/ai/credential/check" && method === "POST") {
        requireCsrf(request, context.session);
        /* Reads the provider's model list. That is metadata only: no message is
           generated and no tokens are billed. */
        return json({
          ok: true,
          ...(await checkAnthropicCredential(env)),
          checkedAt: nowIso(),
        });
      }
      if (path === "/api/owner/monitoring" && method === "GET") {
        return json({ ok: true, monitoring: await ownerMonitoring({ platformStore }) });
      }
      const ownerLimitsMatch =
        /^\/api\/owner\/businesses\/([A-Za-z0-9-]{1,64})\/usage-limits$/.exec(path);
      if (ownerLimitsMatch && (method === "GET" || method === "PATCH")) {
        const businessId = ownerLimitsMatch[1];
        const business = await store.getOwnerBusiness(businessId);
        if (!business) throw new TenantError("BUSINESS_NOT_FOUND", "Business not found.", 404);
        if (method === "GET") {
          const limits = await usageLimits(platformStore, businessId);
          const usage = await monthUsage(platformStore, businessId);
          return json({ ok: true, ...usageLimitView(limits, usage) });
        }
        requireCsrf(request, context.session);
        const body = await readJson(request, 4 * 1024);
        try {
          const limits = await platformStore.setUsageLimits({
            businessId,
            monthlyTokenLimit: normalizeLimit(body.monthlyTokenLimit, {
              max: 5_000_000_000,
              field: "monthlyTokenLimit",
            }),
            monthlyCostLimitMicros: normalizeLimit(body.monthlyCostLimitMicros, {
              max: 1_000_000_000_000,
              field: "monthlyCostLimitMicros",
            }),
            monthlyExecutionLimit: normalizeLimit(body.monthlyExecutionLimit, {
              max: 1_000_000,
              field: "monthlyExecutionLimit",
            }),
            warningPercent: body.warningPercent,
            updatedBy: context.user.id,
            now: nowIso(),
          });
          await platformStore.run(
            `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
             VALUES (?, ?, ?, 'platform.usage_limits_updated', 'business', ?, ?, ?)`,
            crypto.randomUUID(),
            context.user.id,
            businessId,
            businessId,
            JSON.stringify({
              monthlyTokenLimit: limits.monthly_token_limit,
              monthlyCostLimitMicros: limits.monthly_cost_limit_micros,
              monthlyExecutionLimit: limits.monthly_execution_limit,
              warningPercent: limits.warning_percent,
            }),
            nowIso(),
          );
          const usage = await monthUsage(platformStore, businessId);
          return json({ ok: true, ...usageLimitView(limits, usage) });
        } catch (error) {
          if (error instanceof UsageLimitError) {
            throw new TenantError(error.code, error.message, error.status);
          }
          throw error;
        }
      }
      if (path === "/api/owner/jobs" && method === "GET") {
        return json({
          ok: true,
          jobs: await platformStore.all(
            `SELECT j.id, j.business_id, j.kind, j.status, j.attempts, j.run_at,
                    j.last_error, j.created_at, j.updated_at, r.progress_json
               FROM background_jobs j
               LEFT JOIN background_job_runtime r ON r.job_id = j.id
              ORDER BY j.created_at DESC LIMIT 50`,
          ),
        });
      }
      /* Manual drain for recovery when the deploy has no Cron Trigger. It also
         requeues an expired lease, so an interrupted job cannot stay stuck. */
      if (path === "/api/owner/jobs/pump" && method === "POST") {
        requireCsrf(request, context.session);
        const summary = await runDueJobs({
          platformStore,
          env,
          limit: 10,
          executeBusinessAi: options?.executeBusinessAi,
        });
        return json({ ok: true, summary });
      }
      return null;
    }

    const membership = await membershipFor(store, context);
    const businessId = membership.business_id;

    /* ------------------------------------------------------- integrations */

    if (path === "/api/business/integrations" && method === "GET") {
      requirePermission(membership, "settings.manage");
      const tenantOAuthApp = await platformStore.getTenantOAuthApp(businessId, "google");
      return json({
        ok: true,
        encryptionConfigured: encryptionConfigured(env),
        callbackUrl: integrationCallbackUrl(env),
        catalog: providerCatalogView(env, { tenantApps: { google: tenantOAuthApp } }),
        googleApp: googleAppView(tenantOAuthApp),
        connections: await listIntegrationConnections({ platformStore, businessId }),
        usage: await automationIntegrationUsage({ platformStore, businessId }),
        events: await platformStore.listIntegrationEvents(businessId, 15),
      });
    }

    /* The customer-owned Google app is prototype-only. The secret is sealed
       before storage and is never returned in any response. The mock test
       deliberately makes no network request to Google. */
    if (path === "/api/business/integrations/google-app" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "settings.manage");
      requireCsrf(request, context.session);
      await limit(platformStore, `google-app:${businessId}`, 10, 60_000);
      const credentials = googleAppCredentials(await readJson(request, 8 * 1024));
      const now = nowIso();
      const row = await platformStore.upsertTenantOAuthApp({
        id: crypto.randomUUID(),
        businessId,
        app: "google",
        clientId: credentials.clientId,
        clientSecretEnc: await sealJson(env, { clientSecret: credentials.clientSecret }),
        userId: context.user.id,
        now,
      });
      await auditTenantOAuthApp(platformStore, {
        actorUserId: context.user.id,
        businessId,
        action: "integration.google_app_saved",
        clientId: credentials.clientId,
        detail: "Credentials saved; mock test not run.",
        now,
      });
      return json({ ok: true, googleApp: googleAppView(row) }, 201);
    }

    if (path === "/api/business/integrations/google-app" && method === "DELETE") {
      requireOwner(membership);
      requirePermission(membership, "settings.manage");
      requireCsrf(request, context.session);
      await limit(platformStore, `google-app:${businessId}`, 10, 60_000);
      const existing = await platformStore.getTenantOAuthApp(businessId, "google");
      const connections = await platformStore.listIntegrations(businessId);
      const dependent = connections
        .filter((row) => String(row.provider || "").startsWith("google_") && row.credentials_enc)
        .map((row) => row.provider);
      if (dependent.length) {
        await auditTenantOAuthApp(platformStore, {
          actorUserId: context.user.id,
          businessId,
          action: "integration.google_app_remove_blocked",
          clientId: existing?.client_id || null,
          detail: `Removal blocked while connected Google integrations exist: ${dependent.join(", ")}.`,
          now: nowIso(),
        });
        throw new TenantError(
          "GOOGLE_APP_IN_USE",
          `Disconnect these Google integrations before removing the app: ${dependent.join(", ")}.`,
          409,
        );
      }
      await platformStore.deleteTenantOAuthApp(businessId, "google");
      await auditTenantOAuthApp(platformStore, {
        actorUserId: context.user.id,
        businessId,
        action: "integration.google_app_removed",
        clientId: existing?.client_id || null,
        detail: existing ? "Customer-owned app credentials removed." : "No credentials were stored.",
        now: nowIso(),
      });
      return json({ ok: true, googleApp: googleAppView(null) });
    }

    if (path === "/api/business/integrations/google-app/test" && method === "POST") {
      requireOwner(membership);
      requirePermission(membership, "settings.manage");
      requireCsrf(request, context.session);
      await limit(platformStore, `google-app:${businessId}`, 10, 60_000);
      const row = await platformStore.getTenantOAuthApp(businessId, "google");
      if (!row) {
        throw new TenantError(
          "GOOGLE_APP_NOT_CONFIGURED",
          "Save the customer-owned Google app credentials before running the mock test.",
          409,
        );
      }
      let passed = false;
      let detail = "The stored credentials are invalid. Save them again.";
      try {
        const stored = await openJson(env, row.client_secret_enc);
        passed =
          GOOGLE_CLIENT_ID_PATTERN.test(String(row.client_id || "")) &&
          GOOGLE_CLIENT_SECRET_PATTERN.test(String(stored?.clientSecret || ""));
        detail = passed
          ? "Mock test passed. No request was sent to Google."
          : "The stored credentials are invalid. Save them again.";
      } catch {
        detail = "The stored client secret could not be decrypted. Save it again.";
      }
      const now = nowIso();
      const updated = await platformStore.updateTenantOAuthAppTest({
        businessId,
        app: "google",
        testStatus: passed ? "passed" : "failed",
        testDetail: detail,
        testedAt: now,
        now,
      });
      await auditTenantOAuthApp(platformStore, {
        actorUserId: context.user.id,
        businessId,
        action: "integration.google_app_tested",
        clientId: row.client_id,
        detail: passed ? "Mock test passed." : "Mock test failed.",
        now,
      });
      return json({ ok: true, googleApp: googleAppView(updated) });
    }

    /* Read and write are separate providers. A write needs a hash-only request
       and a second explicit owner approval before Google is called. */
    const sheetsMatch =
      /^\/api\/business\/integrations\/(google_sheets_read|google_sheets_write)\/(read|request|approve|execute)$/.exec(
        path,
      );
    if (sheetsMatch) {
      requireOwner(membership);
      requireCsrf(request, context.session);
      if (method !== "POST") {
        throw new TenantError("METHOD_NOT_ALLOWED", "Use POST.", 405);
      }
      const provider = sheetsMatch[1];
      const sheetAction = sheetsMatch[2];
      if (provider === "google_sheets_read" && sheetAction !== "read") {
        throw new TenantError("SHEETS_ACTION_INVALID", "The read connection only supports read.", 400);
      }
      if (provider === "google_sheets_write" && sheetAction === "read") {
        throw new TenantError("SHEETS_ACTION_INVALID", "The write connection does not expose reads here.", 400);
      }
      await limit(platformStore, `sheets:${businessId}`, 20, 60_000);
      const body = await readJson(request, 1024 * 1024);
      try {
        let result;
        if (sheetAction === "read") {
          result = await sheetsRead({
            platformStore,
            env,
            businessId,
            spreadsheetId: body?.spreadsheetId,
            range: body?.range,
          });
        } else if (sheetAction === "request") {
          await limit(platformStore, `sheet-write:${businessId}`, 10, 60_000);
          result = await requestSheetWrite({
            platformStore,
            businessId,
            userId: context.user.id,
            spreadsheetId: body?.spreadsheetId,
            range: body?.range,
            values: body?.values,
            now: nowIso(),
          });
        } else {
          const writer = sheetAction === "approve" ? approveSheetWrite : executeApprovedSheetWrite;
          result = await writer({
            platformStore,
            env,
            businessId,
            userId: context.user.id,
            requestId: body?.requestId,
            spreadsheetId: body?.spreadsheetId,
            range: body?.range,
            values: body?.values,
            now: nowIso(),
          });
        }
        return json({ ok: true, ...result });
      } catch (error) {
        if (String(error?.code || "").startsWith("SHEETS_") || String(error?.code || "").startsWith("GOOGLE_")) {
          throw new TenantError(error.code, error.message, error.status || 400);
        }
        throw error;
      }
    }

    const integrationMatch = /^\/api\/business\/integrations\/([a-z0-9_]{1,40})(?:\/(connect|health|disconnect))?$/.exec(
      path,
    );
    if (integrationMatch) {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `integration:${businessId}`, 20, 60_000);
      const provider = integrationMatch[1];
      const action = integrationMatch[2] || "connect";
      if (!INTEGRATION_CATALOG[provider]) {
        throw new TenantError("UNKNOWN_INTEGRATION", "Unknown integration provider.", 404);
      }
      if (action === "connect" && method === "POST") {
        const body = await readJson(request, 32 * 1024);
        const entry = INTEGRATION_CATALOG[provider];
        if (entry.auth === "oauth2") {
          const started = await beginOAuth({
            platformStore,
            env,
            businessId,
            userId: context.user.id,
            provider,
            config: body?.config || body || {},
            now: nowIso(),
          });
          const { bindingCookie, ...publicStarted } = started;
          await platformStore.run(
            `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
             VALUES (?, ?, ?, 'oauth.started', 'integration', ?, ?, ?)`,
            crypto.randomUUID(),
            context.user.id,
            businessId,
            provider,
            JSON.stringify({ provider }),
            nowIso(),
          );
          return json(
            { ok: true, mode: "oauth", ...publicStarted },
            200,
            { "set-cookie": bindingCookie },
          );
        }
        const result = await connectWithCredentials({
          platformStore,
          env,
          businessId,
          userId: context.user.id,
          provider,
          credentials: body.credentials || body,
          now: nowIso(),
        });
        await platformStore.run(
          `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
           VALUES (?, ?, ?, 'integration.connected', 'integration', ?, ?, ?)`,
          crypto.randomUUID(),
          context.user.id,
          businessId,
          provider,
          JSON.stringify({ status: result.status }),
          nowIso(),
        );
        return json({ ok: true, mode: "credentials", ...result });
      }
      if (action === "health" && method === "POST") {
        return json({
          ok: true,
          ...(await checkIntegrationHealth({
            platformStore,
            env,
            businessId,
            provider,
            now: nowIso(),
          })),
        });
      }
      if (action === "disconnect" && method === "POST") {
        const result = await disconnectIntegration({
          platformStore,
          env,
          businessId,
          provider,
          userId: context.user.id,
          now: nowIso(),
        });
        return json({ ok: true, ...result });
      }
      return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } }, 405);
    }

    /* ---------------------------------------------------------- documents */

    if (path === "/api/business/documents" && method === "GET") {
      requirePermission(membership, "memory.read");
      return json({
        ok: true,
        supported: ["text/plain", "text/markdown", "text/csv", "application/json", "text/html", "application/pdf"],
        maxBytes: 5 * 1024 * 1024,
        objectStorage: Boolean(env.FILES),
        stats: await platformStore.documentStats(businessId),
        documents: (await platformStore.listDocuments(businessId)).map(documentView),
      });
    }
    if (path === "/api/business/documents" && method === "POST") {
      requirePermission(membership, "memory.write");
      requireCsrf(request, context.session);
      await limit(platformStore, `upload:${businessId}`, 20, 60_000);
      const body = await readJson(request, MAX_UPLOAD_JSON);
      const document = await storeUpload({
        platformStore,
        env,
        businessId,
        userId: context.user.id,
        body,
        now: nowIso(),
      });
      const processed = await processDocument({
        platformStore,
        env,
        businessId,
        documentId: document.id,
        now: nowIso(),
      });
      await platformStore.run(
        `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'document.uploaded', 'document', ?, ?, ?)`,
        crypto.randomUUID(),
        context.user.id,
        businessId,
        document.id,
        JSON.stringify({
          name: document.name,
          status: processed.status,
          storage: document.storage,
        }),
        nowIso(),
      );
      await store.addActivity({
        businessId,
        actorUserId: context.user.id,
        kind: processed.status === "extracted" ? "completed" : "system",
        detail: `Knowledge document ${document.name} · ${processed.status}`,
        now: nowIso(),
      });
      return json({ ok: true, document: documentView(processed) }, 201);
    }
    const documentMatch = /^\/api\/business\/documents\/([A-Za-z0-9-]{1,64})(?:\/(reprocess))?$/.exec(path);
    if (documentMatch) {
      requirePermission(membership, "memory.read");
      const documentId = documentMatch[1];
      const reprocess = Boolean(documentMatch[2]);
      if (method === "GET") {
        const document = await platformStore.getDocument(businessId, documentId);
        if (!document) throw new TenantError("DOCUMENT_NOT_FOUND", "Document not found.", 404);
        return json({
          ok: true,
          document: documentView(document),
          chunks: (await platformStore.listDocumentChunks(businessId, documentId, 20)).map(
            (chunk) => ({ index: chunk.chunk_index, content: chunk.content }),
          ),
        });
      }
      if (reprocess && method === "POST") {
        requirePermission(membership, "memory.write");
        requireCsrf(request, context.session);
        await platformStore.run(
          "DELETE FROM document_chunks WHERE business_id = ? AND document_id = ?",
          businessId,
          documentId,
        );
        const processed = await processDocument({
          platformStore,
          env,
          businessId,
          documentId,
          now: nowIso(),
        });
        return json({ ok: true, document: documentView(processed) });
      }
      if (method === "DELETE") {
        requirePermission(membership, "memory.write");
        requireCsrf(request, context.session);
        const document = await platformStore.getDocument(businessId, documentId);
        if (!document) throw new TenantError("DOCUMENT_NOT_FOUND", "Document not found.", 404);
        if (document.storage === "r2" && document.storage_key) {
          if (!env.FILES || typeof env.FILES.delete !== "function") {
            throw new TenantError(
              "OBJECT_STORAGE_UNAVAILABLE",
              "The stored object cannot be removed because no FILES binding is available; the document was kept.",
              503,
            );
          }
          try {
            await env.FILES.delete(document.storage_key);
          } catch {
            throw new TenantError(
              "OBJECT_DELETE_FAILED",
              "The stored object could not be removed; the document was kept.",
              502,
            );
          }
        }
        await platformStore.deleteDocument(businessId, documentId);
        await platformStore.run(
          `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
           VALUES (?, ?, ?, 'document.deleted', 'document', ?, '{}', ?)`,
          crypto.randomUUID(),
          context.user.id,
          businessId,
          documentId,
          nowIso(),
        );
        return json({ ok: true, deleted: true });
      }
      return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Unsupported method." } }, 405);
    }
    if (path === "/api/business/knowledge/search" && method === "GET") {
      requirePermission(membership, "memory.read");
      const query = url.searchParams.get("q") || "";
      if (!query.trim()) {
        throw new TenantError("QUERY_REQUIRED", "A search query is required.", 400);
      }
      return json({
        ok: true,
        ...(await searchBusinessBrain({ platformStore, businessId, query, limit: 8 })),
      });
    }

    /* -------------------------------------------------------------- tools */

    if (path === "/api/business/tools" && method === "GET") {
      requirePermission(membership, "agents.read");
      const agents = await store.listBusinessAgents(businessId);
      const configs = await platformStore.listAgentConfigs(businessId);
      const byKey = new Map(configs.map((row) => [row.agent_key, row]));
      return json({
        ok: true,
        tools: toolCatalogView(),
        agents: agents.map((agent) => agentView(agent, byKey.get(agent.agent_key))),
      });
    }
    if (path === "/api/business/tools/execute" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `tool:${businessId}`, 30, 60_000);
      const body = await readJson(request, 64 * 1024);
      const agentKey = typeof body.agentKey === "string" ? body.agentKey : "";
      const toolName = typeof body.tool === "string" ? body.tool : "";
      if (!TOOL_CATALOG[toolName]) {
        throw new TenantError("TOOL_UNKNOWN", "Unknown tool.", 404);
      }
      const result = await executeTool({
        platformStore,
        env,
        businessId,
        userId: context.user.id,
        agentKey,
        toolName,
        input: body.input,
        idempotencyKey:
          typeof body.idempotencyKey === "string" && /^[A-Za-z0-9:_-]{1,128}$/.test(body.idempotencyKey)
            ? body.idempotencyKey
            : null,
        now: nowIso(),
      });
      return json({ ok: true, execution: result }, result.status === "pending_approval" ? 202 : 200);
    }
    if (path === "/api/business/tools/executions" && method === "GET") {
      requirePermission(membership, "tasks.read");
      return json({
        ok: true,
        executions: await listToolExecutions({ platformStore, businessId }),
      });
    }

    /* ------------------------------------------------------------- agents */

    const agentMatch = /^\/api\/business\/agents\/([a-z_]{2,32})$/.exec(path);
    if (agentMatch) {
      requirePermission(membership, "agents.read");
      const agentKey = agentMatch[1];
      const agents = await store.listBusinessAgents(businessId);
      const agent = agents.find((row) => row.agent_key === agentKey);
      if (!agent) throw new TenantError("AGENT_NOT_FOUND", "Agent not found.", 404);
      const config = await platformStore.getAgentConfig(businessId, agentKey);
      if (method === "GET") {
        return json({ ok: true, agent: agentView(agent, config) });
      }
      if (method === "PUT" || method === "PATCH") {
        requireOwner(membership);
        requireCsrf(request, context.session);
        const body = await readJson(request);
        const instructions =
          body.instructions === undefined
            ? config?.instructions || ""
            : typeof body.instructions === "string"
              ? body.instructions.trim().slice(0, 2000)
              : "";
        const platformTools = AGENT_TOOL_DEFAULTS[agentKey] || [];
        let selected = platformTools;
        if (Array.isArray(body.allowedTools)) {
          selected = platformTools.filter((tool) => body.allowedTools.includes(tool));
        }
        /* Default to the tenant's stored flag, not to true: saving an
           instruction while a platform pause is active must not flip it on. */
        const enabled =
          body.enabled === undefined ? Boolean(agent.enabled) : Boolean(body.enabled);
        const now = nowIso();
        const saved = await platformStore.upsertAgentConfig({
          id: crypto.randomUUID(),
          businessId,
          agentKey,
          instructions,
          allowedTools: selected,
          enabled,
          userId: context.user.id,
          now,
        });
        await store.setAgentEnabled(businessId, agent.id, enabled, now);
        await platformStore.run(
          `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
           VALUES (?, ?, ?, 'agent.configured', 'agent', ?, ?, ?)`,
          crypto.randomUUID(),
          context.user.id,
          businessId,
          agentKey,
          JSON.stringify({ enabled, tools: selected, instructionsLength: instructions.length }),
          now,
        );
        const refreshed = (await store.listBusinessAgents(businessId)).find(
          (row) => row.agent_key === agentKey,
        );
        return json({ ok: true, agent: agentView(refreshed || agent, saved) });
      }
      return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or PUT." } }, 405);
    }

    /* --------------------------------------------------------- monitoring */

    if (path === "/api/business/monitoring" && method === "GET") {
      requirePermission(membership, "usage.read");
      return json({ ok: true, monitoring: await businessMonitoring({ platformStore, businessId }) });
    }
    if (path === "/api/business/usage-limits" && method === "GET") {
      requirePermission(membership, "usage.read");
      const limits = await usageLimits(platformStore, businessId);
      const usage = await monthUsage(platformStore, businessId);
      return json({ ok: true, ...usageLimitView(limits, usage) });
    }
    if (path === "/api/business/computer-sessions" && method === "GET") {
      requirePermission(membership, "activity.read");
      return json({
        ok: true,
        configured: Boolean(env.CUA_BRIDGE_URL && env.CUA_BRIDGE_SECRET),
        sessions: await platformStore.listComputerSessions(businessId, 20),
      });
    }
    if (path === "/api/business/errors" && method === "GET") {
      requirePermission(membership, "activity.read");
      return json({ ok: true, errors: await platformStore.listErrors(businessId, 25) });
    }

    /* ---------------------------------------------------------------- n8n */

    if (path === "/api/business/n8n" && method === "GET") {
      requirePermission(membership, "settings.manage");
      const connection = await platformStore.getN8nConnection(businessId);
      const server = serverN8nCredentials(env);
      /* The deploy secrets can hold a base URL and key. Show them as a pending
         connection only for the bound business and base URL; never claim it is
         checked, and never offer it to another tenant. */
      const pendingFromServer = !connection && serverN8nKeyFor(env, businessId, server.baseUrl) && server.baseUrl
        ? {
            id: null,
            baseUrl: server.baseUrl,
            source: "server",
            status: "pending",
            lastCheckedAt: null,
            health: {
              verified: false,
              note: "A server key is ready. Press Test n8n or Save to adopt it.",
            },
            hasApiKey: true,
            hasWebhookSecret: false,
            webhookUrl: null,
            updatedAt: null,
          }
        : null;
      return json({
        ok: true,
        connection: connection ? connectionView(connection, env) : pendingFromServer,
        templates: N8N_TEMPLATES,
        workflows: await listN8nWorkflows({ platformStore, businessId }),
        executions: await listN8nExecutions({ platformStore, businessId, limit: 10 }),
      });
    }
    if (path === "/api/business/n8n/reachability" && method === "GET") {
      requirePermission(membership, "settings.manage");
      const connection = await platformStore.getN8nConnection(businessId).catch(() => null);
      const server = serverN8nCredentials(env);
      return json({
        ok: true,
        ...(await probeN8nHost({
          env,
          baseUrl: connection?.base_url || server.baseUrl || undefined,
        })),
      });
    }
    if (path === "/api/business/n8n/diagnostics" && method === "GET") {
      requirePermission(membership, "workflows.read");
      return json({
        ok: true,
        diagnostics: await n8nDiagnostics({ platformStore, env, businessId }),
      });
    }
    if (path === "/api/business/n8n/connection" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      await limit(platformStore, `n8n:${businessId}`, 10, 60_000);
      const body = await readJson(request, 32 * 1024);
      const saved = await saveN8nConnection({
        platformStore,
        env,
        businessId,
        userId: context.user.id,
        baseUrl: body.baseUrl,
        apiKey: body.apiKey,
        webhookSecret: body.webhookSecret,
        now: nowIso(),
      });
      return json({ ok: true, ...saved }, 201);
    }
    if (path === "/api/business/n8n/connection/test" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      return json({
        ok: true,
        ...(await recheckN8nConnection({
          platformStore,
          env,
          businessId,
          userId: context.user.id,
          now: nowIso(),
        })),
      });
    }
    if (path === "/api/business/n8n/connection/disconnect" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      return json({
        ok: true,
        ...(await disconnectN8n({ platformStore, businessId, now: nowIso() })),
      });
    }
    if (path === "/api/business/n8n/workflows/remote" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json({
        ok: true,
        workflows: await listN8nRemoteWorkflows({ platformStore, env, businessId }),
      });
    }
    if (path === "/api/business/n8n/workflows" && method === "GET") {
      requirePermission(membership, "settings.manage");
      return json({
        ok: true,
        workflows: await listN8nWorkflows({ platformStore, businessId }),
        templates: N8N_TEMPLATES,
      });
    }
    if (path === "/api/business/n8n/workflows" && method === "POST") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      const workflow = await registerN8nWorkflow({
        platformStore,
        businessId,
        userId: context.user.id,
        name: body.name,
        templateKey: body.templateKey,
        remoteId: body.remoteId,
        webhookPath: body.webhookPath,
        mode: body.mode,
        active: body.active,
        config: body.config,
        now: nowIso(),
      });
      return json({ ok: true, workflow }, 201);
    }
    const n8nWorkflowMatch = /^\/api\/business\/n8n\/workflows\/([A-Za-z0-9-]{1,64})(?:\/(run))?$/.exec(path);
    if (n8nWorkflowMatch) {
      requirePermission(membership, "workflows.read");
      const workflowId = n8nWorkflowMatch[1];
      if (n8nWorkflowMatch[2] === "run" && method === "POST") {
        requireOwner(membership);
        requireCsrf(request, context.session);
        const body = await readJson(request);
        const execution = await queueN8nTrigger({
          platformStore,
          env,
          businessId,
          userId: context.user.id,
          workflowId,
          /* The dashboard Run button is a safe manual check. Without an
             explicit payload it must be a dry run, not an empty live event. */
          payload:
            body.payload && typeof body.payload === "object"
              ? body.payload
              : { dryRun: true },
          trigger: "manual",
          now: nowIso(),
        });
        if (typeof options?.waitUntil === "function") {
          options.waitUntil(
            runDueJobs({
              platformStore,
              env,
              limit: 2,
              executeBusinessAi: options?.executeBusinessAi,
            }).catch(() => {}),
          );
        } else {
          await runDueJobs({
            platformStore,
            env,
            limit: 2,
            executeBusinessAi: options?.executeBusinessAi,
          }).catch(() => {});
        }
        return json({ ok: true, execution }, 202);
      }
      if (method === "PATCH") {
        requireOwner(membership);
        requireCsrf(request, context.session);
        const body = await readJson(request);
        return json({
          ok: true,
          workflow: await updateN8nWorkflow({
            platformStore,
            businessId,
            workflowId,
            updates: body,
            now: nowIso(),
          }),
        });
      }
      if (method === "DELETE") {
        requireOwner(membership);
        requireCsrf(request, context.session);
        await platformStore.deleteN8nWorkflow(businessId, workflowId);
        return json({ ok: true, deleted: true });
      }
      return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Unsupported method." } }, 405);
    }
    if (path === "/api/business/n8n/executions" && method === "GET") {
      requirePermission(membership, "workflows.read");
      return json({
        ok: true,
        executions: await listN8nExecutions({ platformStore, businessId }),
      });
    }

    /* ------------------------------------------------------ export/delete */

    if (path === "/api/business/export" && method === "GET") {
      requireOwner(membership);
      const exported = await platformStore.collectBusinessExport(businessId);
      const clean = {};
      for (const [table, rows] of Object.entries(exported)) {
        clean[table] = rows.map(sanitizeExportRow);
      }
      return json(
        {
          ok: true,
          exportedAt: nowIso(),
          business: { id: businessId, name: membership.name },
          tables: clean,
        },
        200,
        {
          "content-disposition": `attachment; filename="avenoris-${businessId}.json"`,
        },
      );
    }
    if (path === "/api/business/workspace" && method === "DELETE") {
      requireOwner(membership);
      requireCsrf(request, context.session);
      const body = await readJson(request);
      const password = typeof body.password === "string" ? body.password : "";
      const confirmName = typeof body.confirmName === "string" ? body.confirmName.trim() : "";
      if (confirmName !== membership.name) {
        throw new TenantError(
          "DELETE_CONFIRMATION_REQUIRED",
          "Type the exact workspace name to confirm deletion.",
          400,
        );
      }
      const user = await store.findUserById(context.user.id);
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        throw new TenantError("PASSWORD_INVALID", "The password is incorrect.", 403);
      }
      const now = nowIso();
      await store.run(
        `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, NULL, 'business.deleted', 'business', ?, ?, ?)`,
        crypto.randomUUID(),
        context.user.id,
        businessId,
        JSON.stringify({ name: membership.name, requestedBy: context.user.email }),
        now,
      );
      /* Object keys are collected before the cascade, then the database is
         deleted as one batch. Files are removed afterwards: a failed object
         delete can no longer leave a live tenant with missing files, and the
         response reports how many objects still need attention. */
      const storageKeys = await platformStore.listDocumentStorageKeys(businessId);
      if (storageKeys.length && (!env.FILES || typeof env.FILES.delete !== "function")) {
        throw new TenantError(
          "OBJECT_STORAGE_UNAVAILABLE",
          "Documents are stored in object storage but no FILES binding is available; deletion was not started.",
          503,
        );
      }
      await platformStore.deleteBusinessCascade(businessId);
      const failures = [];
      for (const key of storageKeys) {
        try {
          await env.FILES.delete(key);
        } catch {
          failures.push(key);
        }
      }
      if (failures.length) {
        console.error(
          JSON.stringify({
            level: "error",
            event: "workspace.object_cleanup_failed",
            businessId,
            remaining: failures.length,
            at: now,
          }),
        );
      }
      return json(
        {
          ok: true,
          deleted: true,
          objectStorage: { removed: storageKeys.length - failures.length, failed: failures.length },
        },
        200,
        { "set-cookie": clearSessionCookie() },
      );
    }

    return null;
  } catch (error) {
    return errorJson(error);
  }
}

function oauthRedirect(location, cookie) {
  const headers = { location, "cache-control": "no-store" };
  if (cookie) headers["set-cookie"] = cookie;
  return new Response(null, { status: 302, headers });
}

function safeOAuthCode(value) {
  const text = String(value || "");
  return /^[A-Za-z0-9_]{1,64}$/.test(text) ? text.toLowerCase() : "oauth_failed";
}

function safeStateId(value) {
  const text = String(value || "");
  return /^[A-Za-z0-9_-]{20,100}$/.test(text) ? text : "";
}

async function auditOAuthFailure({ platformStore, context, provider, code, now }) {
  if (!platformStore?.run) return;
  try {
    await platformStore.run(
      `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, 'oauth.failed', 'integration', ?, ?, ?)`,
      crypto.randomUUID(),
      context?.user?.id || null,
      context?.session?.active_business_id || null,
      provider,
      JSON.stringify({ code: safeOAuthCode(code) }),
      now,
    );
  } catch {
    /* Keep the redirect useful even when the audit table is unavailable. */
  }
}

/* The callback is cross-origin, so it bypasses same-origin enforcement. It is
   never public: routes.js requires the session first, then this handler proves
   the state belongs to this browser, user and workspace before consuming it. */
export async function handleOAuthCallback({ request, env, context }) {
  const url = new URL(request.url);
  const appOrigin = String(env?.APP_ORIGIN || url.origin).replace(/\/+$/, "");
  const state = safeStateId(url.searchParams.get("state"));
  const code = url.searchParams.get("code") || "";
  const providerParam = String(url.searchParams.get("provider") || "google");
  const provider = /^[a-z0-9_]{1,64}$/.test(providerParam) ? providerParam : "google";
  const providerError = url.searchParams.get("error") || "";
  const now = nowIso();
  const platformStore = env?.DB ? new PlatformStore(env.DB) : null;

  if (providerError) {
    await auditOAuthFailure({ platformStore, context, provider, code: "oauth_denied", now });
    return oauthRedirect(
      `${appOrigin}/os/#google-connection?error=oauth_denied`,
      state ? clearOAuthStateCookie(state) : null,
    );
  }
  if (!state || !code) {
    await auditOAuthFailure({ platformStore, context, provider, code: "oauth_incomplete", now });
    return oauthRedirect(
      `${appOrigin}/os/#google-connection?error=oauth_incomplete`,
      state ? clearOAuthStateCookie(state) : null,
    );
  }
  if (!platformStore) {
    return oauthRedirect(`${appOrigin}/os/#google-connection?error=database_unavailable`);
  }
  const binding = oauthStateBinding(request, state);
  try {
    const result = await completeOAuth({
      platformStore,
      env,
      stateId: state,
      code,
      binding,
      userId: context?.user?.id,
      businessId: context?.session?.active_business_id,
      now,
    });
    if (result.status !== "connected") {
      return oauthRedirect(
        `${appOrigin}/os/#google-connection?error=integration_unverified&provider=${encodeURIComponent(result.provider)}`,
        clearOAuthStateCookie(state),
      );
    }
    return oauthRedirect(
      `${appOrigin}/os/#google-connection?connected=${encodeURIComponent(result.provider)}`,
      clearOAuthStateCookie(state),
    );
  } catch (failure) {
    const codeName = safeOAuthCode(failure?.code);
    await auditOAuthFailure({ platformStore, context, provider, code: codeName, now });
    return oauthRedirect(
      `${appOrigin}/os/#google-connection?error=${encodeURIComponent(codeName)}`,
      clearOAuthStateCookie(state),
    );
  }
}

export async function handlePlatformPublicRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  /* The customer connection page. It has no session and no CSRF cookie: the
     random link token is sent in a header and resolved to one business id. */
  if (path.startsWith("/api/public/customer-connect")) {
    try {
      return await handlePublicCustomerRequest(request, env);
    } catch (error) {
      return errorJson(error);
    }
  }
  if (path.startsWith("/api/public/customer-executions/")) {
    try {
      return await handlePublicCustomerExecutionRequest(request, env);
    } catch (error) {
      return errorJson(error);
    }
  }

  /* The VPS metrics agent. It has no cookie or session; it authenticates with
     the workspace token, which is checked before any rate-limit bucket is
     spent. A wrong key cannot be used to exhaust the real agent's allowance. */
  if (path === "/api/vps/metrics") {
    if (request.method !== "POST") {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
        405,
        { allow: "POST" },
      );
    }
    if (!env?.DB) {
      return json(
        { ok: false, error: { code: "DATABASE_NOT_CONFIGURED", message: "No database." } },
        503,
      );
    }
    const platformStore = new PlatformStore(env.DB);
    const workspace = url.searchParams.get("workspace") || request.headers.get("x-avenoris-workspace") || "";
    try {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(workspace)) {
        throw new TenantError("METRICS_WORKSPACE_INVALID", "A workspace id is required.", 400);
      }
      const token = request.headers.get("x-avenoris-metrics-key") || "";
      if (!(await verifyMetricsToken({ platformStore, businessId: workspace, token }))) {
        throw new TenantError("METRICS_KEY_INVALID", "The metrics key is missing or invalid.", 401);
      }
      const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
      const limited = await platformStore.rateLimitConsume({
        key: `metrics:${workspace}`,
        windowStart,
        max: 30,
      });
      if (!limited.allowed) {
        throw new TenantError("RATE_LIMITED", "Too many metric pushes.", 429);
      }
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 16 * 1024) {
        throw new TenantError("PAYLOAD_TOO_LARGE", "The metrics payload is too large.", 413);
      }
      const raw = await request.text();
      const result = await ingestVpsMetrics({
        platformStore,
        businessId: workspace,
        token,
        body: raw,
        now: nowIso(),
      });
      return json(result);
    } catch (error) {
      return errorJson(error);
    }
  }

  /* Execution reporter. n8n posts one final event per run. The connection's
     webhook secret authenticates it, and the remote execution id makes a
     re-delivery idempotent. */
  const reporterMatch = /^\/api\/webhooks\/n8n\/executions\/([A-Za-z0-9-]{1,64})$/.exec(path);
  if (reporterMatch) {
    if (request.method !== "POST") {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
        405,
        { allow: "POST" },
      );
    }
    if (!env?.DB) {
      return json(
        { ok: false, error: { code: "DATABASE_NOT_CONFIGURED", message: "No database." } },
        503,
      );
    }
    const platformStore = new PlatformStore(env.DB);
    try {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
      const limited = await platformStore.rateLimitConsume({
        key: `n8n-reporter:${ip}`,
        windowStart,
        max: 120,
      });
      if (!limited.allowed) {
        return json(
          { ok: false, error: { code: "RATE_LIMITED", message: "Too many execution events." } },
          429,
        );
      }
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 64 * 1024) {
        return json(
          { ok: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Event body too large." } },
          413,
        );
      }
      const rawBody = (await request.text()).slice(0, 64 * 1024);
      const result = await receiveN8nExecutionEvent({
        platformStore,
        env,
        connectionId: reporterMatch[1],
        rawBody,
        headers: request.headers,
        now: nowIso(),
      });
      return json(result);
    } catch (error) {
      return errorJson(error);
    }
  }

  const webhookMatch = /^\/api\/webhooks\/n8n\/([A-Za-z0-9-]{1,64})$/.exec(path);
  if (webhookMatch) {
    if (request.method !== "POST") {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
        405,
        { allow: "POST" },
      );
    }
    if (!env?.DB) {
      return json(
        { ok: false, error: { code: "DATABASE_NOT_CONFIGURED", message: "No database." } },
        503,
      );
    }
    const platformStore = new PlatformStore(env.DB);
    try {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
      const limited = await platformStore.rateLimitConsume({
        key: `webhook:${ip}`,
        windowStart,
        max: 120,
      });
      if (!limited.allowed) {
        return json(
          { ok: false, error: { code: "RATE_LIMITED", message: "Too many webhooks." } },
          429,
        );
      }
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 256 * 1024) {
        return json(
          { ok: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Webhook body too large." } },
          413,
        );
      }
      const rawBody = (await request.text()).slice(0, 256 * 1024);
      const result = await receiveN8nWebhook({
        platformStore,
        env,
        connectionId: webhookMatch[1],
        rawBody,
        headers: request.headers,
        now: nowIso(),
      });
      return json(result);
    } catch (error) {
      return errorJson(error);
    }
  }

  return null;
}
