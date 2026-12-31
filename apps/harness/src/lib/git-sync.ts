import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { AppDefSchema, SiteFormDefSchema, type AppDef, type AppsRepo, type FormsRepo, type SiteFormDef } from "@opensell/data";
import { SiteStore } from "@opensell/site";
import { z } from "zod";
import type { History } from "./history.ts";
import type { Publisher } from "./publish.ts";

const run = promisify(execFile);

/**
 * GitHub sync: the store's website and every setting that isn't a secret, in a git repository,
 * so someone can pick the store up on another computer. It uses the computer's own git and
 * GitHub sign-in (SSH key, `gh auth login` or a credential helper); Open Sell stores no token.
 *
 * In the repository:
 *   site/                      the website folder (site.json, pages/, media/), without .opensell/
 *   opensell/custom-apps.json  custom data apps' definitions (not their records)
 *   opensell/forms.json        website forms
 *   opensell/config.json       non-secret settings from .env (store name, time zone, models)
 *   opensell/publish.json      where the site publishes: deploy target, name and its non-secret resources
 *   opensell/apps.json         installed third-party apps, to reinstall (no keys)
 *
 * Never synced: .env, API keys, the publish secrets, the shopping assistant's key, app keys,
 * custom data records (they can hold customers' personal details), chats and history.
 */

/** .env settings that are safe to share. Everything else in .env stays on this computer. */
export const SHARED_ENV = ["STORE_NAME", "STORE_TIMEZONE", "AI_PROVIDER", "ANTHROPIC_MODEL", "OPENROUTER_MODEL", "BUILDER_MODEL", "IMAGE_MODEL", "OPENSELL_WORKER_NAME"] as const;

const ConfigSchema = z.object({
  remote: z.string(),
  branch: z.string().default("main"),
  lastPushAt: z.string().nullable().default(null),
  lastPullAt: z.string().nullable().default(null),
  syncedCommit: z.string().nullable().default(null), // the remote commit this computer last matched
});
type Config = z.infer<typeof ConfigSchema>;

export interface SyncStatus {
  connected: boolean;
  remote: string | null;
  branch: string;
  lastPushAt: string | null;
  lastPullAt: string | null;
  /** Files that differ from what's in the repository (local changes to push). */
  localChanges: string[];
  /** Commits on GitHub this computer hasn't pulled. */
  remoteChanges: number;
  error: string | null;
}

export interface PullResult {
  site: boolean;
  customApps: string[];
  forms: string[];
  config: string[];
  publish: boolean;
  appsToReinstall: { id: string; name: string; manifestUrl: string }[];
}

/** Accepts GitHub (or any git host's) https and SSH addresses; refuses anything that could be read as an option. */
export function validRemote(remote: string): boolean {
  return /^(https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+?(\.git)?|git@[\w.-]+:[\w.-]+\/[\w.-]+?(\.git)?|ssh:\/\/git@[\w.-]+\/[\w.-]+\/[\w.-]+?(\.git)?)$/.test(remote);
}

export interface GitSyncDeps {
  root: string; // the Open Sell checkout (where .env lives)
  site: SiteStore;
  apps: AppsRepo;
  forms: FormsRepo;
  publisher: Publisher;
  history: History;
  installedApps: () => Promise<{ id: string; name: string; manifestUrl: string }[]>;
  onPulled: () => void; // e.g. refresh the live URL and republish
  allowFileRemote?: boolean; // tests: a local bare repository as the remote
}

export class GitSync {
  private deps: GitSyncDeps;
  private busy: Promise<unknown> | null = null;

  constructor(deps: GitSyncDeps) {
    this.deps = deps;
  }

  /** The local clone, inside the site's private folder (never published, never synced). */
  private get dir() {
    return join(this.deps.site.dir, ".opensell", "sync");
  }
  private get configFile() {
    return join(this.deps.site.dir, ".opensell", "github.json");
  }

  private async config(): Promise<Config | null> {
    if (!existsSync(this.configFile)) return null;
    return ConfigSchema.parse(JSON.parse(await readFile(this.configFile, "utf8")));
  }
  private async saveConfig(c: Config) {
    await mkdir(join(this.deps.site.dir, ".opensell"), { recursive: true });
    await writeFile(this.configFile, JSON.stringify(c, null, 2) + "\n");
  }

  private async git(args: string[], cwd = this.dir): Promise<string> {
    try {
      const { stdout } = await run("git", args, {
        cwd,
        timeout: 120_000,
        maxBuffer: 64 * 1024 * 1024,
        // Never hang waiting for a password: sign-in must already be set up.
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new" },
      });
      return stdout.trim();
    } catch (e) {
      const err = e as { stderr?: string; message: string; code?: string };
      if (err.code === "ENOENT") throw new Error("Git isn't installed on this computer.");
      const text = `${err.stderr ?? ""} ${err.message}`;
      if (/Authentication failed|could not read Username|Permission denied|terminal prompts disabled|Repository not found|403/i.test(text))
        throw new Error("GitHub refused access. Check the repository address, and that this computer is signed in to GitHub (run `gh auth login`, or add an SSH key).");
      throw new Error((err.stderr || err.message).trim().split("\n").slice(-2).join(" "));
    }
  }

  /** One sync operation at a time. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = (this.busy ?? Promise.resolve()).catch(() => {}).then(fn);
    this.busy = next.finally(() => {
      if (this.busy === next) this.busy = null;
    });
    return next;
  }

  /** Connects to a repository: clones it (empty is fine) and remembers it. */
  connect(remote: string, branch = "main"): Promise<SyncStatus> {
    return this.exclusive(async () => {
      remote = remote.trim();
      if (!validRemote(remote) && !(this.deps.allowFileRemote && remote.startsWith("/"))) throw new Error("Use the repository's address, like https://github.com/you/store or git@github.com:you/store.git");
      if (!/^[\w./-]{1,100}$/.test(branch) || branch.startsWith("-")) throw new Error("That branch name isn't valid.");
      await this.git(["ls-remote", "--", remote], this.deps.site.dir);
      await rm(this.dir, { recursive: true, force: true });
      await mkdir(this.dir, { recursive: true });
      await this.git(["init", "-q", "-b", branch]);
      await this.git(["remote", "add", "origin", remote]);
      await this.saveConfig({ remote, branch, lastPushAt: null, lastPullAt: null, syncedCommit: null });
      return this.statusNow();
    });
  }

  /** Whether the GitHub CLI is installed and signed in, so Open Sell can create a repository. */
  async canCreate(): Promise<{ ok: boolean; user: string | null }> {
    try {
      const { stdout } = await run("gh", ["api", "user", "--jq", ".login"], { timeout: 15_000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
      return { ok: true, user: stdout.trim() || null };
    } catch {
      return { ok: false, user: null };
    }
  }

  /** Creates a private GitHub repository with the GitHub CLI and connects to it. */
  async create(name: string): Promise<SyncStatus> {
    if (!/^[\w.-]{1,100}$/.test(name) || name.startsWith("-")) throw new Error("Use letters, digits, dots, dashes and underscores for the name.");
    let url: string;
    try {
      const { stdout } = await run("gh", ["repo", "create", name, "--private", "--description", "Open Sell store: website and settings"], { timeout: 60_000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
      url = stdout.trim().split("\n").pop()!;
    } catch (e) {
      throw new Error(((e as { stderr?: string }).stderr || (e as Error).message).trim().split("\n").pop()!);
    }
    return this.connect(url.endsWith(".git") ? url : `${url}.git`);
  }

  async disconnect(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
    await rm(this.configFile, { force: true });
  }

  status(): Promise<SyncStatus> {
    return this.exclusive(() => this.statusNow());
  }

  private async statusNow(): Promise<SyncStatus> {
    const c = await this.config();
    const empty = { localChanges: [], remoteChanges: 0, lastPushAt: null, lastPullAt: null };
    if (!c) return { connected: false, remote: null, branch: "main", error: null, ...empty };
    const base = { connected: true, remote: c.remote, branch: c.branch, lastPushAt: c.lastPushAt, lastPullAt: c.lastPullAt };
    try {
      const remoteHead = await this.fetch(c);
      // Compare what this computer would push against what this computer last synced.
      await this.checkout(c.syncedCommit);
      await this.exportTo(this.dir);
      const localChanges = (await this.git(["status", "--porcelain", "--untracked-files=all"])).split("\n").filter(Boolean).map((l) => l.slice(3));
      const remoteChanges = remoteHead && remoteHead !== c.syncedCommit ? Number(c.syncedCommit ? await this.git(["rev-list", "--count", `${c.syncedCommit}..${remoteHead}`]).catch(() => "1") : await this.git(["rev-list", "--count", remoteHead])) : 0;
      return { ...base, localChanges, remoteChanges, error: null };
    } catch (e) {
      return { ...base, localChanges: [], remoteChanges: 0, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Fetches the branch; returns the remote commit, or null when the branch doesn't exist yet. */
  private async fetch(c: Config): Promise<string | null> {
    const heads = await this.git(["ls-remote", "--heads", "origin", c.branch]);
    if (!heads) return null;
    await this.git(["fetch", "-q", "origin", c.branch]);
    return this.git(["rev-parse", "FETCH_HEAD"]);
  }

  /** Puts the clone's working tree at `commit` (or empty, for a repository this computer hasn't synced). */
  private async checkout(commit: string | null) {
    if (commit) await this.git(["checkout", "-q", "--force", "-B", "opensell-sync", commit]);
    else {
      await this.git(["checkout", "-q", "--orphan", `opensell-new-${randomBytes(3).toString("hex")}`]).catch(() => {});
      await this.git(["rm", "-rq", "--cached", "--ignore-unmatch", "."]);
    }
    await this.git(["clean", "-fdqx"]);
  }

  /**
   * Pushes this computer's website and settings. Refuses if GitHub has changes this computer
   * hasn't pulled (someone else pushed), unless `force`.
   */
  push(opts: { message?: string; force?: boolean } = {}): Promise<SyncStatus & { pushed: boolean }> {
    return this.exclusive(async () => {
      const c = await this.config();
      if (!c) throw new Error("Connect a GitHub repository first.");
      const remoteHead = await this.fetch(c);
      if (remoteHead && remoteHead !== c.syncedCommit && !opts.force) throw new Error("There are changes on GitHub from another computer. Pull them first, or push anyway to replace them.");
      await this.checkout(opts.force ? remoteHead : c.syncedCommit);
      await this.exportTo(this.dir);
      await this.git(["add", "-A"]);
      const staged = await this.git(["diff", "--cached", "--name-only"]);
      let pushed = false;
      if (staged || !remoteHead) {
        const who = await this.git(["config", "user.email"]).catch(() => "");
        const identity = who ? [] : ["-c", "user.name=Open Sell", "-c", "user.email=opensell@localhost"];
        await this.git([...identity, "commit", "-q", "--allow-empty", "-m", opts.message?.trim() || `Update from Open Sell (${new Date().toISOString().slice(0, 16).replace("T", " ")})`]);
        // With `force` this commit sits on top of GitHub's latest, so it replaces their version without rewriting history.
        await this.git(["push", "-q", "origin", `HEAD:refs/heads/${c.branch}`]);
        pushed = true;
      }
      const head = await this.git(["rev-parse", "HEAD"]);
      await this.saveConfig({ ...c, syncedCommit: head, lastPushAt: pushed ? new Date().toISOString() : c.lastPushAt });
      return { ...(await this.statusNow()), pushed };
    });
  }

  /**
   * Pulls GitHub's version and brings it into this computer: the website (as one History
   * checkpoint, so it can be undone), custom apps and forms (added or extended, never deleted),
   * shared .env settings that aren't set here, and the publish target if this computer has none.
   */
  pull(): Promise<SyncStatus & { result: PullResult | null }> {
    return this.exclusive(async () => {
      const c = await this.config();
      if (!c) throw new Error("Connect a GitHub repository first.");
      const remoteHead = await this.fetch(c);
      if (!remoteHead) return { ...(await this.statusNow()), result: null };
      await this.checkout(remoteHead);
      const result = await this.importFrom(this.dir);
      await this.saveConfig({ ...c, syncedCommit: remoteHead, lastPullAt: new Date().toISOString() });
      this.deps.onPulled();
      return { ...(await this.statusNow()), result };
    });
  }

  // ---------------------------------------------------------------- export / import

  /** Writes the repository's contents for this computer into `out` (replacing what's there). */
  async exportTo(out: string): Promise<void> {
    const { site, apps, forms, publisher } = this.deps;
    await rm(join(out, "site"), { recursive: true, force: true });
    await rm(join(out, "opensell"), { recursive: true, force: true });
    await mkdir(join(out, "opensell"), { recursive: true });
    // Entry by entry: the clone itself lives inside the site's .opensell folder, which never leaves this computer.
    await mkdir(join(out, "site"), { recursive: true });
    for (const entry of await readdir(site.dir))
      if (entry !== ".opensell" && entry !== ".DS_Store") await cp(join(site.dir, entry), join(out, "site", entry), { recursive: true, filter: (src) => !src.endsWith(".DS_Store") });
    const json = (name: string, data: unknown) => writeFile(join(out, "opensell", name), JSON.stringify(data, null, 2) + "\n");
    await json("custom-apps.json", await apps.list());
    await json("forms.json", await forms.list());
    await json("config.json", Object.fromEntries(SHARED_ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))));
    const target = await publisher.target();
    await json("publish.json", target ? { provider: target.provider, name: target.name, resources: target.resources, url: target.url } : null);
    await json("apps.json", await this.deps.installedApps());
    await writeFile(
      join(out, "README.md"),
      `# ${(await site.getSite()).title}\n\nThis repository holds an Open Sell store's website and settings, synced from Open Sell (Settings → GitHub).\n\nTo work on it from another computer: set up Open Sell (docs/setup.md) with your own \`.env\`, then in Settings → GitHub connect this repository and pull.\n\nSecrets (API keys, publish secrets) and custom data records are never stored here.\n`,
    );
  }

  /** Brings a checked-out repository into this computer. Validates everything before changing anything. */
  async importFrom(dir: string): Promise<PullResult> {
    const result: PullResult = { site: false, customApps: [], forms: [], config: [], publish: false, appsToReinstall: [] };
    const read = async <T>(name: string, fallback: T): Promise<T> => (existsSync(join(dir, "opensell", name)) ? (JSON.parse(await readFile(join(dir, "opensell", name), "utf8")) as T) : fallback);

    // Validate first: a bad file anywhere means nothing changes.
    const incoming = existsSync(join(dir, "site", "site.json")) ? new SiteStore(join(dir, "site")) : null;
    const snapshot = incoming ? await incoming.snapshot() : null;
    const appDefs = z.array(AppDefSchema).parse(await read<unknown[]>("custom-apps.json", []));
    const formDefs = z.array(SiteFormDefSchema).parse(await read<unknown[]>("forms.json", []));

    // Custom apps before forms (forms point at apps). Existing apps gain new fields; nothing is removed.
    for (const def of appDefs as AppDef[]) {
      const existing = await this.deps.apps.get(def.slug);
      if (!existing) await this.deps.apps.create(def);
      else if (JSON.stringify(existing) !== JSON.stringify(def)) await this.deps.apps.update(def.slug, { label: def.label, labelSingular: def.labelSingular, icon: def.icon, view: def.view, tiles: def.tiles, fields: def.fields });
      else continue;
      result.customApps.push(def.label);
    }
    for (const def of formDefs as SiteFormDef[]) {
      const existing = await this.deps.forms.get(def.id);
      if (JSON.stringify(existing) === JSON.stringify(def)) continue;
      await this.deps.forms.save(def);
      result.forms.push(def.id);
    }

    if (incoming && snapshot) {
      const checkpoint = await this.deps.history.begin({ label: "Pulled from GitHub", source: "settings" });
      await this.deps.site.restore(snapshot);
      // Media: copy everything new; keep local files the pages may still use until the next push.
      await mkdir(this.deps.site.mediaDir, { recursive: true });
      if (existsSync(incoming.mediaDir))
        for (const f of await readdir(incoming.mediaDir)) if (!existsSync(join(this.deps.site.mediaDir, f))) await cp(join(incoming.mediaDir, f), join(this.deps.site.mediaDir, f));
      const view = await this.deps.history.finish(checkpoint);
      result.site = Boolean(view);
    }

    // Shared settings this computer hasn't set (never overwriting, never secrets).
    const config = await read<Record<string, string>>("config.json", {});
    const envFile = join(this.deps.root, ".env");
    const lines: string[] = [];
    for (const key of SHARED_ENV) {
      const value = config[key];
      if (typeof value !== "string" || !value || /[\r\n]/.test(value) || process.env[key]) continue;
      lines.push(`${key}=${value}`);
      process.env[key] = value;
      result.config.push(key);
    }
    if (lines.length) await appendFile(envFile, `\n# From GitHub sync\n${lines.join("\n")}\n`);

    // Publish to the same site, with this computer's own new admin secret. (Repositories synced
    // before deploy targets have the Cloudflare-only { worker, d1 }.)
    const raw = await read<{ provider?: string; name?: string; resources?: Record<string, unknown>; worker?: string; d1?: unknown; url: string | null } | null>("publish.json", null);
    const publish = raw?.provider ? raw : raw?.worker ? { provider: "cloudflare", name: raw.worker, resources: { d1: raw.d1 }, url: raw.url } : null;
    if (publish?.provider && publish.name && publish.resources && !(await this.deps.publisher.target())) {
      await this.deps.publisher.saveTarget({ provider: publish.provider, name: publish.name, resources: publish.resources, url: publish.url, secret: randomBytes(32).toString("hex"), stripeWebhookSecret: null });
      result.publish = true;
    }

    const installed = new Set((await this.deps.installedApps()).map((a) => a.id));
    result.appsToReinstall = (await read<PullResult["appsToReinstall"]>("apps.json", [])).filter((a) => !installed.has(a.id));
    return result;
  }
}
