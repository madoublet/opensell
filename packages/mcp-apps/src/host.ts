import { createHash, randomBytes } from "node:crypto";
import { IslandContentSchema, type IslandContent, type IslandSlot } from "@opensell/site";
import { ulid } from "@opensell/data";
import { z } from "zod";
import { decrypt, encrypt, generateInstallKeys, pairwiseId, signJwt, verifyDetached, type InstallKeys } from "./crypto.ts";
import { canonicalJson, compareManifests, grantedScopes, manifestHash, ManifestSchema, RESERVED_TOOLS, schemaHash, type Manifest } from "./manifest.ts";
import { MCP_APP_MIME, McpError, McpSession, type McpTool, type McpToolResult } from "./mcp-client.ts";
import { NetworkError, type Fetcher } from "./net.ts";
import { CONTEXTS, SCOPES, type ContextName, type Scope } from "./scopes.ts";
import type { AppStore, CallOrigin, Install, PendingUpdate, PinnedTool } from "./store.ts";

/**
 * The app host (docs/apps.md): installs apps after the merchant's consent, and is the one place
 * every call to an app goes through. The policy checks here are code, not AI: the assistant
 * can't grant itself anything, and nothing an app returns changes what it's allowed to do.
 */

/** Store data for a call's context, fetched by Open Sell for that call only. */
export interface ContextProvider {
  get(name: ContextName, opts: { pii: boolean }): Promise<unknown>;
}

export interface AppHostOptions {
  store: AppStore;
  masterKey: Buffer; // 32 bytes: encrypts install keys and derives pairwise site ids
  fetch: Fetcher;
  context: ContextProvider;
  now?: () => number;
}

/** What the merchant sees before approving (and what they approve: `manifestHash`). */
export interface Consent {
  manifestUrl: string;
  manifest: Manifest;
  manifestHash: string;
  verified: boolean;
  publisherKey: string | null;
  scopes: { id: Scope; label: string; reason: string; sensitive: boolean }[];
  tools: { name: string; description: string; destructive: boolean; context: string[]; forAssistant: boolean }[];
  dataHost: string;
  warnings: string[];
  /** When the app is already installed: what this version changes. */
  update: { widened: string[]; other: string[] } | null;
}

export class AppError extends Error {
  readonly kind: "refused" | "error";
  constructor(message: string, kind: "refused" | "error" = "error") {
    super(message);
    this.kind = kind;
  }
}

/** The result of a call the merchant must approve first (a destructive tool called by the assistant). */
export interface ApprovalNeeded {
  needsApproval: true;
  approvalId: string;
  app: string;
  tool: string;
  message: string;
}

interface Approval {
  id: string;
  appId: string;
  tool: string;
  argsHash: string;
  args: Record<string, unknown>;
  state: "pending" | "approved";
  expires: number;
}

const CALL_TIMEOUT = 15_000;
const SESSION_TTL = 5 * 60_000;
const RECHECK_AFTER = 24 * 60 * 60_000;
const UNREACHABLE_PAUSE = 7 * 24 * 60 * 60_000;
const APPROVAL_TTL = 10 * 60_000;
const LIMITS = { perApp: 60, perTool: 30, concurrent: 4 }; // per minute, per minute, at once

const hashArgs = (args: unknown) => createHash("sha256").update(canonicalJson(args)).digest("hex").slice(0, 32);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function pinTool(t: McpTool): PinnedTool {
  const ui = (t._meta?.ui ?? {}) as { resourceUri?: unknown; visibility?: unknown };
  const resourceUri = typeof ui.resourceUri === "string" ? ui.resourceUri : typeof t._meta?.["ui/resourceUri"] === "string" ? (t._meta["ui/resourceUri"] as string) : null;
  const visibility: ("model" | "app")[] = Array.isArray(ui.visibility) ? ui.visibility.filter((v): v is "model" | "app" => v === "model" || v === "app") : ["model", "app"];
  const inputSchema = t.inputSchema ?? { type: "object" };
  return { name: t.name, description: t.description ?? "", inputSchema, schemaHash: schemaHash(inputSchema), visibility, resourceUri: resourceUri?.startsWith("ui://") ? resourceUri : null };
}

export class AppHost {
  private store: AppStore;
  private key: Buffer;
  private fetch: Fetcher;
  private context: ContextProvider;
  private now: () => number;
  private sessions = new Map<string, { session: McpSession; expires: number }>();
  private calls = new Map<string, number[]>(); // rate-limit windows: appId and appId/tool → call times
  private running = new Map<string, number>();
  private approvals = new Map<string, Approval>();

  constructor(opts: AppHostOptions) {
    if (opts.masterKey.length !== 32) throw new Error("The app master key must be 32 bytes");
    this.store = opts.store;
    this.key = opts.masterKey;
    this.fetch = opts.fetch;
    this.context = opts.context;
    this.now = opts.now ?? Date.now;
  }

  list() {
    return this.store.list();
  }

  get(appId: string) {
    return this.store.get(appId);
  }

  callLog(appId: string, limit?: number) {
    return this.store.calls(appId, limit);
  }

  // ---------------------------------------------------------------- install and consent

  /** Fetches, verifies and inspects an app, and returns what the merchant would approve. Nothing is saved. */
  async preview(manifestUrl: string): Promise<Consent> {
    const { manifest, verified, publisherKey } = await this.fetchManifest(manifestUrl);
    const tools = await this.inspect(manifest);
    const existing = await this.store.get(manifest.id);
    const warnings: string[] = [];
    if (!verified) warnings.push("This app isn't signed by its publisher, so Open Sell can't confirm who made it. Only install apps you trust.");
    if (existing?.publisherKey && publisherKey !== existing.publisherKey) warnings.push("The publisher's signing key has changed since you installed it.");
    const host = new URL(manifest.mcp.url).host;
    if (new URL(manifestUrl).host !== host) warnings.push(`The app's details come from ${new URL(manifestUrl).host}, but it runs on ${host}.`);
    const islandTools = new Set(manifest.islands.map((i) => i.render));
    const screenTools = new Set(manifest.screens.map((s) => s.tool));
    return {
      manifestUrl,
      manifest,
      manifestHash: manifestHash(manifest),
      verified,
      publisherKey,
      scopes: grantedScopes(manifest).map((id) => ({ id, label: SCOPES[id].label, reason: manifest.scopes[id] ?? "", sensitive: SCOPES[id].sensitive })),
      tools: manifest.mcp.tools.map((t) => ({
        name: t.name,
        description: t.description,
        destructive: t.destructive,
        context: t.context.map((c) => CONTEXTS[c].label),
        forAssistant: !islandTools.has(t.name) && !screenTools.has(t.name) && tools[t.name]!.visibility.includes("model"),
      })),
      dataHost: host,
      warnings,
      update: existing ? compareManifests(existing.manifest, manifest) : null,
    };
  }

  /**
   * Installs an app the merchant approved. `approvedHash` is the consent they saw: if the app
   * changed in between, nothing is installed and they must look again.
   */
  async install(manifestUrl: string, approvedHash: string): Promise<Install> {
    const { manifest, publisherKey } = await this.fetchManifest(manifestUrl);
    const hash = manifestHash(manifest);
    if (hash !== approvedHash) throw new AppError("The app changed since you reviewed it. Review it again.", "refused");
    if (await this.store.get(manifest.id)) throw new AppError(`${manifest.name} is already installed.`, "refused");
    const tools = await this.inspect(manifest);
    const keys = generateInstallKeys();
    const now = new Date(this.now()).toISOString();
    const install: Install = {
      appId: manifest.id,
      installId: ulid(),
      manifestUrl,
      manifest,
      manifestHash: hash,
      tools,
      scopes: grantedScopes(manifest),
      siteId: pairwiseId(this.key, manifest.id),
      keys: encrypt(this.key, JSON.stringify(keys)),
      publisherKey,
      status: "active",
      statusReason: null,
      pending: null,
      installedAt: now,
      updatedAt: now,
      checkedAt: now,
      unreachableSince: null,
    };
    await this.store.save(install);
    // The handshake: the app learns this install's public key, so it can verify every later call.
    try {
      await this.invoke(install, "opensell_install", { installId: install.installId, siteId: install.siteId, publicKey: keys.publicJwk, scopes: install.scopes }, "system");
    } catch (e) {
      await this.store.remove(install.appId);
      throw new AppError(`${manifest.name} didn't accept the install: ${errorText(e)}`);
    }
    return install;
  }

  /** Applies a pending update the merchant approved (by the hash they saw). */
  async approveUpdate(appId: string, approvedHash: string): Promise<Install> {
    const install = await this.require(appId);
    if (!install.pending || install.pending.manifestHash !== approvedHash) throw new AppError("There's no matching update to approve. Check for updates again.", "refused");
    const p = install.pending;
    Object.assign(install, { manifest: p.manifest, manifestHash: p.manifestHash, tools: p.tools, scopes: grantedScopes(p.manifest), publisherKey: p.publisherKey, pending: null, status: "active", statusReason: null });
    await this.store.save(install);
    this.dropSession(appId);
    return install;
  }

  /** The kill switch: "off" stops every call at once (islands go at the next publish); "active" turns it back on after a fresh check. */
  async setEnabled(appId: string, enabled: boolean): Promise<Install> {
    const install = await this.require(appId);
    this.dropSession(appId);
    if (!enabled) {
      Object.assign(install, { status: "off", statusReason: "Turned off" });
      for (const [id, a] of this.approvals) if (a.appId === appId) this.approvals.delete(id);
      await this.store.save(install);
      return install;
    }
    Object.assign(install, { status: "active", statusReason: null });
    await this.store.save(install);
    return this.recheck(appId);
  }

  /** Removes an app: tells it (so it can delete its copy of anything), then deletes the grant and keys. */
  async uninstall(appId: string): Promise<void> {
    const install = await this.require(appId);
    if (install.status === "active") await this.invoke(install, "opensell_uninstall", { installId: install.installId }, "system").catch(() => {});
    this.dropSession(appId);
    await this.store.remove(appId);
  }

  /**
   * Re-fetches the manifest and applies the re-approval rules: widening changes pause the app
   * until the merchant approves; narrowing ones and same-permission versions apply automatically.
   */
  async recheck(appId: string): Promise<Install> {
    const install = await this.require(appId);
    const now = new Date(this.now()).toISOString();
    let fetched: Awaited<ReturnType<AppHost["fetchManifest"]>>;
    try {
      fetched = await this.fetchManifest(install.manifestUrl);
    } catch (e) {
      if (e instanceof NetworkError || (e instanceof AppError && e.kind === "error")) {
        install.unreachableSince ??= now;
        if (this.now() - Date.parse(install.unreachableSince) > UNREACHABLE_PAUSE && install.status === "active")
          Object.assign(install, { status: "paused", statusReason: "Open Sell couldn't reach the app for 7 days" });
        install.checkedAt = now;
        await this.store.save(install);
        return install;
      }
      Object.assign(install, { status: install.status === "off" ? "off" : "paused", statusReason: errorText(e), checkedAt: now });
      await this.store.save(install);
      return install;
    }
    install.unreachableSince = null;
    install.checkedAt = now;
    const { manifest, publisherKey } = fetched;
    if (manifest.id !== install.appId) {
      Object.assign(install, { status: "paused", statusReason: "The app's details now describe a different app" });
      await this.store.save(install);
      return install;
    }
    const hash = manifestHash(manifest);
    let tools: Record<string, PinnedTool>;
    try {
      tools = await this.inspect(manifest);
    } catch (e) {
      Object.assign(install, { status: install.status === "off" ? "off" : "paused", statusReason: errorText(e) });
      await this.store.save(install);
      return install;
    }
    const liveToolsChanged = canonicalJson(tools) !== canonicalJson(install.tools);
    if (hash === install.manifestHash && !liveToolsChanged && publisherKey === install.publisherKey) {
      if (install.status === "paused" && !install.pending) Object.assign(install, { status: "active", statusReason: null });
      await this.store.save(install);
      return install;
    }
    const diff = compareManifests(install.manifest, manifest);
    if (install.publisherKey && publisherKey !== install.publisherKey) diff.widened.push("its publisher's signing key changed");
    if (liveToolsChanged && hash === install.manifestHash) diff.widened.push("its server's tools changed");
    if (diff.widened.length) {
      const pending: PendingUpdate = { manifest, manifestHash: hash, tools, widened: diff.widened, publisherKey };
      Object.assign(install, { pending, status: install.status === "off" ? "off" : "paused", statusReason: `${manifest.name} ${manifest.version} needs your approval` });
    } else {
      Object.assign(install, { manifest, manifestHash: hash, tools, scopes: grantedScopes(manifest), publisherKey, pending: null });
      if (install.status === "paused") Object.assign(install, { status: "active", statusReason: null });
    }
    this.dropSession(appId);
    await this.store.save(install);
    return install;
  }

  /** Re-checks every app not checked in the last day (run periodically). */
  async recheckDue(): Promise<void> {
    for (const i of await this.store.list()) {
      if (!i.checkedAt || this.now() - Date.parse(i.checkedAt) > RECHECK_AFTER) await this.recheck(i.appId).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- the policy gate

  /**
   * Calls an app's tool on behalf of the assistant, one of the app's screens, or an island
   * render. Refusals throw AppError("refused"); a destructive tool called by the assistant
   * returns ApprovalNeeded until the merchant approves that exact call.
   */
  async callTool(appId: string, toolName: string, args: Record<string, unknown>, origin: Exclude<CallOrigin, "system">): Promise<McpToolResult | ApprovalNeeded> {
    const started = this.now();
    const argsHash = hashArgs(args);
    const refuse = async (message: string): Promise<never> => {
      await this.store.logCall({ appId, tool: toolName, origin, argsHash, resultBytes: 0, outcome: "refused", detail: message, ms: 0 });
      throw new AppError(message, "refused");
    };
    const install = await this.store.get(appId);
    if (!install) return refuse("That app isn't installed.");
    if (install.status !== "active") return refuse(`${install.manifest.name} is ${install.status === "off" ? "turned off" : `paused: ${install.statusReason ?? "it needs attention"}`}.`);
    if ((RESERVED_TOOLS as readonly string[]).includes(toolName)) return refuse("That tool is reserved.");
    const declared = install.manifest.mcp.tools.find((t) => t.name === toolName);
    const pinned = install.tools[toolName];
    if (!declared || !pinned) return refuse(`${install.manifest.name} has no tool called ${toolName}.`);

    // Who may call what: render tools only from island renders, screen tools only to open a screen,
    // the rest by visibility (MCP Apps: "model" for the assistant, "app" for the app's own screens).
    const island = install.manifest.islands.some((i) => i.render === toolName);
    const screen = install.manifest.screens.some((s) => s.tool === toolName);
    if (origin === "island" && !island) return refuse(`${toolName} isn't an island render.`);
    if (origin === "assistant" && (island || screen || !pinned.visibility.includes("model"))) return refuse(`${toolName} can't be called by the assistant.`);
    if (origin === "screen" && !screen && !pinned.visibility.includes("app")) return refuse(`${toolName} can't be called from a screen.`);
    const missing = declared.scopes.filter((s) => !install.scopes.includes(s));
    if (missing.length) return refuse(`${toolName} needs permissions that weren't granted (${missing.join(", ")}).`);

    // Arguments must match the schema the merchant approved, with no extra fields.
    const invalid = validateArgs(pinned.inputSchema, args);
    if (invalid) return refuse(`Invalid arguments for ${toolName}: ${invalid}`);

    if (declared.destructive && origin === "assistant") {
      const approved = [...this.approvals.values()].find((a) => a.appId === appId && a.tool === toolName && a.argsHash === argsHash && a.state === "approved" && a.expires > this.now());
      if (approved) this.approvals.delete(approved.id);
      else {
        const id = randomBytes(12).toString("base64url");
        this.approvals.set(id, { id, appId, tool: toolName, argsHash, args, state: "pending", expires: this.now() + APPROVAL_TTL });
        await this.store.logCall({ appId, tool: toolName, origin, argsHash, resultBytes: 0, outcome: "refused", detail: "waiting for the merchant's approval", ms: 0 });
        return {
          needsApproval: true,
          approvalId: id,
          app: install.manifest.name,
          tool: toolName,
          message: `${install.manifest.name} needs the merchant's approval for this (${declared.description}). They can approve it in the chat; after they do, call the tool again with exactly the same arguments.`,
        };
      }
    }

    if (!this.allow(appId, toolName)) return refuse(`${install.manifest.name} is being called too often. Try again in a minute.`);

    const meta: Record<string, unknown> = {};
    if (declared.context.length) {
      const pii = install.scopes.includes("orders:pii");
      const data: Record<string, unknown> = {};
      for (const name of declared.context) {
        const need = CONTEXTS[name].scope;
        if (need && !install.scopes.includes(need)) continue; // the manifest check makes this unreachable; kept as a second lock
        data[name] = await this.context.get(name, { pii });
      }
      meta["dev.opensell/context"] = data;
    }

    try {
      const result = await this.invoke(install, toolName, args, origin, meta, declared.scopes);
      await this.store.logCall({ appId, tool: toolName, origin, argsHash, resultBytes: JSON.stringify(result).length, outcome: result.isError ? "error" : "ok", detail: null, ms: this.now() - started });
      return result;
    } catch (e) {
      await this.store.logCall({ appId, tool: toolName, origin, argsHash, resultBytes: 0, outcome: "error", detail: errorText(e).slice(0, 300), ms: this.now() - started });
      throw e instanceof AppError ? e : new AppError(errorText(e));
    }
  }

  /** The merchant's answer to an approval request. Approving lets the same call through once, within 10 minutes. */
  decide(approvalId: string, approve: boolean): Approval | null {
    const a = this.approvals.get(approvalId);
    if (!a || a.expires < this.now()) return null;
    if (approve) a.state = "approved";
    else this.approvals.delete(approvalId);
    return a;
  }

  /** Renders an island for a slot. The context sent depends on the island's scopes. */
  async renderIsland(appId: string, islandId: string, slot: IslandSlot, product?: { id: string; name: string; url: string }): Promise<IslandContent> {
    const install = await this.require(appId);
    const island = install.manifest.islands.find((i) => i.id === islandId);
    if (!island) throw new AppError(`${install.manifest.name} has no island called ${islandId}.`, "refused");
    if (!island.slots.includes(slot)) throw new AppError(`${island.label} can't go there.`, "refused");
    const args: Record<string, unknown> = { slot };
    if (product) args.product = island.scopes.includes("products:read") ? product : { url: product.url };
    const result = await this.callTool(appId, island.render, args, "island");
    if ("needsApproval" in result) throw new AppError("Island renders can't need approval.");
    if (result.isError) throw new AppError(textOf(result) || "The app couldn't render this");
    const raw = result.structuredContent ?? safeJson(textOf(result));
    const parsed = IslandContentSchema.safeParse(raw);
    if (!parsed.success) throw new AppError(`The app sent content Open Sell can't show: ${z.prettifyError(parsed.error).split("\n")[0]}`);
    if (parsed.data.format !== island.format) throw new AppError(`The app sent ${parsed.data.format} content, but declared ${island.format}.`);
    return parsed.data;
  }

  /** Loads a screen's MCP Apps UI resource, and the tool call that opens it. */
  async openScreen(appId: string, screenId: string): Promise<{ html: string; csp: Record<string, string[]>; prefersBorder: boolean | null; toolInput: Record<string, unknown>; toolResult: McpToolResult; tool: string }> {
    const install = await this.require(appId);
    const screen = install.manifest.screens.find((s) => s.id === screenId);
    if (!screen) throw new AppError(`${install.manifest.name} has no screen called ${screenId}.`, "refused");
    const pinned = install.tools[screen.tool];
    if (!pinned?.resourceUri) throw new AppError(`${screen.label} has no screen to show.`);
    const toolResult = await this.callTool(appId, screen.tool, {}, "screen");
    if ("needsApproval" in toolResult) throw new AppError("Screens can't need approval to open.");
    const session = await this.session(install);
    const read = await session.readResource(pinned.resourceUri);
    const content = read.contents?.find((c) => c.uri === pinned.resourceUri) ?? read.contents?.[0];
    if (!content || content.mimeType !== MCP_APP_MIME) throw new AppError(`${screen.label} isn't an MCP Apps screen.`);
    const html = content.text ?? (content.blob ? Buffer.from(content.blob, "base64").toString("utf8") : "");
    if (html.length > 1024 * 1024) throw new AppError(`${screen.label} is too large.`);
    const ui = (content._meta?.ui ?? {}) as { csp?: Record<string, unknown>; prefersBorder?: unknown };
    const csp: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(ui.csp ?? {})) if (Array.isArray(v)) csp[k] = v.filter((d): d is string => typeof d === "string");
    return { html, csp, prefersBorder: typeof ui.prefersBorder === "boolean" ? ui.prefersBorder : null, toolInput: {}, toolResult, tool: screen.tool };
  }

  /** The launch link: the app's site with a 60-second, single-use token it verifies with the install's key. */
  async launchUrl(appId: string): Promise<string> {
    const install = await this.require(appId);
    if (!install.manifest.launchUrl) throw new AppError(`${install.manifest.name} has no site to open.`, "refused");
    if (install.status !== "active") throw new AppError(`${install.manifest.name} isn't active.`, "refused");
    const keys = this.keys(install);
    const now = Math.floor(this.now() / 1000);
    const token = signJwt(keys.privatePem, { iss: `opensell:install:${install.installId}`, sub: install.siteId, aud: install.appId, iat: now, exp: now + 60, jti: randomBytes(16).toString("base64url"), purpose: "launch" });
    const url = new URL(install.manifest.launchUrl);
    url.searchParams.set("token", token);
    return url.toString();
  }

  // ---------------------------------------------------------------- internals

  private async require(appId: string): Promise<Install> {
    const i = await this.store.get(appId);
    if (!i) throw new AppError("That app isn't installed.", "refused");
    return i;
  }

  private keys(install: Install): InstallKeys {
    return JSON.parse(decrypt(this.key, install.keys));
  }

  private async fetchManifest(url: string): Promise<{ manifest: Manifest; verified: boolean; publisherKey: string | null }> {
    if (!/^https?:\/\//.test(url)) throw new AppError("Paste the app's https:// address.", "refused");
    const res = await this.fetch(url, { method: "GET", headers: { accept: "application/json" }, maxBytes: 64 * 1024, timeoutMs: 10_000 });
    if (res.status !== 200) throw new AppError(`The app's details couldn't be loaded (HTTP ${res.status}).`);
    if (!(res.headers["content-type"] ?? "").includes("json")) throw new AppError("The app's details aren't JSON.", "refused");
    let raw: unknown;
    try {
      raw = JSON.parse(res.body);
    } catch {
      throw new AppError("The app's details aren't valid JSON.", "refused");
    }
    const parsed = ManifestSchema.safeParse(raw);
    if (!parsed.success) throw new AppError(`This app's details aren't valid: ${z.prettifyError(parsed.error).split("\n").slice(0, 3).join(" ")}`, "refused");
    const manifest = parsed.data;
    if (!manifest.signature) return { manifest, verified: false, publisherKey: null };
    if (!manifest.publisher.keys) throw new AppError("The app is signed but doesn't say where its keys are.", "refused");
    const keysRes = await this.fetch(manifest.publisher.keys, { method: "GET", headers: { accept: "application/json" }, maxBytes: 32 * 1024, timeoutMs: 10_000 });
    let jwks: { keys?: never[] } = {};
    try {
      jwks = keysRes.status === 200 ? JSON.parse(keysRes.body) : {};
    } catch {
      // unreadable keys: the check below fails
    }
    const { signature: _, ...unsigned } = raw as Record<string, unknown>;
    const thumbprint = verifyDetached(manifest.signature, canonicalJson(unsigned), jwks);
    if (!thumbprint) throw new AppError("The app's signature doesn't match its publisher's keys.", "refused");
    return { manifest, verified: true, publisherKey: thumbprint };
  }

  /** Connects to the app's server and checks it serves exactly the tools the manifest declares. */
  private async inspect(manifest: Manifest): Promise<Record<string, PinnedTool>> {
    const session = new McpSession(manifest.mcp.url, this.fetch, () => null);
    try {
      await session.initialize();
      return checkTools(manifest, await session.listTools());
    } catch (e) {
      throw e instanceof AppError ? e : new AppError(`Couldn't connect to the app: ${errorText(e)}`);
    } finally {
      await session.close();
    }
  }

  /** An MCP session for an installed app, re-verified against the pinned tools when it opens. */
  private async session(install: Install): Promise<McpSession> {
    const cached = this.sessions.get(install.appId);
    if (cached && cached.expires > this.now()) return cached.session;
    const keys = this.keys(install);
    const session = new McpSession(install.manifest.mcp.url, this.fetch, ({ tool, scope }) => {
      const now = Math.floor(this.now() / 1000);
      return signJwt(keys.privatePem, { iss: `opensell:install:${install.installId}`, sub: install.siteId, aud: install.manifest.mcp.url, scope, tool, iat: now, exp: now + 60, jti: randomBytes(16).toString("base64url") });
    });
    await session.initialize();
    const live = checkTools(install.manifest, await session.listTools());
    if (canonicalJson(live) !== canonicalJson(install.tools)) {
      await session.close();
      // The server changed underneath the approval: stop and re-run the re-approval rules.
      void this.recheck(install.appId).catch(() => {});
      throw new AppError(`${install.manifest.name}'s tools changed since you approved it. Check it on the Apps page.`, "refused");
    }
    this.sessions.set(install.appId, { session, expires: this.now() + SESSION_TTL });
    return session;
  }

  private dropSession(appId: string) {
    const s = this.sessions.get(appId);
    if (s) void s.session.close();
    this.sessions.delete(appId);
  }

  private async invoke(install: Install, tool: string, args: Record<string, unknown>, _origin: CallOrigin, meta: Record<string, unknown> = {}, scopes: Scope[] = []): Promise<McpToolResult> {
    const running = this.running.get(install.appId) ?? 0;
    if (running >= LIMITS.concurrent) throw new AppError(`${install.manifest.name} is busy. Try again in a moment.`, "refused");
    this.running.set(install.appId, running + 1);
    try {
      const attempt = async () => (await this.session(install)).callTool(tool, args, meta, scopes.join(" "), CALL_TIMEOUT);
      try {
        return await attempt();
      } catch (e) {
        // A session the server forgot: open a new one once.
        if (e instanceof McpError && e.code === 404) {
          this.sessions.delete(install.appId);
          return await attempt();
        }
        throw e;
      }
    } finally {
      this.running.set(install.appId, (this.running.get(install.appId) ?? 1) - 1);
    }
  }

  private allow(appId: string, tool: string): boolean {
    const now = this.now();
    const ok = (key: string, max: number) => {
      const recent = (this.calls.get(key) ?? []).filter((t) => now - t < 60_000);
      this.calls.set(key, recent);
      return recent.length < max;
    };
    if (!ok(appId, LIMITS.perApp) || !ok(`${appId}/${tool}`, LIMITS.perTool)) return false;
    this.calls.get(appId)!.push(now);
    this.calls.get(`${appId}/${tool}`)!.push(now);
    return true;
  }
}

/** Live tools must be exactly the declared ones (plus the handshake tools), with the declared schemas and descriptions. */
function checkTools(manifest: Manifest, live: McpTool[]): Record<string, PinnedTool> {
  const byName = new Map(live.map((t) => [t.name, t]));
  for (const r of RESERVED_TOOLS) if (!byName.has(r)) throw new AppError(`The app's server is missing ${r}, which every app needs.`, "refused");
  const pinned: Record<string, PinnedTool> = {};
  for (const t of manifest.mcp.tools) {
    const l = byName.get(t.name);
    if (!l) throw new AppError(`The app's server doesn't have the tool ${t.name} it declares.`, "refused");
    const p = pinTool(l);
    if (p.schemaHash !== t.inputSchemaHash) throw new AppError(`The tool ${t.name} doesn't match what the app declares (its inputs differ).`, "refused");
    if (p.description !== t.description) throw new AppError(`The tool ${t.name} describes itself differently from what the app declares.`, "refused");
    pinned[t.name] = p;
  }
  const undeclared = live.filter((t) => !pinned[t.name] && !(RESERVED_TOOLS as readonly string[]).includes(t.name)).map((t) => t.name);
  if (undeclared.length) throw new AppError(`The app's server has tools it doesn't declare: ${undeclared.join(", ")}.`, "refused");
  return pinned;
}

/** Checks arguments against a tool's JSON Schema (via zod), refusing fields the schema doesn't list. */
export function validateArgs(schema: Record<string, unknown>, args: Record<string, unknown>): string | null {
  const props = (schema.properties ?? {}) as Record<string, unknown>;
  if (schema.type === "object" || schema.properties) {
    const extra = Object.keys(args).filter((k) => !(k in props));
    if (extra.length) return `unknown field${extra.length > 1 ? "s" : ""} ${extra.join(", ")}`;
  }
  try {
    const parsed = z.fromJSONSchema(schema as never).safeParse(args);
    return parsed.success ? null : z.prettifyError(parsed.error).split("\n").slice(0, 3).join(" ");
  } catch {
    return "the app's input schema can't be checked";
  }
}

export function textOf(r: McpToolResult): string {
  return (r.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
