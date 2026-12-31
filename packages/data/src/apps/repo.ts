import type { Kysely } from "kysely";
import { ulid } from "../db/ids.ts";
import type { Db } from "../db/index.ts";
import {
  AppDefinitionError,
  AppDefSchema,
  recordSchema,
  validateAppDef,
  type AppDef,
  type FieldDef,
  type FieldType,
} from "./schema.ts";

export type RecordValue = string | number | boolean | null;

export interface AppRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null; // archived records are hidden from views (and counts) until restored
  customerId: string | null; // the commerce customer this record was added to
  values: Record<string, RecordValue>;
}

/** Which records a bulk action applies to. Every condition given must match. */
export interface RecordFilter {
  ids?: string[];
  /** Created more than this many days ago. */
  olderThanDays?: number;
  /** Field values that must match exactly, e.g. { reg_status: "Not selected" }. */
  where?: Record<string, string | number | boolean>;
  /** Include already-archived records (for restoring). */
  archived?: boolean;
}

/** Fields that may change on an existing app. Fields can be added or edited, never removed or retyped. */
export type AppPatch = Partial<Pick<AppDef, "label" | "labelSingular" | "icon" | "view" | "tiles" | "fields" | "publish">>;

/** An app's published records, as the website sees them: only the published fields. */
export interface PublicCollection {
  slug: string;
  label: string;
  labelSingular: string;
  fields: Pick<FieldDef, "slug" | "label" | "type" | "widget" | "options">[];
  records: { id: string; createdAt: string; values: Record<string, RecordValue> }[];
}

// Slugs are validated against /^[a-z][a-z0-9_]*$/ (and a reserved list) before reaching SQL.
// As in EmDash, each field's slug is its column name.
const tableName = (slug: string) => `app_${slug}`;

function columnType(type: FieldType) {
  if (type === "number") return "real" as const;
  if (type === "integer" || type === "boolean") return "integer" as const;
  return "text" as const;
}

export class AppsRepo {
  /** App tables are created at runtime, so they're queried without static types. */
  private dyn: Kysely<any>;
  private db: Db;

  constructor(db: Db) {
    this.db = db;
    this.dyn = db as unknown as Kysely<any>;
  }

  async list(): Promise<AppDef[]> {
    const rows = await this.db.selectFrom("custom_apps").select("definition").orderBy("created_at").execute();
    return rows.map((r) => JSON.parse(r.definition) as AppDef);
  }

  async get(slug: string): Promise<AppDef | null> {
    const row = await this.db.selectFrom("custom_apps").select("definition").where("slug", "=", slug).executeTakeFirst();
    return row ? (JSON.parse(row.definition) as AppDef) : null;
  }

  async create(input: unknown): Promise<AppDef> {
    const def = AppDefSchema.parse(input);
    validateAppDef(def);
    if (await this.get(def.slug)) throw new AppDefinitionError([`an app called "${def.slug}" already exists`]);

    await this.db.transaction().execute(async (trx) => {
      const now = new Date().toISOString();
      await trx
        .insertInto("custom_apps")
        .values({ slug: def.slug, definition: JSON.stringify(def), created_at: now, updated_at: now })
        .execute();
      let table = (trx as unknown as Kysely<any>).schema
        .createTable(tableName(def.slug))
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addColumn("archived_at", "text")
        .addColumn("customer_id", "text");
      for (const f of def.fields) table = table.addColumn(f.slug, columnType(f.type));
      await table.execute();
    });
    return def;
  }

  /** `system` lets Open Sell change apps it manages (built-in reviews); nobody else can. */
  async update(slug: string, patch: AppPatch, opts: { system?: boolean } = {}): Promise<AppDef> {
    const current = await this.require(slug);
    if (current.managed && !opts.system) throw new Error(`${current.label} is built into Open Sell; change it in Settings instead`);
    const merged = mergeFields(current.fields, patch.fields ?? []);
    const def = AppDefSchema.parse({ ...current, ...patch, slug, fields: merged.fields });
    validateAppDef(def);

    await this.db.transaction().execute(async (trx) => {
      for (const f of merged.added) {
        await (trx as unknown as Kysely<any>).schema.alterTable(tableName(slug)).addColumn(f.slug, columnType(f.type)).execute();
      }
      await trx
        .updateTable("custom_apps")
        .set({ definition: JSON.stringify(def), updated_at: new Date().toISOString() })
        .where("slug", "=", slug)
        .execute();
    });
    return def;
  }

  /** Removes an app and all its records. Website forms that saved into it stop accepting submissions. */
  async delete(slug: string): Promise<void> {
    const current = await this.require(slug);
    if (current.managed) throw new Error(`${current.label} is built into Open Sell; turn it off in Settings instead`);
    await this.db.transaction().execute(async (trx) => {
      await (trx as unknown as Kysely<any>).schema.dropTable(tableName(slug)).ifExists().execute();
      await trx.deleteFrom("custom_apps").where("slug", "=", slug).execute();
    });
  }

  /** Newest first. Archived records are left out unless `archived` is true (only archived) or "all". */
  async listRecords(slug: string, opts: { limit?: number; archived?: boolean | "all" } = {}): Promise<AppRecord[]> {
    const def = await this.require(slug);
    let q = this.dyn.selectFrom(tableName(slug)).selectAll();
    if (opts.archived === true) q = q.where("archived_at", "is not", null);
    else if (opts.archived !== "all") q = q.where("archived_at", "is", null);
    const rows = await q
      .orderBy("id", "desc") // ULIDs sort by creation time
      .limit(opts.limit ?? 500)
      .execute();
    return rows.map((r) => toRecord(def.fields, r));
  }

  /** Every app's published records (apps without `publish` are left out). */
  async publicCollections(): Promise<Record<string, PublicCollection>> {
    const out: Record<string, PublicCollection> = {};
    for (const def of await this.list()) {
      const p = def.publish;
      if (!p) continue;
      let q = this.dyn.selectFrom(tableName(def.slug)).selectAll().where("archived_at", "is", null);
      for (const w of p.where) q = q.where(w.field, "=", typeof w.equals === "boolean" ? (w.equals ? 1 : 0) : w.equals);
      const rows = await q.orderBy("id", p.sort === "oldest" ? "asc" : "desc").limit(p.limit).execute();
      const fields = p.fields.map((slug) => def.fields.find((f) => f.slug === slug)!).filter(Boolean);
      out[def.slug] = {
        slug: def.slug,
        label: def.label,
        labelSingular: def.labelSingular,
        fields: fields.map(({ slug, label, type, widget, options }) => ({ slug, label, type, widget, options })),
        records: rows.map((r) => {
          const rec = toRecord(fields, r);
          return { id: rec.id, createdAt: rec.createdAt, values: rec.values };
        }),
      };
    }
    return out;
  }

  /** Archives (or with `archive: false`, restores) the matching records. Returns how many changed. */
  async archiveRecords(slug: string, filter: RecordFilter, archive = true): Promise<number> {
    const ids = await this.matchingIds(slug, { ...filter, archived: !archive });
    if (ids.length === 0) return 0;
    const now = new Date().toISOString();
    let changed = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const result = await this.dyn
        .updateTable(tableName(slug))
        .set({ archived_at: archive ? now : null, updated_at: now })
        .where("id", "in", ids.slice(i, i + 200))
        .executeTakeFirst();
      changed += Number(result.numUpdatedRows);
    }
    return changed;
  }

  /** Ids of records matching the filter (unarchived only, unless `filter.archived`). */
  async matchingIds(slug: string, filter: RecordFilter): Promise<string[]> {
    const def = await this.require(slug);
    let q = this.dyn.selectFrom(tableName(slug)).select("id");
    q = filter.archived ? q.where("archived_at", "is not", null) : q.where("archived_at", "is", null);
    if (filter.ids) {
      if (filter.ids.length === 0) return [];
      q = q.where("id", "in", filter.ids);
    }
    if (filter.olderThanDays !== undefined) {
      q = q.where("created_at", "<", new Date(Date.now() - filter.olderThanDays * 86_400_000).toISOString());
    }
    for (const [slugName, value] of Object.entries(filter.where ?? {})) {
      const field = def.fields.find((f) => f.slug === slugName);
      if (!field) throw new Error(`${def.label} has no field "${slugName}"`);
      q = q.where(slugName, "=", field.type === "boolean" ? (value ? 1 : 0) : value);
    }
    return (await q.execute()).map((r: { id: unknown }) => String(r.id));
  }

  /** Records which commerce customer a record was added to. */
  async linkCustomer(slug: string, id: string, customerId: string): Promise<void> {
    await this.require(slug);
    await this.dyn.updateTable(tableName(slug)).set({ customer_id: customerId }).where("id", "=", id).execute();
  }

  async getRecord(slug: string, id: string): Promise<AppRecord | null> {
    const def = await this.require(slug);
    const row = await this.dyn.selectFrom(tableName(slug)).selectAll().where("id", "=", id).executeTakeFirst();
    return row ? toRecord(def.fields, row) : null;
  }

  async createRecord(slug: string, values: unknown): Promise<AppRecord> {
    const def = await this.require(slug);
    const parsed = recordSchema(def.fields, "create").parse(values);
    const now = new Date().toISOString();
    const id = ulid();
    await this.dyn
      .insertInto(tableName(slug))
      .values({ ...toColumns(def.fields, parsed), id, created_at: now, updated_at: now })
      .execute();
    return (await this.getRecord(slug, id))!;
  }

  async updateRecord(slug: string, id: string, values: unknown): Promise<AppRecord> {
    const def = await this.require(slug);
    const parsed = recordSchema(def.fields, "update").parse(values);
    const missingRequired = def.fields.filter((f) => f.required && parsed[f.slug] === null).map((f) => f.label);
    if (missingRequired.length) throw new Error(`${missingRequired.join(", ")} can't be empty`);
    const result = await this.dyn
      .updateTable(tableName(slug))
      .set({ ...toColumns(def.fields, parsed), updated_at: new Date().toISOString() })
      .where("id", "=", id)
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) throw new Error(`No ${def.labelSingular} with id ${id}`);
    return (await this.getRecord(slug, id))!;
  }

  async deleteRecord(slug: string, id: string): Promise<void> {
    const def = await this.require(slug);
    const result = await this.dyn.deleteFrom(tableName(slug)).where("id", "=", id).executeTakeFirst();
    if (Number(result.numDeletedRows) === 0) throw new Error(`No ${def.labelSingular} with id ${id}`);
  }

  private async require(slug: string): Promise<AppDef> {
    const def = await this.get(slug);
    if (!def) throw new Error(`No app called "${slug}"`);
    return def;
  }
}

function mergeFields(current: FieldDef[], incoming: FieldDef[]) {
  const fields = [...current];
  const added: FieldDef[] = [];
  for (const f of incoming) {
    const i = fields.findIndex((c) => c.slug === f.slug);
    if (i === -1) {
      fields.push(f);
      added.push(f);
    } else if (fields[i]!.type !== f.type) {
      throw new AppDefinitionError([`field "${f.slug}" is a ${fields[i]!.type} field and can't change type`]);
    } else {
      fields[i] = f;
    }
  }
  return { fields, added };
}

function toColumns(fields: FieldDef[], values: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (!(f.slug in values)) continue;
    const v = values[f.slug];
    out[f.slug] = f.type === "boolean" && v != null ? (v ? 1 : 0) : (v ?? null);
  }
  return out;
}

function toRecord(fields: FieldDef[], row: Record<string, unknown>): AppRecord {
  const values: Record<string, RecordValue> = {};
  for (const f of fields) {
    const v = row[f.slug] as RecordValue | undefined;
    values[f.slug] = f.type === "boolean" && v != null ? Number(v) === 1 : (v ?? null);
  }
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    archivedAt: row.archived_at == null ? null : String(row.archived_at),
    customerId: row.customer_id == null ? null : String(row.customer_id),
    values,
  };
}
