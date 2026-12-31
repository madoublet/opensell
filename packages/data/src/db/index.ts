import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect, type Dialect } from "kysely";
import { Migrator, type Migration } from "kysely/migration";
import type { Database } from "./schema.ts";

export type { Database } from "./schema.ts";
export type Db = Kysely<Database>;

/**
 * Portability rule: everything here must run unchanged on SQLite, D1, libSQL and
 * Postgres. So: text ULID primary keys, ISO-8601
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
  "0007_mcp_apps": {
    async up(db) {
      // Installed third-party apps (MCP servers, docs/apps.md): the approved manifest and what was pinned at consent.
      await db.schema
        .createTable("mcp_app_installs")
        .addColumn("app_id", "text", (c) => c.primaryKey()) // the manifest's reverse-DNS id
        .addColumn("install_id", "text", (c) => c.notNull()) // ULID; the assertion's issuer
        .addColumn("manifest_url", "text", (c) => c.notNull())
        .addColumn("manifest", "text", (c) => c.notNull()) // JSON: the approved manifest
        .addColumn("manifest_hash", "text", (c) => c.notNull())
        .addColumn("tools", "text", (c) => c.notNull()) // JSON: pinned tools (description, schema, hash, ui)
        .addColumn("scopes", "text", (c) => c.notNull()) // JSON: granted scopes
        .addColumn("site_id", "text", (c) => c.notNull()) // pairwise id for this app
        .addColumn("keys", "text", (c) => c.notNull()) // the install's key pair, encrypted
        .addColumn("publisher_key", "text") // pinned publisher key thumbprint; null when unsigned
        .addColumn("status", "text", (c) => c.notNull()) // active | paused | off
        .addColumn("status_reason", "text")
        .addColumn("pending", "text") // JSON: a newer manifest waiting for approval
        .addColumn("installed_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addColumn("checked_at", "text")
        .addColumn("unreachable_since", "text")
        .execute();
      // Every call to an app (arguments hashed, never stored).
      await db.schema
        .createTable("mcp_app_calls")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("app_id", "text", (c) => c.notNull())
        .addColumn("tool", "text", (c) => c.notNull())
        .addColumn("origin", "text", (c) => c.notNull()) // assistant | screen | island | system
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("args_hash", "text", (c) => c.notNull())
        .addColumn("result_bytes", "integer", (c) => c.notNull())
        .addColumn("outcome", "text", (c) => c.notNull()) // ok | error | refused
        .addColumn("detail", "text")
        .addColumn("ms", "integer", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("mcp_app_calls_app").on("mcp_app_calls").columns(["app_id", "created_at"]).execute();
      // The last good render of each island, so a slow or failing app never breaks a publish.
      await db.schema
        .createTable("mcp_app_islands")
        .addColumn("key", "text", (c) => c.primaryKey()) // islandKey(): app/island[/product]
        .addColumn("app_id", "text", (c) => c.notNull())
        .addColumn("content", "text") // JSON IslandContent, images already copied into media
        .addColumn("rendered_at", "text") // when content was last rendered successfully
        .addColumn("attempted_at", "text", (c) => c.notNull())
        .addColumn("error", "text")
        .execute();
    },
  },
};

export async function migrate(db: Db): Promise<void> {
  const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error;
}
