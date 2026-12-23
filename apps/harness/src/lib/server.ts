import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { SiteManager } from "./site-manager.ts";
import { CloudSite, readCloudLink } from "./cloud-site.ts";
import { SiteStyles } from "./site-styles.ts";
import { prepareLogo } from "./logo.ts";
import { History } from "./history.ts";
import { SiteSync } from "./site-sync.ts";
import { startStockSync } from "./stock-sync.ts";
import { applyTheme, currentTheme, listThemes } from "./themes.ts";
import { createProvider, createSpecialists, storeTools, type ImageAttachment, type ImageGenerator, type ModelProvider } from "@opensell/agent";
import {
  AppsRepo,
  BrandSettingsStore,
  CartSettingsStore,
  FormsRepo,
  EmDashContent,
  RemoteSiteConfig,
  addToCustomers,
  InboxRepo,
  SessionRepo,
  StripeCommerce,
  UsageRepo,
  migrate,
  openSqlite,
  type CommerceProvider,
} from "@opensell/data";

/** Everything an API route needs. Built once per process. */
export interface StoreContext {
  env: Record<string, string | undefined>;
  commerce: CommerceProvider | null; // null until Stripe is configured
  content: EmDashContent;
  inbox: InboxRepo;
  sessions: SessionRepo;
  apps: AppsRepo;
  usage: UsageRepo;
  site: SiteManager | CloudSite | null; // the site Open Sell manages (local dev server or live on Cloudflare); null when connected via EMDASH_URL
  siteConfig: RemoteSiteConfig | null; // the managed site's Open Sell settings (in its own database)
  siteSync: SiteSync | null; // publishes forms to the site and collects its form submissions
  cart: CartSettingsStore | null; // the managed site's cart drawer settings
  styles: SiteStyles | null; // the managed site's custom CSS
  brand: BrandSettingsStore | null; // brand colour overrides for the managed site
  history: History | null; // checkpoints for undo; the managed site only
  forms: FormsRepo;
  themesDir: string;
  timeZone: string; // IANA zone the merchant works in
  provider: () => ModelProvider; // lazy: throws if the AI provider isn't configured
  specialists: { builder: ModelProvider | null; designer: ImageGenerator | null };
}

let ctx: Promise<StoreContext> | undefined;

export function getContext(): Promise<StoreContext> {
  ctx ??= build();
  return ctx;
}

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

  const commerce = env.STRIPE_SECRET_KEY
    ? new StripeCommerce({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET })
    : null;

  // Which site Open Sell manages:
  // - EMDASH_URL set: an existing EmDash site it only connects to (no themes/cart/forms);
  // - sites/cloud connected (see docs/setup.md): the live site on Cloudflare;
  // - otherwise: a local site it creates and runs in sites/default (OPENSELL_SITE=local forces this).
  const cloudDir = resolve(root, "sites/cloud");
  const cloud = env.EMDASH_URL || env.OPENSELL_SITE === "local" ? null : readCloudLink(cloudDir);
  const port = Number(env.EMDASH_PORT) || 4321;
  const siteDir = cloud ? cloudDir : resolve(root, "sites/default");
  // The local site is a dev server, so Open Sell signs in through its dev bypass; other sites need a token.
  const content = cloud
    ? new EmDashContent(cloud.url, { token: cloud.token })
    : new EmDashContent(env.EMDASH_URL || `http://localhost:${port}`, { token: env.EMDASH_TOKEN || undefined, devBypass: !env.EMDASH_URL });
  let local: SiteManager | null = null;
  const siteConfig = env.EMDASH_URL
    ? null
    : new RemoteSiteConfig({ siteUrl: content.siteUrl, secret: () => (cloud ? cloud.secret : (local?.secret() ?? null)) });
  const site: SiteManager | CloudSite | null = !siteConfig
    ? null
    : cloud
      ? new CloudSite({ dir: cloudDir, content, config: siteConfig, themesDir: resolve(root, "apps/harness/themes"), storeName: env.STORE_NAME || "My Store", link: cloud })
      : (local = new SiteManager({
          dir: siteDir,
          port,
          template: env.EMDASH_TEMPLATE || "marketing",
          content,
          frameAncestors: env.OPENSELL_URL || "http://localhost:4400 http://127.0.0.1:4400",
          kitDir: resolve(root, "apps/harness/storefront"),
          themesDir: resolve(root, "apps/harness/themes"),
          config: siteConfig,
          storeName: env.STORE_NAME || "My Store",
          siteEnv: { STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY },
        }));
  void site?.ensure();

  const apps = new AppsRepo(db);
  const siteSync = siteConfig
    ? new SiteSync({
        config: siteConfig,
        forms: () => forms,
        toCustomers: commerce
          ? async (slug, record, marketingOptIn) => {
              const result = await addToCustomers({ commerce, apps }, slug, [record], { marketingOptIn: () => marketingOptIn });
              if (result.failed[0]) throw new Error(result.failed[0].reason);
            }
          : null,
      })
    : null;
  const forms = new FormsRepo(db, apps, async () => void (await siteSync?.publishForms(true).catch(() => {})));
  siteSync?.start();
  if (commerce) startStockSync(commerce);
  let provider: ModelProvider | undefined;
  return {
    env,
    commerce,
    content,
    site,
    siteConfig,
    siteSync,
    cart: siteConfig ? new CartSettingsStore(siteConfig) : null,
    styles: siteConfig ? new SiteStyles(siteConfig, content.siteUrl) : null,
    history: siteConfig ? new History({ db, content, config: siteConfig, siteDir }) : null,
    brand: siteConfig ? new BrandSettingsStore(siteConfig) : null,
    inbox: new InboxRepo(db),
    sessions: new SessionRepo(db),
    apps,
    usage: new UsageRepo(db),
    forms,
    themesDir: resolve(root, "apps/harness/themes"),
    timeZone: env.STORE_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
    provider: () => (provider ??= createProvider(env)),
    specialists: createSpecialists(env),
  };
}

/** The tools for one turn. `builderSystem` is the Builder agent's brief for this turn. */
export function agentTools(c: StoreContext, builderSystem: string, images: ImageAttachment[] = []) {
  const config = c.siteConfig;
  const { builder, designer } = c.specialists;
  return storeTools({
    commerce: c.commerce,
    content: c.content,
    apps: c.apps,
    cart: c.cart,
    forms: config ? c.forms : null,
    themes: config
      ? { list: () => listThemes(c.themesDir), current: () => currentTheme(config), apply: (id) => applyTheme(config, c.themesDir, id) }
      : null,
    images: designer
      ? {
          generator: designer,
          upload: (img) => c.content.uploadImage(img),
          setLogo: async (img, alt) => void (await c.content.updateSettings({ logo: { mediaId: img.id, alt } })),
          prepareLogo,
        }
      : null,
    builder: builder ? { provider: builder, system: builderSystem, images } : null,
    styles: c.styles,
    brand: c.brand,
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

export function errorMessage(err: unknown): string {
  if (err instanceof z.ZodError) return z.prettifyError(err);
  return err instanceof Error ? err.message : String(err);
}
