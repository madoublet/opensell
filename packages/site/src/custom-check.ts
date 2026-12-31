import { __unstable__loadDesignSystem } from "@tailwindcss/node";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Brand } from "./schema.ts";
import { themeCss, type Theme } from "./themes.ts";

const packageDir = join(dirname(createRequire(import.meta.url).resolve("@opensell/site")), "..");
type DesignSystem = Awaited<ReturnType<typeof __unstable__loadDesignSystem>>;
const systems = new Map<string, Promise<DesignSystem>>();

/** Marker classes that style nothing themselves but are real Tailwind (group-hover:, peer-checked:). */
const MARKERS = /^(group|peer)(\/[\w-]+)?$/;
const REMOVED = /<\s*(script|iframe|object|embed|link|meta|base|form|noscript|template)\b/gi;

/**
 * What would go wrong with a custom section's HTML once it's on the site: `<style>` blocks and
 * other removed tags, and class names Tailwind doesn't know (they'd style nothing, so the section
 * looks unstyled). Empty when it's fine. Lets the assistant fix its HTML before it's saved.
 */
export async function customHtmlProblems(html: string, theme: Theme, brand: Brand): Promise<string[]> {
  const problems: string[] = [];
  if (/<\s*style\b/i.test(html))
    problems.push(
      "<style> blocks are removed (the site's security policy blocks them), so none of that CSS would apply. Put every style in Tailwind classes on the elements; arbitrary values cover anything else, e.g. text-[clamp(4rem,12vw,10rem)], tracking-[-0.04em], [writing-mode:vertical-rl], grid-cols-[1fr_1.2fr], bg-[#c0302b].",
    );
  const removed = [...new Set([...html.matchAll(REMOVED)].map((m) => m[1]!.toLowerCase()))];
  if (removed.length) problems.push(`These tags are removed: ${removed.map((t) => `<${t}>`).join(", ")}.${removed.includes("form") ? " Use a form section for forms." : ""}`);

  const classes = new Set<string>();
  for (const m of html.matchAll(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) for (const c of (m[1] ?? m[2] ?? "").split(/\s+/)) if (c && !MARKERS.test(c)) classes.add(c);
  if (classes.size) {
    const css = themeCss(theme, brand);
    let system = systems.get(css);
    if (!system) {
      system = __unstable__loadDesignSystem(css, { base: packageDir });
      if (systems.size > 20) systems.clear();
      systems.set(css, system);
    }
    const list = [...classes];
    const unknown = (await system).candidatesToCss(list).flatMap((out, i) => (out ? [] : [list[i]!]));
    if (unknown.length)
      problems.push(
        `These classes aren't Tailwind utilities, so they'd style nothing: ${unknown.slice(0, 25).join(", ")}${unknown.length > 25 ? ` and ${unknown.length - 25} more` : ""}. Don't invent class names; use Tailwind utilities and theme tokens (arbitrary values like text-[13vw] work).`,
      );
  }
  return problems;
}
