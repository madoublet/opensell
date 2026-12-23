// Added by Open Sell: the site's Open Sell settings, kept in the site's own database so they
// work the same locally and on Cloudflare (D1), and change live without a rebuild.
// - opensell_config: key/value settings Open Sell writes (active theme, theme stylesheets,
//   brand and custom CSS, cart drawer, website forms).
// - opensell_submissions: form submissions waiting for Open Sell to collect them, so the
//   site never needs to reach Open Sell.
// Open Sell reads and writes both through /api/opensell/admin with the shared secret.
import { getDb } from "emdash/runtime";

interface ConfigRow {
  key: string;
  value: string;
  updated_at: string;
}

export interface Submission {
  id: string;
  form_id: string;
  data: string;
  created_at: string;
}

// EmDash's Kysely instance is typed for its own tables; these two are Open Sell's.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

let ready: Promise<void> | null = null;

async function db(): Promise<AnyDb> {
  const d = (await getDb()) as AnyDb;
  ready ??= createTables(d).catch((err) => {
    ready = null;
    throw err;
  });
  await ready;
  return d;
}

async function createTables(d: AnyDb) {
  await d.schema
    .createTable("opensell_config")
    .ifNotExists()
    .addColumn("key", "text", (c: AnyDb) => c.primaryKey())
    .addColumn("value", "text", (c: AnyDb) => c.notNull())
    .addColumn("updated_at", "text", (c: AnyDb) => c.notNull())
    .execute();
  await d.schema
    .createTable("opensell_submissions")
    .ifNotExists()
    .addColumn("id", "text", (c: AnyDb) => c.primaryKey())
    .addColumn("form_id", "text", (c: AnyDb) => c.notNull())
    .addColumn("data", "text", (c: AnyDb) => c.notNull())
    .addColumn("created_at", "text", (c: AnyDb) => c.notNull())
    .addColumn("claim", "text")
    .addColumn("claimed_at", "text")
    .execute();
  // Tables created before claims existed: add the columns (SQLite has no ADD COLUMN IF NOT EXISTS).
  for (const col of ["claim", "claimed_at"]) {
    await d.schema.alterTable("opensell_submissions").addColumn(col, "text").execute().catch(() => {});
  }
}

export interface SiteConfig {
  get(key: string): string | null;
  json<T>(key: string): T | null;
  /** A short version tag for a key, for cache-busting URLs. */
  stamp(key: string): string | null;
}

let cache: { at: number; rows: Map<string, ConfigRow> } | null = null;

/** All settings, re-read at most once a second per server instance. */
export async function siteConfig(): Promise<SiteConfig> {
  if (!cache || Date.now() - cache.at > 1000) {
    const rows = (await (await db()).selectFrom("opensell_config").selectAll().execute()) as ConfigRow[];
    cache = { at: Date.now(), rows: new Map(rows.map((r) => [r.key, r])) };
  }
  const rows = cache.rows;
  return {
    get: (key) => rows.get(key)?.value ?? null,
    json: <T>(key: string) => {
      const v = rows.get(key)?.value;
      if (!v) return null;
      try {
        return JSON.parse(v) as T;
      } catch {
        return null;
      }
    },
    stamp: (key) => {
      const r = rows.get(key);
      return r ? Date.parse(r.updated_at).toString(36) : null;
    },
  };
}

export async function readConfig(keys?: string[]): Promise<Record<string, string>> {
  let q = (await db()).selectFrom("opensell_config").select(["key", "value"]);
  if (keys?.length) q = q.where("key", "in", keys);
  const rows = (await q.execute()) as Pick<ConfigRow, "key" | "value">[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Sets (or, with null, removes) settings. */
export async function writeConfig(entries: Record<string, string | null>) {
  const d = await db();
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(entries)) {
    if (value === null) await d.deleteFrom("opensell_config").where("key", "=", key).execute();
    else
      await d
        .insertInto("opensell_config")
        .values({ key, value, updated_at: now })
        .onConflict((oc: AnyDb) => oc.column("key").doUpdateSet({ value, updated_at: now }))
        .execute();
  }
  cache = null;
}

export async function queueSubmission(formId: string, data: Record<string, unknown>) {
  const id = `${Date.now().toString(36)}-${crypto.randomUUID()}`;
  await (await db())
    .insertInto("opensell_submissions")
    .values({ id, form_id: formId, data: JSON.stringify(data), created_at: new Date().toISOString() })
    .execute();
}

/**
 * Hands out queued submissions to one collector at a time: each returned submission is claimed
 * for a minute, so a second Open Sell (or an overlapping run) can't save it again. Claimed
 * submissions that aren't acknowledged within the minute are handed out again.
 */
export async function claimSubmissions(limit = 50): Promise<Submission[]> {
  const d = await db();
  const claim = crypto.randomUUID();
  const now = new Date();
  const expired = new Date(now.getTime() - 60_000).toISOString();
  const ids = (
    (await d
      .selectFrom("opensell_submissions")
      .select("id")
      .where((eb: AnyDb) => eb.or([eb("claim", "is", null), eb("claimed_at", "<", expired)]))
      .orderBy("id")
      .limit(limit)
      .execute()) as { id: string }[]
  ).map((r) => r.id);
  if (ids.length === 0) return [];
  // Only rows still unclaimed (or expired) are taken, so two concurrent claims never share a row.
  await d
    .updateTable("opensell_submissions")
    .set({ claim, claimed_at: now.toISOString() })
    .where("id", "in", ids)
    .where((eb: AnyDb) => eb.or([eb("claim", "is", null), eb("claimed_at", "<", expired)]))
    .execute();
  return d.selectFrom("opensell_submissions").select(["id", "form_id", "data", "created_at"]).where("claim", "=", claim).orderBy("id").execute();
}

export async function removeSubmissions(ids: string[]) {
  if (ids.length) await (await db()).deleteFrom("opensell_submissions").where("id", "in", ids).execute();
}

/** True when the request carries Open Sell's shared secret (OPENSELL_SECRET in the site's env). */
export function fromOpenSell(request: Request): boolean {
  const expected = process.env.OPENSELL_SECRET;
  const given = request.headers.get("x-opensell-secret");
  if (!expected || !given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export interface PublicForm {
  id: string;
  submitLabel: string;
  successMessage: string;
  consentLabel?: string | null; // optional marketing opt-in checkbox (submitted as _marketing)
  fields: { slug: string; label: string; type: string; widget?: string; options?: string[]; required?: boolean }[];
}
