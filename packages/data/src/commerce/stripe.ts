import Stripe from "stripe";
import { MAX_PRODUCT_FEATURES, MAX_PRODUCT_IMAGES, type CommerceCapabilities, type CommerceProvider, type CommerceStats, type Customer, type CustomerInput, type Discount, type NewDiscount, DISCOUNT_CODE, type NewProduct, type Order, type ShippingAddress, type Product, type ProductOption, type ProductUpdate, type ProductVariant, type Subscription, type VariantInput } from "./types.ts";

export const STRIPE_CAPABILITIES: CommerceCapabilities = { subscriptions: true, discountCodes: true, localCurrency: true, shippingCountries: true, balance: true, featureChars: null };

export interface StripeCommerceOptions {
  secretKey: string;
  webhookSecret?: string;
}

/**
 * Stripe-backed commerce. Checkout links are Stripe Payment Links, which run on
 * Stripe Checkout; completed Checkout Sessions are treated as orders.
 */
export class StripeCommerce implements CommerceProvider {
  readonly name = "stripe";
  readonly label = "Stripe";
  readonly capabilities = STRIPE_CAPABILITIES;
  private stripe: Stripe;
  private webhookSecret: string | undefined;
  private dashboard: string;

  constructor(opts: StripeCommerceOptions) {
    this.stripe = new Stripe(opts.secretKey);
    this.webhookSecret = opts.webhookSecret;
    const testMode = /^(sk|rk)_test_/.test(opts.secretKey);
    this.dashboard = `https://dashboard.stripe.com${testMode ? "/test" : ""}`;
  }

  async listProducts(): Promise<Product[]> {
    const [products, prices, links] = await Promise.all([
      this.stripe.products.list({ active: true, limit: 100, expand: ["data.default_price"] }).autoPagingToArray({ limit: 1000 }),
      this.stripe.prices.list({ active: true, limit: 100 }).autoPagingToArray({ limit: 5000 }),
      this.paymentLinksByPrice(),
    ]);
    const byProduct = new Map<string, Stripe.Price[]>();
    for (const price of prices) {
      const productId = typeof price.product === "string" ? price.product : price.product.id;
      byProduct.set(productId, [...(byProduct.get(productId) ?? []), price]);
    }
    return products.map((p) => this.toProduct(p, links, byProduct.get(p.id) ?? []));
  }

  async createProduct(input: NewProduct): Promise<Product> {
    validateProductExtras(input);
    const hasVariants = Boolean(input.options?.length);
    const product = await this.stripe.products.create({
      name: input.name,
      description: input.description || undefined,
      images: input.images,
      marketing_features: input.features?.map((name) => ({ name })),
      shippable: input.shippable,
      metadata: input.trackInventory ? { opensell_track_inventory: "yes" } : undefined,
      expand: ["default_price"],
      ...(hasVariants
        ? {}
        : { default_price_data: { unit_amount: input.unitAmount, currency: input.currency, recurring: input.interval ? { interval: input.interval } : undefined } }),
    });
    if (hasVariants) {
      const variants = input.variants?.length ? input.variants : allCombinations(input.options!).map((options) => ({ options, unitAmount: input.unitAmount }));
      await this.setVariants(product.id, input.options!, variants, { currency: input.currency, interval: input.interval ?? null, unitAmount: input.unitAmount });
    } else if (input.stock !== undefined && typeof product.default_price === "object" && product.default_price) {
      await this.setStock(product.default_price.id, input.stock);
    }
    return this.getProduct(product.id);
  }

  async updateProduct(id: string, input: ProductUpdate): Promise<Product> {
    validateProductExtras(input);
    const current = await this.stripe.products.retrieve(id, { expand: ["default_price"] });
    const currentPrice = typeof current.default_price === "object" ? current.default_price : null;
    const currency = input.currency ?? currentPrice?.currency ?? "usd";
    const interval = input.interval === undefined ? (currentPrice?.recurring?.interval ?? null) : input.interval;
    const hasVariants = Boolean(parseOptions(current.metadata).length);
    let defaultPrice: string | undefined;

    if (input.options !== undefined) {
      await this.setVariants(id, input.options, input.variants ?? [], { currency, interval, unitAmount: input.unitAmount ?? currentPrice?.unit_amount ?? null });
    } else if (hasVariants && (input.unitAmount !== undefined || input.interval !== undefined)) {
      // Same variants, new price or billing for all of them.
      const product = await this.getProduct(id);
      await this.setVariants(
        id,
        product.options,
        product.variants.map((v) => ({ options: v.options, unitAmount: input.unitAmount ?? v.unitAmount, image: v.image })),
        { currency, interval, unitAmount: input.unitAmount ?? null },
      );
    } else if (input.unitAmount !== undefined || input.interval !== undefined) {
      // Stripe prices are immutable: a new amount or billing interval means a new price.
      const unitAmount = input.unitAmount ?? currentPrice?.unit_amount;
      if (unitAmount == null) throw new Error("Set a price as well as the billing interval");
      const stock = currentPrice?.metadata?.opensell_stock;
      const price = await this.stripe.prices.create({
        product: id,
        unit_amount: unitAmount,
        currency,
        recurring: interval ? { interval: interval as Stripe.PriceCreateParams.Recurring.Interval } : undefined,
        metadata: stock ? { opensell_stock: stock } : undefined, // stock moves to the new price
      });
      defaultPrice = price.id;
    }
    await this.stripe.products.update(id, {
      name: input.name,
      description: input.description,
      active: input.active,
      images: input.images,
      marketing_features: input.features?.map((name) => ({ name })),
      shippable: input.shippable,
      default_price: defaultPrice,
      metadata: input.trackInventory === undefined ? undefined : { opensell_track_inventory: input.trackInventory ? "yes" : "" },
    });
    if (input.stock !== undefined && !(input.options?.length ?? hasVariants)) {
      const updated = await this.stripe.products.retrieve(id);
      const priceId = typeof updated.default_price === "string" ? updated.default_price : updated.default_price?.id;
      if (priceId) await this.setStock(priceId, input.stock);
    }
    return this.getProduct(id);
  }

  async stats(since: Date): Promise<CommerceStats> {
    const created = { gte: Math.floor(since.getTime() / 1000) };
    const [txns, balance, activeSubs, canceledSubs, customers] = await Promise.all([
      this.stripe.balanceTransactions.list({ created, limit: 100 }).autoPagingToArray({ limit: 5000 }),
      this.stripe.balance.retrieve(),
      this.stripe.subscriptions.list({ status: "active", limit: 100, expand: ["data.items.data.price"] }).autoPagingToArray({ limit: 2000 }),
      this.stripe.subscriptions.list({ status: "canceled", limit: 100 }).autoPagingToArray({ limit: 2000 }),
      this.stripe.customers.list({ created, limit: 100 }).autoPagingToArray({ limit: 5000 }),
    ]);
    let fees = 0;
    let refunds = 0;
    let net = 0;
    for (const t of txns) {
      if (t.type === "charge" || t.type === "payment") fees += t.fee;
      if (t.type === "refund" || t.type === "payment_refund") refunds += -t.amount;
      if (t.type !== "payout") net += t.net;
    }
    // Monthly recurring revenue: every active subscription item normalised to a month.
    const perMonth: Record<string, number> = { day: 30, week: 52 / 12, month: 1, year: 1 / 12 };
    let mrr = 0;
    for (const s of activeSubs) {
      for (const item of s.items.data) {
        const r = item.price.recurring;
        if (!r || item.price.unit_amount == null) continue;
        mrr += (item.price.unit_amount * (item.quantity ?? 1) * (perMonth[r.interval] ?? 1)) / (r.interval_count || 1);
      }
    }
    const currency = balance.available[0]?.currency ?? "usd";
    const sum = (list: { amount: number; currency: string }[]) => list.filter((b) => b.currency === currency).reduce((n, b) => n + b.amount, 0);
    return {
      currency,
      fees,
      refunds,
      net,
      balance: { available: sum(balance.available), pending: sum(balance.pending) },
      subscriptions: {
        active: activeSubs.length,
        mrr: Math.round(mrr),
        canceled: canceledSubs.filter((s) => (s.canceled_at ?? 0) >= created.gte).length,
      },
      newCustomers: customers.length,
      newOptIns: customers.filter((c) => c.metadata?.marketing_opt_in === "yes").length,
    };
  }

  async setStock(priceId: string, stock: number | null): Promise<void> {
    await this.stripe.prices.update(priceId, { metadata: { opensell_stock: stock === null ? "" : String(Math.max(0, Math.floor(stock))) } });
  }

  async setOrderShipping(orderId: string, shipping: { trackingUrl: string | null } | null): Promise<Order> {
    // Checkout Session metadata, like the stock mark: Stripe stays the record, and the site's Worker reads it.
    await this.stripe.checkout.sessions.update(orderId, {
      metadata: { opensell_shipped_at: shipping ? new Date().toISOString() : "", opensell_tracking_url: shipping?.trackingUrl ?? "" },
    });
    return toOrder(await this.stripe.checkout.sessions.retrieve(orderId, { expand: ["line_items.data.price"] }), this.dashboard);
  }

  async listDiscounts(): Promise<Discount[]> {
    const out: Discount[] = [];
    for await (const p of this.stripe.promotionCodes.list({ limit: 100, expand: ["data.promotion.coupon.applies_to"] })) {
      // A code whose coupon was deleted (in Stripe's dashboard) can never be used again: leave it out.
      const coupon = p.promotion.coupon as { deleted?: boolean } | string | null;
      if (typeof coupon !== "object" || !coupon || coupon.deleted) continue;
      out.push(toDiscount(p));
      if (out.length >= 500) break;
    }
    return out;
  }

  async createDiscount(input: NewDiscount): Promise<Discount> {
    const code = input.code.trim().toUpperCase();
    if (!DISCOUNT_CODE.test(code)) throw new Error("Codes are 3–40 letters, digits, dashes or underscores");
    if ((input.percentOff == null) === (input.amountOff == null)) throw new Error("A discount takes either a percentage or an amount off");
    if (input.percentOff != null && !(input.percentOff > 0 && input.percentOff <= 100)) throw new Error("The percentage must be more than 0 and at most 100");
    if (input.amountOff != null && !(Number.isInteger(input.amountOff) && input.amountOff > 0)) throw new Error("The amount off must be a positive amount");
    const duration = input.duration ?? "once";
    if (duration === "repeating" && !(input.durationInMonths && input.durationInMonths > 0)) throw new Error("Say for how many months the discount repeats");
    // Codes must be unique among active codes; say so plainly instead of Stripe's error.
    const existing = await this.stripe.promotionCodes.list({ code, active: true, limit: 1 });
    if (existing.data.length) throw new Error(`There's already an active code ${code}`);
    const coupon = await this.stripe.coupons.create({
      name: code,
      ...(input.percentOff != null ? { percent_off: input.percentOff } : { amount_off: input.amountOff!, currency: (input.currency ?? "usd").toLowerCase() }),
      duration,
      ...(duration === "repeating" ? { duration_in_months: input.durationInMonths } : {}),
      ...(input.productIds?.length ? { applies_to: { products: input.productIds } } : {}),
      metadata: { opensell_source: "open-sell" },
    });
    const promo = await this.stripe.promotionCodes.create({
      promotion: { type: "coupon", coupon: coupon.id },
      code,
      ...(input.maxRedemptions ? { max_redemptions: input.maxRedemptions } : {}),
      ...(input.expiresAt ? { expires_at: Math.floor(new Date(input.expiresAt).getTime() / 1000) } : {}),
      restrictions: {
        first_time_transaction: Boolean(input.firstTimeOnly),
        ...(input.minimumAmount ? { minimum_amount: input.minimumAmount, minimum_amount_currency: (input.currency ?? "usd").toLowerCase() } : {}),
      },
      expand: ["promotion.coupon.applies_to"],
    });
    return toDiscount(promo);
  }

  async setDiscountActive(id: string, active: boolean): Promise<Discount> {
    return toDiscount(await this.stripe.promotionCodes.update(id, { active, expand: ["promotion.coupon.applies_to"] }));
  }

  async applyOrderToStock(orderId: string): Promise<boolean> {
    const session = await this.stripe.checkout.sessions.retrieve(orderId, { expand: ["line_items.data.price"] });
    if (session.status !== "complete" || session.metadata?.opensell_stock_applied) return false;
    // Mark first: if two callers race, the second sees the mark and stops.
    await this.stripe.checkout.sessions.update(orderId, { metadata: { opensell_stock_applied: new Date().toISOString() } });
    for (const item of session.line_items?.data ?? []) {
      const price = item.price;
      const current = parseStock(price?.metadata?.opensell_stock);
      if (!price || current === null) continue; // not tracked
      await this.setStock(price.id, current - (item.quantity ?? 1));
    }
    return true;
  }

  private async getProduct(id: string): Promise<Product> {
    const [product, prices, links] = await Promise.all([
      this.stripe.products.retrieve(id, { expand: ["default_price"] }),
      this.stripe.prices.list({ product: id, active: true, limit: 100 }).autoPagingToArray({ limit: 500 }),
      this.paymentLinksByPrice(),
    ]);
    return this.toProduct(product, links, prices);
  }

  /**
   * Makes the product's variants match `variants` (see ProductUpdate.options). Prices are
   * immutable in Stripe, so a changed amount or billing means a new price; prices for
   * variants that are gone are archived (orders and links that used them keep working).
   */
  private async setVariants(
    productId: string,
    options: ProductOption[],
    variants: VariantInput[],
    base: { currency: string; interval: string | null; unitAmount: number | null },
  ): Promise<void> {
    const existing = (await this.stripe.prices.list({ product: productId, active: true, limit: 100 }).autoPagingToArray({ limit: 500 })).filter((p) => p.metadata?.opensell_options);
    const recurring = base.interval ? { interval: base.interval as Stripe.PriceCreateParams.Recurring.Interval } : undefined;

    if (options.length === 0) {
      // Variants off: sell one plain price again.
      const amount = base.unitAmount ?? existing[0]?.unit_amount;
      if (amount == null) throw new Error("Set a price for the product");
      const price = await this.stripe.prices.create({ product: productId, unit_amount: amount, currency: base.currency, recurring });
      await this.stripe.products.update(productId, { default_price: price.id, metadata: { opensell_options: "" } });
      for (const p of existing) await this.stripe.prices.update(p.id, { active: false });
      return;
    }

    validateVariants(options, variants);
    const keyOf = (choice: Record<string, string>) => options.map((o) => choice[o.name]).join("\u0000");
    const byKey = new Map(existing.map((p) => [keyOf(parseChoice(p.metadata)), p]));
    const keep = new Set<string>();
    const priceIds: string[] = [];
    for (const v of variants) {
      const ordered = Object.fromEntries(options.map((o) => [o.name, v.options[o.name]!]));
      const found = byKey.get(keyOf(ordered));
      // Stock: as given, or carried over from the variant's current price.
      const stock = v.stock === undefined ? (found?.metadata.opensell_stock ?? "") : v.stock === null ? "" : String(Math.max(0, Math.floor(v.stock)));
      const metadata = { opensell_options: JSON.stringify(ordered), image: v.image ?? "", opensell_stock: stock };
      const sameBilling = found && found.currency === base.currency && (found.recurring?.interval ?? null) === base.interval;
      if (found && found.unit_amount === v.unitAmount && sameBilling) {
        keep.add(found.id);
        priceIds.push(found.id);
        if ((found.metadata.image ?? "") !== metadata.image || (found.metadata.opensell_stock ?? "") !== stock) {
          await this.stripe.prices.update(found.id, { metadata: { image: metadata.image, opensell_stock: stock } });
        }
        continue;
      }
      const price = await this.stripe.prices.create({
        product: productId,
        unit_amount: v.unitAmount,
        currency: base.currency,
        recurring,
        nickname: Object.values(ordered).join(" / ").slice(0, 120),
        metadata,
      });
      priceIds.push(price.id);
    }
    // The default price can't be archived, so point the product at a current variant first.
    await this.stripe.products.update(productId, { default_price: priceIds[0], metadata: { opensell_options: JSON.stringify(options) } });
    for (const p of existing) if (!keep.has(p.id)) await this.stripe.prices.update(p.id, { active: false });
  }

  async createCheckoutLink(productId: string): Promise<string> {
    const product = await this.stripe.products.retrieve(productId);
    let priceId = typeof product.default_price === "string" ? product.default_price : product.default_price?.id;
    priceId ??= (await this.stripe.prices.list({ product: productId, active: true, limit: 1 })).data[0]?.id;
    if (!priceId) throw new Error(`${product.name} has no price yet, so it can't be sold. Set a price first.`);

    const existing = (await this.paymentLinksByPrice()).get(priceId);
    if (existing) return existing;

    const link = await this.stripe.paymentLinks.create({
      line_items: [{ price: priceId, quantity: 1 }],
    });
    return link.url;
  }

  async listOrders(opts: { since?: Date; limit?: number; startingAfter?: string } = {}): Promise<Order[]> {
    const sessions = await this.stripe.checkout.sessions.list({
      status: "complete",
      limit: Math.min(100, opts.limit ?? 50),
      starting_after: opts.startingAfter,
      created: opts.since ? { gte: Math.floor(opts.since.getTime() / 1000) } : undefined,
      expand: ["data.line_items"],
    });
    return sessions.data.map((s) => toOrder(s, this.dashboard));
  }

  async parseOrderWebhook(rawBody: string, signature: string): Promise<Order | null> {
    if (!this.webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is not configured");
    const event = this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    if (event.type !== "checkout.session.completed") return null;
    const session = await this.stripe.checkout.sessions.retrieve(event.data.object.id, {
      expand: ["line_items"],
    });
    return toOrder(session, this.dashboard);
  }

  async listCustomers(opts: { query?: string; limit?: number; startingAfter?: string } = {}): Promise<{ customers: Customer[]; hasMore: boolean }> {
    const limit = Math.min(100, opts.limit ?? 50);
    const q = opts.query?.trim();
    if (q) {
      // Search matches substrings of 3+ characters; an exact email is quicker through list.
      if (q.includes("@")) {
        const c = await this.findCustomerByEmail(q);
        return { customers: c ? [c] : [], hasMore: false };
      }
      const safe = q.replace(/["\\]/g, "");
      const found = await this.stripe.customers.search({ query: `name~"${safe}" OR email~"${safe}"`, limit });
      return { customers: found.data.map((c) => this.toCustomer(c)), hasMore: found.has_more };
    }
    const page = await this.stripe.customers.list({ limit, starting_after: opts.startingAfter });
    return { customers: page.data.map((c) => this.toCustomer(c)), hasMore: page.has_more };
  }

  async getCustomer(id: string): Promise<Customer | null> {
    const c = await this.stripe.customers.retrieve(id);
    return c.deleted ? null : this.toCustomer(c);
  }

  async findCustomerByEmail(email: string): Promise<Customer | null> {
    const raw = await this.findStripeCustomer(email);
    return raw ? this.toCustomer(raw) : null;
  }

  async upsertCustomer(input: CustomerInput): Promise<{ customer: Customer; created: boolean }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`"${input.email}" isn't an email address`);
    const now = new Date().toISOString();
    const existing = await this.findStripeCustomer(email);
    const metadata: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.details ?? {})) {
      const key = k.slice(0, 40);
      if (!RESERVED_METADATA.has(key) && v !== "") metadata[key] = v.slice(0, 500);
    }
    if (input.marketingOptIn) {
      metadata.marketing_opt_in = "yes";
      if (existing?.metadata.marketing_opt_in !== "yes") metadata.marketing_opt_in_at = now;
    } else if (!existing) {
      metadata.marketing_opt_in = "no";
    }
    if (existing) {
      const updated = await this.stripe.customers.update(existing.id, {
        // Fill gaps only: never overwrite a name or phone the customer (or checkout) already gave.
        ...(input.name && !existing.name ? { name: input.name } : {}),
        ...(input.phone && !existing.phone ? { phone: input.phone } : {}),
        metadata,
      });
      return { customer: this.toCustomer(updated), created: false };
    }
    const created = await this.stripe.customers.create({
      email,
      ...(input.name ? { name: input.name } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      metadata: { ...metadata, opensell_source: (input.source ?? "Open Sell").slice(0, 500) },
    });
    return { customer: this.toCustomer(created), created: true };
  }

  async listCustomerOrders(customerId: string): Promise<Order[]> {
    const sessions = await this.stripe.checkout.sessions.list({ customer: customerId, status: "complete", limit: 100, expand: ["data.line_items"] });
    return sessions.data.map((s) => toOrder(s, this.dashboard));
  }

  async listOrdersByEmail(email: string): Promise<Order[]> {
    const all = new Map<string, Order>();
    for (const e of [...new Set([email.trim(), email.trim().toLowerCase()])]) {
      const sessions = await this.stripe.checkout.sessions.list({ customer_details: { email: e }, status: "complete", limit: 100, expand: ["data.line_items"] });
      for (const s of sessions.data) all.set(s.id, toOrder(s, this.dashboard));
    }
    return [...all.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listCustomerSubscriptions(customerId: string): Promise<Subscription[]> {
    const subs = await this.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
    // Stripe won't expand item → price → product (too deep), so name the products in one lookup.
    const productIds = [...new Set(subs.data.map((s) => s.items.data[0]?.price.product).filter((p): p is string => typeof p === "string"))];
    const names = new Map<string, string>();
    if (productIds.length) for (const p of (await this.stripe.products.list({ ids: productIds, limit: 100 })).data) names.set(p.id, p.name);
    return subs.data.map((s) => {
      const item = s.items.data[0];
      const product = item?.price.product;
      return {
        id: s.id,
        status: s.status,
        description: (typeof product === "string" ? names.get(product) : null) ?? item?.price.nickname ?? "Subscription",
        amount: item?.price.unit_amount ?? null,
        currency: item?.price.currency ?? null,
        interval: item?.price.recurring?.interval ?? null,
        currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
        dashboardUrl: `${this.dashboard}/subscriptions/${s.id}`,
      };
    });
  }

  async listCustomersByEmail(email: string): Promise<Customer[]> {
    return (await this.stripeCustomersByEmail(email)).map((c) => this.toCustomer(c));
  }

  /** Stripe's email filter is case-sensitive, so look up the address as typed and lowercased. */
  private async stripeCustomersByEmail(email: string): Promise<Stripe.Customer[]> {
    const all = new Map<string, Stripe.Customer>();
    for (const e of [...new Set([email.trim(), email.trim().toLowerCase()])]) {
      for (const c of await this.stripe.customers.list({ email: e, limit: 100 }).autoPagingToArray({ limit: 500 })) all.set(c.id, c);
    }
    return [...all.values()];
  }

  /**
   * The record to update for an email when there are several: the one Open Sell already
   * manages (it has Open Sell metadata), otherwise the newest.
   */
  private async findStripeCustomer(email: string): Promise<Stripe.Customer | null> {
    const all = await this.stripeCustomersByEmail(email);
    return all.find((c) => c.metadata?.opensell_source || c.metadata?.marketing_opt_in) ?? all.sort((a, b) => b.created - a.created)[0] ?? null;
  }

  private toCustomer(c: Stripe.Customer): Customer {
    const details = Object.fromEntries(Object.entries(c.metadata ?? {}).filter(([k]) => !RESERVED_METADATA.has(k)));
    return {
      id: c.id,
      name: c.name ?? null,
      email: c.email ?? null,
      phone: c.phone ?? null,
      createdAt: new Date(c.created * 1000),
      source: c.metadata?.opensell_source ?? null,
      marketingOptIn: c.metadata?.marketing_opt_in === "yes",
      marketingOptInAt: c.metadata?.marketing_opt_in_at ?? null,
      details,
      dashboardUrl: `${this.dashboard}/customers/${c.id}`,
    };
  }

  private async paymentLinksByPrice(): Promise<Map<string, string>> {
    const links = await this.stripe.paymentLinks.list({ active: true, limit: 100, expand: ["data.line_items"] });
    const byPrice = new Map<string, string>();
    for (const link of links.data) {
      const items = link.line_items?.data ?? [];
      // Only single-item links map cleanly to one product.
      if (items.length === 1 && items[0]?.price) byPrice.set(items[0].price.id, link.url);
    }
    return byPrice;
  }

  private toProduct(p: Stripe.Product, linksByPrice: Map<string, string>, prices: Stripe.Price[]): Product {
    const options = parseOptions(p.metadata);
    const variants: ProductVariant[] = options.length
      ? prices
          .filter((price) => price.unit_amount != null && price.metadata?.opensell_options)
          .map((price) => ({ price, choice: parseChoice(price.metadata) }))
          .filter(({ choice }) => options.every((o) => o.values.includes(choice[o.name] ?? "")))
          .map(({ price, choice }) => {
            const ordered = Object.fromEntries(options.map((o) => [o.name, choice[o.name]!]));
            return {
              priceId: price.id,
              options: ordered,
              label: Object.values(ordered).join(" / "),
              unitAmount: price.unit_amount!,
              currency: price.currency,
              interval: price.recurring?.interval ?? null,
              image: price.metadata.image || null,
              stock: parseStock(price.metadata.opensell_stock),
            };
          })
          .sort((a, b) => compareChoices(options, a.options, b.options))
      : [];
    const defaultPrice = typeof p.default_price === "object" && p.default_price?.active ? p.default_price : null;
    // Products without a default price still sell through their other prices; use the newest active one.
    const price = variants.length ? (prices.find((x) => x.id === variants[0]!.priceId) ?? null) : (defaultPrice ?? prices[0] ?? null);
    const lowest = variants.length ? Math.min(...variants.map((v) => v.unitAmount)) : (price?.unit_amount ?? null);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      active: p.active,
      features: (p.marketing_features ?? []).map((f) => f.name ?? "").filter(Boolean),
      shippable: p.shippable ?? null,
      trackInventory: p.metadata?.opensell_track_inventory === "yes",
      stock: variants.length ? null : parseStock(price?.metadata?.opensell_stock),
      options,
      variants,
      priceId: price?.id ?? null,
      unitAmount: lowest,
      currency: price?.currency ?? null,
      interval: price?.recurring?.interval ?? null,
      images: p.images,
      checkoutUrl: price && !variants.length ? (linksByPrice.get(price.id) ?? null) : null,
      dashboardUrl: `${this.dashboard}/products/${p.id}`,
    };
  }
}

/** Orders variants the way their options list values (S, M, L), not by when prices were made. */
export function compareChoices(options: ProductOption[], a: Record<string, string>, b: Record<string, string>): number {
  for (const o of options) {
    const d = o.values.indexOf(a[o.name] ?? "") - o.values.indexOf(b[o.name] ?? "");
    if (d) return d;
  }
  return 0;
}

/** Units on hand from price metadata; null when the price isn't tracked. */
function parseStock(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

function parseOptions(metadata: Stripe.Metadata | null | undefined): ProductOption[] {
  try {
    const parsed = JSON.parse(metadata?.opensell_options || "[]") as ProductOption[];
    return Array.isArray(parsed) ? parsed.filter((o) => o?.name && Array.isArray(o.values) && o.values.length) : [];
  } catch {
    return [];
  }
}

function parseChoice(metadata: Stripe.Metadata | null | undefined): Record<string, string> {
  try {
    return JSON.parse(metadata?.opensell_options || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Every combination of the options' values, e.g. Size × Color. */
export function allCombinations(options: ProductOption[]): Record<string, string>[] {
  return options.reduce<Record<string, string>[]>((acc, o) => acc.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: v }))), [{}]);
}

function validateProductExtras(input: { images?: string[]; features?: string[] }) {
  if (input.images && input.images.length > MAX_PRODUCT_IMAGES) throw new Error(`Stripe allows up to ${MAX_PRODUCT_IMAGES} images per product`);
  if (input.features && input.features.length > MAX_PRODUCT_FEATURES) throw new Error(`Stripe allows up to ${MAX_PRODUCT_FEATURES} features per product`);
  for (const f of input.features ?? []) if (f.length > 80) throw new Error(`Keep each feature under 80 characters ("${f.slice(0, 30)}…")`);
}

/** Checks variants against Stripe's limits and the options they claim to use. */
export function validateVariants(options: ProductOption[], variants: VariantInput[]) {
  const names = options.map((o) => o.name.trim());
  if (new Set(names).size !== names.length || names.some((n) => !n)) throw new Error("Each option needs a different, non-empty name");
  if (options.some((o) => o.values.length === 0 || new Set(o.values).size !== o.values.length)) throw new Error("Each option needs distinct values");
  if (JSON.stringify(options).length > 500) throw new Error("Too many options or values for Stripe (keep the list under 500 characters)");
  if (variants.length === 0) throw new Error("Add at least one variant to sell");
  if (variants.length > 100) throw new Error("Up to 100 variants per product");
  const seen = new Set<string>();
  for (const v of variants) {
    for (const o of options) {
      if (!o.values.includes(v.options[o.name] ?? "")) throw new Error(`Each variant needs a ${o.name} from: ${o.values.join(", ")}`);
    }
    const key = options.map((o) => v.options[o.name]).join("/");
    if (seen.has(key)) throw new Error(`The variant ${key} is listed twice`);
    seen.add(key);
    if (!Number.isInteger(v.unitAmount) || v.unitAmount < 0) throw new Error(`Give ${key} a price`);
  }
}

/** Metadata keys Open Sell manages itself (not shown as customer details). */
const RESERVED_METADATA = new Set(["opensell_source", "marketing_opt_in", "marketing_opt_in_at"]);

function shippingAddress(s: Stripe.Checkout.Session): ShippingAddress | null {
  const d = s.collected_information?.shipping_details;
  if (!d) return null;
  const a = d.address;
  return { name: d.name, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postal_code, country: a.country };
}

export function toOrder(s: Stripe.Checkout.Session, dashboard: string): Order {
  const paymentIntent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
  const subscription = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
  return {
    id: s.id,
    createdAt: new Date(s.created * 1000),
    amountTotal: s.amount_total ?? 0,
    currency: s.currency ?? "usd",
    customerId: typeof s.customer === "string" ? s.customer : (s.customer?.id ?? null),
    customerEmail: s.customer_details?.email ?? null,
    customerName: s.customer_details?.name ?? null,
    lineItems: (s.line_items?.data ?? []).map((li) => ({
      description: li.description ?? "Item",
      quantity: li.quantity ?? 1,
      amountTotal: li.amount_total,
      productId: typeof li.price?.product === "string" ? li.price.product : (li.price?.product?.id ?? null),
      priceId: li.price?.id ?? null,
    })),
    paymentStatus: s.payment_status,
    mode: s.mode,
    number: s.metadata?.opensell_order || s.id.slice(-8).toUpperCase(), // matches the storefront's orderNumber()
    shippedAt: s.metadata?.opensell_shipped_at ? new Date(s.metadata.opensell_shipped_at) : null,
    trackingUrl: s.metadata?.opensell_tracking_url || null,
    shippingAddress: shippingAddress(s),
    dashboardUrl: paymentIntent
      ? `${dashboard}/payments/${paymentIntent}`
      : subscription
        ? `${dashboard}/subscriptions/${subscription}`
        : `${dashboard}/checkout/sessions/${s.id}`,
  };
}

function toDiscount(p: Stripe.PromotionCode): Discount {
  const c = typeof p.promotion.coupon === "object" && p.promotion.coupon ? p.promotion.coupon : null;
  return {
    id: p.id,
    code: p.code,
    active: p.active,
    percentOff: c?.percent_off ?? null,
    amountOff: c?.amount_off ?? null,
    currency: c?.currency ?? p.restrictions.minimum_amount_currency ?? null,
    duration: c?.duration === "repeating" ? "repeating" : c?.duration === "forever" ? "forever" : "once",
    durationInMonths: c?.duration_in_months ?? null,
    productIds: c?.applies_to?.products?.length ? c.applies_to.products : null,
    maxRedemptions: p.max_redemptions,
    timesRedeemed: p.times_redeemed,
    expiresAt: p.expires_at ? new Date(p.expires_at * 1000).toISOString() : null,
    minimumAmount: p.restrictions.minimum_amount,
    firstTimeOnly: p.restrictions.first_time_transaction,
    createdAt: new Date(p.created * 1000).toISOString(),
  };
}
