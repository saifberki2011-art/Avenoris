/* HTTP surface for Composio.

   Owner routes require a platform owner session. Business routes require the
   active tenant membership and a tenant permission. Public routes accept only
   the hashed customer link or the hashed per-tenant n8n service token. The
   callback is public by necessity, but its random state is single-use and the
   connected account id is checked against the tenant row before any status is
   written. */

import {
  assertPlatformOwner,
  json,
  readJson,
  requireCsrf,
  TenantError,
} from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import {
  ComposioError,
  businessComposioOverview,
  checkComposioConnection,
  completeComposioCallback,
  composioConfigured,
  composioErrorView,
  connectComposioApp,
  createCustomerLink,
  createServiceToken,
  disconnectComposioApp,
  executeTool,
  localUsage,
  ownerComposioOverview,
  ownerConnectionAction,
  publicComposioOverview,
  publicConnectionAction,
  resolveCustomerLink,
  resolveServiceToken,
  revokeCustomerLink,
  revokeServiceToken,
  setLimits,
  syncProjectUsage,
  usageLimitsView,
} from "./composio.js";

const LINK_HEADER = "x-avenoris-apps";
const SERVICE_HEADER = "x-avenoris-composio-token";

function nowIso() {
  return new Date().toISOString();
}

function errorResponse(error) {
  const status = Number(error?.status) || 500;
  return json({ ok: false, error: composioErrorView(error) }, status);
}

function methodNotAllowed(allow) {
  return json(
    { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use a supported method." } },
    405,
    { allow },
  );
}

function safeSource(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

async function publicLimit(platformStore, request, bucket, max = 60) {
  const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
  const result = await platformStore.rateLimitConsume({
    key: `composio:${bucket}:${safeSource(request)}`,
    windowStart,
    max,
  });
  if (!result.allowed) {
    throw new ComposioError("RATE_LIMITED", "Too many requests. Try again shortly.", 429, null, true);
  }
}

function publicToken(request) {
  return request.headers.get(LINK_HEADER) || "";
}

async function resolvePublic(request, platformStore) {
  return resolveCustomerLink({ platformStore, token: publicToken(request) });
}

async function ownerBusiness(platformStore, id) {
  const business = await platformStore.first(
    "SELECT id, name, slug, status FROM businesses WHERE id = ? LIMIT 1",
    id,
  );
  if (!business) throw new ComposioError("BUSINESS_NOT_FOUND", "Customer not found.", 404);
  return business;
}

function testArgsFrom(body) {
  const args = {};
  if (body && typeof body.spreadsheetId === "string" && body.spreadsheetId.trim()) {
    args.spreadsheetId = body.spreadsheetId.trim().slice(0, 120);
  }
  return args;
}

/* ------------------------------------------------------------- owner routes */

export async function handleOwnerComposioRequest({
  request,
  env,
  platformStore,
  context,
  now = nowIso(),
}) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/owner/composio")) return null;
  assertPlatformOwner(context.user);
  const method = request.method;

  try {
    if (path === "/api/owner/composio" && method === "GET") {
      return json({ ok: true, ...(await ownerComposioOverview({ platformStore, env })) });
    }
    if (path === "/api/owner/composio/usage" && method === "POST") {
      requireCsrf(request, context.session);
      return json({ ok: true, usage: await syncProjectUsage({ platformStore, env }) });
    }

    const businessMatch = /^\/api\/owner\/composio\/businesses\/([A-Za-z0-9-]{1,64})(?:\/(.*))?$/.exec(path);
    if (!businessMatch) return null;
    const businessId = businessMatch[1];
    const rest = businessMatch[2] || "";
    const business = await ownerBusiness(platformStore, businessId);

    if (rest === "link" && (method === "POST" || method === "DELETE")) {
      requireCsrf(request, context.session);
      if (business.status !== "active" && method === "POST") {
        throw new ComposioError("BUSINESS_INACTIVE", "Activate the customer before creating an app link.", 409);
      }
      if (method === "POST") {
        return json(
          { ok: true, link: await createCustomerLink({ platformStore, env, requestUrl: request.url, businessId, userId: context.user.id }) },
          201,
        );
      }
      return json({ ok: true, ...(await revokeCustomerLink({ platformStore, businessId })) });
    }

    if (rest === "limits" && method === "PUT") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 4096);
      const limits = await setLimits({
        platformStore,
        businessId,
        userId: context.user.id,
        monthlyToolLimit: body.monthlyToolLimit,
        monthlyFailureLimit: body.monthlyFailureLimit,
        enabled: body.enabled !== false,
      });
      const usage = await localUsage({ platformStore, businessId });
      return json({ ok: true, limits: usageLimitsView(limits, usage) });
    }

    if (rest === "service-token" && (method === "POST" || method === "DELETE")) {
      requireCsrf(request, context.session);
      if (method === "DELETE") return json({ ok: true, ...(await revokeServiceToken({ platformStore, businessId })) });
      const token = await createServiceToken({ platformStore, businessId, userId: context.user.id });
      return json(
        {
          ok: true,
          token,
          note: "This token is shown once. Put it in n8n as a header credential, never in a workflow body.",
        },
        201,
      );
    }

    const connectionMatch = /^connections\/([a-z0-9_]{2,40})\/(check|disconnect)$/.exec(rest);
    if (connectionMatch && method === "POST") {
      requireCsrf(request, context.session);
      const [, toolkit, action] = connectionMatch;
      const body = action === "check" ? await readJson(request, 4096).catch(() => ({})) : {};
      const connection = await ownerConnectionAction({
        platformStore,
        env,
        businessId,
        toolkit,
        action,
        testArgs: testArgsFrom(body),
      });
      return json({ ok: true, connection });
    }

    if (rest === "execute" && method === "POST") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 16 * 1024);
      const execution = await executeTool({
        platformStore,
        env,
        businessId,
        toolSlug: String(body.toolSlug || ""),
        args: body.arguments && typeof body.arguments === "object" ? body.arguments : {},
        idempotencyKey: String(body.idempotencyKey || ""),
        actorType: "owner",
        actorId: context.user.id,
      });
      return json({ ok: true, execution }, execution.status === "denied" ? 403 : 200);
    }

    return null;
  } catch (error) {
    if (error instanceof TenantError) throw error;
    return errorResponse(error);
  }
}

/* ---------------------------------------------------------- business routes */

export async function handleBusinessComposioRequest({
  request,
  env,
  platformStore,
  context,
  membership,
}) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/business/integrations/composio")) return null;
  const method = request.method;

  try {
    if (path === "/api/business/integrations/composio" && method === "GET") {
      if (!["owner", "admin", "member"].includes(membership.role)) {
        throw new TenantError("FORBIDDEN", "Business access is required.", 403);
      }
      const overview = await businessComposioOverview({
        platformStore,
        env,
        businessId: membership.business_id,
      });
      return json({
        ok: true,
        ...overview,
        limits: usageLimitsView(overview.limits, overview.usage),
      });
    }

    if (method !== "POST" && method !== "DELETE") return methodNotAllowed("GET, POST, DELETE");
    if (membership.role !== "owner") {
      throw new TenantError("FORBIDDEN", "Only the business owner can change an app connection.", 403);
    }
    requireCsrf(request, context.session);

    if (path === "/api/business/integrations/composio/execute" && method === "POST") {
      const body = await readJson(request, 16 * 1024);
      const execution = await executeTool({
        platformStore,
        env,
        businessId: membership.business_id,
        toolSlug: String(body.toolSlug || ""),
        args: body.arguments && typeof body.arguments === "object" ? body.arguments : {},
        idempotencyKey: String(body.idempotencyKey || ""),
        actorType: "owner",
        actorId: context.user.id,
      });
      return json({ ok: true, execution });
    }

    if (path === "/api/business/integrations/composio/service-token" && method === "POST") {
      return json(
        {
          ok: true,
          token: await createServiceToken({
            platformStore,
            businessId: membership.business_id,
            userId: context.user.id,
          }),
        },
        201,
      );
    }
    if (path === "/api/business/integrations/composio/service-token" && method === "DELETE") {
      return json({
        ok: true,
        ...(await revokeServiceToken({ platformStore, businessId: membership.business_id })),
      });
    }

    const match = /^\/api\/business\/integrations\/composio\/connections\/([a-z0-9_]{2,40})\/(check|disconnect)$/.exec(path);
    if (!match) return null;
    const [, toolkit, action] = match;
    const body = action === "check" ? await readJson(request, 4096).catch(() => ({})) : {};
    const connection = action === "check"
      ? await checkComposioConnection({
          platformStore,
          env,
          businessId: membership.business_id,
          toolkit,
          test: true,
          testArgs: testArgsFrom(body),
        })
      : await disconnectComposioApp({
          platformStore,
          env,
          businessId: membership.business_id,
          toolkit,
        });
    return json({ ok: true, connection });
  } catch (error) {
    if (error instanceof TenantError) throw error;
    return errorResponse(error);
  }
}

/* ------------------------------------------------------------ public routes */

export async function handlePublicComposioRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/public/composio")) return null;
  if (!env?.DB) {
    return json(
      { ok: false, error: { code: "DATABASE_NOT_CONFIGURED", message: "No database." } },
      503,
    );
  }
  const platformStore = new PlatformStore(env.DB);

  try {
    if (path === "/api/public/composio/callback") {
      if (request.method !== "GET") return methodNotAllowed("GET");
      await publicLimit(platformStore, request, "callback", 120);
      const appOrigin = String(env?.APP_ORIGIN || url.origin).replace(/\/+$/, "");
      const state = url.searchParams.get("state") || "";
      const queryStatus = url.searchParams.get("status") || "";
      const connectedAccountId = url.searchParams.get("connected_account_id") || "";
      try {
        const result = await completeComposioCallback({
          platformStore,
          env,
          state,
          queryStatus,
          connectedAccountId,
        });
        const resultQuery = result.status === "verified" || result.status === "active"
          ? "connected"
          : result.status;
        return Response.redirect(
          `${appOrigin}/apps/#status=${encodeURIComponent(resultQuery)}&app=${encodeURIComponent(result.toolkit)}`,
          302,
        );
      } catch (error) {
        const code = error?.code || "callback_failed";
        return Response.redirect(`${appOrigin}/apps/#status=failed&error=${encodeURIComponent(code)}`, 302);
      }
    }

    const serviceMatch = /^\/api\/public\/composio\/execute\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (serviceMatch) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      await publicLimit(platformStore, request, "service", 120);
      const token = request.headers.get(SERVICE_HEADER) || "";
      await resolveServiceToken({ platformStore, businessId: serviceMatch[1], token });
      const body = await readJson(request, 16 * 1024);
      const execution = await executeTool({
        platformStore,
        env,
        businessId: serviceMatch[1],
        toolSlug: String(body.toolSlug || ""),
        args: body.arguments && typeof body.arguments === "object" ? body.arguments : {},
        idempotencyKey: String(body.idempotencyKey || ""),
        actorType: "service",
      });
      return json({ ok: true, execution });
    }

    const link = await resolvePublic(request, platformStore);
    await publicLimit(platformStore, request, `link:${link.tokenId}`, 120);

    if (path === "/api/public/composio" && request.method === "GET") {
      return json({
        ok: true,
        ...(await publicComposioOverview({ platformStore, env, link })),
      });
    }

    if (path === "/api/public/composio/connections" && request.method === "GET") {
      const overview = await publicComposioOverview({ platformStore, env, link });
      return json({ ok: true, connections: overview.connections, catalog: overview.catalog });
    }

    const match = /^\/api\/public\/composio\/connections\/([a-z0-9_]{2,40})\/(connect|check|disconnect|test)$/.exec(path);
    if (match && request.method === "POST") {
      await publicLimit(platformStore, request, `action:${link.tokenId}`, 40);
      const [, toolkit, action] = match;
      const body = await readJson(request, 4096);
      if (action === "connect") {
        const result = await connectComposioApp({
          platformStore,
          env,
          requestUrl: request.url,
          businessId: link.businessId,
          userId: null,
          toolkit,
        });
        return json({ ok: true, ...result }, 201);
      }
      if (action === "test" || action === "check") {
        return json({
          ok: true,
          connection: await publicConnectionAction({
            platformStore,
            env,
            link,
            toolkit,
            action: "check",
            testArgs: testArgsFrom(body),
          }),
        });
      }
      return json({
        ok: true,
        connection: await publicConnectionAction({
          platformStore,
          env,
          link,
          toolkit,
          action: "disconnect",
        }),
      });
    }

    return null;
  } catch (error) {
    return errorResponse(error);
  }
}

export function composioStatus(env) {
  return { configured: composioConfigured(env) };
}
