import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect, type Dialect } from "kysely";
import { Migrator, type Migration } from "kysely/migration";
import type { Database } from "./schema.ts";

export type { Database } from "./schema.ts";
export type Db = Kysely<Database>;

/**
 * Portability rule: everything here must run unchanged on SQLite, D1, libSQL and
 * Postgres (the databases EmDash supports). So: text ULID primary keys, ISO-8601
 * text timestamps, booleans as 0/1 integers, JSON as text, and no dialect-specific
 * SQL. Moving to another provider means passing a different Kysely dialect here.
 */
export function createDb(dialect: Dialect): Db {
  return new Kysely<Database>({ dialect });
}

/** Local/self-hosted default: a SQLite file. */
export function openSqlite(path: string): Db {
  return createDb(new SqliteDialect({ database: new SQLite(path) }));
}

// Migrations are append-only: real databases exist now, so never edit one that has shipped.
const migrations: Record<string, Migration> = {
  "0001_init": {
    async up(db) {
      await db.schema
        .createTable("inbox_items")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("source", "text", (c) => c.notNull())
        .addColumn("external_id", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("body", "text")
        .addColumn("amount", "integer")
        .addColumn("currency", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("read_at", "text")
        .addUniqueConstraint("inbox_items_source_external_id", ["source", "external_id"])
        .execute();

      await db.schema
        .createTable("agent_sessions")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("provider", "text", (c) => c.notNull())
        .addColumn("transcript", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("custom_apps")
        .addColumn("slug", "text", (c) => c.primaryKey())
        .addColumn("definition", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
    },
  },
  "0002_ai_usage": {
    async up(db) {
      await db.schema
        .createTable("ai_usage")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("session_id", "text", (c) => c.notNull())
        .addColumn("provider", "text", (c) => c.notNull())
        .addColumn("model", "text", (c) => c.notNull())
        .addColumn("input_tokens", "integer", (c) => c.notNull())
        .addColumn("output_tokens", "integer", (c) => c.notNull())
        .addColumn("cost_usd", "real") // null when the provider's pricing is unknown
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("ai_usage_session").on("ai_usage").column("session_id").execute();
      await db.schema.createIndex("ai_usage_created").on("ai_usage").column("created_at").execute();
    },
  },
  "0003_site_forms": {
    async up(db) {
      await db.schema
        .createTable("site_forms")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("definition", "text", (c) => c.notNull()) // SiteFormDef JSON
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
    },
  },
  "0004_ai_usage_agent": {
    async up(db) {
      // Which agent made the call: assistant, builder or designer.
      await db.schema.alterTable("ai_usage").addColumn("agent", "text", (c) => c.notNull().defaultTo("assistant")).execute();
    },
  },
  "0005_checkpoints": {
    async up(db) {
      // The state before each change (agent turn, settings save, undo), for undo and history.
      await db.schema
        .createTable("checkpoints")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("label", "text", (c) => c.notNull())
        .addColumn("source", "text", (c) => c.notNull()) // agent | settings | undo
        .addColumn("session_id", "text")
        .addColumn("snapshot", "text", (c) => c.notNull()) // JSON: state before the change
        .addColumn("changes", "text") // JSON: what the change touched (null while it's running)
        .addColumn("external", "text") // JSON: changes outside the site that undo can't reverse
        .addColumn("undoes", "text") // for an undo: the checkpoint it reverted
        .addColumn("undone_by", "text") // set when this change has been undone
        .execute();
      await db.schema.createIndex("checkpoints_created").on("checkpoints").column("created_at").execute();
    },
  },
  "0006_app_archive_and_customers": {
    async up(db) {
      // Every app table gets two system columns: when a record was archived, and the
      // commerce customer (e.g. Stripe cus_…) it was added to. New apps get them on creation.
      const apps = await db.selectFrom("custom_apps").select("slug").execute();
      const tables = new Map((await db.introspection.getTables()).map((t) => [t.name, new Set(t.columns.map((c) => c.name))]));
      for (const { slug } of apps) {
        const cols = tables.get(`app_${slug}`);
        if (!cols) continue;
        if (!cols.has("archived_at")) await db.schema.alterTable(`app_${slug}`).addColumn("archived_at", "text").execute();
        if (!cols.has("customer_id")) await db.schema.alterTable(`app_${slug}`).addColumn("customer_id", "text").execute();
      }
    },
  },
};

export async function migrate(db: Db): Promise<void> {
  const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error;
}
