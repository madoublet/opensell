import type { AssistantLogEntry, SiteData, StatRow, Submission } from "@opensell/site/backend";

interface D1Result<T> {
  results: T[];
}
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<unknown>;
  all<T>(): Promise<D1Result<T>>;
  first<T>(): Promise<T | null>;
}
export interface D1Database {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

// The tables match the previous (EmDash-based) site's, so history carries over.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS opensell_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS opensell_submissions (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, claim TEXT, claimed_at TEXT)",
  "CREATE TABLE IF NOT EXISTS opensell_stats (day TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, kind, key))",
  "CREATE TABLE IF NOT EXISTS opensell_visitors (day TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (day, hash))",
  // The shopping assistant's answers (emails and order numbers blanked out), kept 30 days.
  "CREATE TABLE IF NOT EXISTS opensell_assistant (id TEXT PRIMARY KEY, at TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, tools TEXT NOT NULL, cost_micro INTEGER NOT NULL)",
];

/** The site's data in Cloudflare D1 (SQLite). Make one per isolate: it creates the tables once. */
export function d1Data(db: D1Database): SiteData {
  let ready: Promise<unknown> | null = null;
  return {
    ensure: async () => void (await (ready ??= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((err) => ((ready = null), Promise.reject(err))))),
    async getConfig() {
      const rows = (await db.prepare("SELECT key, value FROM opensell_config").all<{ key: string; value: string }>()).results;
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    async setConfig(entries) {
      const now = new Date().toISOString();
      const statements = Object.entries(entries).map(([key, value]) =>
        value === null
          ? db.prepare("DELETE FROM opensell_config WHERE key = ?").bind(key)
          : db.prepare("INSERT INTO opensell_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(key, value, now),
      );
      if (statements.length) await db.batch(statements);
    },
    async addSubmission(s) {
      await db.prepare("INSERT INTO opensell_submissions (id, form_id, data, created_at) VALUES (?, ?, ?, ?)").bind(s.id, s.form_id, s.data, s.created_at).run();
    },
    async claimSubmissions(limit) {
      const claim = crypto.randomUUID();
      const now = new Date();
      const expired = new Date(now.getTime() - 60_000).toISOString();
      await db
        .prepare(`UPDATE opensell_submissions SET claim = ?, claimed_at = ? WHERE id IN (SELECT id FROM opensell_submissions WHERE claim IS NULL OR claimed_at < ? ORDER BY id LIMIT ${Math.floor(limit)})`)
        .bind(claim, now.toISOString(), expired)
        .run();
      return (await db.prepare("SELECT id, form_id, data, created_at FROM opensell_submissions WHERE claim = ? ORDER BY id").bind(claim).all<Submission>()).results;
    },
    async deleteSubmissions(ids) {
      await db.prepare(`DELETE FROM opensell_submissions WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).run();
    },
    async addStats(day, increments) {
      await db.batch(
        increments.map(({ kind, key, n }) =>
          db.prepare("INSERT INTO opensell_stats (day, kind, key, count) VALUES (?, ?, ?, ?) ON CONFLICT(day, kind, key) DO UPDATE SET count = count + excluded.count").bind(day, kind, key, n),
        ),
      );
    },
    async stats(since) {
      const rows = await db.prepare("SELECT day, kind, key, count FROM opensell_stats WHERE day >= ?").bind(since).all<StatRow>();
      const visitors = await db.prepare("SELECT day, COUNT(*) AS count FROM opensell_visitors WHERE day >= ? GROUP BY day").bind(since).all<{ day: string; count: number }>();
      return { rows: rows.results, visitors: visitors.results.map((v) => ({ day: v.day, count: Number(v.count) })) };
    },
    async addVisitor(day, hash) {
      await db.prepare("INSERT OR IGNORE INTO opensell_visitors (day, hash) VALUES (?, ?)").bind(day, hash).run();
    },
    async logAssistant(e) {
      await db.prepare("INSERT INTO opensell_assistant (id, at, question, answer, tools, cost_micro) VALUES (?, ?, ?, ?, ?, ?)").bind(e.id, e.at, e.question, e.answer, e.tools, e.cost_micro).run();
    },
    async assistantLog(limit) {
      return (await db.prepare(`SELECT id, at, question, answer, tools, cost_micro FROM opensell_assistant ORDER BY at DESC LIMIT ${Math.floor(limit)}`).all<AssistantLogEntry>()).results;
    },
    async prune(kind) {
      if (kind === "visitors") await db.prepare("DELETE FROM opensell_visitors WHERE day < ?").bind(new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10)).run();
      else await db.prepare("DELETE FROM opensell_assistant WHERE at < ?").bind(new Date(Date.now() - 30 * 86_400_000).toISOString()).run();
    },
  };
}
