import type { APIRoute } from "astro";
import { readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { getContext } from "../../lib/server.ts";

/**
 * Open Sell's preview of the store's website, built from the site folder exactly as it will be
 * published, served under /site. Its /site/api routes work for real (checkout, forms).
 */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

export const ALL: APIRoute = async ({ params, request }) => {
  const { storefront } = await getContext();
  const path = `/${params.path ?? ""}`;
  if (path.startsWith("/api/")) return (await storefront.api(request)) ?? new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });

  if (path.startsWith("/media/")) {
    try {
      const file = join(storefront.store.mediaDir, basename(path));
      return new Response(await readFile(file), { headers: { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }

  const theme = new URL(request.url).searchParams.get("os_theme") ?? undefined; // a theme preview, nothing saved
  const files = await storefront.build("/site", { theme });
  const clean = path.replace(/\/+$/, "");
  const file = files.get(path) ?? files.get(`${clean}/index.html`) ?? (clean === "" ? files.get("/index.html") : undefined);
  if (file !== undefined) {
    const html = !extname(path) || extname(path) === ".html";
    // A theme preview: the stylesheet and page links carry the theme too, or they'd get the applied one.
    const body = theme && html ? keepTheme(file, theme) : file;
    return new Response(body, { headers: { "content-type": TYPES[extname(path)] ?? TYPES[".html"]!, "cache-control": "no-cache" } });
  }
  return new Response(files.get("/404.html") ?? "Not found", { status: 404, headers: { "content-type": TYPES[".html"]! } });
};

/** Adds ?os_theme=<id> to the stylesheet and to links between the site's pages. */
function keepTheme(html: string, theme: string): string {
  const param = `os_theme=${encodeURIComponent(theme)}`;
  return html
    .replace(/href="(\/site\/assets\/site\.[0-9a-f]+\.css)"/, (_, href: string) => `href="${href}?${param}"`)
    .replace(/href="(\/site(?:\/(?!assets\/|media\/|cart\/)[^"#?]*)?)"/g, (_, href: string) => `href="${href}?${param}"`);
}
