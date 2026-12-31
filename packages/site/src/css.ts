import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import type { Brand } from "./schema.ts";
import { themeCss, type Theme } from "./themes.ts";

// Found by package name, not import.meta.url, so it still works when Open Sell's server build bundles this file.
const srcDir = dirname(createRequire(import.meta.url).resolve("@opensell/site"));
const packageDir = join(srcDir, "..");
const runtimeFile = join(srcDir, "runtime", "store.js");
let runtime: { mtime: number; code: string } | null = null;

/**
 * The storefront runtime (runtime/store.js). Read again whenever the file changes: a long-running
 * Open Sell must never keep publishing an old copy (it's not a module, so reloads don't refresh it).
 */
export function runtimeJs(): string {
  const mtime = statSync(runtimeFile).mtimeMs;
  if (runtime?.mtime !== mtime) runtime = { mtime, code: readFileSync(runtimeFile, "utf8") };
  return runtime.code;
}

/**
 * One stylesheet for the whole site: Tailwind compiled against the classes the pages (and the
 * runtime's cart markup) actually use, plus the theme's tokens, minified.
 */
export async function buildCss(documents: string[], theme: Theme, brand: Brand, minify = true): Promise<string> {
  const compiler = await compile(themeCss(theme, brand), { base: packageDir, onDependency: () => {} });
  const scanner = new Scanner({});
  const candidates = scanner.scanFiles([...documents, runtimeJs()].map((content) => ({ content, extension: "html" })));
  const css = compiler.build(candidates);
  return minify ? optimize(css, { minify: true }).code : css;
}
