import { existsSync } from "node:fs";
import { createCommerce } from "./commerce.ts";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { SiteStore, toCatalog } from "@opensell/site";
import { createProvider, createSpecialists, storeTools, type ImageAttachment, type ImageGenerator, type ModelProvider } from "@opensell/agent";
import {
  AppsRepo,
  FormsRepo,
  RemoteSiteConfig,
  addToCustomers,
  InboxRepo,
  SessionRepo,
  UsageRepo,
  migrate,
  openSqlite,
  type CommerceProvider,
} from "@opensell/data";
import { History } from "./history.ts";
import { prepareLogo } from "./logo.ts";
import { optimizeImage } from "./media.ts";
import { setFavicon } from "./favicon.ts";
import { SiteSync } from "./site-sync.ts";
import { startStockSync, stopStockSync } from "./stock-sync.ts";
import { storeReport } from "./store-analytics.ts";
import { Translator } from "./translator.ts";
import { Storefront } from "./storefront.ts";
import { AppsService } from "./app-host.ts";
import { GitSync } from "./git-sync.ts";

/** Everything an API route needs. Built once per process. */
export interface StoreContext {
  env: Record<string, string | undefined>;
  commerce: CommerceProvider | null; // the store's payment provider (Stripe or Square); null until it has a key
  storefront: Storefront; // the store's website (static HTML + Tailwind): content in sites/store, published to Cloudflare
  inbox: InboxRepo;
  sessions: SessionRepo;
  apps: AppsRepo;
  usage: UsageRepo;
  siteConfig: RemoteSiteConfig; // the live site's admin route: published forms, queued submissions, visit counts
  siteSync: SiteSync; // publishes forms to the live site and collects its form submissions
  history: History; // checkpoints of the website, for undo
  forms: FormsRepo;
  timeZone: string; // IANA zone the merchant works in
  provider: () => ModelProvider; // lazy: throws if the AI provider isn't configured
  specialists: { builder: ModelProvider | null; designer: ImageGenerator | null };
  mcpApps: AppsService; // installed third-party apps (MCP servers): the policy gate, their tools and islands
  gitSync: GitSync; // the website and non-secret settings in a GitHub repository, for another computer
}

let ctx: Promise<StoreContext> | undefined;
let closeDb: (() => Promise<void>) | null = null;

export function getContext(): Promise<StoreContext> {
  ctx ??= build();
  return ctx;
}

/**
 * Rebuilds everything after Open Sell's settings change (keys typed into Settings → Keys), so
 * Stripe, the AI provider and the rest pick them up without a restart. Requests already running
 * finish with the old context; background timers are replaced by the new one's.
 */
export async function reloadContext(): Promise<StoreContext> {
  const old = ctx;
  const close = closeDb;
  ctx = undefined;
  await old?.catch(() => null);
  const next = await getContext();
  setTimeout(() => void close?.().catch(() => {}), 60_000).unref?.(); // after in-flight requests
  return next;
}

/** The repo-root .env that Open Sell reads its settings from. */
export const envFile = () => join(findRepoRoot(process.cwd()), ".env");

function findRepoRoot(from: string): string {
  let dir = resolve(from);
  while (!existsSync(join(dir, "pnpm-workspace.yaml"))) {
    const parent = dirname(dir);
    if (parent === dir) return resolve(from);
    dir = parent;
  }
  return dir;
}

async function build(): Promise<StoreContext> {
  const root = findRepoRoot(process.cwd());
  const envFile = join(root, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = process.env;

  const db = openSqlite(resolve(root, env.OPENSELL_DB ?? "opensell.db"));
  await migrate(db);
  closeDb = () => db.destroy();

  const commerce = createCommerce(env);

  const apps = new AppsRepo(db);
  // The website: JSON content in the site folder, previewed by Open Sell and published to Cloudflare.
  const siteStore = new SiteStore(resolve(root, env.OPENSELL_SITE_DIR || "sites/store"));
  await siteStore.ensure({ title: env.STORE_NAME || "My Store" });
  let siteSync: SiteSync | null = null;
  const forms = new FormsRepo(db, apps, async () => void (await siteSync?.publishForms(true).catch(() => {})));
  const storefront = new Storefront({ store: siteStore, commerce, forms, apps, env });
  const usage = new UsageRepo(db);
  // The other languages' translations: filled before publishing and shortly after changes, then republished.
  storefront.translator = new Translator({ storefront, env, usage });
  storefront.translator.onChange = () => storefront.autoPublish();
  // Open Sell manages the live site through its admin route, with the secret from its publish settings.
  const siteConfig = new RemoteSiteConfig({ siteUrl: () => storefront.liveUrl, secret: () => storefront.siteSecret });
  siteSync = new SiteSync({
    config: siteConfig,
    forms: () => forms,
    toCustomers: commerce
      ? async (slug, record, marketingOptIn) => {
          const result = await addToCustomers({ commerce, apps }, slug, [record], { marketingOptIn: () => marketingOptIn });
          if (result.failed[0]) throw new Error(result.failed[0].reason);
        }
      : null,
    onSaved: () => storefront.autoPublish(), // republishes only if a published record changed
  });
  siteSync.start();
  if (commerce?.name === "stripe") startStockSync(commerce); // Square keeps its own inventory
  else stopStockSync();
  // Stripe changes outside Open Sell (sales lowering stock, dashboard edits) reach the live site's
  // static pages, structured data, llms.txt and products.json: rebuild every few minutes and
  // republish only when something changed. One timer per process, even across dev reloads.
  const g = globalThis as { __opensellRefresh?: ReturnType<typeof setInterval> };
  if (g.__opensellRefresh) clearInterval(g.__opensellRefresh);
  let provider: ModelProvider | undefined;
  const context = {} as StoreContext;
  const mcpApps = await AppsService.create({ db, site: siteStore, env, commerce, liveUrl: () => storefront.liveUrl, analytics: (days) => storeReport(context, days as 30) });
  storefront.appIslands = mcpApps;
  mcpApps.productsForIslands = async () => toCatalog(await storefront.products(), (await siteStore.getSite()).currency);
  g.__opensellRefresh = setInterval(() => {
    void storefront.autoPublish(0);
    // Apps: re-check manifests daily, and re-render islands that are due (republishing if they changed).
    void mcpApps.host.recheckDue();
    void mcpApps.refreshIslands().then((changed) => changed && storefront.autoPublish()).catch(() => {});
  }, 5 * 60_000);
  const history = new History({ db, store: siteStore });
  const gitSync = new GitSync({
    root,
    site: siteStore,
    apps,
    forms,
    publisher: storefront.publisher,
    history,
    installedApps: async () => (await mcpApps.host.list()).map((i) => ({ id: i.appId, name: i.manifest.name, manifestUrl: i.manifestUrl })),
    onPulled: () => {
      // A pulled publish target means this computer now publishes to the same site.
      void storefront.publisher.target().then((t) => {
        storefront.liveUrl ??= t?.url ?? null;
        void siteSync?.publishForms(true).catch(() => {});
        void storefront.autoPublish();
      });
    },
  });
  return Object.assign(context, {
    env,
    commerce,
    storefront,
    siteConfig,
    siteSync,
    history,
    inbox: new InboxRepo(db),
    sessions: new SessionRepo(db),
    apps,
    usage,
    forms,
    timeZone: env.STORE_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
    provider: () => (provider ??= createProvider(env)),
    specialists: createSpecialists(env),
    mcpApps,
    gitSync,
  });
}

/** The tools for one turn. `builderSystem` is the Builder agent's brief for this turn. */
export async function agentTools(c: StoreContext, builderSystem: string, images: ImageAttachment[] = []) {
  const { builder, designer } = c.specialists;
  const { storefront } = c;
  return storeTools({
    commerce: c.commerce,
    apps: c.apps,
    website: { store: storefront.store, pageUrl: (slug) => storefront.pageUrl(slug) },
    forms: c.forms,
    images: designer
      ? {
          generator: designer,
          upload: async (img) => {
            const web = await optimizeImage(img.data, img.filename);
            const src = await storefront.store.addMedia(web.data, web.filename);
            return { image: { src, alt: img.alt }, url: `/site${src}`, publicUrl: storefront.liveUrl ? `${storefront.liveUrl}${src}` : null };
          },
          setLogo: async (img) => void (await storefront.store.saveSite({ ...(await storefront.store.getSite()), logo: img.image })),
          setFavicon: async (img) => void (await setFavicon(storefront.store, await readFile(join(storefront.store.mediaDir, img.image.src.slice("/media/".length))))),
          prepareLogo,
        }
      : null,
    builder: builder ? { provider: builder, system: builderSystem, images } : null,
    analytics: { report: (days) => storeReport(c, days) },
    extra: await c.mcpApps.agentTools(),
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

export function errorMessage(err: unknown): string {
  if (err instanceof z.ZodError) return z.prettifyError(err);
  return err instanceof Error ? err.message : String(err);
}
