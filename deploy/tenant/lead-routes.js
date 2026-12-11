/* HTTP surface for potential customers, public research, notes and draft-only
   outreach. Called only after requireSession has verified the signed-in user.
   The active business comes from the session, never from a request field. */

import { json, readJson, requireCsrf, TenantError } from "./auth.js";
import { PlatformStore } from "./platform-store.js";
import {
  createLeadDraft,
  getLead,
  LeadError,
  listLeads,
  researchLeads,
  updateLead,
} from "./leads.js";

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

function errorJson(error) {
  const status = Number(error?.status) || 500;
  return json(
    {
      ok: false,
      error: {
        code: error?.code || "LEAD_ERROR",
        message: String(error?.message || "The potential-customer request failed."),
        ...(error?.detail ? { detail: error.detail } : {}),
      },
    },
    status,
  );
}

export async function handleLeadRequest(request, env, { store, context, options = {} }) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isLead =
    path === "/api/business/leads" ||
    path.startsWith("/api/business/leads/");
  if (!isLead) return null;

  try {
    const membership = await membershipFor(store, context);
    requireOwner(membership);
    const platformStore = new PlatformStore(store.db);
    const businessId = membership.business_id;

    if (path === "/api/business/leads" && request.method === "GET") {
      return json({
        ok: true,
        ...(await listLeads({
          platformStore,
          businessId,
          status: url.searchParams.get("status") || "",
          q: url.searchParams.get("q") || "",
        })),
      });
    }

    if (path === "/api/business/leads/research" && request.method === "POST") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 16 * 1024);
      const result = await researchLeads({
        store,
        platformStore,
        env,
        businessId,
        userId: context.user.id,
        membership,
        user: context.user,
        input: body,
        now: nowIso(),
        fetchImpl: options.leadResearchFetchImpl || globalThis.fetch,
        requestDelayMs: Number.isFinite(options.leadResearchDelayMs)
          ? options.leadResearchDelayMs
          : 1_100,
      });
      return json(result, result.created ? 201 : 200);
    }

    const draftMatch = /^\/api\/business\/leads\/([A-Za-z0-9-]{1,64})\/drafts$/.exec(path);
    if (draftMatch && request.method === "POST") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 8 * 1024);
      const result = await createLeadDraft({
        store,
        platformStore,
        businessId,
        leadId: draftMatch[1],
        userId: context.user.id,
        user: context.user,
        membership,
        tone: body.tone,
        now: nowIso(),
      });
      return json({ ok: true, ...result }, 201);
    }

    const itemMatch = /^\/api\/business\/leads\/([A-Za-z0-9-]{1,64})$/.exec(path);
    if (itemMatch && request.method === "GET") {
      return json({ ok: true, ...(await getLead({ platformStore, businessId, leadId: itemMatch[1] })) });
    }
    if (itemMatch && request.method === "PATCH") {
      requireCsrf(request, context.session);
      const body = await readJson(request, 12 * 1024);
      const result = await updateLead({
        platformStore,
        businessId,
        leadId: itemMatch[1],
        userId: context.user.id,
        input: body,
        now: nowIso(),
      });
      return json({ ok: true, ...result });
    }

    if (path === "/api/business/leads/research") {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST to start research." } },
        405,
        { allow: "POST" },
      );
    }
    if (itemMatch) {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or PATCH." } },
        405,
        { allow: "GET, PATCH" },
      );
    }
    if (draftMatch) {
      return json(
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
        405,
        { allow: "POST" },
      );
    }
    return json(
      { ok: false, error: { code: "NOT_FOUND", message: "Unknown potential-customer route." } },
      404,
    );
  } catch (error) {
    if (error instanceof LeadError || error?.status) return errorJson(error);
    return errorJson(
      new LeadError(
        "LEAD_REQUEST_FAILED",
        "The potential-customer request could not be completed.",
        500,
      ),
    );
  }
}
