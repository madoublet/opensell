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
};

export async function migrate(db: Db): Promise<void> {
  const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error;
}
