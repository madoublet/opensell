import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import type { SiteOptions } from "@opensell/site/backend";
import type { HeaderRule } from "./types.ts";

/**
 * This package's src folder, and a require() rooted in it, found by package name rather than
 * import.meta.url: Open Sell's server build bundles this code, but the backend entries
 * (worker.ts, lambda.ts) and tools like wrangler must still be found where they're installed.
 */
export const SRC_DIR = dirname(createRequire(import.meta.url).resolve("@opensell/deploy"));
export const pkgRequire = createRequire(join(SRC_DIR, "index.ts"));

/**
 * The Content-Security-Policy of every page: only the site's own script (no inline code, so
 * injected markup can't run anything), the theme's Google Fonts, images from anywhere over https
 * (Stripe-hosted product photos), and no framing. JSON data blocks and JSON-LD aren't scripts.
 */
export const csp = (turnstile: boolean) =>
  [
    "default-src 'self'",
    // Cloudflare Turnstile (forms' spam check) runs its script and an iframe from challenges.cloudflare.com.
    turnstile ? "script-src 'self' https://challenges.cloudflare.com" : "script-src 'self'",
    ...(turnstile ? ["frame-src https://challenges.cloudflare.com"] : []),
    "style-src 'self' https://fonts.googleapis.com",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; ");

/** The security headers every page gets, whatever the host. */
export const securityHeaders = (turnstile: boolean): Record<string, string> => ({
  "Content-Security-Policy": csp(turnstile),
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
});

/** Every header rule of the static site. Content-hashed assets are cached forever; media for 30 days. */
export const siteHeaders = (turnstile: boolean): HeaderRule[] => [
  { path: "/*", headers: securityHeaders(turnstile) },
  { path: "/assets/*", headers: { "Cache-Control": cacheControl("/assets/x") } },
  { path: "/media/*", headers: { "Cache-Control": cacheControl("/media/x") } },
  ...["/llms.txt", "/llms-full.txt", "/agents.md"].map((path) => ({ path, headers: { "Content-Type": contentType(path) } })),
];

/** Cache-Control for a static file, for hosts that set it per object. Pages are always revalidated. */
export function cacheControl(path: string): string {
  if (path.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (path.startsWith("/media/")) return "public, max-age=2592000";
  return "public, max-age=0, must-revalidate";
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
};

export function contentType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  if (path === "/llms.txt" || path === "/llms-full.txt") return TYPES.md!;
  return TYPES[ext] ?? "application/octet-stream";
}

/** esbuild `define`s that bake the site's settings into a backend bundle (read by `publishedOptions`). */
export const siteDefines = (options: SiteOptions): Record<string, string> => ({
  __OPENSELL_TURNSTILE__: String(options.turnstile),
  __OPENSELL_ASSISTANT__: JSON.stringify(options.assistant),
  __OPENSELL_SHIP_TO__: JSON.stringify(options.shipTo),
  __OPENSELL_PROMO_CODES__: String(Boolean(options.promoCodes)),
  __OPENSELL_LOCAL_CURRENCY__: String(Boolean(options.localCurrency)),
  __OPENSELL_COMMERCE__: JSON.stringify(options.commerce ?? { provider: "stripe" }),
});

/** Bundles a backend entry into one minified file. */
export async function bundle(opts: { entry: string; outfile: string; options: SiteOptions; platform: "neutral" | "node"; external?: string[] }) {
  const { build } = await import("esbuild");
  await build({
    entryPoints: [opts.entry],
    outfile: opts.outfile,
    bundle: true,
    format: "esm",
    platform: opts.platform,
    target: "es2022",
    minify: true,
    logLevel: "silent",
    external: opts.external,
    define: siteDefines(opts.options),
  });
}

/** Every file under a folder, as URL paths ("/about/index.html") mapped to their location on disk. */
export async function listFiles(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const full = join(entry.parentPath, entry.name);
    out.set(`/${relative(dir, full).split(sep).join("/")}`, full);
  }
  return out;
}

/** The last few meaningful lines of a command's output, for an error message. */
export function lastLines(out: string): string {
  const clean = out
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^[─│╭╰⛅]/.test(l));
  return clean.slice(-4).join(" ").slice(0, 400);
}

/** A resource name from the store's name: lowercase letters, digits and dashes. */
export function slugName(storeName: string, max = 40): string {
  return storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "") || "store";
}

let backend: { stamp: string; hash: string } | null = null;

/**
 * A fingerprint of the live site's backend code (@opensell/site's handlers and this package's
 * adapters). Part of the publish fingerprint, so a new Open Sell version with changed backend code
 * republishes even when the store's content hasn't changed.
 */
export function backendVersion(): string {
  const siteDir = dirname(pkgRequire.resolve("@opensell/site"));
  const files = [siteDir, SRC_DIR].flatMap((dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".ts") && !e.name.includes(".test"))
      .map((e) => join(e.parentPath, e.name)),
  );
  const stamp = files.map((f) => `${f}:${statSync(f).mtimeMs}`).join("|");
  if (backend?.stamp !== stamp) {
    const h = createHash("sha256");
    for (const f of files.sort()) h.update(f.slice(f.lastIndexOf("/src/"))).update(readFileSync(f));
    backend = { stamp, hash: h.digest("hex").slice(0, 16) };
  }
  return backend.hash;
}
