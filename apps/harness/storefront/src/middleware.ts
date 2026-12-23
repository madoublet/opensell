// Added by StoreRig: theming and preview for the StoreRig harness.
// - Links the active theme (from .storerig/theme.json) into every page, or a previewed one
//   with ?sr_theme=<id> (links inside the page keep the preview). Themes are static files in
//   public/storerig/themes, published by StoreRig.
// - Links public/storerig/brand.css (brand colours from StoreRig > Settings) and then
//   public/storerig/custom.css (custom styles) after the theme, so they win in that order.
// - Lets the harness show public pages in an iframe; /_emdash is never framable.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { defineMiddleware } from "astro:middleware";

const ancestors = process.env.STORERIG_FRAME_ANCESTORS ?? "http://localhost:4400 http://127.0.0.1:4400";

type Manifest = Record<string, { name: string; css: string; fonts: string }>;
let cache: { at: number; mtime: number; manifest: Manifest; active: string | null; custom: number; brand: number } | null = null;

/** Reads the theme manifest and active theme, re-reading at most once a second (or when the choice changes). */
function themes() {
  const statePath = join(process.cwd(), ".storerig/theme.json");
  let mtime = 0;
  try {
    mtime = statSync(statePath).mtimeMs;
  } catch {}
  const stamp = (file: string) => {
    try {
      return Math.round(statSync(join(process.cwd(), "public/storerig", file)).mtimeMs); // for cache-busting
    } catch {
      return 0; // no such file
    }
  };
  const custom = stamp("custom.css");
  const brand = stamp("brand.css");
  if (cache && cache.mtime === mtime && cache.custom === custom && cache.brand === brand && Date.now() - cache.at < 1000) return cache;
  let manifest: Manifest = {};
  let active: string | null = null;
  try {
    manifest = JSON.parse(readFileSync(join(process.cwd(), "public/storerig/themes/manifest.json"), "utf8"));
  } catch {}
  try {
    active = JSON.parse(readFileSync(statePath, "utf8")).theme ?? null;
  } catch {}
  cache = { at: Date.now(), mtime, manifest, active, custom, brand };
  return cache;
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  if (context.url.pathname.startsWith("/_emdash")) return response;

  const csp = response.headers.get("Content-Security-Policy");
  if (!csp || !/frame-ancestors/i.test(csp)) {
    response.headers.set("Content-Security-Policy", [csp, `frame-ancestors 'self' ${ancestors}`].filter(Boolean).join("; "));
    response.headers.delete("X-Frame-Options");
  }

  if (!response.headers.get("content-type")?.includes("text/html")) return response;
  const { manifest, active, custom, brand } = themes();
  const requested = context.url.searchParams.get("sr_theme");
  const preview = requested && manifest[requested] ? requested : null;
  const theme = manifest[preview ?? active ?? ""];
  if (!theme) return response;

  let html = await response.text();
  const tags =
    `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
    `<link rel="stylesheet" href="${escapeAttr(theme.fonts)}"><link rel="stylesheet" href="${theme.css}" data-storerig-theme="${preview ?? active}">` +
    (brand ? `<link rel="stylesheet" href="/storerig/brand.css?v=${brand}" data-storerig-brand>` : "") +
    (custom ? `<link rel="stylesheet" href="/storerig/custom.css?v=${custom}" data-storerig-custom>` : "");
  if (preview) {
    // Keep the preview while browsing: carry ?sr_theme on same-site page links (not assets).
    html = html.replace(/href="(\/(?!\/|_emdash|_astro)[^"#?.]*)(\?[^"#]*)?(#[^"]*)?"/g, (_m, path, query = "", hash = "") => {
      const sep = query ? "&" : "?";
      return `href="${path}${query}${sep}sr_theme=${preview}${hash}"`;
    });
  }
  html = html.replace("</head>", `${tags}</head>`);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(html, { status: response.status, statusText: response.statusText, headers });
});
