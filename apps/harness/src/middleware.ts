import { defineMiddleware } from "astro:middleware";
import { getContext } from "./lib/server.ts";

/** Routes whose successful writes change what the live website shows. */
const CHANGES_SITE = /^\/api\/(products|history|settings|themes|apps|code|reviews|translations)(\/|$)/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Hosts Open Sell answers to. It runs on the merchant's machine with no login, so it must only
 * answer requests addressed to it by name: this stops DNS rebinding (a site pointing its own
 * domain at 127.0.0.1 to read Open Sell's API). Add more with OPENSELL_HOSTS (comma-separated
 * host:port), e.g. when serving it behind a proxy.
 */
function allowedHost(host: string | null): boolean {
  if (!host) return false;
  const extra = (process.env.OPENSELL_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const h = host.toLowerCase();
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h) || extra.includes(h);
}

/**
 * CSRF: a write must come from Open Sell's own pages. Browsers label every request with where
 * it came from (Sec-Fetch-Site, Origin), and Open Sell's UI adds x-opensell-request, which a
 * page on another site can't do without CORS permission (never granted). A request missing any
 * of these is refused. Reads need only the host check: other sites can't read the responses.
 */
function forgedWrite(request: Request, url: URL): string | null {
  if (SAFE_METHODS.has(request.method)) return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return "cross-site request";
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return "foreign origin";
  if (!site && !origin) return "no origin";
  // The storefront preview's /site/api routes are called by the site's own script (its own header).
  const header = url.pathname.startsWith("/site/api/") ? "x-opensell-site" : "x-opensell-request";
  if (request.headers.get(header) !== "1") return "missing request header";
  return null;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url } = context;
  if (!allowedHost(request.headers.get("host"))) return new Response("Unknown host", { status: 421 });
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/site/api/")) {
    const reason = forgedWrite(request, url);
    if (reason) return Response.json({ error: `Refused: ${reason}` }, { status: 403 });
  }

  const response = await next();
  // After a successful change to products, settings, themes, history (undo) or apps (forms), ask
  // the storefront to republish. It waits a few seconds, coalesces bursts, and deploys only when
  // the built site differs from what's live. Agent turns trigger it from /api/agent.
  if (!SAFE_METHODS.has(request.method) && response.ok && CHANGES_SITE.test(url.pathname)) {
    void getContext()
      .then((c) => c.storefront.autoPublish())
      .catch(() => {});
  }
  try {
    // Open Sell's own pages may not be framed by other sites (clickjacking).
    if (!url.pathname.startsWith("/site/")) {
      response.headers.set("x-frame-options", "SAMEORIGIN");
      response.headers.set("content-security-policy", "frame-ancestors 'self'");
    }
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("referrer-policy", "same-origin");
  } catch {
    // some responses (e.g. proxied ones) have immutable headers
  }
  return response;
});
