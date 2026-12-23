import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Block, EmDashContent, RemoteSiteConfig } from "@opensell/data";
import { registerStoreBlocks, seedStoreContent, type Carry } from "./store-theme.ts";
import { publishThemes, THEME_OVERRIDES_STUB } from "./themes.ts";
import { installKit } from "./kit.ts";

/** `npm create emdash@x` runs create-emdash@x. Pinned so fresh installs get a known-good template; bump deliberately. */
const CREATE_EMDASH = "emdash@1.8.0";
const START_TIMEOUT_MS = 120_000;


export type SiteStatus = "idle" | "creating" | "starting" | "running" | "error";

export interface SiteState {
  managed: boolean; // true when Open Sell creates and runs the site itself
  status: SiteStatus;
  step: string; // human-readable progress for the Website pane
  error: string | null;
  log: string[]; // tail of the setup/dev-server output, for troubleshooting
}

export interface SiteManagerOptions {
  dir: string; // where the managed site lives, e.g. <repo>/sites/default
  port: number;
  template: string;
  content: EmDashContent;
  frameAncestors: string; // origins allowed to embed the site, i.e. the harness
  kitDir: string; // Open Sell's storefront kit, copied into the site (apps/harness/storefront)
  themesDir: string; // apps/harness/themes; the "store" theme is applied when the site is created
  config: RemoteSiteConfig; // the site's Open Sell settings (theme, brand, custom CSS, cart, forms)
  storeName: string;
  siteEnv: Record<string, string | undefined>; // extra env for the site's server, e.g. STRIPE_SECRET_KEY
}

/**
 * Local/self-hosted only: when no EMDASH_URL is configured, Open Sell scaffolds an
 * EmDash site with the official create-emdash CLI and runs its dev server, so the
 * merchant never has to set one up by hand.
 */
export class SiteManager {
  private opts: SiteManagerOptions;
  private state: SiteState;
  private running: Promise<void> | null = null;
  private bridgeSecret: string | null = null;

  constructor(opts: SiteManagerOptions) {
    this.opts = opts;
    this.state = { managed: true, status: "idle", step: "", error: null, log: [] };
  }

  snapshot(): SiteState {
    return { ...this.state, log: [...this.state.log] };
  }

  /** Makes sure the site exists and is running. Safe to call repeatedly; only one setup runs at a time. */
  ensure(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const { dir, port, template, content } = this.opts;
    try {
      this.installKit();
      if (await content.isReachable()) {
        if (await this.settingsReachable()) {
          await this.afterStart();
          return this.set("running", "");
        }
        // The running server predates the kit's settings route or its env (OPENSELL_SECRET): restart it once.
        this.set("starting", "Updating your website…");
        await this.exec("npx", ["astro", "dev", "stop"], dir).catch(() => {});
        await this.waitUntil(async () => !(await content.isReachable()), 15_000);
      }

      if (!existsSync(`${dir}/package.json`)) {
        this.set("creating", "Creating your website (first run only, takes a minute or two)…");
        mkdirSync(dirname(dir), { recursive: true });
        await this.exec(
          "npm",
          ["create", "--yes", CREATE_EMDASH, basename(dir), "--", "--template", template, "--platform", "node", "--pm", "npm", "--install", "--yes"],
          dirname(dir),
        );
        this.set("creating", "Styling your store…");
        writeFileSync(join(dir, "src/styles/theme.css"), THEME_OVERRIDES_STUB);
        this.writeThemeState({ theme: "store", seeded: false, carry: this.pendingCarry?.carry });
      }

      this.installKit();

      this.set("starting", "Starting your website…");
      // Astro 7's dev server may detach itself, so don't rely on this process staying up: poll the URL instead.
      const child = this.spawnLogged("npm", ["run", "dev", "--", "--port", String(port)], dir);
      let exitError: string | null = null;
      child.on("exit", (code) => {
        if (code) exitError = `The website's dev server exited with code ${code}`;
      });

      const deadline = Date.now() + START_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (await content.isReachable()) {
          if (!(await this.settingsReachable())) {
            this.state.log.push("The website's Open Sell settings aren't reachable, so themes, brand colours and the cart may not apply");
          }
          await this.afterStart();
          return this.set("running", "");
        }
        if (exitError) throw new Error(exitError);
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new Error(`The website didn't respond on port ${port} within ${START_TIMEOUT_MS / 1000}s`);
    } catch (err) {
      this.state.error = err instanceof Error ? err.message : String(err);
      this.set("error", "Couldn't set up your website");
    }
  }

  /** Syncs the storefront kit into the site (see kit.ts). */
  private installKit() {
    const { dir, kitDir } = this.opts;
    if (!existsSync(`${dir}/package.json`) || !existsSync(`${dir}/src`)) return;
    installKit(dir, kitDir, (line) => this.state.log.push(line));
    this.secret();
  }

  /** True when the site's Open Sell settings route answers with our secret. */
  private async settingsReachable(): Promise<boolean> {
    try {
      await this.opts.config.ping();
      return true;
    } catch {
      return false;
    }
  }

  /** Once the site answers: block types, settings (themes, carried-over values), starter content. */
  private async afterStart() {
    await this.registerBlocks();
    try {
      await this.migrateFileSettings();
      await publishThemes(this.opts.config, this.opts.themesDir);
      const { theme } = await this.opts.config.get(["theme"]);
      if (!theme) await this.opts.config.set({ theme: this.themeState()?.theme ?? "store" });
      const pendingCart = this.pendingCarry?.cartConfig;
      if (pendingCart) await this.opts.config.set({ cart: pendingCart });
      this.pendingCarry = null;
    } catch (err) {
      this.state.log.push(`Couldn't update the website's Open Sell settings: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.seedIfNeeded();
  }

  /**
   * Sites from before settings lived in the site's database kept them as files. Moves any
   * that the database doesn't have yet into it, then removes the old files.
   */
  private async migrateFileSettings() {
    const { dir, config } = this.opts;
    const legacy: [key: string, file: string][] = [
      ["brand", "src/opensell/brand.json"],
      ["brand.css", "public/opensell/brand.css"],
      ["custom.css", "public/opensell/custom.css"],
      ["cart", "src/opensell/cart.config.json"],
    ];
    const present = legacy.filter(([, file]) => existsSync(join(dir, file)));
    if (present.length === 0) return;
    const current = await config.get(present.map(([key]) => key));
    const moved: Record<string, string> = {};
    for (const [key, file] of present) if (current[key] === null) moved[key] = readFileSync(join(dir, file), "utf8");
    const { theme } = await config.get(["theme"]);
    const state = this.themeState();
    if (!theme && state?.theme) moved.theme = state.theme;
    await config.set(moved);
    for (const [, file] of present) rmSync(join(dir, file), { force: true });
    rmSync(join(dir, "public/opensell/themes"), { recursive: true, force: true }); // themes are served from settings now
    this.state.log.push(`Moved ${Object.keys(moved).length} Open Sell settings into the website's database`);
  }

  /**
   * Shared secret Open Sell sends to the site's /api/opensell/admin route (the site gets it as
   * OPENSELL_SECRET). Stored in the site folder so it survives restarts of either side.
   */
  secret(): string | null {
    if (this.bridgeSecret) return this.bridgeSecret;
    const file = join(this.opts.dir, ".opensell/harness.json");
    if (!existsSync(join(this.opts.dir, "package.json"))) return null;
    let secret: string | undefined;
    try {
      secret = JSON.parse(readFileSync(file, "utf8")).secret;
    } catch {}
    secret ??= randomBytes(32).toString("hex");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ secret }, null, 2) + "\n", { mode: 0o600 });
    this.bridgeSecret = secret;
    return secret;
  }

  private async registerBlocks() {
    await registerStoreBlocks(this.opts.content, (line) => this.state.log.push(line));
  }

  private themeState(): { theme: string; seeded: boolean; carry?: Carry } | null {
    try {
      return JSON.parse(readFileSync(join(this.opts.dir, ".opensell/theme.json"), "utf8"));
    } catch {
      return null;
    }
  }

  private writeThemeState(state: { theme: string; seeded: boolean; carry?: Carry }) {
    mkdirSync(join(this.opts.dir, ".opensell"), { recursive: true });
    writeFileSync(join(this.opts.dir, ".opensell/theme.json"), JSON.stringify(state, null, 2) + "\n");
  }

  /** Replaces the template's sample content with store starter content, once per new site. */
  private async seedIfNeeded() {
    const state = this.themeState();
    if (!state || state.seeded) return;
    this.set("starting", "Adding your store's pages…");
    try {
      await seedStoreContent(this.opts.content, this.opts.dir, state.carry ?? {}, this.opts.storeName);
      this.writeThemeState({ ...state, seeded: true });
    } catch (err) {
      this.state.log.push(`Couldn't add starter content: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Recreates the site on the default theme. The current site is moved aside to
   * sites/<name>.backup-<timestamp>; its title, tagline, home hero copy, any Open Sell form
   * on the home page and the cart settings carry over, unless `fresh` (a brand-new store).
   */
  async rebuild(opts: { fresh?: boolean } = {}): Promise<void> {
    const { dir, content } = this.opts;
    const carry: Carry = {};
    let cartConfig: string | null = null;
    if (opts.fresh) {
      if (await content.isReachable()) {
        await this.exec("npx", ["astro", "dev", "stop"], dir).catch(() => {});
        await this.waitUntil(async () => !(await content.isReachable()), 15_000);
      }
    } else if (await content.isReachable()) {
      cartConfig = (await this.opts.config.get(["cart"]).catch(() => ({ cart: null }))).cart ?? null;
      try {
        Object.assign(carry, await content.getSettings());
        const home = await content.getPage("home");
        const hero = home.blocks.find((b) => b._type === "marketing_hero");
        if (typeof hero?.headline === "string") carry.heroHeadline = hero.headline;
        if (typeof hero?.subheadline === "string") carry.heroSubheadline = hero.subheadline;
        carry.formBlock = home.blocks.find((b) => b._type === "opensell_form") as Block | undefined;
      } catch (err) {
        this.state.log.push(`Couldn't read the old site's content: ${err instanceof Error ? err.message : String(err)}`);
      }
      await this.exec("npx", ["astro", "dev", "stop"], dir).catch(() => {});
      await this.waitUntil(async () => !(await content.isReachable()), 15_000);
    }
    if (existsSync(dir)) renameSync(dir, `${dir}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    this.bridgeSecret = null;
    this.pendingCarry = { carry, cartConfig };
    await this.ensure();
  }

  private pendingCarry: { carry: Carry; cartConfig: string | null } | null = null;

  private async waitUntil(check: () => Promise<boolean>, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !(await check())) await new Promise((r) => setTimeout(r, 500));
  }

  private set(status: SiteStatus, step: string) {
    this.state.status = status;
    this.state.step = step;
    if (status !== "error") this.state.error = null;
  }

  private spawnLogged(cmd: string, args: string[], cwd: string) {
    const env = {
      ...process.env,
      ...this.opts.siteEnv,
      CI: "1",
      OPENSELL_FRAME_ANCESTORS: this.opts.frameAncestors,
      OPENSELL_SECRET: this.secret() ?? undefined,
    };
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const append = (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) this.state.log.push(line.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 300));
      }
      this.state.log.splice(0, Math.max(0, this.state.log.length - 40));
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    return child;
  }

  private exec(cmd: string, args: string[], cwd: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = this.spawnLogged(cmd, args, cwd);
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0]} failed with code ${code}`))));
    });
  }
}
