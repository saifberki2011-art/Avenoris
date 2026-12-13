/*
 * Avenoris local development server.
 *
 * This is a developer harness, not a deployment target. It serves the product
 * client and runs the real Worker with an in-memory SQLite D1 adapter so the
 * product can be exercised without credentials or external services.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { hashPassword, randomToken, SESSION_TTL_SECONDS, sha256 } from "./tenant/auth.js";

const port = Number(process.env.PORT) || 8787;
const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;

const db = new LocalD1();
const migrationsDir = fileURLToPath(new URL("./db/migrations/", import.meta.url));
for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
  db.exec(readFileSync(`${migrationsDir}${file}`, "utf8"));
}

const docsPath = fileURLToPath(new URL("../docs/AVENORIS-BACKEND-API.md", import.meta.url));
const dashboardPath = fileURLToPath(new URL("./dev-dashboard.html", import.meta.url));
const publicPath = fileURLToPath(new URL("./public/index.html", import.meta.url));
const osPath = fileURLToPath(new URL("./os/index.html", import.meta.url));
const osDir = fileURLToPath(new URL("./os/", import.meta.url));
const osAssets = new Map([
  ["/os/app.css", "app.css"],
  ["/os/app.js", "app.js"],
  ["/os/city3d.js", "city3d.js"],
  ["/os/sw.js", "sw.js"],
  ["/os/manifest.webmanifest", "manifest.webmanifest"],
  ["/os/icons/icon-192.png", "icons/icon-192.png"],
  ["/os/icons/icon-512.png", "icons/icon-512.png"],
  ["/os/icons/icon-maskable-192.png", "icons/icon-maskable-192.png"],
  ["/os/icons/icon-maskable-512.png", "icons/icon-maskable-512.png"],
  ["/os/icons/apple-touch-icon.png", "icons/apple-touch-icon.png"],
  ["/os/icons/favicon-32.png", "icons/favicon-32.png"],
  ["/os/favicon.svg", "favicon.svg"],
  ["/os/logos/claude.png", "logos/claude.png"],
  ["/os/logos/google-calendar.png", "logos/google-calendar.png"],
  ["/os/logos/google-maps.png", "logos/google-maps.png"],
  ["/os/logos/gmail.png", "logos/gmail.png"],
  ["/os/logos/hubspot.png", "logos/hubspot.png"],
  ["/os/logos/whatsapp.png", "logos/whatsapp.png"],
  ["/os/logos/n8n.png", "logos/n8n.png"],
  ["/os/logos/resend.png", "logos/resend.png"],
  ["/os/fonts/geist-latin.woff2", "fonts/geist-latin.woff2"],
  ["/os/fonts/geist-mono-latin.woff2", "fonts/geist-mono-latin.woff2"],
  ["/os/fonts/OFL.txt", "fonts/OFL.txt"],
]);
const env = {
  DB: db,
  APP_ORIGIN: origin,
  // Local-only key so the integration credential UI can be exercised without
  // a real secret. It is never used by a deployment and is not a provider key.
  INTEGRATION_ENCRYPTION_KEY: "avenoris-local-development-integration-key",
  // Local-only one-time owner setup token. A deployment sets its own secret.
  SETUP_TOKEN: process.env.SETUP_TOKEN || null,
  // Local convenience only. The deployed Worker leaves this unset and accepts
  // accounts only through a single-use invitation or the owner setup.
  ALLOW_ACCOUNT_ONLY_REGISTRATION: "true",
  // Optional exact origins for a browser panel that runs on another host.
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS || null,
  // Provider credentials are deliberately absent. The AI runtime reports
  // itself as disabled and never calls an external service in local mode.
  // `LOCAL_AI=1` lets a developer point the runtime at a local mock provider
  // (loopback only) to exercise the chat without a real key or a paid call.
  ...(process.env.LOCAL_AI === "1"
    ? {
        AI_PROVIDER: process.env.AI_PROVIDER || "anthropic",
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || "local-mock-key",
        ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL,
        ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL,
        ANTHROPIC_MODELS: process.env.ANTHROPIC_MODELS,
        AI_DISABLED_AGENTS: process.env.AI_DISABLED_AGENTS || "",
      }
    : {}),
};

/* The Worker marks the session cookie Secure for production. A local http
   origin must omit that flag, or Chromium stores no session and the dev UI
   cannot be signed in. This wrapper exists only in the dev harness. */
function localCookies(response) {
  if (origin.startsWith("https")) return response;
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) return response;
  const headers = new Headers(response.headers);
  /* __Host- requires Secure, which a plain local http origin cannot store.
     Rename only in the dev harness and map it back before the Worker sees it. */
  headers.set(
    "set-cookie",
    setCookie
      .replace(/__Host-avenoris_session=/g, "avenoris_session=")
      .replace(/;\s*Secure/gi, ""),
  );
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function localWorkerFetch(request) {
  const cookie = request.headers.get("cookie") || "";
  if (!origin.startsWith("https") && cookie.includes("avenoris_session=")) {
    const headers = new Headers(request.headers);
    headers.set("cookie", cookie.replace(/(?<![-_])avenoris_session=/g, "__Host-avenoris_session="));
    request = new Request(request, { headers });
  }
  return localCookies(await worker.fetch(request, env));
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);

    // Local-only tenant bootstrap for the inspection dashboard. This route is
    // defined by the dev harness only and is never part of the Worker bundle.
    if (request.method === "POST" && url.pathname === "/__dev/workspace") {
      const originHeader = request.headers.get("origin");
      if (originHeader && originHeader !== origin) {
        return Response.json({ ok: false, error: { message: "Origin rejected." } }, { status: 403 });
      }
      const body = await request.json().catch(() => null);
      const email = String(body?.email || "").trim().toLowerCase();
      const name = String(body?.name || "").trim();
      const password = String(body?.password || "");
      const businessName = String(body?.businessName || "").trim();
      const industry = String(body?.industry || "Other");
      if (!email || !name || password.length < 12 || !businessName) {
        return Response.json(
          { ok: false, error: { message: "A name, email, 12+ character password and business name are required." } },
          { status: 400 },
        );
      }
      const store = new TenantStore(db);
      if (await store.findUserByEmail(email)) {
        return Response.json(
          { ok: false, error: { message: "This local email already exists." } },
          { status: 409 },
        );
      }
      const userId = crypto.randomUUID();
      const businessId = crypto.randomUUID();
      const token = randomToken(32);
      const csrf = randomToken(32);
      const tokenHash = await sha256(token);
      const now = new Date().toISOString();
      const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${businessId.slice(0, 8)}`;
      await store.createAccount({
        userId,
        email,
        displayName: name,
        passwordHash: await hashPassword(password),
        businessId,
        businessName,
        businessSlug: slug,
        industry,
        membershipId: crypto.randomUUID(),
        now,
        tokenHash,
        csrfToken: csrf,
        expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
        agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      });
      const me = await localWorkerFetch(
        new Request(`${origin}/api/auth/me`, {
          headers: { cookie: `__Host-avenoris_session=${token}` },
        }),
      );
      const payload = await me.text();
      return new Response(payload, {
        status: 201,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "set-cookie": `__Host-avenoris_session=${token}; Max-Age=${SESSION_TTL_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        },
      });
    }

    if (request.method === "POST" && url.pathname === "/__dev/promote") {
      const body = await request.json().catch(() => null);
      const email = String(body?.email || "").trim().toLowerCase();
      const store = new TenantStore(db);
      const user = await store.findUserByEmail(email);
      if (!user) {
        return Response.json(
          { ok: false, error: { message: "No local account with that email." } },
          { status: 404 },
        );
      }
      db.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE id = ?")
        .bind(user.id)
        .run();
      return Response.json({ ok: true });
    }

    if (request.method === "GET" && url.pathname === "/docs/AVENORIS-BACKEND-API.md") {
      return new Response(Bun.file(docsPath), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (request.method === "GET" && (url.pathname === "/dashboard" || url.pathname === "/dashboard/")) {
      return new Response(Bun.file(dashboardPath), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (request.method === "GET" && (url.pathname === "/os" || url.pathname === "/os/")) {
      return new Response(Bun.file(osPath), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (request.method === "GET" && osAssets.has(url.pathname)) {
      const file = osAssets.get(url.pathname);
      const type = file.endsWith(".css")
        ? "text/css; charset=utf-8"
        : file.endsWith(".html")
          ? "text/html; charset=utf-8"
        : file.endsWith(".woff2")
          ? "font/woff2"
          : file.endsWith(".svg")
            ? "image/svg+xml"
            : file.endsWith(".png")
              ? "image/png"
              : file.endsWith(".webmanifest")
                ? "application/manifest+json"
                : file.endsWith(".js")
                  ? "text/javascript; charset=utf-8"
                  : "text/plain; charset=utf-8";
      return new Response(Bun.file(`${osDir}${file}`), {
        headers: { "content-type": type, "cache-control": "no-store" },
      });
    }

    if (
      url.pathname === "/app" ||
      url.pathname === "/app/" ||
      url.pathname === "/agency" ||
      url.pathname === "/agency/" ||
      url.pathname === "/login" ||
      url.pathname === "/login/"
    ) {
      return localWorkerFetch(request);
    }

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return new Response(Bun.file(publicPath), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return localWorkerFetch(request);
    }

    return Response.json(
      {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "Avenoris is backend-only. Use /api/health or the API documentation.",
        },
      },
      { status: 404 },
    );
  },
});

console.log(`Avenoris backend listening on ${server.url}`);
console.log(`Website: ${origin}/`);
console.log(`OS: ${origin}/os`);
console.log(`Agency gate: ${origin}/agency`);
console.log(`Dashboard: ${origin}/dashboard`);
console.log(`Health: ${origin}/api/health`);
console.log(`API contract: ${origin}/docs/AVENORIS-BACKEND-API.md`);
console.log("D1: in-memory migrations applied. AI provider: intentionally not configured.");
