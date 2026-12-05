/*
 * Avenoris local development server.
 *
 * This is a developer harness, not a deployment target. It serves the product
 * client and runs the real Worker with an in-memory SQLite D1 adapter so the
 * product can be exercised without credentials or external services.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";

const port = Number(process.env.PORT) || 8787;
const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;

const db = new LocalD1();
const migration = fileURLToPath(new URL("./db/migrations/0001_multitenant.sql", import.meta.url));
db.exec(readFileSync(migration, "utf8"));

const docsPath = fileURLToPath(new URL("../docs/AVENORIS-BACKEND-API.md", import.meta.url));
const dashboardPath = fileURLToPath(new URL("./dev-dashboard.html", import.meta.url));
const osPath = fileURLToPath(new URL("./os/index.html", import.meta.url));
const osDir = fileURLToPath(new URL("./os/", import.meta.url));
const osAssets = new Map([
  ["/os/app.css", "app.css"],
  ["/os/app.js", "app.js"],
  ["/os/favicon.svg", "favicon.svg"],
  ["/os/fonts/geist-latin.woff2", "fonts/geist-latin.woff2"],
  ["/os/fonts/geist-mono-latin.woff2", "fonts/geist-mono-latin.woff2"],
  ["/os/fonts/OFL.txt", "fonts/OFL.txt"],
]);
const env = {
  DB: db,
  APP_ORIGIN: origin,
  // Provider credentials are deliberately absent. The AI runtime reports
  // itself as disabled and never calls an external service in local mode.
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url);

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
        : file.endsWith(".woff2")
          ? "font/woff2"
          : file.endsWith(".svg")
            ? "image/svg+xml"
          : file.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : "text/plain; charset=utf-8";
      return new Response(Bun.file(`${osDir}${file}`), {
        headers: { "content-type": type, "cache-control": "no-store" },
      });
    }

    if (request.method === "GET" && url.pathname === "/") {
      return Response.redirect(new URL("/dashboard", url).toString(), 302);
    }

    if (url.pathname.startsWith("/api/")) {
      return worker.fetch(request, env);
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
console.log(`OS: ${origin}/os`);
console.log(`Dashboard: ${origin}/dashboard`);
console.log(`Health: ${origin}/api/health`);
console.log(`API contract: ${origin}/docs/AVENORIS-BACKEND-API.md`);
console.log("D1: in-memory migrations applied. AI provider: intentionally not configured.");
