import Stripe from "stripe";
import type { CommerceProvider, NewProduct, Order, Product, ProductUpdate } from "./types.ts";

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
      this.stripe.prices.list({ active: true, limit: 100 }).autoPagingToArray({ limit: 1000 }),
      this.paymentLinksByPrice(),
    ]);
    // Products without a default price still sell through their other prices; use the newest active one.
    const newestPrice = new Map<string, Stripe.Price>();
    for (const price of prices) {
      const productId = typeof price.product === "string" ? price.product : price.product.id;
      if (!newestPrice.has(productId)) newestPrice.set(productId, price);
    }
    return products.map((p) => this.toProduct(p, links, newestPrice.get(p.id)));
  }

  async createProduct(input: NewProduct): Promise<Product> {
    const product = await this.stripe.products.create({
      name: input.name,
      description: input.description || undefined,
      default_price_data: {
        unit_amount: input.unitAmount,
        currency: input.currency,
        recurring: input.interval ? { interval: input.interval } : undefined,
      },
      expand: ["default_price"],
    });
    return this.toProduct(product, new Map());
  }

  async updateProduct(id: string, input: ProductUpdate): Promise<Product> {
    let defaultPrice: string | undefined;
    if (input.unitAmount !== undefined || input.interval !== undefined) {
      // Stripe prices are immutable: a new amount or billing interval means a new price.
      const current = await this.stripe.products.retrieve(id, { expand: ["default_price"] });
      const currentPrice = typeof current.default_price === "object" ? current.default_price : null;
      const unitAmount = input.unitAmount ?? currentPrice?.unit_amount;
      if (unitAmount == null) throw new Error("Set a price as well as the billing interval");
      const interval = input.interval === undefined ? currentPrice?.recurring?.interval : input.interval;
      const price = await this.stripe.prices.create({
        product: id,
        unit_amount: unitAmount,
        currency: input.currency ?? currentPrice?.currency ?? "usd",
        recurring: interval ? { interval } : undefined,
      });
      defaultPrice = price.id;
    }
    const product = await this.stripe.products.update(id, {
      name: input.name,
      description: input.description,
      active: input.active,
      images: input.images,
      default_price: defaultPrice,
      expand: ["default_price"],
    });
    return this.toProduct(product, await this.paymentLinksByPrice());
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

  private toProduct(p: Stripe.Product, linksByPrice: Map<string, string>, fallbackPrice?: Stripe.Price): Product {
    const price = (typeof p.default_price === "object" ? p.default_price : null) ?? fallbackPrice ?? null;
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      active: p.active,
      priceId: price?.id ?? null,
      unitAmount: price?.unit_amount ?? null,
      currency: price?.currency ?? null,
      interval: price?.recurring?.interval ?? null,
      images: p.images,
      checkoutUrl: price ? (linksByPrice.get(price.id) ?? null) : null,
      dashboardUrl: `${this.dashboard}/products/${p.id}`,
    };
  }
}

export function toOrder(s: Stripe.Checkout.Session, dashboard: string): Order {
  const paymentIntent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
  const subscription = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
  return {
    id: s.id,
    createdAt: new Date(s.created * 1000),
    amountTotal: s.amount_total ?? 0,
    currency: s.currency ?? "usd",
    customerEmail: s.customer_details?.email ?? null,
    customerName: s.customer_details?.name ?? null,
    lineItems: (s.line_items?.data ?? []).map((li) => ({
      description: li.description ?? "Item",
      quantity: li.quantity ?? 1,
      amountTotal: li.amount_total,
    })),
    paymentStatus: s.payment_status,
    mode: s.mode,
    dashboardUrl: paymentIntent
      ? `${dashboard}/payments/${paymentIntent}`
      : subscription
        ? `${dashboard}/subscriptions/${subscription}`
        : `${dashboard}/checkout/sessions/${s.id}`,
  };
}
