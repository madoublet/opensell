import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PageSchema, SiteSchema, type Page, type SiteStore } from "@opensell/site";

/**
 * The website's content as files, for the Code editor. Everything goes through SiteStore, so a
 * file can only be saved when it's valid: the same checks as the assistant's tools.
 *
 *   site.json                      the site's settings
 *   pages/<slug>.json              one page
 *   pages/<slug>/<section id>.html a custom section's HTML, as its own file (stored inside the page)
 *   media/<file>                   images (read only)
 */
export interface CodeFile {
  path: string;
  kind: "json" | "html" | "image";
  readOnly: boolean;
  label?: string; // what it is, in words ("Home page", "Custom section")
}

export interface OpenFile extends CodeFile {
  content: string; // text, or the image's /site/media URL
  version: string; // changes whenever the file does, to catch edits made elsewhere meanwhile
}

export class CodeConflictError extends Error {}
export class CodeInvalidError extends Error {}

const versionOf = (content: string) => createHash("sha256").update(content).digest("hex").slice(0, 16);
const pretty = (data: unknown) => JSON.stringify(data, null, 2) + "\n";
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;

/** A zod error as "sections.2.heading: Too long" lines. */
function issues(err: z.ZodError): string {
  return err.issues
    .slice(0, 6)
    .map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`)
    .join("\n");
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch (err) {
    throw new CodeInvalidError(`This isn't valid JSON: ${(err as Error).message}`);
  }
}

export class CodeFiles {
  private store: SiteStore;

  constructor(store: SiteStore) {
    this.store = store;
  }

  async list(): Promise<CodeFile[]> {
    const pages = await this.store.listPages();
    const files: CodeFile[] = [{ path: "site.json", kind: "json", readOnly: false, label: "Site settings" }];
    for (const p of pages) {
      files.push({ path: `pages/${p.slug}.json`, kind: "json", readOnly: false, label: p.title });
      for (const s of p.sections) if (s.type === "custom") files.push({ path: `pages/${p.slug}/${s.id}.html`, kind: "html", readOnly: false, label: `Custom section on ${p.title}` });
    }
    for (const m of await this.store.listMedia()) files.push({ path: m.slice(1), kind: "image", readOnly: true });
    return files;
  }

  async read(path: string): Promise<OpenFile> {
    const ref = this.resolve(path);
    let content: string;
    if (ref.kind === "site") content = pretty(await this.store.getSite());
    else if (ref.kind === "page") content = pretty(await this.page(ref.slug));
    else if (ref.kind === "section") content = this.section(await this.page(ref.slug), ref.id).html;
    else {
      const file = join(this.store.mediaDir, ref.name);
      if (!existsSync(file)) throw new CodeInvalidError("There's no such file");
      const s = await stat(file);
      return { path, kind: "image", readOnly: true, content: `/site/media/${ref.name}`, version: `${s.size}-${s.mtimeMs}` };
    }
    return { path, kind: ref.kind === "section" ? "html" : "json", readOnly: false, content, version: versionOf(content) };
  }

  /**
   * Saves a file. `version` is what the editor opened; if the file has changed since (the
   * assistant edited it, say), nothing is saved and CodeConflictError says so.
   */
  async write(path: string, content: string, version: string | null): Promise<OpenFile> {
    const ref = this.resolve(path);
    if (ref.kind === "media") throw new CodeInvalidError("Images can't be edited here");
    if (version !== null) {
      const current = await this.read(path).catch(() => null);
      if (current && current.version !== version) throw new CodeConflictError("This file changed since you opened it (perhaps the assistant edited it). Reload it to see the latest version.");
    }
    if (ref.kind === "site") {
      const parsed = SiteSchema.safeParse(parseJson(content));
      if (!parsed.success) throw new CodeInvalidError(issues(parsed.error));
      await this.store.saveSite(parsed.data);
    } else if (ref.kind === "page") {
      const parsed = PageSchema.safeParse(parseJson(content));
      if (!parsed.success) throw new CodeInvalidError(issues(parsed.error));
      if (parsed.data.slug !== ref.slug) throw new CodeInvalidError(`"slug" must stay "${ref.slug}" (the file's name). To move a page, ask the assistant.`);
      await this.save(parsed.data);
    } else {
      const page = await this.page(ref.slug);
      this.section(page, ref.id);
      const next = { ...page, sections: page.sections.map((s) => (s.id === ref.id && s.type === "custom" ? { ...s, html: content } : s)) };
      const parsed = PageSchema.safeParse(next);
      if (!parsed.success) throw new CodeInvalidError(issues(parsed.error));
      await this.save(parsed.data);
    }
    return this.read(path);
  }

  /** A new, empty page at pages/<slug>.json. */
  async create(path: string): Promise<OpenFile> {
    const ref = this.resolve(path);
    if (ref.kind !== "page") throw new CodeInvalidError("Only pages can be created here: pages/<address>.json");
    if (await this.store.getPage(ref.slug)) throw new CodeInvalidError("A page with that address already exists");
    const title = ref.slug.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
    await this.save({ slug: ref.slug, title, description: "", sections: [{ id: "intro", type: "text", heading: title, body: "", align: "left" } as Page["sections"][number]] });
    return this.read(path);
  }

  async remove(path: string): Promise<void> {
    const ref = this.resolve(path);
    if (ref.kind === "page") return this.store.deletePage(ref.slug);
    if (ref.kind === "section") {
      const page = await this.page(ref.slug);
      this.section(page, ref.id);
      await this.save({ ...page, sections: page.sections.filter((s) => s.id !== ref.id) });
      return;
    }
    throw new CodeInvalidError("Only pages and custom sections can be deleted here");
  }

  /** JSON Schemas for the editor's checks and suggestions. */
  schemas() {
    return { site: z.toJSONSchema(SiteSchema, { io: "input", unrepresentable: "any" }), page: z.toJSONSchema(PageSchema, { io: "input", unrepresentable: "any" }) };
  }

  private async save(page: Page) {
    try {
      await this.store.savePage(page);
    } catch (err) {
      throw err instanceof z.ZodError ? new CodeInvalidError(issues(err)) : new CodeInvalidError((err as Error).message);
    }
  }

  private async page(slug: string): Promise<Page> {
    const page = await this.store.getPage(slug);
    if (!page) throw new CodeInvalidError("There's no such page");
    return page;
  }

  private section(page: Page, id: string) {
    const s = page.sections.find((x) => x.id === id);
    if (!s || s.type !== "custom") throw new CodeInvalidError("There's no such custom section on this page");
    return s;
  }

  /** Only these shapes of path exist; anything else (../, other folders) is refused. */
  private resolve(path: string): { kind: "site" } | { kind: "page"; slug: string } | { kind: "section"; slug: string; id: string } | { kind: "media"; name: string } {
    if (path === "site.json") return { kind: "site" };
    let m = /^pages\/([a-z0-9-]+)\.json$/.exec(path);
    if (m && SLUG.test(m[1]!)) return { kind: "page", slug: m[1]! };
    m = /^pages\/([a-z0-9-]+)\/([A-Za-z0-9_-]{1,80})\.html$/.exec(path);
    if (m && SLUG.test(m[1]!)) return { kind: "section", slug: m[1]!, id: m[2]! };
    m = /^media\/([A-Za-z0-9._-]+)$/.exec(path);
    if (m && !m[1]!.startsWith(".")) return { kind: "media", name: m[1]! };
    throw new CodeInvalidError("Open Sell can't edit that file");
  }
}
