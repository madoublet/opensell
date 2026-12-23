// Added by Open Sell: serves the stylesheets Open Sell keeps in the site's settings:
// /opensell/style/theme-<id>.css, /opensell/style/brand.css and /opensell/style/custom.css.
// Links carry ?v=<version>, so a versioned URL can be cached for good.
import type { APIRoute } from "astro";
import { siteConfig } from "../../../lib/opensell/config";

export const prerender = false;

export const GET: APIRoute = async ({ params, url }) => {
  const name = (params.name ?? "").replace(/\.css$/, "");
  const key = name.startsWith("theme-") ? `theme-css:${name.slice(6)}` : name === "brand" || name === "custom" ? `${name}.css` : null;
  const css = key ? (await siteConfig()).get(key) : null;
  if (css === null) return new Response("/* not found */", { status: 404, headers: { "content-type": "text/css" } });
  return new Response(css, {
    headers: {
      "content-type": "text/css; charset=utf-8",
      "cache-control": url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "no-cache",
    },
  });
};
