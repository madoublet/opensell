import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { backendVersion, DEPLOY_TARGETS, deployTarget, siteHeaders, slugName, type DeployContext, type DeployTarget, type PublishTarget } from "@opensell/deploy";
import type { AssistantConfig, BuiltSite } from "@opensell/site";
import type { CommerceOptions } from "@opensell/site/backend";
import { commerceSecrets } from "./commerce.ts";

export type { PublishTarget } from "@opensell/deploy";

/**
 * Publishing the store's website to the merchant's own cloud account. Where it goes is a deploy
 * target from @opensell/deploy (Cloudflare, AWS, …; see docs/deploy-targets.md): this class does
 * the parts every target shares (the build on disk, the admin secret, pushing secrets when they
 * change, the Stripe webhook, the publish fingerprint) and the target does the rest.
 *
 * Settings live in <site>/.opensell/publish.json (private to this user; never commit it).
 */
/** What the site's backend is built with, beyond the files: Turnstile, the shopping assistant, and where checkout ships to. */
export interface WorkerOptions {
  commerce: CommerceOptions;
  turnstile: boolean;
  assistant: AssistantConfig | null;
  assistantKey: string | null;
  shipTo: string[];
  promoCodes: boolean;
  localCurrency: boolean;
}
const NO_OPTIONS: WorkerOptions = { commerce: { provider: "stripe" }, turnstile: false, assistant: null, assistantKey: null, shipTo: [], promoCodes: false, localCurrency: false };
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

export interface PublishResult {
  url: string;
  files: number;
  bytes: number;
  seconds: number;
}

/** publish.json from before deploy targets (Cloudflare only): { worker, d1, … }. */
function upgrade(raw: Record<string, unknown>): PublishTarget {
  if (raw.provider) return raw as unknown as PublishTarget;
  const { worker, d1, ...rest } = raw as { worker: string; d1: unknown };
  return { ...(rest as Omit<PublishTarget, "provider" | "name" | "resources">), provider: "cloudflare", name: worker, resources: { d1 } };
}

export class Publisher {
  readonly siteDir: string;
  private env: Record<string, string | undefined>;
  private running: Promise<PublishResult> | null = null;
  lastError: string | null = null;
  /** What the publish is doing right now ("Uploading the site…"). */
  progress: string | null = null;

  constructor(siteDir: string, env: Record<string, string | undefined>) {
    this.siteDir = siteDir;
    this.env = env;
  }

  private get configFile() {
    return join(this.siteDir, ".opensell", "publish.json");
  }

  private get outDir() {
    return join(this.siteDir, ".opensell", "deploy");
  }

  async target(): Promise<PublishTarget | null> {
    if (!existsSync(this.configFile)) return null;
    return upgrade(JSON.parse(await readFile(this.configFile, "utf8")));
  }

  async saveTarget(t: PublishTarget) {
    await mkdir(dirname(this.configFile), { recursive: true });
    await writeFile(this.configFile, JSON.stringify(t, null, 2) + "\n", { mode: 0o600 });
    await chmod(this.configFile, 0o600);
  }

  /** Every deploy target, with whether this computer has its credentials. */
  targets() {
    return DEPLOY_TARGETS.map((t) => ({ id: t.id, label: t.label, description: t.description, ...t.ready(this.env) }));
  }

  /**
   * Where the site publishes: its existing target, else `preferred` (the merchant's pick),
   * OPENSELL_DEPLOY, or the first target with credentials.
   */
  async provider(preferred?: string): Promise<DeployTarget> {
    const existing = await this.target();
    if (existing) return deployTarget(existing.provider);
    const id = preferred || this.env.OPENSELL_DEPLOY || DEPLOY_TARGETS.find((t) => t.ready(this.env).ok)?.id || DEPLOY_TARGETS[0]!.id;
    return deployTarget(id);
  }

  async ready(preferred?: string): Promise<{ ok: boolean; reason?: string }> {
    return (await this.provider(preferred)).ready(this.env);
  }

  private context(provider: DeployTarget): DeployContext {
    return { env: this.env, workDir: join(this.outDir, provider.id), log: (m) => (this.progress = m) };
  }

  /**
   * First publish: picks the site's name (from the store's name, or OPENSELL_WORKER_NAME), lets
   * the target create its durable resources and generates the admin secret.
   */
  async setup(storeName: string, preferred?: string): Promise<PublishTarget> {
    const existing = await this.target();
    if (existing && Object.keys(existing.resources).length) return existing;
    const provider = await this.provider(preferred);
    const ready = provider.ready(this.env);
    if (!ready.ok) throw new Error(ready.reason);
    const name = existing?.name ?? (this.env.OPENSELL_WORKER_NAME || `${slugName(storeName)}-store`);
    const ctx = this.context(provider);
    await mkdir(ctx.workDir, { recursive: true });
    const resources = await provider.setup(ctx, name);
    const target: PublishTarget = existing ? { ...existing, resources } : { provider: provider.id, name, resources, secret: randomBytes(32).toString("hex"), stripeWebhookSecret: null, url: null };
    await this.saveTarget(target);
    return target;
  }

  /** Fingerprint of a publish: the files plus the backend's settings (which aren't in any file). */
  static hash(files: BuiltSite, media: string[], opts: WorkerOptions): string {
    const h = createHash("sha256");
    h.update(JSON.stringify({ turnstile: opts.turnstile, assistant: opts.assistant, key: opts.assistantKey ? keyHash(opts.assistantKey) : null, shipTo: opts.shipTo, promoCodes: opts.promoCodes, localCurrency: opts.localCurrency, backend: backendVersion() }));
    for (const [path, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) h.update(path).update(content);
    for (const m of [...media].sort()) h.update(m);
    return h.digest("hex").slice(0, 16);
  }

  /** Publishes one build at a time; a second call while one runs waits for it. */
  publish(files: BuiltSite, media: string[], storeName = "store", opts: WorkerOptions = NO_OPTIONS, preferred?: string): Promise<PublishResult> {
    this.running ??= this.setup(storeName, preferred)
      .then(() => this.run(files, media, opts))
      .finally(() => ((this.running = null), (this.progress = null)));
    return this.running;
  }

  get busy() {
    return this.running !== null;
  }

  private async run(files: BuiltSite, media: string[], opts: WorkerOptions): Promise<PublishResult> {
    const started = Date.now();
    const target = await this.target();
    if (!target) throw new Error("Publishing isn't set up yet (see docs/setup.md)");
    const provider = deployTarget(target.provider);
    const ctx = this.context(provider);
    try {
      // 1. The static site on disk.
      this.progress = "Building the site…";
      const pub = join(this.outDir, "public");
      await rm(pub, { recursive: true, force: true });
      await mkdir(ctx.workDir, { recursive: true });
      let bytes = 0;
      for (const [path, content] of files) {
        const file = join(pub, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, content);
        bytes += Buffer.byteLength(content);
      }
      if (existsSync(join(this.siteDir, "media"))) await cp(join(this.siteDir, "media"), join(pub, "media"), { recursive: true, filter: (src) => !src.split("/").pop()!.startsWith(".") });

      // 2. The target publishes it, with the backend.
      const { assistantKey: _key, ...options } = opts;
      const deployed = await provider.deploy(ctx, target, { publicDir: pub, options, headers: siteHeaders(opts.turnstile) });
      target.url = deployed.url;
      if (deployed.resources) target.resources = deployed.resources;
      await this.saveTarget(target);

      // 3. Secrets, whenever they're new or changed.
      const push = async (secrets: Record<string, string>) => {
        this.progress = "Setting the site's secrets…";
        await provider.setSecrets(ctx, target, secrets);
      };
      if (!target.secretsSet) {
        await push({ OPENSELL_SECRET: target.secret, STRIPE_WEBHOOK_SECRET: target.stripeWebhookSecret ?? "" });
        target.secretsSet = true;
        await this.saveTarget(target);
      }
      // The payment provider's key, whenever the provider or its key changes.
      const providerKey = commerceSecrets(this.env);
      const providerHash = keyHash(JSON.stringify(providerKey));
      if (target.commercePushed !== providerHash) {
        await push(providerKey);
        target.commercePushed = providerHash;
        await this.saveTarget(target);
      }
      // Stripe tells the site when a checkout completes, so stock goes down straight away (Square counts stock itself).
      if (opts.commerce.provider === "stripe" && !target.stripeWebhookSecret && this.env.STRIPE_SECRET_KEY) {
        target.stripeWebhookSecret = await this.createStripeWebhook(deployed.url);
        await push({ STRIPE_WEBHOOK_SECRET: target.stripeWebhookSecret });
        await this.saveTarget(target);
      }
      const turnstileHash = target.turnstileSecret ? keyHash(target.turnstileSecret) : undefined;
      if (target.turnstileSecret && target.turnstilePushed !== turnstileHash) {
        await push({ TURNSTILE_SECRET: target.turnstileSecret });
        target.turnstilePushed = turnstileHash;
      }
      if (opts.assistantKey && target.assistantPushed !== keyHash(opts.assistantKey)) {
        await push({ OPENROUTER_API_KEY: opts.assistantKey });
        target.assistantPushed = keyHash(opts.assistantKey);
      }
      Object.assign(target, { publishedAt: new Date().toISOString(), hash: Publisher.hash(files, media, opts) });
      await this.saveTarget(target);
      this.lastError = null;
      return { url: deployed.url, files: files.size + media.length, bytes, seconds: Math.round((Date.now() - started) / 100) / 10 };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  private async createStripeWebhook(siteUrl: string): Promise<string> {
    const params = new URLSearchParams({ url: `${siteUrl}/api/stripe-webhook`, description: "Open Sell: lower stock when an order completes" });
    params.append("enabled_events[]", "checkout.session.completed");
    params.append("enabled_events[]", "checkout.session.async_payment_succeeded");
    const res = await fetch("https://api.stripe.com/v1/webhook_endpoints", {
      method: "POST",
      headers: { authorization: `Bearer ${this.env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
      body: params,
    });
    const body = (await res.json()) as { secret?: string; error?: { message?: string } };
    if (!res.ok || !body.secret) throw new Error(`Couldn't register the Stripe webhook: ${body.error?.message ?? res.status}`);
    return body.secret;
  }
}
