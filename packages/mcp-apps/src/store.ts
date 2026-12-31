import { ulid, type Db } from "@opensell/data";
import type { IslandContent } from "@opensell/site";
import type { Manifest } from "./manifest.ts";
import type { Scope } from "./scopes.ts";

/** A tool as the app's server described it at consent. Calls are refused if the live one differs. */
export interface PinnedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  schemaHash: string;
  /** MCP Apps visibility: "model" tools may be offered to the assistant, "app" tools called from the app's screens. */
  visibility: ("model" | "app")[];
  /** The MCP Apps UI resource this tool shows, when it has one. */
  resourceUri: string | null;
}

export type InstallStatus = "active" | "paused" | "off";

/** A newer manifest that widens what the app can do, waiting for the merchant. */
export interface PendingUpdate {
  manifest: Manifest;
  manifestHash: string;
  tools: Record<string, PinnedTool>;
  widened: string[];
  publisherKey: string | null;
}

export interface Install {
  appId: string;
  installId: string;
  manifestUrl: string;
  manifest: Manifest;
  manifestHash: string;
  tools: Record<string, PinnedTool>;
  scopes: Scope[];
  siteId: string;
  keys: string; // sealed InstallKeys JSON
  publisherKey: string | null;
  status: InstallStatus;
  statusReason: string | null;
  pending: PendingUpdate | null;
  installedAt: string;
  updatedAt: string;
  checkedAt: string | null;
  unreachableSince: string | null;
}

export type CallOrigin = "assistant" | "screen" | "island" | "system";

export interface CallLogEntry {
  id: string;
  appId: string;
  tool: string;
  origin: CallOrigin;
  createdAt: string;
  argsHash: string;
  resultBytes: number;
  outcome: "ok" | "error" | "refused";
  detail: string | null;
  ms: number;
}

export interface IslandRender {
  key: string;
  appId: string;
  content: IslandContent | null;
  renderedAt: string | null;
  attemptedAt: string;
  error: string | null;
}

type InstallRow = Awaited<ReturnType<AppStore["rows"]>>[number];

/** Installed apps, their call log and island renders, in Open Sell's own (portable) database. */
export class AppStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  private rows() {
    return this.db.selectFrom("mcp_app_installs").selectAll().orderBy("installed_at").execute();
  }

  private static toInstall(r: InstallRow): Install {
    return {
      appId: r.app_id,
      installId: r.install_id,
      manifestUrl: r.manifest_url,
      manifest: JSON.parse(r.manifest),
      manifestHash: r.manifest_hash,
      tools: JSON.parse(r.tools),
      scopes: JSON.parse(r.scopes),
      siteId: r.site_id,
      keys: r.keys,
      publisherKey: r.publisher_key,
      status: r.status as InstallStatus,
      statusReason: r.status_reason,
      pending: r.pending ? JSON.parse(r.pending) : null,
      installedAt: r.installed_at,
      updatedAt: r.updated_at,
      checkedAt: r.checked_at,
      unreachableSince: r.unreachable_since,
    };
  }

  async list(): Promise<Install[]> {
    return (await this.rows()).map(AppStore.toInstall);
  }

  async get(appId: string): Promise<Install | null> {
    const r = await this.db.selectFrom("mcp_app_installs").selectAll().where("app_id", "=", appId).executeTakeFirst();
    return r ? AppStore.toInstall(r) : null;
  }

  async save(i: Install): Promise<void> {
    const row = {
      app_id: i.appId,
      install_id: i.installId,
      manifest_url: i.manifestUrl,
      manifest: JSON.stringify(i.manifest),
      manifest_hash: i.manifestHash,
      tools: JSON.stringify(i.tools),
      scopes: JSON.stringify(i.scopes),
      site_id: i.siteId,
      keys: i.keys,
      publisher_key: i.publisherKey,
      status: i.status,
      status_reason: i.statusReason,
      pending: i.pending ? JSON.stringify(i.pending) : null,
      installed_at: i.installedAt,
      updated_at: new Date().toISOString(),
      checked_at: i.checkedAt,
      unreachable_since: i.unreachableSince,
    };
    const exists = await this.db.selectFrom("mcp_app_installs").select("app_id").where("app_id", "=", i.appId).executeTakeFirst();
    if (exists) await this.db.updateTable("mcp_app_installs").set(row).where("app_id", "=", i.appId).execute();
    else await this.db.insertInto("mcp_app_installs").values(row).execute();
  }

  /** Removes the grant and its island renders. The call log stays, as a record of what happened. */
  async remove(appId: string): Promise<void> {
    await this.db.deleteFrom("mcp_app_installs").where("app_id", "=", appId).execute();
    await this.db.deleteFrom("mcp_app_islands").where("app_id", "=", appId).execute();
  }

  async logCall(e: Omit<CallLogEntry, "id" | "createdAt">): Promise<void> {
    await this.db
      .insertInto("mcp_app_calls")
      .values({ id: ulid(), app_id: e.appId, tool: e.tool, origin: e.origin, created_at: new Date().toISOString(), args_hash: e.argsHash, result_bytes: e.resultBytes, outcome: e.outcome, detail: e.detail, ms: e.ms })
      .execute();
  }

  async calls(appId: string, limit = 50): Promise<CallLogEntry[]> {
    const rows = await this.db.selectFrom("mcp_app_calls").selectAll().where("app_id", "=", appId).orderBy("created_at", "desc").orderBy("id", "desc").limit(limit).execute();
    return rows.map((r) => ({ id: r.id, appId: r.app_id, tool: r.tool, origin: r.origin as CallOrigin, createdAt: r.created_at, argsHash: r.args_hash, resultBytes: r.result_bytes, outcome: r.outcome as CallLogEntry["outcome"], detail: r.detail, ms: r.ms }));
  }

  async islands(appId?: string): Promise<IslandRender[]> {
    let q = this.db.selectFrom("mcp_app_islands").selectAll();
    if (appId) q = q.where("app_id", "=", appId);
    return (await q.execute()).map((r) => ({ key: r.key, appId: r.app_id, content: r.content ? JSON.parse(r.content) : null, renderedAt: r.rendered_at, attemptedAt: r.attempted_at, error: r.error }));
  }

  /** Records a render attempt. A failure keeps the last good content. */
  async saveIsland(key: string, appId: string, result: { content: IslandContent } | { error: string }): Promise<void> {
    const now = new Date().toISOString();
    const existing = await this.db.selectFrom("mcp_app_islands").select("key").where("key", "=", key).executeTakeFirst();
    const values =
      "content" in result
        ? { content: JSON.stringify(result.content), rendered_at: now, attempted_at: now, error: null }
        : { attempted_at: now, error: result.error.slice(0, 500) };
    if (existing) await this.db.updateTable("mcp_app_islands").set(values).where("key", "=", key).execute();
    else await this.db.insertInto("mcp_app_islands").values({ key, app_id: appId, content: null, rendered_at: null, ...values }).execute();
  }
}
