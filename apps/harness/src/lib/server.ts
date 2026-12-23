import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { SiteManager } from "./site-manager.ts";
import { SiteStyles } from "./site-styles.ts";
import { prepareLogo } from "./logo.ts";
import { listThemes } from "./themes.ts";
import { createProvider, createSpecialists, storeTools, type ImageGenerator, type ModelProvider } from "@storerig/agent";
import {
  AppsRepo,
  BrandSettingsStore,
  CartSettingsStore,
  FormsRepo,
  EmDashContent,
  InboxRepo,
  SessionRepo,
  StripeCommerce,
  UsageRepo,
  migrate,
  openSqlite,
  type CommerceProvider,
} from "@storerig/data";

/** Everything an API route needs. Built once per process. */
export interface StoreContext {
  env: Record<string, string | undefined>;
  commerce: CommerceProvider | null; // null until Stripe is configured
  content: EmDashContent;
  inbox: InboxRepo;
  sessions: SessionRepo;
  apps: AppsRepo;
  usage: UsageRepo;
  site: SiteManager | null; // null when connected to an existing site via EMDASH_URL
  cart: CartSettingsStore | null; // the managed site's cart drawer settings
  styles: SiteStyles | null; // the managed site's custom CSS
  brand: BrandSettingsStore | null; // brand colour overrides for the managed site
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

  const db = openSqlite(resolve(root, env.STORERIG_DB ?? "storerig.db"));
  await migrate(db);

  const commerce = env.STRIPE_SECRET_KEY
    ? new StripeCommerce({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET })
    : null;

  // No EMDASH_URL: StoreRig creates and runs its own local site.
  const port = Number(env.EMDASH_PORT) || 4321;
  // The managed site is a local dev server, so StoreRig signs in through its dev bypass; a connected site needs a token.
  const content = new EmDashContent(env.EMDASH_URL || `http://localhost:${port}`, {
    token: env.EMDASH_TOKEN || undefined,
    devBypass: !env.EMDASH_URL,
  });
  const site = env.EMDASH_URL
    ? null
    : new SiteManager({
        dir: resolve(root, "sites/default"),
        port,
        template: env.EMDASH_TEMPLATE || "marketing",
        content,
        harnessUrl: env.STORERIG_URL || "http://localhost:4400",
        frameAncestors: env.STORERIG_URL || "http://localhost:4400 http://127.0.0.1:4400",
        kitDir: resolve(root, "apps/harness/storefront"),
        themesDir: resolve(root, "apps/harness/themes"),
        storeName: env.STORE_NAME || "My Store",
        siteEnv: { STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY },
      });
  void site?.ensure();

  const apps = new AppsRepo(db);
  let provider: ModelProvider | undefined;
  return {
    env,
    commerce,
    content,
    site,
    cart: site ? new CartSettingsStore(resolve(root, "sites/default/src/storerig/cart.config.json")) : null,
    styles: site ? new SiteStyles(resolve(root, "sites/default"), content.siteUrl) : null,
    brand: site
      ? new BrandSettingsStore({ json: resolve(root, "sites/default/src/storerig/brand.json"), css: resolve(root, "sites/default/public/storerig/brand.css") })
      : null,
    inbox: new InboxRepo(db),
    sessions: new SessionRepo(db),
    apps,
    usage: new UsageRepo(db),
    forms: new FormsRepo(db, apps),
    themesDir: resolve(root, "apps/harness/themes"),
    timeZone: env.STORE_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
    provider: () => (provider ??= createProvider(env)),
    specialists: createSpecialists(env),
  };
}

/** The tools for one turn. `builderSystem` is the Builder agent's brief for this turn. */
export function agentTools(c: StoreContext, builderSystem: string) {
  const site = c.site;
  const { builder, designer } = c.specialists;
  return storeTools({
    commerce: c.commerce,
    content: c.content,
    apps: c.apps,
    cart: c.cart,
    forms: site ? c.forms : null,
    themes: site
      ? { list: () => listThemes(c.themesDir), current: () => site.currentTheme(), apply: (id) => site.setTheme(id) }
      : null,
    images: designer
      ? {
          generator: designer,
          upload: (img) => c.content.uploadImage(img),
          setLogo: async (img, alt) => void (await c.content.updateSettings({ logo: { mediaId: img.id, alt } })),
          prepareLogo,
        }
      : null,
    builder: builder ? { provider: builder, system: builderSystem } : null,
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
