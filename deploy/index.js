/*
 * Public routing for the Avenoris platform.
 *
 * Three separate access surfaces share one origin:
 *   /          public Avenoris website (anonymous)
 *   /app/      customer workspace (session + tenant)
 *   /agency/   private Avenoris Agency Center (platform_owner only)
 *
 * Authorization is never decided here. The page shells are public files; the
 * APIs they call enforce session, tenant and platform roles server-side.
 */

import worker from "./worker.js";

const HTML_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'",
};

const STATIC_FILES = new Set(["/site.css", "/site.js", "/favicon.svg", "/robots.txt"]);

function assetRequest(request, url, pathname) {
  const target = new URL(url.toString());
  target.pathname = pathname;
  target.search = "";
  return new Request(target.toString(), {
    method: request.method,
    headers: request.headers,
  });
}

async function serveAsset(request, env, url, pathname) {
  const response = await env.ASSETS.fetch(assetRequest(request, url, pathname));
  if (!response.ok) return response;
  const headers = new Headers(response.headers);
  if (pathname.endsWith(".html") || pathname === "/") {
    for (const [key, value] of Object.entries(HTML_HEADERS)) headers.set(key, value);
  } else {
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "no-referrer");
  }
  return new Response(response.body, { status: response.status, headers });
}

function redirect(url, pathname) {
  const target = new URL(url.toString());
  target.pathname = pathname;
  target.search = "";
  return new Response(null, {
    status: 302,
    headers: { location: target.toString(), "cache-control": "no-store" },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api" || path.startsWith("/api/")) {
      return worker.fetch(request, env, ctx);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" },
      });
    }

    // The workspace used to live at /os/. Redirect bookmarks to the customer
    // workspace instead of serving the app from an old public path.
    if (path === "/os" || path.startsWith("/os/")) {
      return redirect(url, "/app/");
    }

    if (path === "/") return serveAsset(request, env, url, "/index.html");

    if (STATIC_FILES.has(path)) return serveAsset(request, env, url, path);

    if (path === "/app") return redirect(url, "/app/");
    if (path === "/app/") return serveAsset(request, env, url, "/app/index.html");
    if (path.startsWith("/app/")) {
      const asset = await env.ASSETS.fetch(assetRequest(request, url, path));
      if (asset.ok) return serveAsset(request, env, url, path);
      return serveAsset(request, env, url, "/app/index.html");
    }

    if (path === "/agency") return redirect(url, "/agency/");
    if (path === "/agency/") return serveAsset(request, env, url, "/agency/index.html");
    if (path.startsWith("/agency/")) {
      const asset = await env.ASSETS.fetch(assetRequest(request, url, path));
      if (asset.ok) return serveAsset(request, env, url, path);
      return serveAsset(request, env, url, "/agency/index.html");
    }

    // The public site is a single page with anchored sections. Unknown paths
    // that look like pages fall back to it; file requests are left to 404.
    if (!/\.[a-z0-9]+$/i.test(path)) return serveAsset(request, env, url, "/index.html");

    return serveAsset(request, env, url, path);
  },
};
