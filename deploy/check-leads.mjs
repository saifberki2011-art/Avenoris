/*
 * Potential-customer checks.
 *
 * The Worker, migrations, tenant session, lead routes, assistant intent,
 * notification inbox and draft path run in-process. Nominatim and business
 * homepages are replaced by a local fixture; no request leaves the machine.
 * A separate real-source probe is run manually, not by this suite.
 */
import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { identityDomain, parseResearchInput } from "./tenant/leads.js";
import { hashPassword, randomToken, SESSION_TTL_SECONDS, sha256 } from "./tenant/auth.js";

const migrations = [
  "0001_multitenant.sql",
  "0002_onboarding.sql",
  "0003_business_memory.sql",
  "0004_workflow_runs.sql",
  "0005_legacy_knowledge_permissions.sql",
  "0006_orchestrator.sql",
  "0007_platform.sql",
  "0008_agent_policy.sql",
  "0009_execution.sql",
  "0010_agent_center.sql",
  "0011_agent_daily_usage.sql",
  "0021_ai_budget.sql", "0022_ai_minute_budget.sql",
  "0012_owner_secrets.sql",
  "0013_assistant_control_mode.sql",
  "0014_assistant_attachments.sql",
  "0015_automations_push.sql",
  "0016_scheduler_source.sql",
  "0017_n8n_sync_metrics.sql",
  "0018_prospects_notifications.sql",
];
const d1 = new LocalD1();
for (const file of migrations) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const appOrigin = "https://leads.test";
const password = "Lead-Workspace-Passphrase-2026!";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: "9c".repeat(32),
  AI_DISABLED_AGENTS: "",
};

let passed = 0;
function assert(condition, label, detail = "") {
  if (!condition) throw new Error(`FAIL: ${label}${detail ? `\n${detail}` : ""}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const osmNodes = [
  {
    name: "Salon Alpha",
    osm_type: "node",
    osm_id: 101,
    category: "shop",
    type: "hairdresser",
    display_name: "Salon Alpha, Alpha Street 1, Amsterdam, Nederland",
    address: { road: "Alpha Street", house_number: "1", postcode: "1000 AA", city: "Amsterdam", country: "Nederland" },
    extratags: {
      website: "https://alpha-salon.example",
      phone: "+31 20 111 1111",
      email: "hello@alpha-salon.example",
      opening_hours: "Mo-Sa 09:00-18:00",
    },
  },
  {
    name: "Beta Barbers",
    osm_type: "way",
    osm_id: 202,
    category: "shop",
    type: "hairdresser",
    display_name: "Beta Barbers, Beta Lane 2, Amsterdam, Nederland",
    address: { road: "Beta Lane", house_number: "2", postcode: "1000 BB", city: "Amsterdam", country: "Nederland" },
    extratags: { website: "https://beta-barbers.example" },
  },
  {
    name: "Gamma Kapsalon",
    osm_type: "node",
    osm_id: 303,
    category: "shop",
    type: "hairdresser",
    display_name: "Gamma Kapsalon, Gamma Square 3, Amsterdam, Nederland",
    address: { road: "Gamma Square", house_number: "3", postcode: "1000 CC", city: "Amsterdam", country: "Nederland" },
    extratags: { phone: "+31 20 333 3333" },
  },
  {
    name: "Alpha Salon duplicate",
    osm_type: "node",
    osm_id: 404,
    category: "shop",
    type: "hairdresser",
    display_name: "Alpha Salon duplicate, Alpha Street 1, Amsterdam, Nederland",
    address: { road: "Alpha Street", house_number: "1", postcode: "1000 AA", city: "Amsterdam", country: "Nederland" },
    extratags: { website: "https://www.alpha-salon.example/contact", email: "hello@alpha-salon.example" },
  },
  {
    name: "Weak Listing Without Contact",
    osm_type: "node",
    osm_id: 505,
    category: "shop",
    type: "hairdresser",
    display_name: "Weak Listing Without Contact, Amsterdam, Nederland",
    address: {},
    extratags: {},
  },
];

const sourceCalls = [];
globalThis.fetch = async (input) => {
  const raw = String(input);
  const url = new URL(raw);
  sourceCalls.push(raw);
  if (url.hostname === "nominatim.openstreetmap.org") {
    if (url.searchParams.get("q") === "Amsterdam") {
      return new Response(
        JSON.stringify([
          {
            display_name: "Amsterdam, Noord-Holland, Nederland",
            boundingbox: ["52.27", "52.43", "4.72", "5.08"],
            address: { city: "Amsterdam" },
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify(osmNodes), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.hostname === "alpha-salon.example" || url.hostname === "www.alpha-salon.example") {
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow:\n", { status: 200, headers: { "content-type": "text/plain" } });
    }
    return new Response(
      `<!doctype html><html><head><title>Salon Alpha</title></head><body>
       <h1>Salon Alpha</h1><a href="/book">Book an appointment</a>
       <a href="mailto:hello@alpha-salon.example">Email</a>
       <a href="tel:+31201111111">Call</a><form><input></form></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  if (url.hostname === "beta-barbers.example") {
    if (url.pathname === "/robots.txt") return new Response("not found", { status: 404 });
    return new Response(
      `<!doctype html><html><head><title>Beta Barbers</title></head><body><h1>Beta Barbers</h1><form>Contact</form></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  if (url.hostname === "single-site.example") {
    if (url.pathname === "/robots.txt") return new Response("not found", { status: 404 });
    return new Response(
      `<!doctype html><html><head><title>Single Site Studio</title></head><body><h1>Single Site Studio</h1><a href="mailto:hello@single-site.example">Email</a><form>Contact</form></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  throw new Error(`Unexpected outbound URL in lead check: ${raw}`);
};

let sequence = 0;
async function request(path, { method = "GET", body, cookie, csrf, origin = appOrigin, headers = {} } = {}) {
  const requestHeaders = {
    origin,
    "cf-connecting-ip": `lead-test-${++sequence}`,
    ...headers,
  };
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  if (cookie) requestHeaders.cookie = cookie;
  if (csrf) requestHeaders["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload };
}

async function seedTenant({ email, name, businessName }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  await store.createAccount({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    businessId,
    businessName,
    businessSlug: `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}-${businessId.slice(0, 8)}`,
    industry: "Other",
    membershipId: crypto.randomUUID(),
    now: new Date().toISOString(),
    tokenHash: await sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  return {
    user: { id: userId, email },
    business: { id: businessId, name: businessName },
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

const owner = await seedTenant({ email: "owner@leads.test", name: "Lead Owner", businessName: "Lead Owner Studio" });
const other = await seedTenant({ email: "other@leads.test", name: "Other Owner", businessName: "Other Owner Studio" });

const unauthenticated = await request("/api/business/leads");
assert(unauthenticated.response.status === 401, "lead list requires a signed-in session");

const missingCsrf = await request("/api/business/leads/research", {
  method: "POST",
  cookie: owner.cookie,
  body: { industry: "barbershops", location: "Amsterdam", count: 2 },
});
assert(missingCsrf.response.status === 403, "research requires the CSRF token");

const assistant = await request("/api/business/assistant", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { instruction: "Find 2 barbershops in Amsterdam." },
});
assert(assistant.response.status === 200, "the assistant answers a lead instruction", JSON.stringify(assistant.payload));
assert(assistant.payload.mode === "agent", "the assistant reports real Research agent work");
assert(Number(assistant.payload.leads?.length) === 2, "the assistant stores two qualified leads");
assert(String(assistant.payload.answer || "").includes("No customer was contacted"), "the assistant states that nobody was contacted");
assert(!String(assistant.payload.answer || "").toLowerCase().includes("claude"), "the deterministic lead path does not call Claude");
assert(sourceCalls.every((url) => /nominatim|alpha-salon|beta-barbers/.test(url)), "no provider or unknown host was called");

const ls = await request("/api/business/leads", { cookie: owner.cookie });
assert(ls.response.status === 200, "the owner can list leads");
assert(Number(ls.payload.counts?.total) === 2, "both qualified leads are stored");
assert(ls.payload.leads.every((lead) => lead.status === "qualified"), "only qualified leads are stored");
assert(ls.payload.leads.every((lead) => lead.problemIsAssumption === true), "the possible problem is marked as an assumption");
assert(ls.payload.leads.some((lead) => lead.contact.phone && lead.contact.verified), "a verified public phone is stored");
assert(ls.payload.leads.some((lead) => lead.contact.email), "a public email is stored when the listing has one");
assert(ls.payload.leads.every((lead) => lead.sources.some((source) => source.license.includes("ODbL"))), "every lead carries the ODbL source");
assert(!ls.payload.leads.some((lead) => lead.name === "Beta Barbers"), "a verified website without any contact channel is not qualified");
assert(identityDomain("https://www.facebook.com/salon-one") === "", "a social profile is not an owned business domain");
assert(identityDomain("https://alpha-salon.example/contact") === "alpha-salon.example", "an owned domain remains the duplicate identity");
assert(parseResearchInput({ industry: "construction", location: "Amsterdam", count: 10 }).count === 10, "a request for ten leads is not silently reduced");
let tooMany = false;
try { parseResearchInput({ industry: "construction", location: "Amsterdam", count: 11 }); } catch { tooMany = true; }
assert(tooMany, "a request above the real limit fails with a clear limit instead of guessing");
assert(ls.payload.leads.every((lead) => lead.whySelected.includes("OpenStreetMap")), "the selection reason names the public source");
assert(ls.payload.leads.some((lead) => lead.observed.websiteVerified === true), "a real homepage check is recorded");
assert(ls.payload.leads.every((lead) => lead.sources.some((source) => source.url.startsWith("https://www.openstreetmap.org/"))), "each lead links to its OSM object");

const firstId = ls.payload.leads[0].id;
const detail = await request(`/api/business/leads/${encodeURIComponent(firstId)}`, { cookie: owner.cookie });
assert(detail.response.status === 200, "a lead report can be opened");
assert(Array.isArray(detail.payload.events) && detail.payload.events.length >= 1, "the report has a stored research event");
assert(Array.isArray(detail.payload.drafts), "the report exposes its draft history");

const rejectedStatus = await request(`/api/business/leads/${encodeURIComponent(firstId)}`, {
  method: "PATCH",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { status: "not-a-status" },
});
assert(rejectedStatus.response.status === 400, "an invalid lead status is rejected");

const updated = await request(`/api/business/leads/${encodeURIComponent(firstId)}`, {
  method: "PATCH",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { status: "interesting", notes: "Call after 10:00. Ask about appointment reminders." },
});
assert(updated.response.status === 200, "the owner can update a lead");
assert(updated.payload.lead.status === "interesting", "the stored lead status changes");
assert(updated.payload.lead.notes.includes("appointment reminders"), "the operator note is stored");

const draft = await request(`/api/business/leads/${encodeURIComponent(firstId)}/drafts`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { tone: "professional" },
});
assert(draft.response.status === 201, "an email draft can be prepared");
assert(draft.payload.draft.status === "draft", "the draft is stored as a draft");
assert(String(draft.payload.draft.body).includes("Avenoris"), "the draft names the sender business");
assert(String(draft.payload.warning).toLowerCase().includes("nothing was sent"), "the API states that nothing was sent");
assert(!/send|verstuur/i.test(String(draft.payload.draft?.status || "")), "no draft status means sent");

const noSend = await request(`/api/business/leads/${encodeURIComponent(firstId)}/send`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {},
});
assert(noSend.response.status === 404, "there is no lead send endpoint");

const assistantDraft = await request("/api/business/assistant", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { instruction: "Prepare an email for Salon Alpha, but do not send it." },
});
assert(assistantDraft.response.status === 200, "the assistant can prepare an email by name", JSON.stringify(assistantDraft.payload));
assert(assistantDraft.payload.draft?.status === "draft", "the assistant stores the email as a draft", JSON.stringify(assistantDraft.payload));
assert(String(assistantDraft.payload.answer || "").includes("nothing was sent"), "the assistant says the email was not sent", JSON.stringify(assistantDraft.payload));
assert(sourceCalls.every((url) => /nominatim|alpha-salon|beta-barbers/.test(url)), "the assistant draft path makes no provider call");

const notifications = await request("/api/business/notifications", { cookie: owner.cookie });
assert(notifications.response.status === 200, "the notification inbox is available");
const leadEvents = (notifications.payload.events || []).filter((event) => event.category === "lead_found");
assert(leadEvents.length === 2, "one fallback notification event exists for each qualified lead");
assert(leadEvents.every((event) => event.status === "no_subscription"), "missing device delivery is reported honestly");
assert(leadEvents.every((event) => event.url.includes("/os/#leads/")), "a notification links to the lead report");
const unreadBefore = Number(notifications.payload.unread);
assert(unreadBefore === 2, "unread notifications are counted");

const readOne = await request(`/api/business/notifications/${encodeURIComponent(leadEvents[0].id)}/read`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {},
});
assert(readOne.response.status === 200 && readOne.payload.unread === 1, "one notification can be marked read");
const readAll = await request("/api/business/notifications/read-all", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {},
});
assert(readAll.response.status === 200 && readAll.payload.unread === 0, "all notifications can be marked read");

const second = await request("/api/business/leads/research", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { industry: "barbershops", location: "Amsterdam", count: 2 },
});
assert(second.response.status === 200, "a repeated research request completes");
assert(Number(second.payload.created) === 0, "a repeated research request creates no duplicate");
assert(Number(second.payload.duplicates) === 2, "the duplicate key catches the two existing businesses");

const single = await seedTenant({ email: "single@leads.test", name: "Single Owner", businessName: "Single Owner Studio" });
const singleResearch = await request("/api/business/assistant", {
  method: "POST",
  cookie: single.cookie,
  csrf: single.csrf,
  body: { instruction: "Research this business: https://single-site.example." },
});
assert(singleResearch.response.status === 200, "the assistant researches a supplied public website", JSON.stringify(singleResearch.payload));
assert(singleResearch.payload.mode === "agent", "supplied website research stores a real Research task result", JSON.stringify(singleResearch.payload));
assert(singleResearch.payload.leads?.length === 1, "one supplied website lead is stored", JSON.stringify(singleResearch.payload));
assert(singleResearch.payload.leads?.[0]?.contact?.email === "hello@single-site.example", "the supplied site's public email is stored exactly");
assert(singleResearch.payload.leads?.[0]?.sources?.[0]?.name === "Supplied public business website", "the supplied site is the source, not a fake directory listing");
const singleNotifications = await request("/api/business/notifications", { cookie: single.cookie });
assert(singleNotifications.payload.events?.filter((event) => event.category === "lead_found").length === 1, "a qualified supplied website creates one notification event");

const otherList = await request("/api/business/leads", { cookie: other.cookie });
assert(otherList.response.status === 200, "another tenant can load its own empty lead list");
assert(Number(otherList.payload.counts?.total) === 0, "another tenant sees no owner leads");
const otherDetail = await request(`/api/business/leads/${encodeURIComponent(firstId)}`, { cookie: other.cookie });
assert(otherDetail.response.status === 404, "another tenant cannot open the owner's lead report");

const tasks = await d1
  .prepare(
    `SELECT a.agent_key, t.status FROM tasks t
       JOIN agents a ON a.id = t.agent_id
      WHERE t.business_id = ? ORDER BY t.created_at ASC`,
  )
  .bind(owner.business.id)
  .all();
assert(tasks.results.filter((task) => task.agent_key === "research").length >= 2, "each research run stores a real Research task");
assert(tasks.results.filter((task) => task.agent_key === "sales").length >= 1, "draft preparation stores a real Sales task");
assert(tasks.results.every((task) => task.status === "completed"), "the research and Sales tasks are completed only after the work");

console.log(`\nPotential-customer checks passed: ${passed} assertions. Public source and websites were mocked; no AI or external request was made.`);
