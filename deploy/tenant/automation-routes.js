/* HTTP surface for the Automation Center, scheduler ticks, Web Push setup and
   one-shot paid-AI approval.

   Every management route is owner-only and CSRF protected. The public tick uses
   a per-workspace scheduler key in a header, checked against a stored hash. */

import { json, readJson, requireCsrf, TenantError } from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import {
  AutomationError,
  createAutomation,
  deleteAutomation,
  getAutomation,
  issueSchedulerToken,
  listAutomations,
  runAutomation,
  tickAutomations,
  updateAutomation,
  verifySchedulerToken,
} from "./automations.js";
import {
  confirmNotificationReceipt,
  markAllNotificationsRead,
  markNotificationRead,
  notify,
  platformOwnerBusinessId,
  pushOverview,
  removePushSubscription,
  saveNotificationPreferences,
  savePushSubscription,
} from "./push.js";

function nowIso() {
  return new Date().toISOString();
}

async function membershipFor(store, context) {
  const businessId = context.session.active_business_id;
  if (!businessId) throw new TenantError("NO_BUSINESS", "No active business is selected.", 403);
  const membership = await store.getMembership(context.user.id, businessId);
  if (!membership) throw new TenantError("TENANT_ACCESS_DENIED", "Business access denied.", 403);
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

async function limit(platformStore, key, max, windowMs = 60_000) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const result = await platformStore.rateLimitConsume({ key, windowStart, max });
  if (!result.allowed) {
    throw new TenantError("RATE_LIMITED", "Too many requests. Try again shortly.", 429);
  }
}

function errorJson(error) {
  const status = Number(error?.status) || 500;
  return json(
    {
      ok: false,
      error: {
        code: error?.code || "AUTOMATION_ERROR",
        message: String(error?.message || "The automation request failed."),
        ...(error?.detail ? { detail: error.detail } : {}),
      },
    },
    status,
  );
}

async function audit(platformStore, { userId, businessId, action, targetId, metadata = {} }) {
  await platformStore
    .run(
      `INSERT INTO audit_log
         (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, 'automation', ?, ?, ?)`,
      crypto.randomUUID(),
      userId,
      businessId,
      action,
      targetId,
      JSON.stringify(metadata),
      nowIso(),
    )
    .catch(() => null);
}

/* Public delivery receipt. A service worker reports that it showed a push.
   The endpoint is not a capability on its own: the event id and the device
   endpoint must belong to the same business. The answer never says whether a
   match existed, so the route cannot be used to probe tenants. */
export async function handleNotificationReceipt(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/notifications/receipt") return null;
  if (request.method !== "POST") {
    return json(
      { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
      405,
      { allow: "POST" },
    );
  }
  if (!env?.DB) return json({ ok: true, confirmed: false });
  const platformStore = new PlatformStore(env.DB);
  try {
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    await limit(platformStore, `notification-receipt:${ip}`, 120, 60_000);
    const body = await readJson(request, 4096);
    const result = await confirmNotificationReceipt({
      platformStore,
      eventId: body?.eventId,
      endpoint: body?.endpoint,
      now: nowIso(),
    });
    return json({ ok: true, confirmed: result.confirmed === true });
  } catch {
    return json({ ok: true, confirmed: false });
  }
}

/* Public scheduler endpoint. No session and no cookie: a cron sends the key in
   `x-avenoris-scheduler-key`, so the secret does not appear in a URL or a log. */
export async function handleAutomationPublicRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/automations/tick") return null;
  if (!env?.DB) {
    return json(
      { ok: false, error: { code: "DATABASE_NOT_CONFIGURED", message: "D1 is not configured." } },
      503,
    );
  }
  if (request.method !== "POST") {
    return json(
      { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
      405,
      { allow: "POST" },
    );
  }
  const platformStore = new PlatformStore(env.DB);
  try {
    const businessId =
      url.searchParams.get("workspace") ||
      request.headers.get("x-avenoris-workspace") ||
      "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(businessId)) {
      throw new AutomationError("SCHEDULER_WORKSPACE_INVALID", "A workspace id is required.", 400);
    }
    /* Verify the key before the rate limit. Otherwise anyone who knows the
       workspace id can spend the cron's allowance with bad-key requests. */
    const token = request.headers.get("x-avenoris-scheduler-key") || "";
    if (!(await verifySchedulerToken({ platformStore, businessId, token }))) {
      throw new AutomationError(
        "SCHEDULER_KEY_INVALID",
        "The scheduler key is missing or invalid.",
        401,
      );
    }
    await limit(platformStore, `automation-tick:${businessId}`, 30, 60_000);
    const receipt = await tickAutomations({
      platformStore,
      env,
      businessId,
      limit: 10,
      source: "cron",
      now: nowIso(),
    });
    return json({ ok: true, workspace: businessId, ...receipt });
  } catch (error) {
    return errorJson(error);
  }
}

export async function handleAutomationRequest(request, env, { store, context, options }) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const isAutomation =
    path === "/api/business/automations" ||
    path.startsWith("/api/business/automations/") ||
    path === "/api/business/notifications" ||
    path.startsWith("/api/business/notifications/") ||
    path === "/api/business/ai/paid-approval";
  if (!isAutomation) return null;

  try {
    const membership = await membershipFor(store, context);
    const platformStore = new PlatformStore(env.DB);
    const businessId = membership.business_id;
    const platformRole = context.user.platformRole || context.user.platform_role || "user";
    const userId = context.user.id;

    /* Notifications are per person, not per owner. A customer has the same
       inbox, preferences and device controls as the platform owner. Tenant and
       audience scoping is inside each function. The platform owner's inbox and
       devices always live in the owner desk, so a client workspace is never the
       recipient of a platform event. */
    if (path === "/api/business/notifications" || path.startsWith("/api/business/notifications/")) {
      const notificationBusinessId =
        platformRole === "platform_owner"
          ? (await platformOwnerBusinessId(platformStore).catch(() => null)) || businessId
          : businessId;
      if (path === "/api/business/notifications" && method === "GET") {
        return json({
          ok: true,
          ...(await pushOverview({
            platformStore,
            env,
            businessId: notificationBusinessId,
            userId,
            platformRole,
            publicOrigin: env.APP_ORIGIN,
          })),
        });
      }
      if (path === "/api/business/notifications/read-all" && method === "POST") {
        requireCsrf(request, context.session);
        return json(
          await markAllNotificationsRead({
            platformStore,
            businessId: notificationBusinessId,
            userId,
            platformRole,
            now: nowIso(),
          }),
        );
      }
      const notificationReadMatch =
        /^\/api\/business\/notifications\/([A-Za-z0-9-]{1,64})\/read$/.exec(path);
      if (notificationReadMatch && method === "POST") {
        requireCsrf(request, context.session);
        return json(
          await markNotificationRead({
            platformStore,
            businessId: notificationBusinessId,
            userId,
            platformRole,
            notificationId: notificationReadMatch[1],
            now: nowIso(),
          }),
        );
      }
      if (path === "/api/business/notifications/subscribe" && method === "POST") {
        requireCsrf(request, context.session);
        await limit(platformStore, `push-subscribe:${businessId}:${userId}`, 10, 60_000);
        const body = await readJson(request, 16 * 1024);
        const saved = await savePushSubscription({
          platformStore,
          businessId: notificationBusinessId,
          userId,
          subscription: body.subscription || body,
          userAgent: request.headers.get("user-agent") || "",
          now: nowIso(),
        });
        return json({ ok: true, ...saved });
      }
      if (path === "/api/business/notifications/unsubscribe" && method === "POST") {
        requireCsrf(request, context.session);
        await limit(platformStore, `push-unsubscribe:${businessId}:${userId}`, 20, 60_000);
        const body = await readJson(request, 8 * 1024);
        return json({
          ok: true,
          ...(await removePushSubscription({
            platformStore,
            businessId: notificationBusinessId,
            userId,
            endpoint: body.endpoint,
          })),
        });
      }
      if (path === "/api/business/notifications/preferences" && method === "PUT") {
        requireCsrf(request, context.session);
        await limit(platformStore, `push-preferences:${businessId}:${userId}`, 20, 60_000);
        const body = await readJson(request, 8 * 1024);
        return json({
          ok: true,
          ...(await saveNotificationPreferences({
            platformStore,
            businessId: notificationBusinessId,
            userId,
            categories: body.categories,
            now: nowIso(),
          })),
        });
      }
      if (path === "/api/business/notifications/test" && method === "POST") {
        requireCsrf(request, context.session);
        await limit(platformStore, `push-test:${businessId}:${userId}`, 5, 60_000);
        const result = await notify({
          platformStore,
          env,
          businessId: notificationBusinessId,
          category: "test_notification",
          dedupeKey: `test:${userId}:${Date.now()}`,
          title: "Avenoris — Test notification",
          body: "This is a real push from your Avenoris backend. If you see it on your phone, delivery works.",
          url: "/os/#notifications",
          severity: "info",
          force: true,
          audience: platformRole === "platform_owner" ? "platform" : "business",
          userId,
        });
        return json({ ok: true, ...result });
      }
      return json(
        { ok: false, error: { code: "NOT_FOUND", message: "Unknown notification route." } },
        404,
      );
    }

    requireOwner(membership);

    if (path === "/api/business/automations" && method === "GET") {
      const result = await listAutomations({ platformStore, businessId });
      const notifications = await pushOverview({
        platformStore,
        env,
        businessId,
        userId,
        platformRole,
        publicOrigin: env.APP_ORIGIN,
      }).catch((error) => ({ ok: false, error: error?.message || "Push status unavailable." }));
      return json({ ok: true, ...result, notifications });
    }

    if (path === "/api/business/automations" && method === "POST") {
      requireCsrf(request, context.session);
      await limit(platformStore, `automation-create:${businessId}`, 20, 60_000);
      const body = await readJson(request, 24 * 1024);
      const result = await createAutomation({
        platformStore,
        businessId,
        userId: context.user.id,
        input: body,
      });
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "automation.created",
        targetId: result.automation.id,
        metadata: { name: result.automation.name, actionKind: result.automation.actionKind },
      });
      return json({ ok: true, ...result }, 201);
    }

    if (path === "/api/business/automations/tick" && method === "POST") {
      requireCsrf(request, context.session);
      await limit(platformStore, `automation-tick-manual:${businessId}`, 10, 60_000);
      const receipt = await tickAutomations({
        platformStore,
        env,
        businessId,
        limit: 10,
        source: "manual",
        now: nowIso(),
      });
      return json({ ok: true, ...receipt });
    }

    if (path === "/api/business/automations/scheduler" && method === "POST") {
      requireCsrf(request, context.session);
      await limit(platformStore, `automation-key:${businessId}`, 3, 60_000);
      const issued = await issueSchedulerToken({ platformStore, businessId, now: nowIso() });
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "automation.scheduler_key_issued",
        targetId: businessId,
      });
      return json({
        ok: true,
        ...issued,
        header: "x-avenoris-scheduler-key",
        workspace: businessId,
      });
    }

    const runMatch = /^\/api\/business\/automations\/([A-Za-z0-9-]{1,64})\/run$/.exec(path);
    if (runMatch && method === "POST") {
      requireCsrf(request, context.session);
      await limit(platformStore, `automation-run:${businessId}`, 10, 60_000);
      const result = await runAutomation({
        platformStore,
        env,
        businessId,
        automationId: runMatch[1],
        trigger: "manual",
        now: nowIso(),
      });
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "automation.run",
        targetId: runMatch[1],
        metadata: { status: result.run?.status || "skipped" },
      });
      return json({ ok: true, ...result }, result.run?.status === "failed" ? 200 : 200);
    }

    const itemMatch = /^\/api\/business\/automations\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (itemMatch && method === "GET") {
      return json({
        ok: true,
        ...(await getAutomation({ platformStore, businessId, automationId: itemMatch[1] })),
      });
    }
    if (itemMatch && method === "PATCH") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 24 * 1024);
      const result = await updateAutomation({
        platformStore,
        businessId,
        automationId: itemMatch[1],
        input: body,
      });
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "automation.updated",
        targetId: itemMatch[1],
        metadata: { enabled: result.automation.enabled },
      });
      return json({ ok: true, ...result });
    }
    if (itemMatch && method === "DELETE") {
      requireCsrf(request, context.session);
      const result = await deleteAutomation({
        platformStore,
        businessId,
        automationId: itemMatch[1],
      });
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "automation.deleted",
        targetId: itemMatch[1],
      });
      return json({ ok: true, ...result });
    }

    if (path === "/api/business/ai/paid-approval" && method === "GET") {
      const now = nowIso();
      const row = await platformStore.first(
        `SELECT id, provider, created_at, expires_at FROM paid_ai_approvals
          WHERE business_id = ? AND used_at IS NULL AND expires_at > ?
          ORDER BY created_at DESC LIMIT 1`,
        businessId,
        now,
      );
      return json({ ok: true, approval: row || null });
    }

    if (path === "/api/business/ai/paid-approval" && method === "POST") {
      requireCsrf(request, context.session);
      await limit(platformStore, `paid-approval:${businessId}`, 6, 60_000);
      const now = nowIso();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const id = crypto.randomUUID();
      await platformStore.run(
        `INSERT INTO paid_ai_approvals
           (id, business_id, provider, approved_by, created_at, expires_at, used_at)
         VALUES (?, ?, 'anthropic', ?, ?, ?, NULL)`,
        id,
        businessId,
        context.user.id,
        now,
        expiresAt,
      );
      await audit(platformStore, {
        userId: context.user.id,
        businessId,
        action: "ai.paid_approved",
        targetId: id,
        metadata: { provider: "anthropic", expiresAt },
      });
      return json({
        ok: true,
        approval: { id, provider: "anthropic", expiresAt, singleUse: true },
      });
    }

    return json(
      { ok: false, error: { code: "NOT_FOUND", message: "Unknown automation route." } },
      404,
    );
  } catch (error) {
    return errorJson(error);
  }
}
