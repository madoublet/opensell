import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const MAX_CSS = 40_000;

/**
 * The managed site's custom stylesheet (public/storerig/custom.css), which the site's
 * StoreRig middleware links after the active theme, so its rules win and apply to every
 * theme. Plus a markup inspector so the agent can see what a page renders before
 * writing selectors.
 */
export class SiteStyles {
  private file: string;
  private siteUrl: string;

  constructor(siteDir: string, siteUrl: string) {
    this.file = join(siteDir, "public/storerig/custom.css");
    this.siteUrl = siteUrl.replace(/\/+$/, "");
  }

  get(): string {
    return existsSync(this.file) ? readFileSync(this.file, "utf8") : "";
  }

  /** Replaces the custom stylesheet. Live on the next page load. */
  set(css: string): { bytes: number } {
    const problems = validateCss(css);
    if (problems.length) throw new Error(problems.join("; "));
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, css.trim() + "\n");
    return { bytes: Buffer.byteLength(css) };
  }

  /**
   * What a page actually renders, trimmed for reading: an outline of its sections (one per
   * page block), or one section's markup when `section` is given (its index from the
   * outline, or its id).
   */
  async inspect(path: string, section?: string): Promise<unknown> {
    const res = await fetch(`${this.siteUrl}${path.startsWith("/") ? path : `/${path}`}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`The site returned ${res.status} for ${path}`);
    const html = await res.text();
    const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? html;
    const sections = topLevelSections(main);
    if (section === undefined) {
      return {
        path,
        sections: sections.map((s, index) => ({ index, id: attr(s, "id"), class: attr(s, "class"), contains: summary(s) })),
        tip: "Call again with section (index or id) to see one section's markup.",
      };
    }
    const found = /^\d+$/.test(section) ? sections[Number(section)] : sections.find((s) => attr(s, "id") === section.replace(/^#/, ""));
    if (!found) throw new Error(`No section "${section}" on ${path}`);
    return { path, section, markup: clean(found).slice(0, 8000) };
  }
}

function validateCss(css: string): string[] {
  const problems: string[] = [];
  if (Buffer.byteLength(css) > MAX_CSS) problems.push(`keep custom CSS under ${MAX_CSS / 1000} KB`);
  if (/<\/?(style|script)/i.test(css)) problems.push("write plain CSS, without <style> or <script> tags");
  if (/@import/i.test(css)) problems.push("@import isn't allowed; write the rules directly");
  if (/url\(\s*['"]?\s*(javascript|data:text\/html)/i.test(css)) problems.push("that url() isn't allowed");
  let depth = 0;
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "")) {
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) break;
  }
  if (depth !== 0) problems.push("the braces { } don't balance");
  return problems;
}

/** The outermost <section>s in the page body, wherever they're nested (the template renders one per page block). */
function topLevelSections(html: string): string[] {
  const out: string[] = [];
  const tag = /<(\/?)section\b[^>]*>/gi;
  let depth = 0;
  let start = -1;
  for (let m: RegExpExecArray | null; (m = tag.exec(html)); ) {
    if (!m[1]) {
      if (depth === 0) start = m.index;
      depth++;
    } else if (depth > 0 && --depth === 0) {
      out.push(html.slice(start, m.index + m[0].length));
    }
  }
  return out;
}

const attr = (html: string, name: string) => new RegExp(`^<[^>]*\\b${name}="([^"]*)"`).exec(html)?.[1] ?? null;

function summary(html: string): string {
  const parts: string[] = [];
  const h = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)?.[1];
  if (h) parts.push(`heading "${h.replace(/<[^>]+>/g, "").trim().slice(0, 60)}"`);
  const imgs = (html.match(/<img\b/gi) ?? []).length;
  if (imgs) parts.push(`${imgs} image${imgs > 1 ? "s" : ""}`);
  const forms = (html.match(/<form\b/gi) ?? []).length;
  if (forms) parts.push("form");
  return parts.join(", ") || "no heading";
}

/** Strips what doesn't help with styling: scripts, inline SVG paths, Astro's scope attributes, long srcsets. */
function clean(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, "<svg/>")
    .replace(/\sdata-astro-cid-[a-z0-9]+(="[^"]*")?/gi, "")
    .replace(/\s(srcset|sizes|style)="[^"]*"/gi, "")
    .replace(/\s(src|href)="([^"]{80})[^"]*"/gi, ' $1="$2…"')
    .replace(/\s+/g, " ")
    .replace(/> </g, ">\n<")
    .trim();
}
