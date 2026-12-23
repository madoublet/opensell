// Added by Open Sell: theming and preview for the Open Sell harness.
// - Links the active theme into every page, or a previewed one with ?os_theme=<id> (links
//   inside the page keep the preview). Themes, brand colours and custom CSS live in the
//   site's Open Sell settings (lib/opensell/config.ts) and are served from /opensell/style/.
// - Brand CSS (Open Sell > Settings) and then custom CSS come after the theme, so they win in that order.
// - Lets the harness show public pages in an iframe; /_emdash is never framable.
import { defineMiddleware } from "astro:middleware";
import { siteConfig } from "./lib/opensell/config";

const ancestors = process.env.OPENSELL_FRAME_ANCESTORS ?? "http://localhost:4400 http://127.0.0.1:4400";

type Manifest = Record<string, { name: string; fonts: string }>;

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
  let config;
  try {
    config = await siteConfig();
  } catch {
    return response; // settings not readable (e.g. database not set up yet): serve the page unthemed
  }
  const manifest = config.json<Manifest>("themes") ?? {};
  const active = config.get("theme");
  const requested = context.url.searchParams.get("os_theme");
  const preview = requested && manifest[requested] ? requested : null;
  const id = preview ?? active ?? "";
  const theme = manifest[id];
  const sheet = (file: string, key: string, attr: string) => {
    const v = config.stamp(key);
    return v ? `<link rel="stylesheet" href="/opensell/style/${file}.css?v=${v}" ${attr}>` : "";
  };
  const tags =
    (theme
      ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
        `<link rel="stylesheet" href="${escapeAttr(theme.fonts)}">` +
        sheet(`theme-${id}`, `theme-css:${id}`, `data-opensell-theme="${escapeAttr(id)}"`)
      : "") +
    sheet("brand", "brand.css", "data-opensell-brand") +
    sheet("custom", "custom.css", "data-opensell-custom");
  if (!tags) return response;

  let html = await response.text();
  if (preview) {
    // Keep the preview while browsing: carry ?os_theme on same-site page links (not assets).
    html = html.replace(/href="(\/(?!\/|_emdash|_astro)[^"#?.]*)(\?[^"#]*)?(#[^"]*)?"/g, (_m, path, query = "", hash = "") => {
      const sep = query ? "&" : "?";
      return `href="${path}${query}${sep}os_theme=${preview}${hash}"`;
    });
  }
  html = html.replace("</head>", `${tags}</head>`);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(html, { status: response.status, statusText: response.statusText, headers });
});
