import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { extname, join } from "node:path";
import { PageSchema, RESERVED_SLUGS, SiteSchema, type Page, type Site } from "./schema.ts";
import { LANGUAGE_CODES, TranslationsSchema, type Translations } from "./i18n.ts";
import { starterPages, starterSite } from "./starter.ts";

/** Everything that shapes the site, as plain data: what History snapshots and restores. */
export interface SiteSnapshot {
  site: Site;
  pages: Page[];
}

/**
 * The site's content as JSON files in one folder:
 *   site.json          title, tagline, logo, theme, brand, navigation, cart
 *   pages/<slug>.json  one page each (home.json is the front page)
 *   media/             uploaded images, served at /media/<name>
 *   translations/<code>.json  each extra language's translation table (see i18n.ts)
 * Writes go to a temp file first, so a crash never leaves half a file.
 */
export class SiteStore {
  readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string) {
    this.dir = dir;
  }

  get mediaDir() {
    return join(this.dir, "media");
  }

  /** Creates the starter site if the folder is empty. Returns true when it did. */
  async ensure(seed: { title: string; tagline?: string }): Promise<boolean> {
    if (existsSync(join(this.dir, "site.json"))) return false;
    await mkdir(join(this.dir, "pages"), { recursive: true });
    await mkdir(this.mediaDir, { recursive: true });
    await this.saveSite(starterSite(seed.title, seed.tagline));
    for (const p of starterPages()) await this.savePage(p);
    return true;
  }

  async getSite(): Promise<Site> {
    return SiteSchema.parse(JSON.parse(await readFile(join(this.dir, "site.json"), "utf8")));
  }

  async saveSite(site: Site): Promise<Site> {
    const parsed = SiteSchema.parse(site);
    await this.write("site.json", parsed);
    return parsed;
  }

  async listPages(): Promise<Page[]> {
    const dir = join(this.dir, "pages");
    if (!existsSync(dir)) return [];
    const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
    const pages = await Promise.all(files.map(async (f) => PageSchema.parse(JSON.parse(await readFile(join(dir, f), "utf8")))));
    return pages.sort((a, b) => (a.slug === "home" ? -1 : b.slug === "home" ? 1 : a.title.localeCompare(b.title)));
  }

  async getPage(slug: string): Promise<Page | null> {
    const file = join(this.dir, "pages", `${slug}.json`);
    if (!/^[a-z0-9-]+$/.test(slug) || !existsSync(file)) return null;
    return PageSchema.parse(JSON.parse(await readFile(file, "utf8")));
  }

  async savePage(page: Page): Promise<Page> {
    const parsed = PageSchema.parse(page);
    if (RESERVED_SLUGS.includes(parsed.slug)) throw new Error(`"/${parsed.slug}" is used by the store itself; pick another address`);
    const ids = new Set<string>();
    for (const s of parsed.sections) {
      if (ids.has(s.id)) throw new Error(`Two sections on this page have the id "${s.id}"; ids must be unique`);
      ids.add(s.id);
    }
    await this.write(join("pages", `${parsed.slug}.json`), parsed);
    return parsed;
  }

  async deletePage(slug: string): Promise<void> {
    if (slug === "home") throw new Error("The home page can't be deleted");
    await rm(join(this.dir, "pages", `${slug}.json`), { force: true });
  }

  async getTranslations(lang: string): Promise<Translations> {
    const file = join(this.dir, "translations", `${lang}.json`);
    if (!LANGUAGE_CODES.includes(lang as never) || !existsSync(file)) return { strings: {}, manual: [] };
    return TranslationsSchema.parse(JSON.parse(await readFile(file, "utf8")));
  }

  async saveTranslations(lang: string, t: Translations): Promise<void> {
    if (!LANGUAGE_CODES.includes(lang as never)) throw new Error(`Unknown language "${lang}"`);
    await this.write(join("translations", `${lang}.json`), TranslationsSchema.parse(t));
  }

  /** Saves an image into media/ and returns its site path (/media/<name>). */
  async addMedia(bytes: Uint8Array, name: string): Promise<string> {
    await mkdir(this.mediaDir, { recursive: true });
    const ext = extname(name).toLowerCase() || ".png";
    const base = name
      .slice(0, name.length - extname(name).length)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "image";
    const file = `${base}-${Date.now().toString(36)}${ext}`;
    await writeFile(join(this.mediaDir, file), bytes);
    return `/media/${file}`;
  }

  async listMedia(): Promise<string[]> {
    if (!existsSync(this.mediaDir)) return [];
    return (await readdir(this.mediaDir)).filter((f) => !f.startsWith(".")).map((f) => `/media/${f}`);
  }

  async snapshot(): Promise<SiteSnapshot> {
    return { site: await this.getSite(), pages: await this.listPages() };
  }

  /** Puts the site back exactly as in a snapshot: pages not in it are removed. */
  async restore(snap: SiteSnapshot): Promise<void> {
    await this.saveSite(snap.site);
    const keep = new Set(snap.pages.map((p) => p.slug));
    for (const p of await this.listPages()) if (!keep.has(p.slug)) await rm(join(this.dir, "pages", `${p.slug}.json`), { force: true });
    for (const p of snap.pages) await this.write(join("pages", `${p.slug}.json`), p);
  }

  /**
   * Runs changes one at a time. A change that reads a page and saves it back (the assistant's
   * website tools, which a model may call several at once) must not interleave with another, or
   * one silently undoes the other.
   */
  exclusive<T>(change: () => Promise<T>): Promise<T> {
    const run = this.queue.then(change, change);
    this.queue = run.catch(() => {});
    return run;
  }

  private async write(rel: string, data: unknown) {
    const file = join(this.dir, rel);
    await mkdir(join(file, ".."), { recursive: true });
    // Each write gets its own temp file: two writes sharing one could leave a mix of both.
    const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
    await rename(tmp, file);
  }
}
