import { readFileSync } from "node:fs";
import worker from "./worker.js";
import routing from "./index.js";
import { LocalD1 } from "./tenant/local-d1.mjs";

/* The production database already exists. Load only the original migration so
   this run proves the new tables are created lazily and additively. */
const d1 = new LocalD1();
d1.exec(readFileSync(new URL("./db/migrations/0001_multitenant.sql", import.meta.url), "utf8"));

const appOrigin = "https://avenoris.test";
const bootstrapCode = "test-agency-bootstrap-code-0123456789";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
  AVENORIS_AGENCY_BOOTSTRAP_TOKEN: bootstrapCode,
};

const fakeAssets = {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const known = new Set([
      "/index.html",
      "/site.css",
      "/site.js",
      "/app/index.html",
      "/app/app.css",
      "/app/app.js",
      "/agency/index.html",
      "/agency/agency.css",
      "/agency/agency.js",
      "/shared/avenoris.css",
      "/shared/avenoris.js",
      "/favicon.svg",
    ]);
    if (!known.has(path)) return new Response("not found", { status: 404 });
    return new Response(`asset:${path}`, {
      status: 200,
      headers: {
        "content-type": path.endsWith(".css")
          ? "text/css"
          : path.endsWith(".js")
            ? "text/javascript"
            : "text/html",
      },
    });
  },
};

let sequence = 0;
let passed = 0;
const failures = [];

function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

async function request(path, { method = "GET", body, cookie, csrf, origin = appOrigin
} = {}) {
  const headers = { origin, "cf-connecting-ip": `arch-test-${++sequence}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload, setCookie: response.headers.get("set-cookie") };
}

const cookieFor = (setCookie) => setCookie?.split(";")[0] ?? "";
const password = "Avenoris-Strong-Passphrase-2026!";

/* --------------------------- anonymous visitor --------------------------- */

const health = await request("/api/health");
assert(health.response.status === 200 && health.payload.ok === true, "health stays public");

const anonymousOwner = await request("/api/owner/overview");
assert(anonymousOwner.response.status === 401, "anonymous visitor cannot read the Agency Center API");
const anonymousBusiness = await request("/api/business/overview");
assert(anonymousBusiness.response.status === 401, "anonymous visitor cannot read a customer workspace API");

const foreignForm = await request("/api/public/agency-requests", {
  method: "POST",
  origin: "https://evil.example",
  body: { company: "Evil BV", name: "Eve", email: "eve@evil.test", message: "Give me everything please." },
});
assert(foreignForm.response.status === 403, "public form rejects a foreign origin");

const honeypot = await request("/api/public/agency-requests", {
  method: "POST",
  body: { company: "Bot BV", name: "Bot", email: "bot@spam.test", message: "This should be silently dropped.", website: "https://spam.example" },
});
assert(honeypot.response.status === 201, "honeypot submissions look accepted to a bot");

const intake = await request("/api/public/agency-requests", {
  method: "POST",
  body: {
    company: "Studio Noord",
    name: "Sanne de Vries",
    email: "Sanne@StudioNoord.nl",
    phone: "+31 6 1234 5678",
    industry: "Professional Services",
    teamSize: "6–15",
    services: "AI-agenten inzetten",
    message: "Wij willen wekelijks marktonderzoek en offertes laten voorbereiden.",
  },
});
assert(intake.response.status === 201, "anonymous visitor can submit an agency request");
assert(intake.payload.request?.status === "new", "a new request starts as new");
const requestId = intake.payload.request.id;
const storedRequests = await d1.prepare("SELECT COUNT(*) AS count FROM agency_requests").first();
assert(storedRequests.count === 1, "the honeypot row was not stored");

const accessProbe = await request("/api/public/platform-access");
assert(
  accessProbe.payload.bootstrapRequired === true && accessProbe.payload.bootstrapConfigured === true,
  "bootstrap status is available before an owner exists",
);

/* ---------------------------- two customers ----------------------------- */

const a = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@studio-noord.test",
    password,
    name: "Sanne de Vries",
    businessName: "Studio Noord",
    industry: "Professional Services",
  },
});
assert(a.response.status === 201, "customer A registers with its own business");
const cookieA = cookieFor(a.setCookie);
const csrfA = a.payload.csrfToken;
const businessA = a.payload.activeBusiness;

const b = await request("/api/auth/register", {
  method: "POST",
  body: {
    email: "owner@bouw-zuid.test",
    password,
    name: "Bram Jansen",
    businessName: "Bouw Zuid",
    industry: "Construction",
  },
});
assert(b.response.status === 201, "customer B registers with its own business");
const cookieB = cookieFor(b.setCookie);
const csrfB = b.payload.csrfToken;
const businessB = b.payload.activeBusiness;
assert(businessA.id !== businessB.id, "the two customers have separate businesses");

for (const [label, path] of [
  ["overview", "/api/owner/overview"],
  ["agency requests", "/api/owner/agency-requests"],
  ["accounts", "/api/owner/accounts"],
  ["agents", "/api/owner/agents"],
  ["tasks", "/api/owner/tasks"],
  ["workflows", "/api/owner/workflows"],
  ["usage", "/api/owner/ai-usage"],
  ["activity", "/api/owner/activity"],
  ["engine", "/api/owner/ai-engine"],
]) {
  const denied = await request(path, { cookie: cookieB });
  assert(denied.response.status === 403, `a normal customer cannot read the ${label} API`);
}

const crossTenant = await request(`/api/business/overview?businessId=${businessB.id}`, { cookie: cookieA });
assert(crossTenant.payload.business.id === businessA.id, "a customer cannot select another tenant");

/* --------------------------- platform bootstrap ------------------------- */

const wrongClaim = await request("/api/auth/claim-platform-access", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { code: "not-the-code-not-the-code" },
});
assert(wrongClaim.response.status === 403, "a wrong bootstrap code is rejected");

const claim = await request("/api/auth/claim-platform-access", {
  method: "POST",
  cookie: cookieA,
  csrf: csrfA,
  body: { code: bootstrapCode },
});
assert(claim.response.status === 200, "the bootstrap code promotes its holder");
assert(claim.payload.user.platformRole === "platform_owner", "the promoted session reports platform_owner");

const closedProbe = await request("/api/public/platform-access");
assert(closedProbe.payload.bootstrapRequired === false, "bootstrap closes once an owner exists");

const secondClaim = await request("/api/auth/claim-platform-access", {
  method: "POST",
  cookie: cookieB,
  csrf: csrfB,
  body: { code: bootstrapCode },
});
assert(secondClaim.response.status === 409, "the bootstrap code cannot be claimed twice");

/* ----------------------------- agency center ---------------------------- */

const overview = await request("/api/owner/overview", { cookie: cookieA });
assert(overview.response.status === 200, "the platform owner can read the agency overview");
assert(overview.payload.totals.businesses === 2, "the agency overview sees both businesses");
assert(overview.payload.totals.users === 2, "the agency overview sees both accounts");

const requests = await request("/api/owner/agency-requests", { cookie: cookieA });
assert(requests.response.status === 200, "the owner can read the agency inbox");
assert(requests.payload.requests.length === 1, "the public request reached the agency inbox");
assert(requests.payload.requests[0].email === "sanne@studionoord.nl", "the intake email is normalised");

const decisionWithoutCsrf = await request(`/api/owner/agency-requests/${requestId}`, {
  method: "PATCH",
  cookie: cookieA,
  body: { status: "contacted" },
});
assert(decisionWithoutCsrf.response.status === 403, "request follow-up requires CSRF");

const followUp = await request(`/api/owner/agency-requests/${requestId}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { status: "contacted" },
});
assert(followUp.response.status === 200, "the owner can move a request to contacted");
const requestRow = await d1.prepare("SELECT status, reviewed_by FROM agency_requests WHERE id = ?").bind(requestId).first();
assert(requestRow.status === "contacted" && requestRow.reviewed_by === a.payload.user.id, "the follow-up is stored with its reviewer");

const accounts = await request("/api/owner/accounts", { cookie: cookieA });
assert(accounts.response.status === 200 && accounts.payload.accounts.length === 2, "the owner can list all accounts");
assert(!JSON.stringify(accounts.payload).includes("pbkdf2$"), "the account list never exposes password hashes");

const agents = await request("/api/owner/agents", { cookie: cookieA });
assert(agents.payload.agents.length === 14, "the owner sees agents across both tenants");

const promote = await request(`/api/owner/accounts/${b.payload.user.id}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { platformRole: "platform_owner" },
});
assert(promote.response.status === 200, "an owner can grant platform access to a partner");

const partnerOverview = await request("/api/owner/overview", { cookie: cookieB });
assert(partnerOverview.response.status === 200, "the promoted partner can open the agency center");

const selfChange = await request(`/api/owner/accounts/${a.payload.user.id}`, {
  method: "PATCH",
  cookie: cookieA,
  csrf: csrfA,
  body: { platformRole: "user" },
});
assert(selfChange.response.status === 403, "an owner cannot change their own platform role");

const disableA = await request(`/api/owner/accounts/${a.payload.user.id}`, {
  method: "PATCH",
  cookie: cookieB,
  csrf: csrfB,
  body: { status: "disabled" },
});
assert(disableA.response.status === 200, "one owner can disable another account");
const disabledSession = await request("/api/auth/me", { cookie: cookieA });
assert(disabledSession.response.status === 401, "a disabled account loses its session");

const stillOwner = await d1.prepare("SELECT COUNT(*) AS count FROM users WHERE platform_role = 'platform_owner' AND status = 'active'").first();
assert(stillOwner.count === 1, "one active platform owner remains after the change");

/* --------------------------- public routing ----------------------------- */

async function page(path, method = "GET") {
  return routing.fetch(
    new Request(`${appOrigin}${path}`, { method, headers: { origin: appOrigin } }),
    { ...env, ASSETS: fakeAssets },
  );
}

const home = await page("/");
assert(home.status === 200 && (await home.text()) === "asset:/index.html", "the public site is served at /");
assert(home.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), "HTML carries a CSP");
assert(home.headers.get("x-frame-options") === "DENY", "HTML cannot be framed");

const workspace = await page("/app/");
assert(workspace.status === 200 && (await workspace.text()) === "asset:/app/index.html", "the customer workspace is served at /app/");
const workspaceAsset = await page("/app/app.js");
assert(workspaceAsset.status === 200 && (await workspaceAsset.text()) === "asset:/app/app.js", "workspace assets load from /app/");
const sharedAsset = await page("/shared/avenoris.js");
assert(sharedAsset.status === 200 && (await sharedAsset.text()) === "asset:/shared/avenoris.js", "the shared client engine is served from /shared/");
const agency = await page("/agency/");
assert(agency.status === 200 && (await agency.text()) === "asset:/agency/index.html", "the Agency Center is served at /agency/");
assert(agency.headers.get("cache-control") === "no-store", "the private shell is not cached");

const oldOs = await page("/os/");
assert(oldOs.status === 302 && oldOs.headers.get("location")?.endsWith("/app/"), "the old /os/ path redirects to the customer workspace");

const apiThroughRouter = await page("/api/health");
assert(apiThroughRouter.status === 200, "API routes still reach the Worker through the router");

const missing = await page("/missing.css");
assert(missing.status === 404, "unknown files do not fall back to the public page");

/* ---------------------------- client surfaces --------------------------- */

const source = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const clientSurfaces = [
  { name: "public site", html: "./site/index.html", script: "./site/site.js", css: "./site/site.css" },
  { name: "customer workspace", html: "./app/index.html", script: "./app/app.js", css: "./app/app.css" },
  { name: "Agency Center", html: "./agency/index.html", script: "./agency/agency.js", css: "./agency/agency.css" },
];
for (const surface of clientSurfaces) {
  const html = source(surface.html);
  assert(html.includes("/shared/avenoris.css") && html.includes("/shared/avenoris.js"), `${surface.name} loads the shared type and motion layer`);
  assert(!/fonts\.(googleapis|gstatic)\.com/.test(html), `${surface.name} has no external font request`);
  new Function(source(surface.script));
  assert(true, `${surface.name} client script parses`);
  assert(/prefers-reduced-motion/.test(source(surface.css)), `${surface.name} honours reduced motion`);
}
const sharedCss = source("./shared/avenoris.css");
assert(sharedCss.includes("@font-face") && sharedCss.includes('/shared/fonts/geist-latin.woff2'), "fonts are self-hosted from /shared/fonts");
const workspaceClient = source("./app/app.js");
assert(workspaceClient.includes("Avenoris.network(") && !workspaceClient.includes("Math.random("), "the Agent Center network renders stored agents, not random status");
new Function(source("./shared/avenoris.js"));
assert(true, "shared engine parses");

console.log(`\n${passed} architecture checks passed. D1 was local SQLite; no network call was made.`);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
