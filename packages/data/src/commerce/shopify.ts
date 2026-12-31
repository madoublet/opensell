import { DISCOUNT_CODE, MAX_PRODUCT_FEATURES, MAX_PRODUCT_IMAGES, type CommerceCapabilities, type CommerceProvider, type CommerceStats, type Customer, type CustomerInput, type Discount, type NewDiscount, type NewProduct, type Order, type Product, type ProductOption, type ProductUpdate, type ProductVariant, type Subscription, type VariantInput } from "./types.ts";
import { allCombinations, compareChoices, validateVariants } from "./stripe.ts";

export const SHOPIFY_CAPABILITIES: CommerceCapabilities = { subscriptions: false, discountCodes: true, localCurrency: false, shippingCountries: false, balance: false, featureChars: null };

export interface ShopifyCommerceOptions {
  /** The store's myshopify.com domain. */
  shop: string;
  /** A Dev Dashboard app's credentials (client credentials grant)… */
  clientId?: string;
  clientSecret?: string;
  /** …or an older admin-created app's access token. */
  accessToken?: string;
}

/** Shopify API version (matches @opensell/site's storefront client). */
const VERSION = "2026-10";
const NS = "opensell";

/**
 * Headless Shopify. Shopify keeps the products (options and variants are Shopify's own), stock
 * (each variant's available quantity; Open Sell sets it at the store's primary location),
 * orders (all of the store's), customers (email marketing consent is Shopify's) and discount
 * codes; shoppers check out on Shopify's checkout. Product features live in the product
 * metafield `opensell.features`, and where a customer came from and their details in
 * `opensell.profile` (JSON). No subscriptions (they need a Shopify subscriptions app).
 */
export class ShopifyCommerce implements CommerceProvider {
  readonly name = "shopify";
  readonly label = "Shopify";
  readonly capabilities = SHOPIFY_CAPABILITIES;
  private opts: ShopifyCommerceOptions;
  private token: { value: string; expires: number } | null = null;
  private shopPromise: Promise<{ currency: string; locationId: string }> | null = null;
  /** Shopify pages with cursors; Open Sell pages by "the last id you saw". */
  private cursors = new Map<string, string>();

  constructor(opts: ShopifyCommerceOptions) {
    this.opts = { ...opts, shop: normalizeShop(opts.shop) };
  }

  private get admin() {
    return `https://admin.shopify.com/store/${this.opts.shop.replace(/\.myshopify\.com$/, "")}`;
  }

  private async accessToken(): Promise<string> {
    if (this.opts.accessToken) return this.opts.accessToken;
    if (this.token && this.token.expires > Date.now() + 5 * 60_000) return this.token.value;
    if (!this.opts.clientId || !this.opts.clientSecret) throw new Error("Shopify isn't connected: add the app's client id and secret in Settings → Keys");
    const res = await fetch(`https://${this.opts.shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.opts.clientId, client_secret: this.opts.clientSecret }),
    });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
    if (!res.ok || !json.access_token) throw new Error(`Shopify didn't accept the app's client id and secret${json.error_description || json.error ? ` (${json.error_description ?? json.error})` : ""}`);
    this.token = { value: json.access_token, expires: Date.now() + (json.expires_in ?? 86_399) * 1000 };
    return json.access_token;
  }

  /** One Admin GraphQL call. A mutation's first userError is thrown (`payload` names its field). */
  private async gql<T>(query: string, variables: Record<string, unknown> = {}, payload?: string): Promise<T> {
    const res = await fetch(`https://${this.opts.shop}/admin/api/${VERSION}/graphql.json`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-shopify-access-token": await this.accessToken() },
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: Record<string, unknown>; errors?: { message?: string }[] | string };
    const error = typeof json.errors === "string" ? json.errors : json.errors?.[0]?.message;
    if (!res.ok || error || !json.data) throw new Error(error ? `Shopify: ${error}` : `Shopify request failed (${res.status})`);
    if (payload) {
      const errors = (json.data[payload] as { userErrors?: { message: string }[] } | null)?.userErrors;
      if (errors?.length) throw new Error(errors[0]!.message);
    }
    return json.data as T;
  }

  /** The store's currency and the location Open Sell sets stock at (the primary one). */
  shopInfo(): Promise<{ currency: string; locationId: string }> {
    this.shopPromise ??= this.gql<{ shop: { currencyCode: string }; location: { id: string } | null }>(SHOP)
      .then((d) => {
        if (!d.location) throw new Error("This Shopify store has no location. Add one in Shopify → Settings → Locations.");
        return { currency: d.shop.currencyCode, locationId: d.location.id };
      })
      .catch((err) => {
        this.shopPromise = null;
        throw err;
      });
    return this.shopPromise;
  }

  // ---------- Products ----------

  async listProducts(): Promise<Product[]> {
    const { currency } = await this.shopInfo();
    const out: Product[] = [];
    let after: string | null = null;
    for (let page = 0; page < 20; page++) {
      const d: { products: { nodes: GqlProduct[]; pageInfo: PageInfo } } = await this.gql(PRODUCTS, { first: 50, after, query: "-status:archived" });
      out.push(...d.products.nodes.map((p) => this.toProduct(p, currency)));
      if (!d.products.pageInfo.hasNextPage) break;
      after = d.products.pageInfo.endCursor;
    }
    return out;
  }

  private async getProduct(id: string): Promise<Product> {
    const { currency } = await this.shopInfo();
    const d = await this.gql<{ product: GqlProduct | null }>(PRODUCT, { id: gid("Product", id) });
    if (!d.product) throw new Error("That product isn't in Shopify");
    return this.toProduct(d.product, currency);
  }

  private toProduct(p: GqlProduct, currency: string): Product {
    const options: ProductOption[] = p.hasOnlyDefaultVariant ? [] : p.options.map((o) => ({ name: o.name, values: o.optionValues.map((v) => v.name) }));
    const stockOf = (v: GqlVariant) => (v.inventoryItem.tracked ? Math.max(0, v.inventoryQuantity ?? 0) : null);
    const variants: ProductVariant[] = options.length
      ? p.variants.nodes
          .map((v) => {
            const choice = Object.fromEntries(v.selectedOptions.map((o) => [o.name, o.value]));
            return { priceId: numericId(v.id), options: choice, label: Object.values(choice).join(" / "), unitAmount: toMinor(v.price, currency), currency: currency.toLowerCase(), interval: null, image: mediaUrl(v.media.nodes[0]), stock: stockOf(v) };
          })
          .sort((a, b) => compareChoices(options, a.options, b.options))
      : [];
    const first = p.variants.nodes[0];
    return {
      id: numericId(p.id),
      name: p.title,
      description: p.description || null,
      active: p.status === "ACTIVE",
      features: parseList(p.features?.value),
      shippable: first ? first.inventoryItem.requiresShipping : null,
      trackInventory: p.variants.nodes.some((v) => v.inventoryItem.tracked),
      stock: !options.length && first ? stockOf(first) : null,
      options,
      variants,
      priceId: first ? numericId(first.id) : null,
      unitAmount: variants.length ? Math.min(...variants.map((v) => v.unitAmount)) : first ? toMinor(first.price, currency) : null,
      currency: currency.toLowerCase(),
      interval: null,
      images: p.media.nodes.map(mediaUrl).filter((u): u is string => Boolean(u)),
      checkoutUrl: null,
      dashboardUrl: `${this.admin}/products/${numericId(p.id)}`,
    };
  }

  async createProduct(input: NewProduct): Promise<Product> {
    if (input.interval) throw new Error("Shopify sells subscriptions through a subscriptions app, which Open Sell doesn't connect to yet. Sell it as a one-off price.");
    validateExtras(input);
    const { currency, locationId } = await this.shopInfo();
    const options = input.options ?? [];
    const variants: VariantInput[] = options.length ? (input.variants?.length ? input.variants : allCombinations(options).map((o) => ({ options: o, unitAmount: input.unitAmount }))) : [{ options: {}, unitAmount: input.unitAmount, stock: input.stock }];
    if (options.length) validateVariants(options, variants);
    const track = Boolean(input.trackInventory);
    const d = await this.gql<{ productSet: { product: { id: string } | null } }>(
      PRODUCT_SET,
      {
        input: {
          title: input.name,
          descriptionHtml: textToHtml(input.description ?? ""),
          status: "ACTIVE",
          productOptions: setOptions(options),
          variants: variants.map((v) => setVariant(options, v, currency, { tracked: track, requiresShipping: input.shippable !== false })),
          files: (input.images ?? []).map((src) => ({ originalSource: src, contentType: "IMAGE", alt: input.name })),
          metafields: [featuresMetafield(input.features ?? [])],
        },
      },
      "productSet",
    );
    const id = d.productSet.product!.id;
    await this.publishEverywhere(id);
    const created = await this.gql<{ product: GqlProduct }>(PRODUCT, { id });
    if (track) {
      const items = created.product.variants.nodes.map((v) => ({ item: v.inventoryItem.id, stock: variants.find((x) => sameChoice(options, x.options, v.selectedOptions))?.stock ?? null }));
      await this.setQuantities(locationId, items);
    }
    return this.getProduct(id);
  }

  async updateProduct(id: string, input: ProductUpdate): Promise<Product> {
    if (input.interval) throw new Error("Shopify sells subscriptions through a subscriptions app, which Open Sell doesn't connect to yet. Sell it as a one-off price.");
    validateExtras(input);
    const { currency, locationId } = await this.shopInfo();
    const { product: p } = await this.gql<{ product: GqlProduct | null }>(PRODUCT, { id: gid("Product", id) });
    if (!p) throw new Error("That product isn't in Shopify");
    const currentOptions: ProductOption[] = p.hasOnlyDefaultVariant ? [] : p.options.map((o) => ({ name: o.name, values: o.optionValues.map((v) => v.name) }));
    const track = input.trackInventory ?? p.variants.nodes.some((v) => v.inventoryItem.tracked);
    const shippable = input.shippable ?? p.variants.nodes[0]?.inventoryItem.requiresShipping ?? true;
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set.title = input.name;
    if (input.description !== undefined) set.descriptionHtml = textToHtml(input.description);
    if (input.active !== undefined) set.status = input.active ? "ACTIVE" : "ARCHIVED";
    if (input.features !== undefined) set.metafields = [featuresMetafield(input.features)];
    if (input.images !== undefined) {
      // Photos Shopify already has (by its own URL) stay as they are; new ones are copied in.
      const have = new Map(p.media.nodes.filter((m) => m.id && mediaUrl(m)).map((m) => [mediaUrl(m)!, m.id!]));
      set.files = input.images.map((src) => (have.has(src) ? { id: have.get(src) } : { originalSource: src, contentType: "IMAGE", alt: input.name ?? p.title }));
    }

    // Variants: every change goes through productSet's full list, keeping existing variants by id.
    let wanted: { choice: Record<string, string>; stock: number | null | undefined }[] = [];
    const variantFields = input.options !== undefined || input.unitAmount !== undefined || input.trackInventory !== undefined || input.shippable !== undefined || input.variants !== undefined;
    if (variantFields) {
      const options = input.options ?? currentOptions;
      const list: VariantInput[] =
        input.options !== undefined
          ? options.length
            ? (input.variants ?? [])
            : [{ options: {}, unitAmount: input.unitAmount ?? toMinor(p.variants.nodes[0]?.price, currency), stock: input.stock }]
          : p.variants.nodes.map((v) => ({
              options: options.length ? Object.fromEntries(v.selectedOptions.map((o) => [o.name, o.value])) : {},
              unitAmount: input.unitAmount ?? toMinor(v.price, currency),
              ...(!options.length && input.stock !== undefined ? { stock: input.stock } : {}),
            }));
      if (options.length) validateVariants(options, list);
      set.productOptions = setOptions(options);
      set.variants = list.map((v) => {
        const existing = p.variants.nodes.find((x) => (options.length ? sameChoice(options, v.options, x.selectedOptions) : true));
        const image = v.image === undefined ? undefined : v.image;
        return { ...setVariant(options, { ...v, image }, currency, { tracked: track, requiresShipping: shippable }), ...(existing ? { id: existing.id } : {}) };
      });
      wanted = list.map((v) => ({ choice: v.options, stock: v.stock }));
    } else if (input.stock !== undefined && !currentOptions.length) {
      wanted = [{ choice: {}, stock: input.stock }];
    }
    if (Object.keys(set).length) await this.gql(PRODUCT_SET, { identifier: { id: p.id }, input: set }, "productSet");
    if (track && wanted.some((w) => w.stock !== undefined)) {
      const { product } = await this.gql<{ product: GqlProduct }>(PRODUCT, { id: p.id });
      const options = input.options ?? currentOptions;
      const items = product.variants.nodes.flatMap((v) => {
        const w = wanted.find((x) => (options.length ? sameChoice(options, x.choice, v.selectedOptions) : true));
        return w && w.stock !== undefined ? [{ item: v.inventoryItem.id, stock: w.stock }] : [];
      });
      await this.setQuantities(locationId, items);
    }
    return this.getProduct(id);
  }

  /** New products go on every sales channel the app can see (Online Store, Headless…), as Shopify's admin does. */
  private async publishEverywhere(productId: string) {
    const d = await this.gql<{ publications: { nodes: { id: string }[] } }>(PUBLICATIONS).catch(() => null);
    const input = (d?.publications.nodes ?? []).map((n) => ({ publicationId: n.id }));
    if (input.length) await this.gql(PUBLISH, { id: productId, input }, "publishablePublish").catch(() => {});
  }

  // ---------- Stock ----------

  /** Sets available units at the location, stocking the item there first if Shopify hasn't. Null leaves an item alone. */
  private async setQuantities(locationId: string, list: { item: string; stock: number | null }[]) {
    const quantities = list.filter((l) => l.stock !== null).map((l) => ({ inventoryItemId: l.item, locationId, quantity: Math.max(0, Math.floor(l.stock!)), changeFromQuantity: null }));
    if (!quantities.length) return;
    const set = () => this.gql(INVENTORY_SET, { input: { name: "available", reason: "correction", quantities }, key: crypto.randomUUID() }, "inventorySetQuantities");
    try {
      await set();
    } catch (err) {
      if (!/stocked|location/i.test(String(err))) throw err;
      for (const q of quantities) await this.gql(INVENTORY_ACTIVATE, { item: q.inventoryItemId, location: locationId, key: crypto.randomUUID() }, "inventoryActivate").catch(() => {});
      await set();
    }
  }

  async setStock(variantId: string, stock: number | null): Promise<void> {
    const { locationId } = await this.shopInfo();
    const d = await this.gql<{ productVariant: { inventoryItem: { id: string; tracked: boolean } } | null }>(VARIANT_ITEM, { id: gid("ProductVariant", variantId) });
    if (!d.productVariant) throw new Error("That variant isn't in Shopify");
    const item = d.productVariant.inventoryItem;
    if (item.tracked !== (stock !== null)) await this.gql(INVENTORY_ITEM_UPDATE, { id: item.id, input: { tracked: stock !== null } }, "inventoryItemUpdate");
    await this.setQuantities(locationId, [{ item: item.id, stock }]);
  }

  /** Shopify lowers stock itself when an order is placed. */
  async applyOrderToStock(): Promise<boolean> {
    return false;
  }

  /** A cart link (Shopify's cart permalink) that opens checkout with one of the product. */
  async createCheckoutLink(productId: string): Promise<string> {
    const product = await this.getProduct(productId);
    if (product.variants.length) throw new Error(`${product.name} has variants, so shoppers pick one on its product page. Share that page instead.`);
    if (!product.priceId) throw new Error(`${product.name} has nothing to sell yet.`);
    return `https://${this.opts.shop}/cart/${product.priceId}:1`;
  }

  // ---------- Orders ----------

  private async orders(query: string, first: number, after?: string | null): Promise<{ orders: Order[]; next: string | null; last: string | null }> {
    const d = await this.gql<{ orders: { nodes: GqlOrder[]; pageInfo: PageInfo } }>(ORDERS, { query, first, after: after ?? null });
    const nodes = d.orders.nodes;
    return { orders: nodes.filter(paid).map((o) => this.toOrder(o)), next: d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null, last: nodes.at(-1) ? numericId(nodes.at(-1)!.id) : null };
  }

  async listOrders(opts: { since?: Date; limit?: number; startingAfter?: string } = {}): Promise<Order[]> {
    const after = opts.startingAfter ? this.cursors.get(`orders:${opts.startingAfter}`) : undefined;
    if (opts.startingAfter && !after) return [];
    const { orders, next, last } = await this.orders(opts.since ? `created_at:>='${opts.since.toISOString()}'` : "", Math.min(100, opts.limit ?? 50), after);
    if (next && last) this.cursors.set(`orders:${last}`, next);
    return orders;
  }

  private toOrder(o: GqlOrder): Order {
    const currency = o.totalPriceSet.shopMoney.currencyCode;
    const shipped = o.fulfillments.find((f) => f.status === "SUCCESS");
    const a = o.shippingAddress;
    return {
      id: numericId(o.id),
      createdAt: new Date(o.createdAt),
      amountTotal: toMinor(o.totalPriceSet.shopMoney.amount, currency),
      currency: currency.toLowerCase(),
      customerId: o.customer ? numericId(o.customer.id) : null,
      customerEmail: o.email ?? null,
      customerName: o.customer?.displayName ?? a?.name ?? null,
      lineItems: o.lineItems.nodes.map((li) => ({
        description: li.variantTitle && li.variantTitle !== "Default Title" ? `${li.title} (${li.variantTitle})` : li.title,
        quantity: li.quantity,
        amountTotal: toMinor(li.originalTotalSet.shopMoney.amount, currency),
        productId: li.product ? numericId(li.product.id) : null,
        priceId: li.variant ? numericId(li.variant.id) : null,
      })),
      paymentStatus: "paid",
      mode: "payment",
      number: o.name.replace(/^#/, ""),
      shippedAt: shipped ? new Date(shipped.createdAt) : null,
      trackingUrl: shipped?.trackingInfo[0]?.url ?? null,
      shippingAddress: a ? { name: a.name ?? "", line1: a.address1, line2: a.address2, city: a.city, state: a.provinceCode, postalCode: a.zip, country: a.countryCodeV2 } : null,
      dashboardUrl: `${this.admin}/orders/${numericId(o.id)}`,
    };
  }

  /** Shopify's order webhooks aren't used: Open Sell checks for new orders every few minutes. */
  async parseOrderWebhook(): Promise<Order | null> {
    return null;
  }

  /**
   * Shipping is a Shopify fulfillment, so the shopper also gets Shopify's shipping email. A new
   * tracking link updates the fulfillment; null cancels it (not shipped after all).
   */
  async setOrderShipping(orderId: string, shipping: { trackingUrl: string | null } | null): Promise<Order> {
    const id = gid("Order", orderId);
    const { order } = await this.gql<{ order: { fulfillments: { id: string; status: string }[]; fulfillmentOrders: { nodes: { id: string; status: string }[] } } | null }>(ORDER_FULFILLMENT, { id });
    if (!order) throw new Error("That order isn't in Shopify");
    const done = order.fulfillments.filter((f) => f.status === "SUCCESS");
    if (!shipping) {
      for (const f of done) await this.gql(FULFILLMENT_CANCEL, { id: f.id }, "fulfillmentCancel");
    } else if (done.length) {
      if (shipping.trackingUrl) await this.gql(TRACKING_UPDATE, { id: done[0]!.id, info: { url: shipping.trackingUrl } }, "fulfillmentTrackingInfoUpdate");
    } else {
      const open = order.fulfillmentOrders.nodes.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS");
      if (!open.length) throw new Error("Shopify has nothing left to ship on this order.");
      await this.gql(
        FULFILLMENT_CREATE,
        { fulfillment: { lineItemsByFulfillmentOrder: open.map((f) => ({ fulfillmentOrderId: f.id })), notifyCustomer: true, ...(shipping.trackingUrl ? { trackingInfo: { url: shipping.trackingUrl } } : {}) } },
        "fulfillmentCreate",
      );
    }
    const [updated] = (await this.orders(`id:${numericId(orderId)}`, 1)).orders;
    if (!updated) throw new Error("That order isn't in Shopify");
    return updated;
  }

  // ---------- Customers ----------

  async listCustomers(opts: { query?: string; limit?: number; startingAfter?: string } = {}): Promise<{ customers: Customer[]; hasMore: boolean }> {
    const after = opts.startingAfter ? this.cursors.get(`customers:${opts.startingAfter}`) : undefined;
    if (opts.startingAfter && !after) return { customers: [], hasMore: false };
    const d = await this.gql<{ customers: { nodes: GqlCustomer[]; pageInfo: PageInfo } }>(CUSTOMERS, { first: Math.min(100, opts.limit ?? 50), after: after ?? null, query: opts.query?.trim() ? searchTerm(opts.query.trim()) : null });
    const list = d.customers.nodes;
    if (d.customers.pageInfo.hasNextPage && list.length) this.cursors.set(`customers:${numericId(list.at(-1)!.id)}`, d.customers.pageInfo.endCursor!);
    return { customers: list.map((c) => this.toCustomer(c)), hasMore: d.customers.pageInfo.hasNextPage };
  }

  async getCustomer(id: string): Promise<Customer | null> {
    const d = await this.gql<{ customer: GqlCustomer | null }>(CUSTOMER, { id: gid("Customer", id) }).catch(() => null);
    return d?.customer ? this.toCustomer(d.customer) : null;
  }

  private async byEmail(email: string): Promise<GqlCustomer | null> {
    const d = await this.gql<{ customers: { nodes: GqlCustomer[] } }>(CUSTOMERS, { first: 5, after: null, query: `email:${quote(email.trim().toLowerCase())}` });
    return d.customers.nodes.find((c) => c.defaultEmailAddress?.emailAddress?.toLowerCase() === email.trim().toLowerCase()) ?? null;
  }

  async findCustomerByEmail(email: string): Promise<Customer | null> {
    const c = await this.byEmail(email);
    return c ? this.toCustomer(c) : null;
  }

  /** Shopify keeps one customer per email. */
  async listCustomersByEmail(email: string): Promise<Customer[]> {
    const c = await this.findCustomerByEmail(email);
    return c ? [c] : [];
  }

  async upsertCustomer(input: CustomerInput): Promise<{ customer: Customer; created: boolean }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`"${input.email}" isn't an email address`);
    const existing = await this.byEmail(email);
    const [firstName, ...rest] = (input.name ?? "").trim().split(/\s+/);
    const profile = parseProfile(existing?.profile?.value);
    const details = { ...profile.details, ...Object.fromEntries(Object.entries(input.details ?? {}).filter(([, v]) => v !== "").map(([k, v]) => [k.slice(0, 40), v.slice(0, 200)])) };
    const next: Profile = { ...profile, details, ...(existing ? {} : { source: (input.source ?? "Open Sell").slice(0, 100) }) };
    const metafields = JSON.stringify(next) !== JSON.stringify(profile) ? [{ namespace: NS, key: "profile", type: "json", value: JSON.stringify(next) }] : [];
    const consent = { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN", consentUpdatedAt: new Date().toISOString() };
    let id: string;
    if (existing) {
      // Fill gaps only: never overwrite a name or phone the customer (or checkout) already gave.
      const patch: Record<string, unknown> = {};
      if (input.name && !existing.firstName && !existing.lastName) Object.assign(patch, { firstName, ...(rest.length ? { lastName: rest.join(" ") } : {}) });
      if (input.phone && !existing.defaultPhoneNumber?.phoneNumber) patch.phone = input.phone;
      if (metafields.length) patch.metafields = metafields;
      if (Object.keys(patch).length) await this.saveCustomer(CUSTOMER_UPDATE, "customerUpdate", { id: existing.id, ...patch });
      id = existing.id;
      if (input.marketingOptIn && existing.defaultEmailAddress?.marketingState !== "SUBSCRIBED") {
        await this.gql(CONSENT_UPDATE, { input: { customerId: id, emailMarketingConsent: consent } }, "customerEmailMarketingConsentUpdate");
      }
    } else {
      id = await this.saveCustomer(CUSTOMER_CREATE, "customerCreate", {
        email,
        ...(input.name ? { firstName, ...(rest.length ? { lastName: rest.join(" ") } : {}) } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        ...(input.marketingOptIn ? { emailMarketingConsent: consent } : {}),
        metafields,
      });
    }
    const customer = await this.getCustomer(id);
    return { customer: customer!, created: !existing };
  }

  /** Creates or updates a customer; a phone number Shopify won't take is left off rather than losing the customer. */
  private async saveCustomer(mutation: string, payload: string, input: Record<string, unknown>): Promise<string> {
    try {
      const d = await this.gql<Record<string, { customer: { id: string } }>>(mutation, { input }, payload);
      return d[payload]!.customer.id;
    } catch (err) {
      if (!input.phone || !/phone/i.test(String(err))) throw err;
      const { phone: _, ...rest } = input;
      const d = await this.gql<Record<string, { customer: { id: string } }>>(mutation, { input: rest }, payload);
      return d[payload]!.customer.id;
    }
  }

  private toCustomer(c: GqlCustomer): Customer {
    const profile = parseProfile(c.profile?.value);
    const subscribed = c.defaultEmailAddress?.marketingState === "SUBSCRIBED";
    return {
      id: numericId(c.id),
      name: [c.firstName, c.lastName].filter(Boolean).join(" ") || null,
      email: c.defaultEmailAddress?.emailAddress ?? null,
      phone: c.defaultPhoneNumber?.phoneNumber ?? null,
      createdAt: new Date(c.createdAt),
      source: profile.source ?? null,
      marketingOptIn: subscribed,
      marketingOptInAt: subscribed ? (c.defaultEmailAddress?.marketingUpdatedAt ?? null) : null,
      details: profile.details ?? {},
      dashboardUrl: `${this.admin}/customers/${numericId(c.id)}`,
    };
  }

  async listCustomerOrders(customerId: string): Promise<Order[]> {
    return (await this.orders(`customer_id:${numericId(customerId)}`, 50)).orders;
  }

  async listOrdersByEmail(email: string): Promise<Order[]> {
    const address = email.trim().toLowerCase();
    return (await this.orders(`email:${quote(address)}`, 50)).orders.filter((o) => o.customerEmail?.toLowerCase() === address);
  }

  async listCustomerSubscriptions(): Promise<Subscription[]> {
    return [];
  }

  // ---------- Money ----------

  /** Sales and refunds from the period's orders (Shopify's fees and payouts aren't in its Admin API for every store). */
  async stats(since: Date): Promise<CommerceStats> {
    const { currency } = await this.shopInfo();
    let gross = 0;
    let refunds = 0;
    let after: string | null = null;
    for (let page = 0; page < 10; page++) {
      const d: { orders: { nodes: GqlOrderTotal[]; pageInfo: PageInfo } } = await this.gql(ORDER_TOTALS, { query: `created_at:>='${since.toISOString()}'`, after });
      for (const o of d.orders.nodes) {
        if (o.test || o.cancelledAt || !PAID.has(o.displayFinancialStatus ?? "")) continue;
        gross += toMinor(o.totalPriceSet.shopMoney.amount, currency);
        refunds += toMinor(o.totalRefundedSet.shopMoney.amount, currency);
      }
      if (!d.orders.pageInfo.hasNextPage) break;
      after = d.orders.pageInfo.endCursor;
    }
    let newCustomers = 0;
    let newOptIns = 0;
    after = null;
    for (let page = 0; page < 10; page++) {
      const d: { customers: { nodes: GqlCustomer[]; pageInfo: PageInfo } } = await this.gql(CUSTOMERS, { first: 250, after, query: `created_at:>='${since.toISOString()}'` });
      newCustomers += d.customers.nodes.length;
      newOptIns += d.customers.nodes.filter((c) => c.defaultEmailAddress?.marketingState === "SUBSCRIBED").length;
      if (!d.customers.pageInfo.hasNextPage) break;
      after = d.customers.pageInfo.endCursor;
    }
    return { currency: currency.toLowerCase(), fees: 0, refunds, net: gross - refunds, balance: { available: 0, pending: 0 }, subscriptions: { active: 0, mrr: 0, canceled: 0 }, newCustomers, newOptIns };
  }

  // ---------- Discounts ----------

  async listDiscounts(): Promise<Discount[]> {
    const { currency } = await this.shopInfo();
    const d = await this.gql<{ discountNodes: { nodes: GqlDiscountNode[] } }>(DISCOUNTS);
    return d.discountNodes.nodes.flatMap((n) => (n.discount.__typename === "DiscountCodeBasic" ? [toDiscount(n, currency)] : []));
  }

  async createDiscount(input: NewDiscount): Promise<Discount> {
    const code = input.code.trim().toUpperCase();
    if (!DISCOUNT_CODE.test(code)) throw new Error("Codes are 3 to 40 letters, numbers, dashes or underscores");
    if ((input.percentOff == null) === (input.amountOff == null)) throw new Error("Give either a percentage or an amount off");
    if (input.firstTimeOnly) throw new Error("Shopify can't limit a code to first orders from Open Sell yet. Leave that out, or set it up in Shopify's Discounts screen.");
    const { currency } = await this.shopInfo();
    const existing = await this.listDiscounts();
    if (existing.some((x) => x.active && x.code === code)) throw new Error(`There's already an active code ${code}`);
    const major = (minor: number) => toMajor(minor, currency);
    const d = await this.gql<{ discountCodeBasicCreate: { codeDiscountNode: { id: string } } }>(
      DISCOUNT_CREATE,
      {
        discount: {
          title: code,
          code,
          startsAt: new Date().toISOString(),
          endsAt: input.expiresAt ?? null,
          usageLimit: input.maxRedemptions ?? null,
          context: { all: "ALL" },
          customerGets: {
            value: input.percentOff != null ? { percentage: input.percentOff / 100 } : { discountAmount: { amount: major(input.amountOff!), appliesOnEachItem: false } },
            items: input.productIds?.length ? { products: { productsToAdd: input.productIds.map((p) => gid("Product", p)) } } : { all: true },
          },
          ...(input.minimumAmount ? { minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: major(input.minimumAmount) } } } : {}),
        },
      },
      "discountCodeBasicCreate",
    );
    return this.getDiscount(d.discountCodeBasicCreate.codeDiscountNode.id);
  }

  private async getDiscount(id: string): Promise<Discount> {
    const { currency } = await this.shopInfo();
    // A code's DiscountCodeNode and DiscountNode share its number.
    const d = await this.gql<{ discountNode: GqlDiscountNode | null }>(DISCOUNT, { id: gid("DiscountNode", numericId(id)) });
    if (!d.discountNode) throw new Error("That discount code isn't in Shopify");
    return toDiscount(d.discountNode, currency);
  }

  async setDiscountActive(id: string, active: boolean): Promise<Discount> {
    await this.gql(active ? DISCOUNT_ACTIVATE : DISCOUNT_DEACTIVATE, { id: gid("DiscountCodeNode", id) }, active ? "discountCodeActivate" : "discountCodeDeactivate");
    return this.getDiscount(id);
  }
}

// ---------- GraphQL ----------

const SHOP = `#graphql
query OpenSellShop {
  shop { currencyCode }
  location { id }
}`;

const PRODUCT_FIELDS = `
  id
  title
  description
  status
  hasOnlyDefaultVariant
  options { name optionValues { name } }
  features: metafield(namespace: "opensell", key: "features") { value }
  media(first: 8) { nodes { id ... on MediaImage { image { url } } } }
  variants(first: 100) {
    nodes {
      id
      price
      inventoryQuantity
      selectedOptions { name value }
      media(first: 1) { nodes { id ... on MediaImage { image { url } } } }
      inventoryItem { id tracked requiresShipping }
    }
  }`;

const PRODUCTS = `#graphql
query OpenSellProducts($first: Int!, $after: String, $query: String) {
  products(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {${PRODUCT_FIELDS}
    }
  }
}`;

const PRODUCT = `#graphql
query OpenSellProduct($id: ID!) {
  product(id: $id) {${PRODUCT_FIELDS}
  }
}`;

const PRODUCT_SET = `#graphql
mutation OpenSellProductSet($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
  productSet(input: $input, identifier: $identifier, synchronous: true) {
    product { id }
    userErrors { field message }
  }
}`;

const PUBLICATIONS = `#graphql
query OpenSellPublications {
  publications(first: 20) { nodes { id } }
}`;

const PUBLISH = `#graphql
mutation OpenSellPublish($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) {
    userErrors { field message }
  }
}`;

const INVENTORY_SET = `#graphql
mutation OpenSellSetStock($input: InventorySetQuantitiesInput!, $key: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $key) {
    userErrors { code field message }
  }
}`;

const INVENTORY_ACTIVATE = `#graphql
mutation OpenSellStockAt($item: ID!, $location: ID!, $key: String!) {
  inventoryActivate(inventoryItemId: $item, locationId: $location) @idempotent(key: $key) {
    userErrors { field message }
  }
}`;

const VARIANT_ITEM = `#graphql
query OpenSellVariantItem($id: ID!) {
  productVariant(id: $id) { inventoryItem { id tracked } }
}`;

const INVENTORY_ITEM_UPDATE = `#graphql
mutation OpenSellTrack($id: ID!, $input: InventoryItemInput!) {
  inventoryItemUpdate(id: $id, input: $input) {
    userErrors { field message }
  }
}`;

const ORDER_FIELDS = `
  id
  name
  createdAt
  email
  cancelledAt
  displayFinancialStatus
  customer { id displayName }
  totalPriceSet { shopMoney { amount currencyCode } }
  shippingAddress { name address1 address2 city provinceCode zip countryCodeV2 }
  fulfillments(first: 5) { status createdAt trackingInfo(first: 1) { url } }
  lineItems(first: 50) {
    nodes {
      title
      variantTitle
      quantity
      originalTotalSet { shopMoney { amount } }
      product { id }
      variant { id }
    }
  }`;

const ORDERS = `#graphql
query OpenSellOrders($query: String, $first: Int!, $after: String) {
  orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {${ORDER_FIELDS}
    }
  }
}`;

const ORDER_TOTALS = `#graphql
query OpenSellOrderTotals($query: String, $after: String) {
  orders(first: 250, after: $after, query: $query) {
    pageInfo { hasNextPage endCursor }
    nodes {
      test
      cancelledAt
      displayFinancialStatus
      totalPriceSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
    }
  }
}`;

const ORDER_FULFILLMENT = `#graphql
query OpenSellOrderFulfillment($id: ID!) {
  order(id: $id) {
    fulfillments(first: 10) { id status }
    fulfillmentOrders(first: 10) { nodes { id status } }
  }
}`;

const FULFILLMENT_CREATE = `#graphql
mutation OpenSellShip($fulfillment: FulfillmentInput!) {
  fulfillmentCreate(fulfillment: $fulfillment) {
    fulfillment { id }
    userErrors { field message }
  }
}`;

const TRACKING_UPDATE = `#graphql
mutation OpenSellTracking($id: ID!, $info: FulfillmentTrackingInput!) {
  fulfillmentTrackingInfoUpdate(fulfillmentId: $id, trackingInfoInput: $info, notifyCustomer: true) {
    userErrors { field message }
  }
}`;

const FULFILLMENT_CANCEL = `#graphql
mutation OpenSellUnship($id: ID!) {
  fulfillmentCancel(id: $id) {
    userErrors { field message }
  }
}`;

const CUSTOMER_FIELDS = `
  id
  firstName
  lastName
  createdAt
  defaultEmailAddress { emailAddress marketingState marketingUpdatedAt }
  defaultPhoneNumber { phoneNumber }
  profile: metafield(namespace: "opensell", key: "profile") { value }`;

const CUSTOMERS = `#graphql
query OpenSellCustomers($first: Int!, $after: String, $query: String) {
  customers(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {${CUSTOMER_FIELDS}
    }
  }
}`;

const CUSTOMER = `#graphql
query OpenSellCustomer($id: ID!) {
  customer(id: $id) {${CUSTOMER_FIELDS}
  }
}`;

const CUSTOMER_CREATE = `#graphql
mutation OpenSellCustomerCreate($input: CustomerInput!) {
  customerCreate(input: $input) {
    customer { id }
    userErrors { field message }
  }
}`;

const CUSTOMER_UPDATE = `#graphql
mutation OpenSellCustomerUpdate($input: CustomerInput!) {
  customerUpdate(input: $input) {
    customer { id }
    userErrors { field message }
  }
}`;

const CONSENT_UPDATE = `#graphql
mutation OpenSellConsent($input: CustomerEmailMarketingConsentUpdateInput!) {
  customerEmailMarketingConsentUpdate(input: $input) {
    userErrors { field message }
  }
}`;

const DISCOUNT_FIELDS = `
  id
  discount {
    __typename
    ... on DiscountCodeBasic {
      status
      createdAt
      endsAt
      usageLimit
      asyncUsageCount
      codes(first: 1) { nodes { code } }
      customerGets {
        value {
          ... on DiscountPercentage { percentage }
          ... on DiscountAmount { amount { amount currencyCode } }
        }
        items {
          ... on DiscountProducts { products(first: 50) { nodes { id } } }
        }
      }
      minimumRequirement {
        ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount } }
      }
    }
  }`;

const DISCOUNTS = `#graphql
query OpenSellDiscounts {
  discountNodes(first: 100, query: "method:code", sortKey: CREATED_AT, reverse: true) {
    nodes {${DISCOUNT_FIELDS}
    }
  }
}`;

const DISCOUNT = `#graphql
query OpenSellDiscount($id: ID!) {
  discountNode(id: $id) {${DISCOUNT_FIELDS}
  }
}`;

const DISCOUNT_CREATE = `#graphql
mutation OpenSellDiscountCreate($discount: DiscountCodeBasicInput!) {
  discountCodeBasicCreate(basicCodeDiscount: $discount) {
    codeDiscountNode { id }
    userErrors { field message }
  }
}`;

const DISCOUNT_ACTIVATE = `#graphql
mutation OpenSellDiscountOn($id: ID!) {
  discountCodeActivate(id: $id) {
    userErrors { field message }
  }
}`;

const DISCOUNT_DEACTIVATE = `#graphql
mutation OpenSellDiscountOff($id: ID!) {
  discountCodeDeactivate(id: $id) {
    userErrors { field message }
  }
}`;

/** Every GraphQL operation, by name (checked against Shopify's schema when they change). */
export const SHOPIFY_OPERATIONS = { SHOP, PRODUCTS, PRODUCT, PRODUCT_SET, PUBLICATIONS, PUBLISH, INVENTORY_SET, INVENTORY_ACTIVATE, VARIANT_ITEM, INVENTORY_ITEM_UPDATE, ORDERS, ORDER_TOTALS, ORDER_FULFILLMENT, FULFILLMENT_CREATE, TRACKING_UPDATE, FULFILLMENT_CANCEL, CUSTOMERS, CUSTOMER, CUSTOMER_CREATE, CUSTOMER_UPDATE, CONSENT_UPDATE, DISCOUNTS, DISCOUNT, DISCOUNT_CREATE, DISCOUNT_ACTIVATE, DISCOUNT_DEACTIVATE };

// ---------- Shapes and helpers ----------

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}
interface GqlMedia {
  id?: string;
  image?: { url?: string } | null;
}
interface GqlVariant {
  id: string;
  price: string;
  inventoryQuantity: number | null;
  selectedOptions: { name: string; value: string }[];
  media: { nodes: GqlMedia[] };
  inventoryItem: { id: string; tracked: boolean; requiresShipping: boolean };
}
interface GqlProduct {
  id: string;
  title: string;
  description: string;
  status: string;
  hasOnlyDefaultVariant: boolean;
  options: { name: string; optionValues: { name: string }[] }[];
  features: { value: string } | null;
  media: { nodes: GqlMedia[] };
  variants: { nodes: GqlVariant[] };
}
interface GqlOrder {
  id: string;
  name: string;
  createdAt: string;
  email: string | null;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  customer: { id: string; displayName: string } | null;
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  shippingAddress: { name: string | null; address1: string | null; address2: string | null; city: string | null; provinceCode: string | null; zip: string | null; countryCodeV2: string | null } | null;
  fulfillments: { status: string; createdAt: string; trackingInfo: { url: string | null }[] }[];
  lineItems: { nodes: { title: string; variantTitle: string | null; quantity: number; originalTotalSet: { shopMoney: { amount: string } }; product: { id: string } | null; variant: { id: string } | null }[] };
}
interface GqlOrderTotal {
  test: boolean;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  totalPriceSet: { shopMoney: { amount: string } };
  totalRefundedSet: { shopMoney: { amount: string } };
}
interface GqlCustomer {
  id: string;
  firstName: string | null;
  lastName: string | null;
  createdAt: string;
  defaultEmailAddress: { emailAddress: string | null; marketingState: string | null; marketingUpdatedAt: string | null } | null;
  defaultPhoneNumber: { phoneNumber: string | null } | null;
  profile: { value: string } | null;
}
interface GqlDiscountNode {
  id: string;
  discount: {
    __typename: string;
    status?: string;
    createdAt?: string;
    endsAt?: string | null;
    usageLimit?: number | null;
    asyncUsageCount?: number;
    codes?: { nodes: { code: string }[] };
    customerGets?: { value: { percentage?: number; amount?: { amount: string; currencyCode: string } }; items: { products?: { nodes: { id: string }[] } } };
    minimumRequirement?: { greaterThanOrEqualToSubtotal?: { amount: string } } | null;
  };
}
interface Profile {
  source?: string;
  details?: Record<string, string>;
}

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);
const paid = (o: GqlOrder) => !o.cancelledAt && PAID.has(o.displayFinancialStatus ?? "");

const gid = (type: string, id: string) => (id.startsWith("gid://") ? id : `gid://shopify/${type}/${id}`);
/** The numeric part of a Shopify global id: what Open Sell and the storefront pass around. */
const numericId = (id: string) => id.split("?")[0]!.split("/").pop()!;
const mediaUrl = (m: GqlMedia | undefined) => m?.image?.url ?? null;
const quote = (s: string) => `"${s.replace(/["\\]/g, "")}"`;
/** A free-text customer search: each word must match (Shopify's default fields: name, email, phone…). */
const searchTerm = (q: string) => q.split(/\s+/).map((w) => (w.includes("@") ? `email:${quote(w)}` : quote(w))).join(" ");

export function normalizeShop(shop: string): string {
  const s = shop.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return s.includes(".") ? s : `${s}.myshopify.com`;
}

function fractionDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}
/** Shopify money ("12.50") in minor units. */
export function toMinor(amount: string | number | null | undefined, currency: string): number {
  return Math.round(Number(amount ?? 0) * 10 ** fractionDigits(currency));
}
const toMajor = (minor: number, currency: string) => (minor / 10 ** fractionDigits(currency)).toFixed(fractionDigits(currency));

function parseList(value: string | null | undefined): string[] {
  try {
    const v = JSON.parse(value ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function parseProfile(value: string | null | undefined): Profile {
  try {
    const v = JSON.parse(value ?? "{}");
    return v && typeof v === "object" ? (v as Profile) : {};
  } catch {
    return {};
  }
}

const featuresMetafield = (features: string[]) => ({ namespace: NS, key: "features", type: "list.single_line_text_field", value: JSON.stringify(features) });

/** Shopify needs one option even without variants ("Title: Default Title"). */
const setOptions = (options: ProductOption[]) => (options.length ? options.map((o) => ({ name: o.name, values: o.values.map((name) => ({ name })) })) : [{ name: "Title", values: [{ name: "Default Title" }] }]);

function setVariant(options: ProductOption[], v: VariantInput, currency: string, item: { tracked: boolean; requiresShipping: boolean }) {
  return {
    optionValues: options.length ? options.map((o) => ({ optionName: o.name, name: v.options[o.name]! })) : [{ optionName: "Title", name: "Default Title" }],
    price: toMajor(v.unitAmount, currency),
    inventoryPolicy: "DENY",
    inventoryItem: item,
    ...(v.image ? { file: { originalSource: v.image, contentType: "IMAGE" } } : {}),
  };
}

const sameChoice = (options: ProductOption[], choice: Record<string, string>, selected: { name: string; value: string }[]) => options.every((o) => selected.find((s) => s.name === o.name)?.value === choice[o.name]);

function validateExtras(input: { images?: string[]; features?: string[] }) {
  if (input.images && input.images.length > MAX_PRODUCT_IMAGES) throw new Error(`Up to ${MAX_PRODUCT_IMAGES} images per product`);
  if (input.features && input.features.length > MAX_PRODUCT_FEATURES) throw new Error(`Up to ${MAX_PRODUCT_FEATURES} features per product`);
}

function toDiscount(n: GqlDiscountNode, currency: string): Discount {
  const d = n.discount;
  const value = d.customerGets?.value ?? {};
  const amountCurrency = value.amount?.currencyCode ?? currency;
  const minimum = d.minimumRequirement?.greaterThanOrEqualToSubtotal?.amount;
  return {
    id: numericId(n.id),
    code: d.codes?.nodes[0]?.code ?? "",
    active: d.status === "ACTIVE" || d.status === "SCHEDULED",
    percentOff: value.percentage != null ? Math.round(value.percentage * 10000) / 100 : null,
    amountOff: value.amount ? toMinor(value.amount.amount, amountCurrency) : null,
    currency: value.amount ? amountCurrency.toLowerCase() : null,
    duration: "once",
    durationInMonths: null,
    productIds: d.customerGets?.items.products ? d.customerGets.items.products.nodes.map((p) => numericId(p.id)) : null,
    maxRedemptions: d.usageLimit ?? null,
    timesRedeemed: d.asyncUsageCount ?? 0,
    expiresAt: d.endsAt ?? null,
    minimumAmount: minimum ? toMinor(minimum, currency) : null,
    firstTimeOnly: false,
    createdAt: d.createdAt ?? new Date(0).toISOString(),
  };
}

function textToHtml(text: string): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
