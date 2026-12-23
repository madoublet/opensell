import { ulid, type Db, type EmDashContent, type SiteConfig } from "@opensell/data";
import { applyMenus, type MenuDef } from "./store-theme.ts";

/**
 * Checkpoints: the site's state before each change (an agent turn, a settings save, an
 * undo), so any change can be undone and the history browsed.
 *
 * Pages are versioned by EmDash itself (a revision per save), so a snapshot just records
 * each page's latest revision; restoring re-saves that revision's content (itself a new
 * revision, so nothing is ever lost). Settings and menus are captured through the API, and
 * Open Sell's own site settings (theme choice, brand colours, custom CSS, cart) by value.
 * Stripe products and app records are outside this and are reported, not reverted.
 */

/** Open Sell site settings that shape the site's look and cart (see the kit's lib/opensell/config.ts). */
const KEYS = ["theme", "brand", "brand.css", "custom.css", "cart"] as const;

export interface Snapshot {
  pages: { id: string; slug: string; title: string; revisionId: string | null }[];
  settings: { title: string | null; tagline: string | null; logo: { mediaId: string; alt: string } | null };
  menus: MenuDef[];
  config: Record<string, string | null>;
}

export interface Change {
  kind: "page" | "page-added" | "page-removed" | "settings" | "menus" | "theme" | "brand" | "styles" | "cart";
  label: string;
}

/** A change made outside the site (Stripe, apps) that undo can't take back. */
export interface ExternalChange {
  tool: string;
  label: string;
}

export interface CheckpointView {
  id: string;
  createdAt: string;
  label: string;
  source: string;
  changes: Change[];
  external: ExternalChange[];
  undoes: string | null;
  undoneBy: string | null;
}

const EXTERNAL_TOOLS: Record<string, string> = {
  create_product: "Created a product in Stripe",
  update_product: "Changed a product in Stripe",
  create_checkout_link: "Made a Stripe checkout link",
  create_app: "Created an app",
  update_app: "Changed an app",
  add_record: "Added an app record",
  update_record: "Changed an app record",
  delete_record: "Deleted an app record",
  archive_records: "Archived or restored app records",
  set_stock: "Changed stock in Stripe",
  add_records_to_customers: "Added people to your customers in Stripe",
  save_site_form: "Saved a website form",
  delete_site_form: "Deleted a website form",
};

export class History {
  private db: Db;
  private content: EmDashContent;
  private config: SiteConfig;
  private siteDir: string;

  constructor(opts: { db: Db; content: EmDashContent; config: SiteConfig; siteDir: string }) {
    this.db = opts.db;
    this.content = opts.content;
    this.config = opts.config;
    this.siteDir = opts.siteDir;
  }

  async capture(): Promise<Snapshot> {
    const [pages, settings, menus, config] = await Promise.all([
      this.content.listPages(),
      this.content.getSettings(),
      this.content.getMenus(),
      this.config.get([...KEYS]),
    ]);
    return {
      pages: await Promise.all(pages.map(async (p) => ({ id: p.id, slug: p.slug, title: p.title, revisionId: await this.content.latestRevisionId(p.id) }))),
      settings: { title: settings.title, tagline: settings.tagline, logo: settings.logo ? { mediaId: settings.logo.mediaId, alt: settings.logo.alt } : null },
      menus: menus.map((m) => ({ name: m.name, label: m.label, items: m.items })),
      config,
    };
  }

  /** Records the state before a change. Returns the checkpoint id, or null if the site can't be read. */
  async begin(input: { label: string; source: string; sessionId?: string; undoes?: string }): Promise<string | null> {
    try {
      const snapshot = await this.capture();
      const id = ulid();
      await this.db
        .insertInto("checkpoints")
        .values({
          id,
          created_at: new Date().toISOString(),
          label: input.label.slice(0, 200),
          source: input.source,
          session_id: input.sessionId ?? null,
          snapshot: JSON.stringify(snapshot),
          changes: null,
          external: null,
          undoes: input.undoes ?? null,
          undone_by: null,
        })
        .execute();
      return id;
    } catch {
      return null; // history is best-effort: never block the change itself
    }
  }

  /** Records what the change touched. Checkpoints for changes that touched nothing are dropped. */
  async finish(id: string | null, toolsUsed: string[] = []): Promise<CheckpointView | null> {
    if (!id) return null;
    const row = await this.db.selectFrom("checkpoints").selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return null;
    const changes = diff(JSON.parse(row.snapshot), await this.capture());
    const external = [...new Set(toolsUsed)].filter((t) => t in EXTERNAL_TOOLS).map((tool) => ({ tool, label: EXTERNAL_TOOLS[tool]! }));
    if (changes.length === 0 && external.length === 0) {
      await this.db.deleteFrom("checkpoints").where("id", "=", id).execute();
      return null;
    }
    await this.db.updateTable("checkpoints").set({ changes: JSON.stringify(changes), external: JSON.stringify(external) }).where("id", "=", id).execute();
    return toView({ ...row, changes: JSON.stringify(changes), external: JSON.stringify(external) });
  }

  async list(limit = 100): Promise<CheckpointView[]> {
    const rows = await this.db.selectFrom("checkpoints").selectAll().where("changes", "is not", null).orderBy("created_at", "desc").limit(limit).execute();
    return rows.map(toView);
  }

  /**
   * Puts the site back to how it was before checkpoint `id`. The restore is itself a
   * checkpoint (source "undo"), so it can be undone too (redo).
   */
  async undo(id: string): Promise<CheckpointView | null> {
    const row = await this.db.selectFrom("checkpoints").selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) throw new Error("That change isn't in the history any more");
    const undoId = await this.begin({ label: row.source === "undo" ? `Redo: ${row.label.replace(/^Undo: /, "")}` : `Undo: ${row.label}`, source: "undo", undoes: id });
    await this.restore(JSON.parse(row.snapshot));
    await this.db.updateTable("checkpoints").set({ undone_by: undoId }).where("id", "=", id).execute();
    return this.finish(undoId);
  }

  private async restore(target: Snapshot) {
    const now = await this.capture();
    const wanted = new Map(target.pages.map((p) => [p.id, p]));
    // Pages added since: move them to the trash (restorable in the admin).
    for (const p of now.pages) if (!wanted.has(p.id)) await this.content.deletePage(p.id);
    // Pages changed or removed since: bring back the revision from then.
    for (const p of target.pages) {
      const current = now.pages.find((c) => c.id === p.id);
      if (!current) await this.content.restorePageFromTrash(p.id).catch(() => {});
      if (current?.revisionId === p.revisionId || !p.revisionId) continue;
      const revision = await this.content.getRevision(p.revisionId);
      await this.content.savePage(p.id, { title: revision.title, blocks: revision.blocks });
    }
    if (JSON.stringify(now.settings) !== JSON.stringify(target.settings)) {
      await this.content.updateSettings({ title: target.settings.title, tagline: target.settings.tagline, logo: target.settings.logo });
    }
    if (JSON.stringify(now.menus) !== JSON.stringify(target.menus)) await applyMenus(this.content, this.siteDir, target.menus);
    const changed = Object.fromEntries(Object.entries(target.config ?? {}).filter(([k, v]) => now.config[k] !== v));
    await this.config.set(changed);
  }
}

/** What differs between two snapshots, in merchant terms. */
export function diff(before: Snapshot, after: Snapshot): Change[] {
  const changes: Change[] = [];
  const beforePages = new Map(before.pages.map((p) => [p.id, p]));
  for (const p of after.pages) {
    const b = beforePages.get(p.id);
    if (!b) changes.push({ kind: "page-added", label: `Added the ${p.title} page` });
    else if (b.revisionId !== p.revisionId) changes.push({ kind: "page", label: `${p.title} page` });
  }
  for (const b of before.pages) if (!after.pages.some((p) => p.id === b.id)) changes.push({ kind: "page-removed", label: `Removed the ${b.title} page` });
  if (JSON.stringify(before.settings) !== JSON.stringify(after.settings)) changes.push({ kind: "settings", label: "Store name, tagline or logo" });
  if (JSON.stringify(before.menus) !== JSON.stringify(after.menus)) changes.push({ kind: "menus", label: "Menus" });
  const changed = (key: (typeof KEYS)[number]) => (before.config?.[key] ?? null) !== (after.config?.[key] ?? null);
  if (changed("theme")) changes.push({ kind: "theme", label: "Theme" });
  if (changed("brand") || changed("brand.css")) changes.push({ kind: "brand", label: "Brand colours" });
  if (changed("custom.css")) changes.push({ kind: "styles", label: "Custom styles" });
  if (changed("cart")) changes.push({ kind: "cart", label: "Cart settings" });
  return changes;
}

function toView(row: { id: string; created_at: string; label: string; source: string; changes: string | null; external: string | null; undoes: string | null; undone_by: string | null }): CheckpointView {
  return {
    id: row.id,
    createdAt: row.created_at,
    label: row.label,
    source: row.source,
    changes: row.changes ? JSON.parse(row.changes) : [],
    external: row.external ? JSON.parse(row.external) : [],
    undoes: row.undoes,
    undoneBy: row.undone_by,
  };
}
