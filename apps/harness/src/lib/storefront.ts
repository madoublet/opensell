import { createHash } from "node:crypto";
import { addToCustomers, type CommerceProvider, type FormsRepo, type AppsRepo, type Product } from "@opensell/data";
import { buildSite, handleApi, runtimeJs, shopifySiteCommerce, squareSiteCommerce, stripeSiteCommerce, type SiteCommerce, siteLanguages, toCatalog, TURNSTILE_TEST, type BuiltSite, type CatalogProduct, type SiteForm, type SiteInput, type SiteStore, type Translations } from "@opensell/site";
import type { Translator } from "./translator.ts";
import { commerceName, siteCommerceOptions } from "./commerce.ts";
import type { AppsService } from "./app-host.ts";
import { AssistantKey } from "./assistant-key.ts";
import { ensureReviews } from "./reviews.ts";
import { ensureDomain } from "./turnstile.ts";
import { Publisher, type PublishResult, type WorkerOptions } from "./publish.ts";

/**
 * The store's website: content from the site folder (SiteStore), products from Stripe and forms
 * from Open Sell, rendered by @opensell/site. Open Sell previews it at /site/… and publishes the
 * same build to the merchant's cloud (a deploy target: Cloudflare, AWS, …).
 */
export class Storefront {
  readonly store: SiteStore;
  private commerce: CommerceProvider | null;
  private forms: FormsRepo;
  private apps: AppsRepo;
  private env: Record<string, string | undefined>;
  private catalog: { at: number; products: Product[] } | null = null;
  private builds = new Map<string, { key: string; files: Promise<BuiltSite> }>(); // by base path
  readonly publisher: Publisher;
  readonly assistantKey: AssistantKey;
  /** The live site's address once it's published (https://…), else null. */
  liveUrl: string | null = null;
  /** The live site's admin secret (OPENSELL_SECRET), once publishing is set up. */
  siteSecret: string | null = null;
  /** Installed apps, for their islands (set once the app host exists). */
  appIslands: AppsService | null = null;
  /** Fills the other languages' translation tables (set once usage tracking exists). */
  translator: Translator | null = null;

  constructor(opts: { store: SiteStore; commerce: CommerceProvider | null; forms: FormsRepo; apps: AppsRepo; env: Record<string, string | undefined> }) {
    this.store = opts.store;
    this.publisher = new Publisher(opts.store.dir, opts.env);
    this.assistantKey = new AssistantKey(opts.store.dir, opts.env);
    this.env = opts.env;
    void this.publisher.target().then((t) => {
      this.liveUrl = t?.url ?? null;
      this.siteSecret = t?.secret ?? null;
    });
    this.commerce = opts.commerce;
    this.forms = opts.forms;
    this.apps = opts.apps;
  }

  /** The provider's products, cached for 30 seconds (call `productsChanged` after editing them). */
  async products(): Promise<Product[]> {
    if (!this.commerce) return [];
    if (this.catalog && Date.now() - this.catalog.at < 30_000) return this.catalog.products;
    const products = await this.commerce.listProducts();
    this.catalog = { at: Date.now(), products };
    return products;
  }

  productsChanged() {
    this.catalog = null;
  }

  async siteForms(): Promise<SiteForm[]> {
    return Object.values(await this.forms.publicForms());
  }

  async input(): Promise<SiteInput> {
    // Built-in reviews need their data app and form before the site can show or take them.
    const settings = await this.store.getSite();
    if (settings.reviews.enabled) await ensureReviews(this.apps, this.forms, settings.reviews).catch(() => {});
    const [site, pages, products, forms, key, collections] = await Promise.all([
      this.store.getSite(),
      this.store.listPages(),
      this.products(),
      this.siteForms(),
      this.assistantKey.current(),
      this.apps.publicCollections(), // custom data the apps publish (approved reviews…), built into the pages
    ]);
    // The shopping assistant shows only when it has a key to answer with.
    if (site.assistant.enabled && !key) site.assistant = { ...site.assistant, enabled: false };
    const catalog = toCatalog(products, site.currency);
    const islands = this.appIslands ? await this.appIslands.islandsFor({ site, pages, products: catalog }) : undefined;
    // Translation tables: the other languages', and the main one's when it isn't English (the storefront's own wording).
    const translations: Record<string, Translations> = {};
    for (const lang of siteLanguages(site)) if (lang !== "en") translations[lang] = await this.store.getTranslations(lang);
    return { site, pages, products: catalog, forms, islands, collections, translations };
  }

  /** The site built for a base path ("" live, "/site" for the preview); rebuilt only when its input changes. */
  async build(base = "", opts: { theme?: string } = {}): Promise<BuiltSite> {
    const input = await this.input();
    // The live build knows its own address (canonical links, sitemap, llms.txt); the preview doesn't need it.
    const origin = base === "" ? (this.liveUrl ?? "") : "";
    if (opts.theme) input.site = { ...input.site, theme: opts.theme }; // previewing a theme before applying it
    // The storefront script is part of the build too, so a new one rebuilds even when the content hasn't changed.
    const key = createHash("sha256").update(origin).update(runtimeJs()).update(JSON.stringify({ ...input, islands: [...(input.islands ?? [])] })).digest("hex");
    const slot = opts.theme ? `${base}#theme` : base;
    let cached = this.builds.get(slot);
    if (cached?.key !== key) this.builds.set(slot, (cached = { key, files: buildSite(input, { base, origin }) }));
    return cached.files;
  }

  /** Where the merchant can see a page: live once published, otherwise the preview. */
  pageUrl(slug: string): string {
    const path = slug === "home" ? "/" : `/${slug}`;
    return this.liveUrl ? `${this.liveUrl}${path}` : `/site${path === "/" ? "" : path}`;
  }

  /** The Worker's settings: Turnstile when it's on and has its secret; the assistant when it's on and has a key. */
  async workerOptions(): Promise<WorkerOptions> {
    const [site, target, key] = await Promise.all([this.store.getSite(), this.publisher.target(), this.assistantKey.current()]);
    const a = site.assistant;
    const can = this.commerce?.capabilities;
    return {
      commerce: await siteCommerceOptions(this.env, this.commerce).catch(() => ({ provider: "stripe" as const })),
      turnstile: site.turnstile.enabled && Boolean(site.turnstile.siteKey) && Boolean(target?.turnstileSecret),
      assistant: a.enabled && key ? { name: a.name, model: a.model, instructions: a.instructions, dailyLimit: a.dailyLimit, email: site.email } : null,
      assistantKey: a.enabled && key ? key.key : null,
      shipTo: site.cart.shipTo,
      promoCodes: site.cart.discountCodes && can?.discountCodes !== false,
      localCurrency: site.cart.localCurrency && can?.localCurrency !== false,
    };
  }

  /** The storefront's side of the provider, for the preview's checkout and receipts. */
  private async siteCommerce(): Promise<SiteCommerce | undefined> {
    const options = await siteCommerceOptions(this.env, this.commerce).catch(() => null);
    if (options?.provider === "square") return this.env.SQUARE_ACCESS_TOKEN ? squareSiteCommerce({ accessToken: this.env.SQUARE_ACCESS_TOKEN, locationId: options.locationId, sandbox: options.sandbox }) : undefined;
    if (options?.provider === "shopify") return shopifySiteCommerce({ shop: options.shop, clientId: this.env.SHOPIFY_CLIENT_ID, clientSecret: this.env.SHOPIFY_CLIENT_SECRET, accessToken: this.env.SHOPIFY_ACCESS_TOKEN });
    return this.env.STRIPE_SECRET_KEY && commerceName(this.env) === "stripe" ? stripeSiteCommerce({ secretKey: this.env.STRIPE_SECRET_KEY }) : undefined;
  }

  /** Builds the live site and publishes it (the first time, to `provider` if given). */
  async publish(provider?: string): Promise<PublishResult> {
    this.productsChanged(); // publish what Stripe has now
    await this.translator?.beforePublish(); // new or changed text goes live translated
    await this.appIslands?.refreshIslands({ force: true }).catch(() => {}); // fresh app islands; failures keep the last good render
    const [files, media, site] = await Promise.all([this.build(""), this.store.listMedia(), this.store.getSite()]);
    const target = await this.publisher.target();
    const worker = await this.workerOptions();
    let result = await this.publisher.publish(files, media, site.title, worker, provider);
    if (this.liveUrl !== result.url) {
      // First publish (or a new address): rebuild with the real address and publish again.
      this.liveUrl = result.url;
      result = await this.publisher.publish(await this.build(""), media, site.title, worker);
    }
    // A widget Open Sell created must allow the site's current address.
    if (worker.turnstile && target?.turnstileManaged && site.turnstile.siteKey) {
      await ensureDomain(this.env, site.turnstile.siteKey, new URL(result.url).hostname).catch(() => {});
    }
    this.siteSecret = (await this.publisher.target())?.secret ?? null;
    return result;
  }

  private autoTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Keeps the live site current: once it has been published, any change (pages, settings,
   * Stripe products) is republished a few seconds later. Changes are coalesced, and nothing is
   * deployed when the build is identical to what's live.
   */
  autoPublish(delayMs = 3000) {
    this.translator?.schedule(); // the preview's other languages catch up too, published or not
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = setTimeout(async () => {
      this.autoTimer = null;
      try {
        const target = await this.publisher.target();
        if (!target?.url || !(await this.publisher.ready()).ok) return;
        this.productsChanged();
        if ((await this.publishStatus()).changed) await this.publish();
      } catch {
        // publishStatus() shows the error in the Website tab
      }
    }, delayMs);
  }

  /** Whether publishing is set up, when it last ran, and whether the site has changed since. */
  async publishStatus() {
    const [ready, target, provider] = await Promise.all([this.publisher.ready(), this.publisher.target(), this.publisher.provider()]);
    let changed = false;
    if (target?.hash) {
      const [files, media] = await Promise.all([this.build(""), this.store.listMedia()]);
      changed = Publisher.hash(files, media, await this.workerOptions()) !== target.hash;
    }
    return {
      ready: ready.ok,
      reason: ready.reason ?? null,
      url: target?.url ?? null,
      publishedAt: target?.publishedAt ?? null,
      changed: target?.hash ? changed : true,
      busy: this.publisher.busy,
      progress: this.publisher.progress,
      error: this.publisher.lastError,
      // Where it publishes (fixed once published) and the places it could.
      provider: provider.id,
      fixed: Boolean(target),
      targets: this.publisher.targets(),
    };
  }

  private async sampleOrder() {
    const products = (await this.catalogProducts()).filter((p) => p.unitAmount != null || p.variants.length).slice(0, 2);
    const items = products.map((p, i) => {
      const v = p.variants[0];
      const unit = v?.unitAmount ?? p.unitAmount ?? 0;
      return { name: v ? `${p.name} (${v.label})` : p.name, quantity: i === 0 ? 2 : 1, amount: unit * (i === 0 ? 2 : 1), image: v?.image ?? p.images[0] ?? null };
    });
    const subtotal = items.reduce((n, i) => n + i.amount, 0);
    return { number: "SAMPLE01", email: "shopper@example.com", firstName: "Sam", currency: products[0]?.currency ?? "usd", subscription: false, items, subtotal, shipping: 0, tax: 0, discount: 0, total: subtotal };
  }

  async catalogProducts(): Promise<CatalogProduct[]> {
    return (await this.input()).products;
  }

  /**
   * The site's /api routes for the preview. Checkout and forms work for real (test them in
   * the preview); visits aren't counted, so the merchant's own browsing doesn't skew stats.
   */
  async api(request: Request): Promise<Response | null> {
    // The thank-you page previewed from the Website tab: a sample receipt from the real catalogue.
    if (new URL(request.url).pathname.endsWith("/api/order/preview")) return Response.json(await this.sampleOrder());
    return handleApi(request, {
      commerce: await this.siteCommerce(),
      siteUrl: `${new URL(request.url).origin}/site`, // checkout returns shoppers to the preview's thank-you page
      salt: "preview",
      forms: () => this.siteForms(),
      // Preview forms use Cloudflare's always-pass test keys when spam protection is on.
      turnstileSecret: (await this.store.getSite()).turnstile.enabled ? TURNSTILE_TEST.secret : undefined,
      shipTo: (await this.store.getSite()).cart.shipTo,
      promoCodes: (await this.store.getSite()).cart.discountCodes && this.commerce?.capabilities.discountCodes !== false,
      localCurrency: (await this.store.getSite()).cart.localCurrency && this.commerce?.capabilities.localCurrency !== false,
      submitForm: async (formId, values) => {
        const { def, record, marketingOptIn } = await this.forms.submit(formId, values);
        if (def.addToCustomers && this.commerce) await addToCustomers({ commerce: this.commerce, apps: this.apps }, def.app, [record], { marketingOptIn: () => marketingOptIn }).catch(() => {});
      },
      countStats: async () => {},
      countVisitor: async () => {},
      assistant: await this.previewAssistant(),
    });
  }

  /** The shopping assistant in the preview: the same code as live, reading the preview build. No daily cap. */
  private async previewAssistant() {
    const { assistant, assistantKey } = await this.workerOptions();
    if (!assistant || !assistantKey) return undefined;
    return {
      config: assistant,
      key: assistantKey,
      readFile: async (path: string) => (await this.build("/site")).get(path) ?? null,
    };
  }
}
