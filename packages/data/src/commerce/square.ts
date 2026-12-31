import { MAX_PRODUCT_FEATURES, MAX_PRODUCT_IMAGES, type CommerceCapabilities, type CommerceProvider, type CommerceStats, type Customer, type CustomerInput, type Discount, type NewProduct, type Order, type Product, type ProductOption, type ProductUpdate, type ProductVariant, type ShippingAddress, type Subscription, type VariantInput } from "./types.ts";
import { allCombinations, compareChoices, validateVariants } from "./stripe.ts";

export const SQUARE_CAPABILITIES: CommerceCapabilities = { subscriptions: false, discountCodes: false, localCurrency: false, shippingCountries: false, balance: false, featureChars: 255 };

export interface SquareCommerceOptions {
  accessToken: string;
  /** The location the store sells from; the first active location when missing. */
  locationId?: string;
  sandbox?: boolean;
}

/** Square API version (Square-Version header). Matches @opensell/site's storefront client. */
const SQUARE_VERSION = "2025-05-21";
/** The source name Open Sell's checkout stamps on its orders (see @opensell/site's square checkout). */
const SOURCE = "Open Sell";
/** Square's catalog text attributes hold 255 characters. */
const ATTR_CHARS = 255;
const ITEM_ATTRS = [
  { key: "opensell_options", type: "STRING", name: "Options (Open Sell)", description: "Option names, e.g. Size / Color. Each variation is named by its values, e.g. 10 / White." },
  { key: "opensell_features", type: "STRING", name: "Features (Open Sell)", description: "Short selling points shown on the product page, one per line." },
  { key: "opensell_ships", type: "BOOLEAN", name: "Ships (Open Sell)", description: "Whether checkout asks for a shipping address for this item." },
] as const;
const CUSTOMER_ATTR = "opensell";
const OPT_IN_GROUP = "Email marketing (Open Sell)";

/**
 * Square-backed commerce. Products are catalog items at the store's location: a product without
 * options sells its one variation; with options, each variation is a variant, named by its values
 * ("10 / White") with the option names in the item's `opensell_options` attribute. Stock is
 * Square's inventory count (Square lowers it when an order is paid). Orders are the ones Open
 * Sell's checkout created (source "Open Sell"); in-person sales aren't listed. Square has no
 * shopper discount codes at its checkout and no subscriptions through payment links.
 */
export class SquareCommerce implements CommerceProvider {
  readonly name = "square";
  readonly label = "Square";
  readonly capabilities = SQUARE_CAPABILITIES;
  private token: string;
  private base: string;
  private dashboard: string;
  private locationId: string | undefined;
  private locationPromise: Promise<{ id: string; currency: string }> | null = null;
  private attrsPromise: Promise<void> | null = null;
  private customerSetup: Promise<{ groupId: string | null; attr: boolean }> | null = null;
  /** Square pages with cursors; Open Sell pages by "the last id you saw". */
  private cursors = new Map<string, string>();

  constructor(opts: SquareCommerceOptions) {
    this.token = opts.accessToken;
    this.locationId = opts.locationId || undefined;
    this.base = opts.sandbox ? "https://connect.squareupsandbox.com/v2" : "https://connect.squareup.com/v2";
    this.dashboard = opts.sandbox ? "https://app.squareupsandbox.com/dashboard" : "https://app.squareup.com/dashboard";
  }

  private async call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", "square-version": SQUARE_VERSION },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as T & { errors?: { detail?: string; code?: string }[] };
    if (!res.ok) throw new Error(json.errors?.[0]?.detail ?? `Square request failed (${res.status})`);
    return json;
  }

  /** The store's location (and its currency, which every price must use). */
  location(): Promise<{ id: string; currency: string }> {
    this.locationPromise ??= (async () => {
      if (this.locationId) {
        const { location } = await this.call<{ location: SqLocation }>("GET", `/locations/${this.locationId}`);
        return { id: location.id, currency: location.currency ?? "USD" };
      }
      const { locations = [] } = await this.call<{ locations?: SqLocation[] }>("GET", "/locations");
      const l = locations.find((x) => x.status === "ACTIVE") ?? locations[0];
      if (!l) throw new Error("This Square account has no locations. Add one in Square, then try again.");
      return { id: l.id, currency: l.currency ?? "USD" };
    })().catch((err) => {
      this.locationPromise = null;
      throw err;
    });
    return this.locationPromise;
  }

  // ---------- Products ----------

  async listProducts(): Promise<Product[]> {
    const objects: SqObject[] = [];
    const related: SqObject[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.call<{ objects?: SqObject[]; related_objects?: SqObject[]; cursor?: string }>("POST", "/catalog/search", { object_types: ["ITEM"], include_related_objects: true, limit: 1000, cursor });
      objects.push(...(res.objects ?? []));
      related.push(...(res.related_objects ?? []));
      cursor = res.cursor;
    } while (cursor && objects.length < 5000);
    const items = objects.filter((o) => o.type === "ITEM" && !o.is_deleted && !o.item_data?.is_archived);
    return this.toProducts(items, related);
  }

  private async getProduct(id: string): Promise<Product> {
    const { object, related_objects } = await this.call<{ object: SqObject; related_objects?: SqObject[] }>("GET", `/catalog/object/${id}?include_related_objects=true`);
    if (object.type !== "ITEM") throw new Error("That isn't a product");
    return (await this.toProducts([object], related_objects ?? []))[0]!;
  }

  private async toProducts(items: SqObject[], related: SqObject[]): Promise<Product[]> {
    const { id: locationId } = await this.location();
    const images = new Map(related.filter((o) => o.type === "IMAGE" && o.image_data?.url).map((o) => [o.id, o.image_data!.url!]));
    const tracked = items.flatMap((i) => liveVariations(i).filter((v) => isTracked(v, locationId)).map((v) => v.id));
    const counts = await this.counts(tracked);
    return items.map((o) => {
      const d = o.item_data ?? {};
      const extras = itemExtras(o);
      const variations = liveVariations(o);
      const options = itemOptions(extras.optionNames, variations.map((v) => v.item_variation_data?.name ?? ""));
      const stockOf = (v: SqObject) => (isTracked(v, locationId) ? (counts.get(v.id) ?? 0) : null);
      const variants: ProductVariant[] = options.length
        ? variations
            .filter((v) => v.item_variation_data?.price_money?.amount != null)
            .map((v) => {
              const vd = v.item_variation_data!;
              const choice = variationChoice(options, vd.name ?? "");
              return {
                priceId: v.id,
                options: choice,
                label: Object.values(choice).join(" / "),
                unitAmount: vd.price_money!.amount!,
                currency: (vd.price_money!.currency ?? "USD").toLowerCase(),
                interval: null,
                image: images.get(vd.image_ids?.[0] ?? "") ?? null,
                stock: stockOf(v),
              };
            })
            .sort((a, b) => compareChoices(options, a.options, b.options))
        : [];
      const first = variations[0];
      const money = first?.item_variation_data?.price_money;
      return {
        id: o.id,
        name: d.name ?? "",
        description: d.description_plaintext || null,
        active: !d.is_archived,
        features: extras.features,
        shippable: extras.shippable,
        trackInventory: variations.some((v) => isTracked(v, locationId)),
        stock: !options.length && first ? stockOf(first) : null,
        options,
        variants,
        priceId: first?.id ?? null,
        unitAmount: variants.length ? Math.min(...variants.map((v) => v.unitAmount)) : (money?.amount ?? null),
        currency: money?.currency ? money.currency.toLowerCase() : null,
        interval: null,
        images: (d.image_ids ?? []).map((id) => images.get(id)).filter((u): u is string => Boolean(u)),
        checkoutUrl: null,
        dashboardUrl: `${this.dashboard}/items/library/${o.id}`,
      };
    });
  }

  async createProduct(input: NewProduct): Promise<Product> {
    if (input.interval) throw new Error("Square can't sell subscriptions through Open Sell yet. Sell it as a one-off price.");
    this.validateExtras(input);
    await this.ensureItemAttributes();
    const { currency } = await this.location();
    const options = input.options ?? [];
    const variants: VariantInput[] = options.length ? (input.variants?.length ? input.variants : allCombinations(options).map((o) => ({ options: o, unitAmount: input.unitAmount }))) : [{ options: {}, unitAmount: input.unitAmount, stock: input.stock }];
    if (options.length) validateSquareVariants(options, variants);
    const object: SqObject = {
      type: "ITEM",
      id: "#item",
      present_at_all_locations: true,
      custom_attribute_values: attributeValues({ options, features: input.features ?? [], shippable: input.shippable }),
      item_data: {
        name: input.name,
        description_html: textToHtml(input.description ?? ""),
        product_type: "REGULAR",
        variations: variants.map((v, i) => newVariation(`#variation-${i}`, "#item", options, v, currency, Boolean(input.trackInventory), i)),
      },
    };
    const { catalog_object, id_mappings } = await this.call<{ catalog_object: SqObject; id_mappings?: { client_object_id: string; object_id: string }[] }>("POST", "/catalog/object", { idempotency_key: crypto.randomUUID(), object });
    const ids = new Map((id_mappings ?? []).map((m) => [m.client_object_id, m.object_id]));
    await this.setImages(catalog_object.id, input.images ?? [], variants.map((v, i) => ({ id: ids.get(`#variation-${i}`) ?? "", image: v.image ?? null })));
    if (input.trackInventory) await this.setCounts(variants.map((v, i) => ({ id: ids.get(`#variation-${i}`) ?? "", stock: v.stock ?? null })));
    return this.getProduct(catalog_object.id);
  }

  async updateProduct(id: string, input: ProductUpdate): Promise<Product> {
    if (input.interval) throw new Error("Square can't sell subscriptions through Open Sell yet. Sell it as a one-off price.");
    this.validateExtras(input);
    await this.ensureItemAttributes();
    const { currency, id: locationId } = await this.location();
    const { object } = await this.call<{ object: SqObject }>("GET", `/catalog/object/${id}`);
    if (object.type !== "ITEM") throw new Error("That isn't a product");
    const d = object.item_data ?? {};
    const extras = itemExtras(object);
    const current = liveVariations(object);
    const currentOptions = itemOptions(extras.optionNames, current.map((v) => v.item_variation_data?.name ?? ""));
    const track = input.trackInventory ?? current.some((v) => isTracked(v, locationId));
    const options = input.options ?? currentOptions;
    let variations = current;
    let wanted: { id: string; stock: number | null | undefined; image: string | null | undefined }[] = [];

    if (input.options !== undefined || (currentOptions.length && input.unitAmount !== undefined)) {
      // Rebuild the variations: unchanged choices keep their Square variation (and its history).
      const list: VariantInput[] =
        input.options !== undefined
          ? options.length
            ? (input.variants ?? [])
            : [{ options: {}, unitAmount: input.unitAmount ?? current[0]?.item_variation_data?.price_money?.amount ?? 0, stock: input.stock }]
          : currentOptions.length
            ? current.map((v) => ({ options: variationChoice(currentOptions, v.item_variation_data?.name ?? ""), unitAmount: input.unitAmount! }))
            : [];
      if (options.length) validateSquareVariants(options, list);
      const byName = new Map(current.map((v) => [v.item_variation_data?.name ?? "", v]));
      variations = list.map((v, i) => {
        const name = variationName(options, v.options);
        const found = options.length ? byName.get(name) : current[0];
        const next = found
          ? { ...found, item_variation_data: { ...found.item_variation_data, name, ordinal: i, price_money: { amount: v.unitAmount, currency }, track_inventory: track } }
          : newVariation(`#variation-${i}`, id, options, v, currency, track, i);
        wanted.push({ id: next.id, stock: v.stock, image: v.image });
        return next;
      });
    } else {
      variations = current.map((v) => ({
        ...v,
        item_variation_data: {
          ...v.item_variation_data,
          ...(input.unitAmount !== undefined ? { price_money: { amount: input.unitAmount, currency } } : {}),
          ...(input.trackInventory !== undefined ? { track_inventory: input.trackInventory } : {}),
        },
      }));
      if (input.stock !== undefined && variations[0]) wanted = [{ id: variations[0].id, stock: input.stock, image: undefined }];
    }

    const item: SqObject = {
      ...object,
      custom_attribute_values: {
        ...object.custom_attribute_values,
        ...attributeValues({ options, features: input.features ?? extras.features, shippable: input.shippable ?? extras.shippable ?? undefined }),
      },
      item_data: {
        ...d,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description_html: textToHtml(input.description) } : {}),
        ...(input.active !== undefined ? { is_archived: !input.active } : {}),
        variations,
      },
    };
    // Square derives these from description_html; sending them back is refused.
    delete item.item_data!.description;
    delete item.item_data!.description_plaintext;
    const { id_mappings } = await this.call<{ id_mappings?: { client_object_id: string; object_id: string }[] }>("POST", "/catalog/object", { idempotency_key: crypto.randomUUID(), object: item });
    const ids = new Map((id_mappings ?? []).map((m) => [m.client_object_id, m.object_id]));
    const resolved = wanted.map((w) => ({ ...w, id: ids.get(w.id) ?? w.id }));
    if (input.images !== undefined || resolved.some((w) => w.image !== undefined)) {
      await this.setImages(id, input.images, resolved.filter((w) => w.image !== undefined).map((w) => ({ id: w.id, image: w.image ?? null })));
    }
    if (track) await this.setCounts(resolved.filter((w) => w.stock !== undefined).map((w) => ({ id: w.id, stock: w.stock ?? null })));
    return this.getProduct(id);
  }

  private validateExtras(input: { images?: string[]; features?: string[]; options?: ProductOption[] }) {
    if (input.images && input.images.length > MAX_PRODUCT_IMAGES) throw new Error(`Up to ${MAX_PRODUCT_IMAGES} images per product`);
    if (input.features && input.features.length > MAX_PRODUCT_FEATURES) throw new Error(`Up to ${MAX_PRODUCT_FEATURES} features per product`);
    if (input.features && input.features.join("\n").length > ATTR_CHARS) throw new Error(`Square keeps a product's features in one field of ${ATTR_CHARS} characters. Shorten or remove some.`);
    if (input.options && input.options.map((o) => o.name).join(" / ").length > ATTR_CHARS) throw new Error("Use shorter option names");
  }

  /** Makes the item's photos (and variant photos) these URLs, uploading any Square doesn't have yet. `itemImages` undefined keeps the item's. */
  private async setImages(itemId: string, itemImages: string[] | undefined, variantImages: { id: string; image: string | null }[]) {
    const { object, related_objects = [] } = await this.call<{ object: SqObject; related_objects?: SqObject[] }>("GET", `/catalog/object/${itemId}?include_related_objects=true`);
    const known = new Map<string, string>(); // url (Square's, or the one we uploaded from) → image id
    for (const o of related_objects) if (o.type === "IMAGE") for (const u of [o.image_data?.url, o.image_data?.caption]) if (u) known.set(u, o.id);
    const ensure = async (url: string) => {
      const existing = known.get(url);
      if (existing) return existing;
      const id = await this.uploadImage(url);
      known.set(url, id);
      return id;
    };
    const item = { ...object, item_data: { ...object.item_data } };
    if (itemImages !== undefined) item.item_data!.image_ids = await Promise.all(itemImages.map(ensure));
    const imageFor = new Map(variantImages.map((v) => [v.id, v.image]));
    item.item_data!.variations = await Promise.all(
      (item.item_data!.variations ?? []).map(async (v) => {
        if (!imageFor.has(v.id)) return v;
        const url = imageFor.get(v.id);
        return { ...v, item_variation_data: { ...v.item_variation_data, image_ids: url ? [await ensure(url)] : [] } };
      }),
    );
    delete item.item_data!.description;
    delete item.item_data!.description_plaintext;
    await this.call("POST", "/catalog/object", { idempotency_key: crypto.randomUUID(), object: item });
  }

  /** Copies an image into the seller's Square image library (Square hosts its own copy). The source URL is kept as its caption, so it isn't uploaded twice. */
  private async uploadImage(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Couldn't fetch the image ${url} (${res.status}). Publish the website first so Square can copy it.`);
    const type = res.headers.get("content-type") ?? "image/jpeg";
    const form = new FormData();
    form.append("request", new Blob([JSON.stringify({ idempotency_key: crypto.randomUUID(), image: { type: "IMAGE", id: "#image", image_data: { name: url.split("/").pop()!.slice(0, 255), caption: url.slice(0, 255) } } })], { type: "application/json" }));
    form.append("image_file", new Blob([await res.arrayBuffer()], { type }), url.split("/").pop() || "image");
    const up = await fetch(`${this.base}/catalog/images`, { method: "POST", headers: { authorization: `Bearer ${this.token}`, "square-version": SQUARE_VERSION }, body: form });
    const json = (await up.json().catch(() => ({}))) as { image?: { id: string }; errors?: { detail?: string }[] };
    if (!up.ok || !json.image) throw new Error(json.errors?.[0]?.detail ?? `Square didn't take the image (${up.status})`);
    return json.image.id;
  }

  /** Creates Open Sell's item attributes in the seller's catalog the first time they're needed. */
  private ensureItemAttributes(): Promise<void> {
    this.attrsPromise ??= (async () => {
      const { objects = [] } = await this.call<{ objects?: SqObject[] }>("POST", "/catalog/search", { object_types: ["CUSTOM_ATTRIBUTE_DEFINITION"] });
      const have = new Set(objects.map((o) => o.custom_attribute_definition_data?.key));
      const missing = ITEM_ATTRS.filter((a) => !have.has(a.key));
      if (!missing.length) return;
      await this.call("POST", "/catalog/batch-upsert", {
        idempotency_key: crypto.randomUUID(),
        batches: [
          {
            objects: missing.map((a) => ({
              type: "CUSTOM_ATTRIBUTE_DEFINITION",
              id: `#${a.key}`,
              custom_attribute_definition_data: {
                type: a.type,
                name: a.name,
                description: a.description,
                key: a.key,
                allowed_object_types: ["ITEM"],
                seller_visibility: "SELLER_VISIBILITY_READ_WRITE_VALUES",
                app_visibility: "APP_VISIBILITY_READ_WRITE_VALUES",
                ...(a.type === "STRING" ? { string_config: { enforce_uniqueness: false } } : {}),
              },
            })),
          },
        ],
      });
    })().catch((err) => {
      this.attrsPromise = null;
      throw err;
    });
    return this.attrsPromise;
  }

  // ---------- Stock ----------

  private async counts(variationIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!variationIds.length) return out;
    const { id: locationId } = await this.location();
    for (let i = 0; i < variationIds.length; i += 1000) {
      let cursor: string | undefined;
      do {
        const res = await this.call<{ counts?: { catalog_object_id: string; quantity?: string; state?: string }[]; cursor?: string }>("POST", "/inventory/counts/batch-retrieve", {
          catalog_object_ids: variationIds.slice(i, i + 1000),
          location_ids: [locationId],
          states: ["IN_STOCK"],
          cursor,
        });
        for (const c of res.counts ?? []) out.set(c.catalog_object_id, Math.max(0, Math.floor(Number(c.quantity ?? 0))));
        cursor = res.cursor;
      } while (cursor);
    }
    return out;
  }

  private async setCounts(list: { id: string; stock: number | null }[]) {
    const changes = list.filter((l) => l.id && l.stock !== null);
    if (!changes.length) return;
    const { id: locationId } = await this.location();
    const at = new Date().toISOString();
    await this.call("POST", "/inventory/changes/batch-create", {
      idempotency_key: crypto.randomUUID(),
      changes: changes.map((c) => ({
        type: "PHYSICAL_COUNT",
        physical_count: { catalog_object_id: c.id, state: "IN_STOCK", location_id: locationId, quantity: String(Math.max(0, Math.floor(c.stock!))), occurred_at: at },
      })),
    });
  }

  async setStock(variationId: string, stock: number | null): Promise<void> {
    const { object } = await this.call<{ object: SqObject }>("GET", `/catalog/object/${variationId}`);
    const vd = object.item_variation_data ?? {};
    if (Boolean(vd.track_inventory) !== (stock !== null)) {
      await this.call("POST", "/catalog/object", { idempotency_key: crypto.randomUUID(), object: { ...object, item_variation_data: { ...vd, track_inventory: stock !== null } } });
    }
    await this.setCounts([{ id: variationId, stock }]);
  }

  /** Square lowers inventory itself when a paid order sells a tracked variation. */
  async applyOrderToStock(): Promise<boolean> {
    return false;
  }

  async createCheckoutLink(productId: string): Promise<string> {
    const product = await this.getProduct(productId);
    if (!product.priceId || product.unitAmount == null) throw new Error(`${product.name} has no price yet, so it can't be sold. Set a price first.`);
    if (product.variants.length) throw new Error(`${product.name} has variants, so shoppers pick one on its product page. Share that page instead.`);
    const { id: locationId } = await this.location();
    const { payment_link } = await this.call<{ payment_link: { url: string } }>("POST", "/online-checkout/payment-links", {
      idempotency_key: crypto.randomUUID(),
      order: { location_id: locationId, source: { name: SOURCE }, line_items: [{ catalog_object_id: product.priceId, quantity: "1", metadata: { product_id: productId } }] },
    });
    return payment_link.url;
  }

  // ---------- Orders ----------

  async listOrders(opts: { since?: Date; limit?: number; startingAfter?: string } = {}): Promise<Order[]> {
    const { id: locationId } = await this.location();
    const cursor = opts.startingAfter ? this.cursors.get(`orders:${opts.startingAfter}`) : undefined;
    if (opts.startingAfter && !cursor) return [];
    const res = await this.call<{ orders?: SqOrder[]; cursor?: string }>("POST", "/orders/search", {
      location_ids: [locationId],
      query: {
        filter: {
          source_filter: { source_names: [SOURCE] },
          state_filter: { states: ["OPEN", "COMPLETED"] },
          ...(opts.since ? { date_time_filter: { created_at: { start_at: opts.since.toISOString() } } } : {}),
        },
        sort: { sort_field: "CREATED_AT", sort_order: "DESC" },
      },
      limit: Math.min(100, opts.limit ?? 50),
      cursor,
    });
    const orders = (res.orders ?? []).filter(paid);
    const last = res.orders?.at(-1);
    if (res.cursor && last) this.cursors.set(`orders:${last.id}`, res.cursor);
    return this.toOrders(orders);
  }

  private async searchOrders(filter: Record<string, unknown>): Promise<Order[]> {
    const { id: locationId } = await this.location();
    const res = await this.call<{ orders?: SqOrder[] }>("POST", "/orders/search", {
      location_ids: [locationId],
      query: { filter: { source_filter: { source_names: [SOURCE] }, state_filter: { states: ["OPEN", "COMPLETED"] }, ...filter }, sort: { sort_field: "CREATED_AT", sort_order: "DESC" } },
      limit: 100,
    });
    return this.toOrders((res.orders ?? []).filter(paid));
  }

  /** Square orders with the buyer's email and name, which live on the payment and customer. */
  private async toOrders(orders: SqOrder[]): Promise<Order[]> {
    const payments = new Map<string, SqPayment>();
    await Promise.all(
      orders.map(async (o) => {
        const id = o.tenders?.[0]?.payment_id ?? o.tenders?.[0]?.id;
        if (!id) return;
        const p = await this.call<{ payment: SqPayment }>("GET", `/payments/${id}`).then((r) => r.payment).catch(() => null);
        if (p) payments.set(o.id, p);
      }),
    );
    const customerIds = [...new Set(orders.map((o) => o.customer_id ?? payments.get(o.id)?.customer_id).filter((c): c is string => Boolean(c)))];
    const customers = new Map<string, SqCustomer>();
    if (customerIds.length) {
      const res = await this.call<{ responses?: Record<string, { customer?: SqCustomer }> }>("POST", "/customers/bulk-retrieve", { customer_ids: customerIds.slice(0, 100) }).catch(() => null);
      for (const [id, r] of Object.entries(res?.responses ?? {})) if (r.customer) customers.set(id, r.customer);
    }
    return orders.map((o) => {
      const payment = payments.get(o.id);
      const customerId = o.customer_id ?? payment?.customer_id ?? null;
      const customer = customerId ? customers.get(customerId) : undefined;
      const shipment = o.fulfillments?.find((f) => f.shipment_details)?.shipment_details?.recipient;
      return {
        id: o.id,
        createdAt: new Date(o.created_at),
        amountTotal: o.total_money?.amount ?? 0,
        currency: (o.total_money?.currency ?? "USD").toLowerCase(),
        customerId,
        customerEmail: payment?.buyer_email_address ?? customer?.email_address ?? shipment?.email_address ?? null,
        customerName: fullName(customer) ?? shipment?.display_name ?? null,
        lineItems: (o.line_items ?? []).map((li) => ({
          description: [li.name, li.variation_name && li.variation_name !== "Regular" ? `(${li.variation_name})` : ""].filter(Boolean).join(" ") || "Item",
          quantity: Number(li.quantity ?? 1),
          amountTotal: li.total_money?.amount ?? 0,
          productId: li.metadata?.product_id ?? null,
          priceId: li.catalog_object_id ?? null,
        })),
        paymentStatus: "paid",
        mode: "payment",
        number: o.metadata?.opensell_order || o.id.slice(-8).toUpperCase(),
        shippedAt: o.metadata?.opensell_shipped_at ? new Date(o.metadata.opensell_shipped_at) : null,
        trackingUrl: o.metadata?.opensell_tracking_url || null,
        shippingAddress: address(shipment?.address ?? payment?.shipping_address, shipment?.display_name),
        dashboardUrl: `${this.dashboard}/orders/overview/${o.id}`,
      };
    });
  }

  /** Square's webhooks aren't used: Open Sell checks for new orders every few minutes. */
  async parseOrderWebhook(): Promise<Order | null> {
    return null;
  }

  async setOrderShipping(orderId: string, shipping: { trackingUrl: string | null } | null): Promise<Order> {
    const { order } = await this.call<{ order: SqOrder & { version?: number } }>("GET", `/orders/${orderId}`);
    const metadata = { ...order.metadata };
    const clear: string[] = [];
    if (shipping) {
      metadata.opensell_shipped_at = new Date().toISOString();
      if (shipping.trackingUrl) metadata.opensell_tracking_url = shipping.trackingUrl;
      else if (metadata.opensell_tracking_url) (delete metadata.opensell_tracking_url, clear.push("metadata.opensell_tracking_url"));
    } else {
      for (const k of ["opensell_shipped_at", "opensell_tracking_url"]) if (metadata[k]) (delete metadata[k], clear.push(`metadata.${k}`));
    }
    const { order: updated } = await this.call<{ order: SqOrder }>("PUT", `/orders/${orderId}`, {
      idempotency_key: crypto.randomUUID(),
      order: { location_id: order.location_id, version: order.version, metadata },
      ...(clear.length ? { fields_to_clear: clear } : {}),
    });
    return (await this.toOrders([updated]))[0]!;
  }

  // ---------- Customers ----------

  async listCustomers(opts: { query?: string; limit?: number; startingAfter?: string } = {}): Promise<{ customers: Customer[]; hasMore: boolean }> {
    const limit = Math.min(100, opts.limit ?? 50);
    const q = opts.query?.trim().toLowerCase();
    if (q) {
      if (q.includes("@")) return { customers: await this.listCustomersByEmail(q), hasMore: false };
      // Square searches customers by email, phone and ids, not names: look through the newest ones.
      const all: SqCustomer[] = [];
      let cursor: string | undefined;
      do {
        const res = await this.call<{ customers?: SqCustomer[]; cursor?: string }>("GET", `/customers?limit=100&sort_field=CREATED_AT&sort_order=DESC${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        all.push(...(res.customers ?? []));
        cursor = res.cursor;
      } while (cursor && all.length < 2000);
      const found = all.filter((c) => [fullName(c), c.email_address, c.company_name].some((v) => v?.toLowerCase().includes(q)));
      return { customers: await this.toCustomers(found.slice(0, limit)), hasMore: found.length > limit };
    }
    const cursor = opts.startingAfter ? this.cursors.get(`customers:${opts.startingAfter}`) : undefined;
    if (opts.startingAfter && !cursor) return { customers: [], hasMore: false };
    const res = await this.call<{ customers?: SqCustomer[]; cursor?: string }>("GET", `/customers?limit=${limit}&sort_field=CREATED_AT&sort_order=DESC${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    const list = res.customers ?? [];
    if (res.cursor && list.length) this.cursors.set(`customers:${list.at(-1)!.id}`, res.cursor);
    return { customers: await this.toCustomers(list), hasMore: Boolean(res.cursor) };
  }

  async getCustomer(id: string): Promise<Customer | null> {
    const c = await this.call<{ customer: SqCustomer }>("GET", `/customers/${id}`).then((r) => r.customer).catch(() => null);
    if (!c) return null;
    return (await this.toCustomers([c], true))[0]!;
  }

  async findCustomerByEmail(email: string): Promise<Customer | null> {
    const all = await this.squareCustomersByEmail(email);
    const pick = all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    return pick ? (await this.toCustomers([pick], true))[0]! : null;
  }

  async listCustomersByEmail(email: string): Promise<Customer[]> {
    return this.toCustomers(await this.squareCustomersByEmail(email));
  }

  private async squareCustomersByEmail(email: string): Promise<SqCustomer[]> {
    const res = await this.call<{ customers?: SqCustomer[] }>("POST", "/customers/search", { query: { filter: { email_address: { exact: email.trim().toLowerCase() } } }, limit: 100 });
    return res.customers ?? [];
  }

  async upsertCustomer(input: CustomerInput): Promise<{ customer: Customer; created: boolean }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`"${input.email}" isn't an email address`);
    const setup = await this.customerSetup_();
    const existing = (await this.squareCustomersByEmail(email)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    const [given, ...rest] = (input.name ?? "").trim().split(/\s+/);
    let customer: SqCustomer;
    if (existing) {
      // Fill gaps only: never overwrite a name or phone the customer (or checkout) already gave.
      const patch: Record<string, string> = {};
      if (input.name && !existing.given_name && !existing.family_name) Object.assign(patch, { given_name: given, ...(rest.length ? { family_name: rest.join(" ") } : {}) });
      if (input.phone && !existing.phone_number) patch.phone_number = input.phone;
      customer = Object.keys(patch).length ? await this.saveCustomer("PUT", `/customers/${existing.id}`, patch) : existing;
    } else {
      customer = await this.saveCustomer("POST", "/customers", {
        idempotency_key: crypto.randomUUID(),
        email_address: email,
        ...(input.name ? { given_name: given, ...(rest.length ? { family_name: rest.join(" ") } : {}) } : {}),
        ...(input.phone ? { phone_number: input.phone } : {}),
      });
    }
    // Consent: the opt-in group, with when they agreed; never removed here.
    const extra = setup.attr ? await this.customerAttr(customer.id) : {};
    const next: CustomerExtra = { ...extra, details: { ...extra.details, ...Object.fromEntries(Object.entries(input.details ?? {}).filter(([, v]) => v !== "").map(([k, v]) => [k.slice(0, 40), v.slice(0, 200)])) } };
    if (!existing) next.source = (input.source ?? "Open Sell").slice(0, 100);
    if (input.marketingOptIn && setup.groupId) {
      if (!customer.group_ids?.includes(setup.groupId)) {
        await this.call("PUT", `/customers/${customer.id}/groups/${setup.groupId}`);
        customer = { ...customer, group_ids: [...(customer.group_ids ?? []), setup.groupId] };
      }
      next.marketing_opt_in_at ??= new Date().toISOString();
    }
    if (setup.attr && JSON.stringify(next) !== JSON.stringify(extra)) {
      await this.call("POST", `/customers/${customer.id}/custom-attributes/${CUSTOMER_ATTR}`, {
        custom_attribute: { value: JSON.stringify(next).slice(0, 1000) },
        idempotency_key: crypto.randomUUID(),
      });
    }
    return { customer: (await this.toCustomers([customer], true))[0]!, created: !existing };
  }

  /** Creates or updates a customer; a phone number Square won't take is left off rather than losing the customer. */
  private async saveCustomer(method: "POST" | "PUT", path: string, body: Record<string, string>): Promise<SqCustomer> {
    try {
      return (await this.call<{ customer: SqCustomer }>(method, path, body)).customer;
    } catch (err) {
      if (!body.phone_number || !/phone/i.test(String(err))) throw err;
      const { phone_number: _, ...rest } = body;
      return (await this.call<{ customer: SqCustomer }>(method, path, rest)).customer;
    }
  }

  /** The opt-in group and Open Sell's customer attribute, created the first time they're needed. */
  private customerSetup_(): Promise<{ groupId: string | null; attr: boolean }> {
    this.customerSetup ??= (async () => {
      const { groups = [] } = await this.call<{ groups?: { id: string; name: string }[] }>("GET", "/customers/groups?limit=50");
      let groupId = groups.find((g) => g.name === OPT_IN_GROUP)?.id ?? null;
      if (!groupId) groupId = (await this.call<{ group: { id: string } }>("POST", "/customers/groups", { idempotency_key: crypto.randomUUID(), group: { name: OPT_IN_GROUP } })).group.id;
      let attr = true;
      try {
        await this.call("GET", `/customers/custom-attribute-definitions/${CUSTOMER_ATTR}`);
      } catch {
        attr = await this.call("POST", "/customers/custom-attribute-definitions", {
          idempotency_key: crypto.randomUUID(),
          custom_attribute_definition: {
            key: CUSTOMER_ATTR,
            name: "Open Sell",
            description: "Where the customer came from, when they agreed to marketing email, and details from Open Sell's apps (JSON).",
            schema: { $ref: "https://developer-production-s.squarecdn.com/schemas/v1/common.json#squareup.common.String" },
            visibility: "VISIBILITY_READ_WRITE_VALUES",
          },
        })
          .then(() => true)
          .catch(() => false);
      }
      return { groupId, attr };
    })().catch((err) => {
      this.customerSetup = null;
      throw err;
    });
    return this.customerSetup;
  }

  private async customerAttr(id: string): Promise<CustomerExtra> {
    const res = await this.call<{ custom_attribute?: { value?: unknown } }>("GET", `/customers/${id}/custom-attributes/${CUSTOMER_ATTR}`).catch(() => null);
    try {
      const v = res?.custom_attribute?.value;
      return typeof v === "string" ? (JSON.parse(v) as CustomerExtra) : {};
    } catch {
      return {};
    }
  }

  /** `withExtras` reads each customer's Open Sell attribute (source, details): one call each, so only for single customers. */
  private async toCustomers(list: SqCustomer[], withExtras = false): Promise<Customer[]> {
    const groupId = await this.customerSetup_().then((s) => s.groupId).catch(() => null);
    return Promise.all(
      list.map(async (c) => {
        const extra = withExtras ? await this.customerAttr(c.id) : {};
        return {
          id: c.id,
          name: fullName(c) ?? c.company_name ?? null,
          email: c.email_address ?? null,
          phone: c.phone_number ?? null,
          createdAt: new Date(c.created_at),
          source: extra.source ?? null,
          marketingOptIn: Boolean(groupId && c.group_ids?.includes(groupId)),
          marketingOptInAt: extra.marketing_opt_in_at ?? null,
          details: extra.details ?? {},
          dashboardUrl: `${this.dashboard}/customers/directory/customer/${c.id}`,
        };
      }),
    );
  }

  async listCustomerOrders(customerId: string): Promise<Order[]> {
    return this.searchOrders({ customer_filter: { customer_ids: [customerId] } });
  }

  async listOrdersByEmail(email: string): Promise<Order[]> {
    const ids = (await this.squareCustomersByEmail(email)).map((c) => c.id);
    return ids.length ? this.searchOrders({ customer_filter: { customer_ids: ids.slice(0, 10) } }) : [];
  }

  async listCustomerSubscriptions(): Promise<Subscription[]> {
    return [];
  }

  // ---------- Money ----------

  async stats(since: Date): Promise<CommerceStats> {
    const { id: locationId, currency } = await this.location();
    let fees = 0;
    let refunds = 0;
    let gross = 0;
    let cursor: string | undefined;
    let pages = 0;
    do {
      const res = await this.call<{ payments?: SqPayment[]; cursor?: string }>(
        "GET",
        `/payments?location_id=${encodeURIComponent(locationId)}&begin_time=${encodeURIComponent(since.toISOString())}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      for (const p of res.payments ?? []) {
        if (p.status !== "COMPLETED") continue;
        gross += p.amount_money?.amount ?? 0;
        refunds += p.refunded_money?.amount ?? 0;
        fees += (p.processing_fee ?? []).reduce((n, f) => n + (f.amount_money?.amount ?? 0), 0);
      }
      cursor = res.cursor;
    } while (cursor && ++pages < 50);
    const groupId = await this.customerSetup_().then((s) => s.groupId).catch(() => null);
    const created: SqCustomer[] = [];
    cursor = undefined;
    pages = 0;
    do {
      const res: { customers?: SqCustomer[]; cursor?: string } = await this.call("POST", "/customers/search", { query: { filter: { created_at: { start_at: since.toISOString() } } }, limit: 100, cursor });
      created.push(...(res.customers ?? []));
      cursor = res.cursor;
    } while (cursor && ++pages < 50);
    return {
      currency: currency.toLowerCase(),
      fees,
      refunds,
      net: gross - refunds - fees,
      balance: { available: 0, pending: 0 },
      subscriptions: { active: 0, mrr: 0, canceled: 0 },
      newCustomers: created.length,
      newOptIns: groupId ? created.filter((c) => c.group_ids?.includes(groupId)).length : 0,
    };
  }

  // ---------- Discounts ----------

  async listDiscounts(): Promise<Discount[]> {
    return [];
  }

  async createDiscount(): Promise<Discount> {
    throw new Error("Square's checkout doesn't take discount codes, so Open Sell can't offer them with Square yet.");
  }

  async setDiscountActive(): Promise<Discount> {
    throw new Error("Square's checkout doesn't take discount codes, so Open Sell can't offer them with Square yet.");
  }
}

// ---------- Square shapes and helpers ----------

interface SqMoney {
  amount?: number | null;
  currency?: string;
}
interface SqLocation {
  id: string;
  status?: string;
  currency?: string;
}
interface SqObject {
  type: string;
  id: string;
  version?: number;
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  custom_attribute_values?: Record<string, { key?: string; string_value?: string; boolean_value?: boolean }>;
  custom_attribute_definition_data?: { key?: string };
  item_data?: {
    name?: string;
    description?: string;
    description_html?: string;
    description_plaintext?: string;
    is_archived?: boolean;
    product_type?: string;
    image_ids?: string[];
    variations?: SqObject[];
  };
  item_variation_data?: {
    item_id?: string;
    name?: string;
    ordinal?: number;
    pricing_type?: string;
    price_money?: SqMoney;
    track_inventory?: boolean;
    sellable?: boolean;
    image_ids?: string[];
    location_overrides?: { location_id?: string; track_inventory?: boolean }[];
  };
  image_data?: { url?: string; name?: string; caption?: string };
}
interface SqAddress {
  address_line_1?: string;
  address_line_2?: string;
  locality?: string;
  administrative_district_level_1?: string;
  postal_code?: string;
  country?: string;
  first_name?: string;
  last_name?: string;
}
interface SqOrder {
  id: string;
  created_at: string;
  state: string;
  location_id?: string;
  customer_id?: string;
  metadata?: Record<string, string>;
  total_money?: SqMoney;
  line_items?: { name?: string; variation_name?: string; quantity?: string; catalog_object_id?: string; total_money?: SqMoney; metadata?: Record<string, string> }[];
  tenders?: { id: string; payment_id?: string }[];
  fulfillments?: { shipment_details?: { recipient?: { display_name?: string; email_address?: string; address?: SqAddress } } }[];
}
interface SqPayment {
  id: string;
  status?: string;
  customer_id?: string;
  buyer_email_address?: string;
  amount_money?: SqMoney;
  refunded_money?: SqMoney;
  processing_fee?: { amount_money?: SqMoney }[];
  shipping_address?: SqAddress;
}
interface SqCustomer {
  id: string;
  created_at: string;
  given_name?: string;
  family_name?: string;
  company_name?: string;
  email_address?: string;
  phone_number?: string;
  group_ids?: string[];
}
interface CustomerExtra {
  source?: string;
  marketing_opt_in_at?: string;
  details?: Record<string, string>;
}

const paid = (o: SqOrder) => (o.state === "OPEN" || o.state === "COMPLETED") && (o.tenders?.length ?? 0) > 0;
const fullName = (c: SqCustomer | undefined) => [c?.given_name, c?.family_name].filter(Boolean).join(" ") || null;
const liveVariations = (o: SqObject) => (o.item_data?.variations ?? []).filter((v) => !v.is_deleted && v.item_variation_data?.sellable !== false);
const isTracked = (v: SqObject, locationId: string) => v.item_variation_data?.location_overrides?.find((l) => l.location_id === locationId)?.track_inventory ?? Boolean(v.item_variation_data?.track_inventory);

function address(a: SqAddress | undefined, name: string | undefined): ShippingAddress | null {
  if (!a) return null;
  return {
    name: name ?? ([a.first_name, a.last_name].filter(Boolean).join(" ") || ""),
    line1: a.address_line_1 ?? null,
    line2: a.address_line_2 ?? null,
    city: a.locality ?? null,
    state: a.administrative_district_level_1 ?? null,
    postalCode: a.postal_code ?? null,
    country: a.country ?? null,
  };
}

/** Open Sell's extras on a Square item (see ITEM_ATTRS). Keys may carry an app prefix ("<app>:opensell_ships"). */
function itemExtras(o: SqObject): { optionNames: string[]; features: string[]; shippable: boolean | null } {
  const attr = (key: string) => Object.entries(o.custom_attribute_values ?? {}).find(([k, a]) => k === key || k.endsWith(`:${key}`) || a.key === key)?.[1];
  const names = attr("opensell_options")?.string_value ?? "";
  const ships = attr("opensell_ships")?.boolean_value;
  return {
    optionNames: names ? names.split(" / ").map((n) => n.trim()).filter(Boolean) : [],
    features: (attr("opensell_features")?.string_value ?? "").split("\n").map((f) => f.trim()).filter(Boolean),
    shippable: typeof ships === "boolean" ? ships : null,
  };
}

function attributeValues(v: { options: ProductOption[]; features: string[]; shippable?: boolean | null }): NonNullable<SqObject["custom_attribute_values"]> {
  const out: NonNullable<SqObject["custom_attribute_values"]> = {
    opensell_options: { string_value: v.options.map((o) => o.name).join(" / ") },
    opensell_features: { string_value: v.features.join("\n") },
  };
  if (typeof v.shippable === "boolean") out.opensell_ships = { boolean_value: v.shippable };
  // Square refuses empty text values; leave those attributes unset instead.
  for (const k of ["opensell_options", "opensell_features"]) if (!out[k]!.string_value) delete out[k];
  return out;
}

/** The item's options with their values in variation order; dashboard-made items with several variations get one option, "Option". */
function itemOptions(names: string[], variationNames: string[]): ProductOption[] {
  const usable = names.length && variationNames.every((n) => n.split(" / ").length === names.length) ? names : variationNames.length > 1 ? ["Option"] : [];
  return usable.map((name, i) => ({ name, values: [...new Set(variationNames.map((v) => (usable.length === 1 ? v : v.split(" / ")[i]!)))] }));
}

function variationChoice(options: { name: string }[], name: string): Record<string, string> {
  if (!options.length) return {};
  const parts = name.split(" / ");
  if (parts.length !== options.length) return { [options[0]!.name]: name };
  return Object.fromEntries(options.map((o, i) => [o.name, parts[i]!]));
}

const variationName = (options: ProductOption[], choice: Record<string, string>) => (options.length ? options.map((o) => choice[o.name]).join(" / ") : "Regular");

function newVariation(id: string, itemId: string, options: ProductOption[], v: VariantInput, currency: string, track: boolean, ordinal: number): SqObject {
  return {
    type: "ITEM_VARIATION",
    id,
    present_at_all_locations: true,
    item_variation_data: { item_id: itemId, name: variationName(options, v.options), ordinal, pricing_type: "FIXED_PRICING", price_money: { amount: v.unitAmount, currency }, track_inventory: track },
  };
}

/** Variants as Square holds them: names are the values joined by " / ", so values can't contain that. */
function validateSquareVariants(options: ProductOption[], variants: VariantInput[]) {
  validateVariants(options, variants);
  for (const o of options) for (const v of o.values) if (v.includes(" / ")) throw new Error(`Option values can't contain " / " ("${v}")`);
  if (variants.some((v) => v.unitAmount <= 0)) throw new Error("Square needs a price above zero for every variant");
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
