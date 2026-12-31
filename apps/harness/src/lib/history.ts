import { ulid, type Db } from "@opensell/data";
import type { SiteSnapshot, SiteStore } from "@opensell/site";

/**
 * Checkpoints: the website's state before each change (an agent turn, a settings save, an
 * undo), so any change can be undone and the history browsed. The website is a handful of
 * small JSON files (SiteStore), so a snapshot is simply all of them. Stripe products and app
 * records are outside this and are reported, not reverted.
 */

export type Snapshot = SiteSnapshot;

export interface Change {
  kind: "page" | "page-added" | "page-removed" | "settings" | "menus" | "theme" | "brand" | "cart";
  label: string;
}

/** A change made outside the site (the payment provider, apps) that undo can't take back. */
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
  legacy: boolean; // made on the previous (EmDash) website: shown, but can't be undone
}

const EXTERNAL_TOOLS: Record<string, string> = {
  create_product: "Created a product",
  update_product: "Changed a product",
  create_checkout_link: "Made a checkout link",
  create_app: "Created an app",
  update_app: "Changed an app",
  delete_app: "Removed an app and its records",
  add_record: "Added an app record",
  update_record: "Changed an app record",
  delete_record: "Deleted an app record",
  archive_records: "Archived or restored app records",
  set_stock: "Changed stock",
  create_discount: "Created a discount code",
  set_discount_active: "Turned a discount code on or off",
  add_records_to_customers: "Added people to your customers",
  save_site_form: "Saved a website form",
  delete_site_form: "Deleted a website form",
};

export class History {
  private db: Db;
  private store: SiteStore;

  constructor(opts: { db: Db; store: SiteStore }) {
    this.db = opts.db;
    this.store = opts.store;
  }

  capture(): Promise<Snapshot> {
    return this.store.snapshot();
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
    const target = JSON.parse(row.snapshot) as Snapshot;
    if (!("site" in target)) throw new Error("That change was made on the previous website and can't be undone");
    const undoId = await this.begin({ label: row.source === "undo" ? `Redo: ${row.label.replace(/^Undo: /, "")}` : `Undo: ${row.label}`, source: "undo", undoes: id });
    await this.store.restore(target);
    await this.db.updateTable("checkpoints").set({ undone_by: undoId }).where("id", "=", id).execute();
    return this.finish(undoId);
  }
}

/** What differs between two snapshots, in merchant terms. Snapshots from the previous website count as no change. */
export function diff(before: Snapshot, after: Snapshot): Change[] {
  if (!("site" in before) || !("site" in after)) return [];
  const changes: Change[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const beforePages = new Map(before.pages.map((p) => [p.slug, p]));
  for (const p of after.pages) {
    const b = beforePages.get(p.slug);
    if (!b) changes.push({ kind: "page-added", label: `Added the ${p.title} page` });
    else if (!same(b, p)) changes.push({ kind: "page", label: `${p.title} page` });
  }
  for (const b of before.pages) if (!after.pages.some((p) => p.slug === b.slug)) changes.push({ kind: "page-removed", label: `Removed the ${b.title} page` });
  const s0 = before.site;
  const s1 = after.site;
  if (!same([s0.title, s0.tagline, s0.logo, s0.announcement], [s1.title, s1.tagline, s1.logo, s1.announcement])) changes.push({ kind: "settings", label: "Store name, tagline, logo or announcement" });
  if (!same(s0.favicon, s1.favicon)) changes.push({ kind: "settings", label: "Browser icon" });
  if (!same([s0.email, s0.social, s0.aiCrawlers], [s1.email, s1.social, s1.aiCrawlers])) changes.push({ kind: "settings", label: "Contact, social links or AI access" });
  if (!same(s0.thankYou, s1.thankYou)) changes.push({ kind: "settings", label: "Thank-you page" });
  // Anything else in the site settings (so new settings never slip past undo unnoticed).
  const known = ["title", "tagline", "logo", "announcement", "favicon", "email", "social", "aiCrawlers", "thankYou", "navigation", "theme", "brand", "cart"];
  const rest = (x: typeof s0) => Object.fromEntries(Object.entries(x).filter(([k]) => !known.includes(k)));
  if (!same(rest(s0), rest(s1))) changes.push({ kind: "settings", label: "Site settings" });
  if (!same(s0.navigation, s1.navigation)) changes.push({ kind: "menus", label: "Navigation" });
  if (s0.theme !== s1.theme) changes.push({ kind: "theme", label: "Theme" });
  if (!same(s0.brand, s1.brand)) changes.push({ kind: "brand", label: "Brand colours" });
  if (!same(s0.cart, s1.cart)) changes.push({ kind: "cart", label: "Cart settings" });
  return changes;
}

function toView(row: { id: string; created_at: string; label: string; source: string; snapshot: string; changes: string | null; external: string | null; undoes: string | null; undone_by: string | null }): CheckpointView {
  return {
    id: row.id,
    createdAt: row.created_at,
    label: row.label,
    source: row.source,
    changes: row.changes ? JSON.parse(row.changes) : [],
    external: row.external ? JSON.parse(row.external) : [],
    undoes: row.undoes,
    undoneBy: row.undone_by,
    legacy: !row.snapshot.startsWith('{"site"'),
  };
}
