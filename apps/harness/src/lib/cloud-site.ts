import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EmDashContent, RemoteSiteConfig } from "@opensell/data";
import type { SiteState } from "./site-manager.ts";
import { registerStoreBlocks, seedStoreContent } from "./store-theme.ts";
import { publishThemes } from "./themes.ts";

/** How Open Sell reaches the live site: sites/cloud/.opensell/cloud.json (private; never commit it). */
export interface CloudLink {
  url: string; // e.g. https://opensell-store.<subdomain>.workers.dev
  secret: string; // the Worker's OPENSELL_SECRET, for the kit's /api/opensell/admin route
  token?: string; // EmDash API token ("Open Sell", admin scope), from the device login
  seeded?: boolean; // store starter content has been added
}

export function readCloudLink(dir: string): CloudLink | null {
  const file = join(dir, ".opensell/cloud.json");
  if (!existsSync(file)) return null;
  try {
    const link = JSON.parse(readFileSync(file, "utf8")) as CloudLink;
    return link.url && link.secret && link.token ? link : null;
  } catch {
    return null;
  }
}

/**
 * The store's live site on Cloudflare (sites/cloud, deployed with `cf deploy`). Open Sell
 * manages it entirely over HTTP: content through EmDash's API with the "Open Sell" token,
 * Open Sell settings through the kit's admin route. Nothing runs locally.
 */
export class CloudSite {
  readonly location = "cloud" as const;
  private opts: { dir: string; content: EmDashContent; config: RemoteSiteConfig; themesDir: string; storeName: string; link: CloudLink };
  private state: SiteState = { managed: true, status: "idle", step: "", error: null, log: [] };
  private running: Promise<void> | null = null;
  private prepared = false;

  constructor(opts: CloudSite["opts"]) {
    this.opts = opts;
  }

  snapshot(): SiteState & { location: "cloud" } {
    return { ...this.state, log: [...this.state.log], location: "cloud" };
  }

  secret(): string {
    return this.opts.link.secret;
  }

  /** Makes sure the live site has Open Sell's blocks, themes and (once) store pages. Safe to call repeatedly. */
  ensure(): Promise<void> {
    if (this.prepared) return Promise.resolve();
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run() {
    const { content, config, themesDir } = this.opts;
    const log = (line: string) => {
      this.state.log.push(line);
      this.state.log.splice(0, Math.max(0, this.state.log.length - 40));
    };
    try {
      this.set("starting", "Connecting to your live site…");
      if (!(await content.isReachable())) throw new Error(`Your live site (${content.siteUrl}) isn't answering`);
      await config.ping();
      await registerStoreBlocks(content, log);
      await publishThemes(config, themesDir);
      const { theme } = await config.get(["theme"]);
      if (!theme) await config.set({ theme: "store" });
      if (!this.opts.link.seeded) {
        this.set("starting", "Adding your store's pages…");
        const settings = await content.getSettings();
        await seedStoreContent(content, this.opts.dir, { title: settings.title, tagline: settings.tagline }, this.opts.storeName);
        this.saveLink({ seeded: true });
      }
      this.prepared = true;
      this.set("running", "");
    } catch (err) {
      this.state.error = err instanceof Error ? err.message : String(err);
      this.set("error", "Couldn't connect to your live site");
    }
  }

  private saveLink(patch: Partial<CloudLink>) {
    Object.assign(this.opts.link, patch);
    writeFileSync(join(this.opts.dir, ".opensell/cloud.json"), JSON.stringify(this.opts.link, null, 2) + "\n", { mode: 0o600 });
  }

  private set(status: SiteState["status"], step: string) {
    this.state.status = status;
    this.state.step = step;
    if (status !== "error") this.state.error = null;
  }
}
