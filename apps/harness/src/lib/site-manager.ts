import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Block, EmDashContent } from "@storerig/data";
import { seedStoreContent, STORE_BLOCK_TYPES, type Carry } from "./store-theme.ts";
import { listThemes, publishThemes, THEME_OVERRIDES_STUB, type ThemeInfo } from "./themes.ts";

/** `npm create emdash@x` runs create-emdash@x. Pinned so fresh installs get a known-good template; bump deliberately. */
const CREATE_EMDASH = "emdash@1.8.0";
const START_TIMEOUT_MS = 120_000;


export type SiteStatus = "idle" | "creating" | "starting" | "running" | "error";

export interface SiteState {
  managed: boolean; // true when StoreRig creates and runs the site itself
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
  harnessUrl: string; // where the site's server reaches StoreRig (form submissions)
  frameAncestors: string; // origins allowed to embed the site, i.e. the harness
  kitDir: string; // StoreRig's storefront kit, copied into the site (apps/harness/storefront)
  themesDir: string; // apps/harness/themes; the "store" theme is applied when the site is created
  storeName: string;
  siteEnv: Record<string, string | undefined>; // extra env for the site's server, e.g. STRIPE_SECRET_KEY
}

/**
 * Local/self-hosted only: when no EMDASH_URL is configured, StoreRig scaffolds an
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
      const needsRestart = this.installKit();
      if (await content.isReachable()) {
        if (!needsRestart) {
          await this.registerBlocks();
          await this.seedIfNeeded();
          return this.set("running", "");
        }
        // New kit files need the server's env (e.g. the Stripe key): restart it once.
        this.set("starting", "Adding your shop's cart…");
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
        publishThemes(dir, this.opts.themesDir);
        writeFileSync(join(dir, "src/styles/theme.css"), THEME_OVERRIDES_STUB);
        const pending = this.pendingCarry;
        this.pendingCarry = null;
        if (pending?.cartConfig) {
          mkdirSync(join(dir, "src/storerig"), { recursive: true });
          writeFileSync(join(dir, "src/storerig/cart.config.json"), pending.cartConfig);
        }
        this.writeThemeState({ theme: "store", seeded: false, carry: pending?.carry });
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
          await this.registerBlocks();
          await this.seedIfNeeded();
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

  /**
   * Syncs the storefront kit into the site and adds the cart to the header.
   * New kit files are copied; kit files StoreRig installed earlier are upgraded only if
   * nobody has edited them since (tracked by hash in .storerig/kit.json), so the
   * merchant's or a developer's changes always stick. Returns true when the site's
   * server needs a restart to pick up its env (first install of the Stripe helpers).
   */
  private installKit(): boolean {
    const { dir, kitDir } = this.opts;
    if (!existsSync(`${dir}/package.json`) || !existsSync(`${dir}/src`)) return false;
    const manifestPath = join(dir, ".storerig/kit.json");
    const manifest: { files: Record<string, string> } = existsSync(manifestPath)
      ? JSON.parse(readFileSync(manifestPath, "utf8"))
      : { files: {} };
    let needsRestart = false;

    for (const file of listFiles(join(kitDir, "src"))) {
      const rel = relative(kitDir, file); // e.g. src/components/storerig/Cart.astro
      const target = join(dir, rel);
      const kit = readFileSync(file);
      const kitHash = sha256(kit);
      if (!existsSync(target)) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, kit);
        manifest.files[rel] = kitHash;
        if (rel.endsWith("lib/storerig/stripe.ts")) needsRestart = true;
        continue;
      }
      const current = readFileSync(target);
      const currentHash = sha256(current);
      if (currentHash === kitHash) {
        manifest.files[rel] = kitHash;
        continue;
      }
      // Files from before the manifest existed count as untouched if they still carry the kit's marker.
      const untouched = manifest.files[rel] ? manifest.files[rel] === currentHash : current.toString().includes("Added by StoreRig");
      if (untouched) {
        writeFileSync(target, kit);
        manifest.files[rel] = kitHash;
      } else if (manifest.files[rel] !== kitHash) {
        // Only worth mentioning when there's actually a newer kit version being held back.
        this.state.log.push(`Kept your edited ${rel} (StoreRig's newer version wasn't applied)`);
      }
    }

    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    this.addCartToHeader();
    this.addBlocksToRenderer();
    publishThemes(dir, this.opts.themesDir); // keeps the site's copies in step with StoreRig's themes
    // Sites themed before themes were served by the middleware had a theme compiled into
    // src/styles/theme.css; that would fight the served theme, so hand the file back as overrides.
    const overrides = join(dir, "src/styles/theme.css");
    if (existsSync(overrides) && /^\/\*\s*StoreRig "[^"]+" theme/.test(readFileSync(overrides, "utf8"))) {
      writeFileSync(overrides, THEME_OVERRIDES_STUB);
    }
    this.secret();
    return needsRestart;
  }

  /**
   * Shared secret the site's server sends with requests to StoreRig (see the kit's
   * lib/storerig/harness.ts). Stored in the site so it survives restarts of either side.
   */
  secret(): string | null {
    if (this.bridgeSecret) return this.bridgeSecret;
    const file = join(this.opts.dir, ".storerig/harness.json");
    if (!existsSync(join(this.opts.dir, "package.json"))) return null;
    let secret: string | undefined;
    try {
      secret = JSON.parse(readFileSync(file, "utf8")).secret;
    } catch {}
    secret ??= randomBytes(32).toString("hex");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ url: this.opts.harnessUrl, secret }, null, 2) + "\n", { mode: 0o600 });
    this.bridgeSecret = secret;
    return secret;
  }

  /** Registers the kit's page blocks (products grid, forms) with EmDash and allows them on pages. */
  private async registerBlocks() {
    for (const { def } of STORE_BLOCK_TYPES) {
      try {
        await this.opts.content.ensureBlockType(def as unknown as Parameters<EmDashContent["ensureBlockType"]>[0]);
        await this.opts.content.allowBlockType("pages", "content", def.slug);
      } catch (err) {
        this.state.log.push(`Couldn't add the ${def.label} block type: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  private themeState(): { theme: string; seeded: boolean; carry?: Carry } | null {
    try {
      return JSON.parse(readFileSync(join(this.opts.dir, ".storerig/theme.json"), "utf8"));
    } catch {
      return null;
    }
  }

  private writeThemeState(state: { theme: string; seeded: boolean; carry?: Carry }) {
    mkdirSync(join(this.opts.dir, ".storerig"), { recursive: true });
    writeFileSync(join(this.opts.dir, ".storerig/theme.json"), JSON.stringify(state, null, 2) + "\n");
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

  /** Current theme id (from the site's .storerig/theme.json). */
  currentTheme(): string | null {
    return this.themeState()?.theme ?? null;
  }

  /** Switches the site's look. Instant: the site's middleware reads the choice on the next request. */
  setTheme(id: string): ThemeInfo {
    const theme = listThemes(this.opts.themesDir).find((t) => t.id === id);
    if (!theme) throw new Error(`No theme called "${id}"`);
    publishThemes(this.opts.dir, this.opts.themesDir);
    const state = this.themeState() ?? { theme: id, seeded: true };
    this.writeThemeState({ ...state, theme: id });
    return theme;
  }

  /**
   * Recreates the site on the default theme. The current site is moved aside to
   * sites/<name>.backup-<timestamp>; its title, tagline, home hero copy, any StoreRig form
   * on the home page and the cart settings carry over.
   */
  async rebuild(): Promise<void> {
    const { dir, content } = this.opts;
    const carry: Carry = {};
    let cartConfig: string | null = null;
    if (await content.isReachable()) {
      try {
        Object.assign(carry, await content.getSettings());
        const home = await content.getPage("home");
        const hero = home.blocks.find((b) => b._type === "marketing_hero");
        if (typeof hero?.headline === "string") carry.heroHeadline = hero.headline;
        if (typeof hero?.subheadline === "string") carry.heroSubheadline = hero.subheadline;
        carry.formBlock = home.blocks.find((b) => b._type === "storerig_form") as Block | undefined;
      } catch (err) {
        this.state.log.push(`Couldn't read the old site's content: ${err instanceof Error ? err.message : String(err)}`);
      }
      await this.exec("npx", ["astro", "dev", "stop"], dir).catch(() => {});
      await this.waitUntil(async () => !(await content.isReachable()), 15_000);
    }
    const configPath = join(dir, "src/storerig/cart.config.json");
    if (existsSync(configPath)) cartConfig = readFileSync(configPath, "utf8");
    if (existsSync(dir)) renameSync(dir, `${dir}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    this.bridgeSecret = null;
    this.pendingCarry = { carry, cartConfig };
    await this.ensure();
  }

  private pendingCarry: { carry: Carry; cartConfig: string | null } | null = null;

  /** Maps the kit's page blocks to their components in the template's block renderer. */
  private addBlocksToRenderer() {
    const file = join(this.opts.dir, "src/components/MarketingBlocks.astro");
    if (!existsSync(file)) return;
    let source = readFileSync(file, "utf8");
    const mapping = "defineBlockComponents<PageContentBlock>({";
    if (!source.includes(mapping)) {
      this.state.log.push("Couldn't find the block renderer in src/components/MarketingBlocks.astro, so StoreRig blocks won't render");
      return;
    }
    const before = source;
    for (const { def, component } of STORE_BLOCK_TYPES) {
      if (source.includes(`${def.slug}: ${component.name}`)) continue;
      // Both edits go in the frontmatter: the import after the existing imports, the entry into the mapping.
      const importLine = `import ${component.name} from "${component.path}"; // added by StoreRig`;
      if (!source.includes(importLine)) source = source.replace(/^(import [^\n]+\n)(?!import )/m, `$1${importLine}\n`);
      source = source.replace(mapping, `${mapping}\n\t${def.slug}: ${component.name},`);
    }
    if (source !== before) writeFileSync(file, source);
  }

  /** Puts <StoreRigCart /> at the start of the template's header actions. Skips layouts it doesn't recognise. */
  private addCartToHeader(): boolean {
    const layout = join(this.opts.dir, "src/layouts/Base.astro");
    if (!existsSync(layout)) return false;
    const source = readFileSync(layout, "utf8");
    if (source.includes("StoreRigCart")) return false;
    const anchor = '<div class="nav__actions">';
    const imports = source.indexOf("\n---", 3); // end of the frontmatter
    if (!source.includes(anchor) || imports === -1) {
      this.state.log.push("Couldn't find the header in src/layouts/Base.astro, so the cart button wasn't added");
      return false;
    }
    const patched =
      source.slice(0, imports) +
      '\nimport StoreRigCart from "../components/storerig/Cart.astro"; // added by StoreRig' +
      source.slice(imports).replace(anchor, `${anchor}\n\t\t\t\t\t<StoreRigCart />`);
    writeFileSync(layout, patched);
    return true;
  }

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
    const env = { ...process.env, ...this.opts.siteEnv, CI: "1", STORERIG_FRAME_ANCESTORS: this.opts.frameAncestors };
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

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}
