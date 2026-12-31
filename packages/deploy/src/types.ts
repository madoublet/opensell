import type { SiteOptions } from "@opensell/site/backend";

export type DeployEnv = Record<string, string | undefined>;

/**
 * Where a store's website is published, kept in <site>/.opensell/publish.json (0600, never
 * committed). The top-level fields are the same for every target; `resources` belongs to the
 * target and must stay non-secret, because GitHub sync copies it to the store's repository so
 * another computer can publish to the same site.
 */
export interface PublishTarget {
  provider: string; // a DeployTarget id: "cloudflare", "aws", …
  name: string; // the site's resource name (Worker name, Lambda/bucket prefix, …)
  resources: Record<string, unknown>; // the target's own, non-secret: database ids, bucket, distribution, …
  secret: string; // OPENSELL_SECRET: how Open Sell authenticates to the site's admin route
  stripeWebhookSecret: string | null;
  url: string | null; // set after the first publish
  secretsSet?: boolean; // the site's base secrets were uploaded
  turnstileSecret?: string | null; // Cloudflare Turnstile secret for the site's forms
  turnstileManaged?: boolean; // Open Sell created the widget, so it keeps its domains up to date
  turnstilePushed?: string; // hash of the Turnstile secret the site has
  assistantPushed?: string; // hash of the OpenRouter key the site has (shopping assistant)
  commercePushed?: string; // hash of the payment provider key the site has (Stripe or Square)
  publishedAt?: string;
  hash?: string; // of the last published build, to tell whether there are unpublished changes
}

/** One rule of the static site's response headers: a path pattern ("/*", "/assets/*", "/llms.txt") and its headers. */
export interface HeaderRule {
  path: string;
  headers: Record<string, string>;
}

/** What gets published: the built site on disk, plus the settings baked into the backend. */
export interface DeployBundle {
  publicDir: string; // every static file, laid out by URL path ("/about" → about/index.html; 404.html)
  options: SiteOptions;
  headers: HeaderRule[];
}

export interface DeployContext {
  env: DeployEnv;
  /** A folder of the target's own for build output and scratch files (inside .opensell/deploy). */
  workDir: string;
  /** Progress for the merchant ("Creating the database…"). */
  log(message: string): void;
}

/** One .env setting a target reads. */
export interface DeploySetting {
  key: string; // e.g. CLOUDFLARE_API_TOKEN
  label: string;
  secret?: boolean; // never shown again once saved
  help?: string; // where to find it, in a sentence
  placeholder?: string;
  pattern?: string; // a regular expression the value must match
  patternHint?: string; // what the pattern means, if it doesn't match
}

/**
 * A place Open Sell can publish the store's website to. A target serves the static files in
 * `publicDir` with the given headers, runs `handleSite` (from @opensell/site/backend) for
 * /api/* with storage of its own behind `SiteData`, and keeps the site's secrets in its own
 * secret store. See docs/deploy-targets.md for how to add one.
 */
export interface DeployTarget {
  id: string;
  label: string; // "Cloudflare", "Amazon Web Services"
  description: string; // one line for the merchant
  /** The .env settings it reads, shown in Open Sell's Settings → Keys so the merchant can type them in. */
  settings: DeploySetting[];
  /** Whether its credentials are present; `reason` tells the merchant what to add. No network calls. */
  ready(env: DeployEnv): { ok: boolean; reason?: string };
  /** Checks the credentials actually work (Settings → Keys, after saving), in a sentence for the merchant. */
  verify(env: DeployEnv): Promise<{ ok: boolean; message: string }>;
  /**
   * First publish only: creates (or adopts) the durable resources the site needs before its
   * first deploy, such as its database, and returns their ids. Must be safe to run again.
   */
  setup(ctx: DeployContext, name: string): Promise<Record<string, unknown>>;
  /**
   * Publishes a build and returns the site's address. May return updated `resources`
   * (e.g. a CDN created on the first deploy); the publisher saves them before secrets are set.
   */
  deploy(ctx: DeployContext, target: PublishTarget, bundle: DeployBundle): Promise<{ url: string; resources?: Record<string, unknown> }>;
  /** Adds or replaces secrets on the live site (the others stay as they are). */
  setSecrets(ctx: DeployContext, target: PublishTarget, secrets: Record<string, string>): Promise<void>;
}
