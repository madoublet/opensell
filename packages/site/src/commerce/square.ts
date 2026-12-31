import { lookupInput, orderNumber, safeTracking, type CartItem, type CheckoutOptions, type CheckoutResult, type OrderReceipt, type SiteCommerce } from "./types.ts";

/** Square API version Open Sell is written against (sent as Square-Version on every call). */
export const SQUARE_VERSION = "2025-05-21";
/** Orders Open Sell's checkout creates carry this source name, so they can be told apart from in-person sales. */
export const SQUARE_SOURCE = "Open Sell";

export interface SquareSiteOptions {
  accessToken: string;
  locationId: string;
  sandbox?: boolean;
}

/**
 * Square for the storefront. Products are catalog items; their sellable variations are the
 * variants (cart ids `ITEM@VARIATION`); stock is Square's inventory count at the store's
 * location. Checkout is a Square payment link for an order at that location, stamped with
 * Open Sell's order number. Square lowers inventory itself when the order is paid.
 */
export function squareSiteCommerce(opts: SquareSiteOptions): SiteCommerce {
  const call = squareClient(opts);
  return {
    provider: "square",
    cartItems: (ids) => cartItems(call, opts, ids),
    async stock(productId) {
      const [item] = await items(call, [productId]);
      if (!item) return { stock: null, variants: {} };
      const counts = await stockCounts(call, opts.locationId, item.variations.filter((v) => v.tracked).map((v) => v.id));
      const variants = Object.fromEntries(item.variations.map((v) => [v.id, v.tracked ? (counts.get(v.id) ?? 0) : null]));
      return { stock: item.options.length ? null : (variants[item.variations[0]?.id ?? ""] ?? null), variants };
    },
    checkout: (lines, o) => checkout(call, opts, lines, o),
    async receipt(token) {
      if (!/^[A-Za-z0-9]{10,64}$/.test(token)) return null;
      const order = await getOrder(call, token);
      if (!order || !paid(order) || Date.now() - Date.parse(order.created_at) > 86_400_000) return null;
      return receipt(call, order);
    },
    lookup: (email, number) => lookup(call, opts, email, number),
  };
}

type Call = <T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown) => Promise<T>;

export function squareClient(opts: { accessToken: string; sandbox?: boolean }): Call {
  const base = opts.sandbox ? "https://connect.squareupsandbox.com/v2" : "https://connect.squareup.com/v2";
  return async <T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${opts.accessToken}`, "content-type": "application/json", "square-version": SQUARE_VERSION },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as T & { errors?: { detail?: string; code?: string }[] };
    if (!res.ok) throw new Error(json.errors?.[0]?.detail ?? `Square request failed (${res.status})`);
    return json;
  };
}

// ---------- Catalog ----------

interface SqMoney {
  amount?: number | null;
  currency?: string;
}
interface SqObject {
  type: string;
  id: string;
  version?: number;
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  present_at_location_ids?: string[];
  absent_at_location_ids?: string[];
  custom_attribute_values?: Record<string, { key?: string; string_value?: string; boolean_value?: boolean }>;
  item_data?: {
    name?: string;
    description_plaintext?: string;
    description?: string;
    is_archived?: boolean;
    image_ids?: string[];
    variations?: SqObject[];
  };
  item_variation_data?: {
    item_id?: string;
    name?: string;
    price_money?: SqMoney;
    track_inventory?: boolean;
    sellable?: boolean;
    image_ids?: string[];
    location_overrides?: { location_id?: string; track_inventory?: boolean }[];
  };
  image_data?: { url?: string; name?: string };
}

/**
 * Open Sell's extras on a Square item, in catalog custom attributes (Square's text attributes
 * hold 255 characters): `opensell_options` the option names ("Size / Color"; each variation is
 * named by its values, "10 / White"), `opensell_features` one feature per line, and
 * `opensell_ships` whether it's shipped. Keys may carry an app prefix ("<app>:opensell_ships").
 */
export interface SquareItemExtras {
  optionNames: string[];
  features: string[];
  shippable: boolean | null;
}

export function itemExtras(o: SqObject): SquareItemExtras {
  const attr = (key: string) => Object.entries(o.custom_attribute_values ?? {}).find(([k, a]) => k === key || k.endsWith(`:${key}`) || a.key === key)?.[1];
  const names = attr("opensell_options")?.string_value ?? "";
  const features = attr("opensell_features")?.string_value ?? "";
  const ships = attr("opensell_ships")?.boolean_value;
  return {
    optionNames: names ? names.split(" / ").map((n) => n.trim()).filter(Boolean) : [],
    features: features.split("\n").map((f) => f.trim()).filter(Boolean),
    shippable: typeof ships === "boolean" ? ships : null,
  };
}

export interface SquareItem {
  id: string;
  name: string;
  active: boolean;
  shippable: boolean;
  image: string | null;
  options: { name: string; values: string[] }[];
  variations: { id: string; name: string; choice: Record<string, string>; amount: number | null; currency: string; tracked: boolean; image: string | null }[];
}

/** A variation's choice from its name ("10 / White"), read against the item's options. */
export function variationChoice(options: { name: string }[], name: string): Record<string, string> {
  if (!options.length) return {};
  const parts = name.split(" / ");
  if (parts.length !== options.length) return { [options[0]!.name]: name };
  return Object.fromEntries(options.map((o, i) => [o.name, parts[i]!]));
}

/** The item's options and their values in variation order; items made in Square's dashboard with several variations get one option, "Option". */
export function itemOptions(names: string[], variationNames: string[]): { name: string; values: string[] }[] {
  const usable = names.length && variationNames.every((n) => n.split(" / ").length === names.length) ? names : variationNames.length > 1 ? ["Option"] : [];
  return usable.map((name, i) => ({ name, values: [...new Set(variationNames.map((v) => (usable.length === 1 ? v : v.split(" / ")[i]!)))] }));
}

export function toSquareItem(o: SqObject, images: Map<string, string>, locationId?: string): SquareItem {
  const d = o.item_data ?? {};
  const extras = itemExtras(o);
  const variations = (d.variations ?? []).filter((v) => !v.is_deleted && v.item_variation_data?.sellable !== false);
  const options = itemOptions(extras.optionNames, variations.map((v) => v.item_variation_data?.name ?? ""));
  const tracked = (v: SqObject) => {
    const override = v.item_variation_data?.location_overrides?.find((l) => l.location_id === locationId)?.track_inventory;
    return override ?? Boolean(v.item_variation_data?.track_inventory);
  };
  return {
    id: o.id,
    name: d.name ?? "",
    active: !o.is_deleted && !d.is_archived,
    shippable: extras.shippable !== false,
    image: images.get(d.image_ids?.[0] ?? "") ?? null,
    options,
    variations: variations.map((v) => {
      const vd = v.item_variation_data ?? {};
      return {
        id: v.id,
        name: vd.name ?? "",
        choice: variationChoice(options, vd.name ?? ""),
        amount: vd.price_money?.amount ?? null,
        currency: (vd.price_money?.currency ?? "USD").toLowerCase(),
        tracked: tracked(v),
        image: images.get(vd.image_ids?.[0] ?? "") ?? null,
      };
    }),
  };
}

const imageIndex = (objects: SqObject[] = []) => new Map(objects.filter((o) => o.type === "IMAGE" && o.image_data?.url).map((o) => [o.id, o.image_data!.url!]));

async function items(call: Call, ids: string[]): Promise<SquareItem[]> {
  if (!ids.length) return [];
  const res = await call<{ objects?: SqObject[]; related_objects?: SqObject[] }>("POST", "/catalog/batch-retrieve", { object_ids: ids, include_related_objects: true }).catch(() => null);
  const images = imageIndex(res?.related_objects);
  return (res?.objects ?? []).filter((o) => o.type === "ITEM").map((o) => toSquareItem(o, images));
}

/** Units in stock at the location, per variation. */
async function stockCounts(call: Call, locationId: string, variationIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!variationIds.length) return out;
  const res = await call<{ counts?: { catalog_object_id: string; quantity?: string; state?: string }[] }>("POST", "/inventory/counts/batch-retrieve", {
    catalog_object_ids: variationIds,
    location_ids: [locationId],
    states: ["IN_STOCK"],
  });
  for (const c of res.counts ?? []) out.set(c.catalog_object_id, Math.max(0, Math.floor(Number(c.quantity ?? 0))));
  return out;
}

async function cartItems(call: Call, opts: SquareSiteOptions, ids: string[]): Promise<CartItem[]> {
  const unique = [...new Set(ids)].filter((id) => /^[A-Za-z0-9]{4,64}(@[A-Za-z0-9]{4,64})?$/.test(id)).slice(0, 50);
  const found = new Map((await items(call, [...new Set(unique.map((id) => id.split("@")[0]!))])).map((i) => [i.id, i]));
  const picked = unique.flatMap((id) => {
    const [itemId, variationId] = id.split("@") as [string, string | undefined];
    const item = found.get(itemId);
    if (!item?.active) return [];
    // A plain product sells its only (first) variation; a product with options needs the variant picked.
    const v = variationId ? item.variations.find((x) => x.id === variationId) : item.options.length ? undefined : item.variations[0];
    if (!v || v.amount == null) return [];
    return [{ id, item, v }];
  });
  const counts = await stockCounts(call, opts.locationId, picked.filter((p) => p.v.tracked).map((p) => p.v.id)).catch(() => new Map<string, number>());
  return picked.map(({ id, item, v }) => ({
    id,
    name: item.options.length ? `${item.name} (${Object.values(v.choice).join(" / ")})` : item.name,
    image: v.image ?? item.image,
    variantId: v.id,
    unitAmount: v.amount!,
    recurring: false,
    stock: v.tracked ? (counts.get(v.id) ?? 0) : null,
    shippable: item.shippable,
  }));
}

// ---------- Checkout and orders ----------

async function checkout(call: Call, opts: SquareSiteOptions, lines: { item: CartItem; quantity: number }[], o: CheckoutOptions): Promise<CheckoutResult> {
  const link = await call<{ payment_link: { id: string; version: number; url: string; order_id: string } }>("POST", "/online-checkout/payment-links", {
    idempotency_key: crypto.randomUUID(),
    order: {
      location_id: opts.locationId,
      reference_id: o.number,
      source: { name: SQUARE_SOURCE },
      metadata: { opensell_order: o.number },
      line_items: lines.map(({ item, quantity }) => ({ catalog_object_id: item.variantId, quantity: String(quantity), metadata: { product_id: item.id.split("@")[0]! } })),
    },
    checkout_options: {
      redirect_url: `${o.returnTo}/thank-you`,
      ...(o.shipTo?.length && lines.some((l) => l.item.shippable) ? { ask_for_shipping_address: true } : {}),
    },
  });
  // Now the order exists, send shoppers back with its id (Square adds it itself only in production).
  const { payment_link: p } = link;
  await call("PUT", `/online-checkout/payment-links/${p.id}`, {
    payment_link: { version: p.version, checkout_options: { redirect_url: `${o.returnTo}/thank-you?session_id=${p.order_id}`, ...(o.shipTo?.length && lines.some((l) => l.item.shippable) ? { ask_for_shipping_address: true } : {}) } },
  }).catch(() => {});
  return { url: p.url };
}

export interface SqOrder {
  id: string;
  created_at: string;
  state: string;
  location_id?: string;
  customer_id?: string;
  reference_id?: string;
  metadata?: Record<string, string>;
  source?: { name?: string };
  total_money?: SqMoney;
  total_tax_money?: SqMoney;
  total_discount_money?: SqMoney;
  total_service_charge_money?: SqMoney;
  net_amounts?: { total_money?: SqMoney };
  line_items?: { uid?: string; name?: string; variation_name?: string; quantity?: string; catalog_object_id?: string; total_money?: SqMoney; base_price_money?: SqMoney; metadata?: Record<string, string> }[];
  tenders?: { id: string; type?: string; payment_id?: string; customer_id?: string }[];
  refunds?: { amount_money?: SqMoney; status?: string }[];
  fulfillments?: { type?: string; shipment_details?: { recipient?: { display_name?: string; email_address?: string; address?: SqAddress } } }[];
}
export interface SqAddress {
  address_line_1?: string;
  address_line_2?: string;
  locality?: string;
  administrative_district_level_1?: string;
  postal_code?: string;
  country?: string;
  first_name?: string;
  last_name?: string;
}
interface SqPayment {
  id: string;
  order_id?: string;
  customer_id?: string;
  buyer_email_address?: string;
  status?: string;
  amount_money?: SqMoney;
  refunded_money?: SqMoney;
  shipping_address?: SqAddress;
}

/** Paid: it has a payment and wasn't cancelled. Payment-link orders wait as DRAFT until paid. */
export const paid = (o: SqOrder) => (o.state === "OPEN" || o.state === "COMPLETED") && (o.tenders?.length ?? 0) > 0;

const getOrder = (call: Call, id: string) => call<{ order: SqOrder }>("GET", `/orders/${id}`).then((r) => r.order).catch(() => null);

async function receipt(call: Call, order: SqOrder): Promise<OrderReceipt> {
  const paymentId = order.tenders?.[0]?.payment_id ?? order.tenders?.[0]?.id;
  const payment = paymentId ? await call<{ payment: SqPayment }>("GET", `/payments/${paymentId}`).then((r) => r.payment).catch(() => null) : null;
  const customerId = order.customer_id ?? payment?.customer_id;
  const customer = customerId ? await call<{ customer: { given_name?: string } }>("GET", `/customers/${customerId}`).then((r) => r.customer).catch(() => null) : null;
  const recipient = order.fulfillments?.find((f) => f.shipment_details)?.shipment_details?.recipient;
  const total = order.total_money?.amount ?? 0;
  const refunded = payment?.refunded_money?.amount ?? (order.refunds ?? []).filter((r) => r.status !== "FAILED" && r.status !== "REJECTED").reduce((n, r) => n + (r.amount_money?.amount ?? 0), 0);
  const shippedAt = order.metadata?.opensell_shipped_at || null;
  const items = (order.line_items ?? []).map((li) => ({
    name: [li.name, li.variation_name && li.variation_name !== "Regular" ? `(${li.variation_name})` : ""].filter(Boolean).join(" ") || "Item",
    quantity: Number(li.quantity ?? 1),
    amount: li.total_money?.amount ?? 0,
    image: null,
  }));
  const tax = order.total_tax_money?.amount ?? 0;
  const shipping = order.total_service_charge_money?.amount ?? 0;
  const discount = order.total_discount_money?.amount ?? 0;
  return {
    number: orderNumber(order),
    date: order.created_at,
    status: refunded > 0 && refunded >= total ? "refunded" : shippedAt ? "shipped" : "confirmed",
    shippedAt,
    trackingUrl: safeTracking(order.metadata?.opensell_tracking_url),
    partlyRefunded: refunded > 0 && refunded < total,
    email: payment?.buyer_email_address ?? recipient?.email_address ?? null,
    firstName: customer?.given_name ?? recipient?.display_name?.split(" ")[0] ?? null,
    currency: (order.total_money?.currency ?? "USD").toLowerCase(),
    subscription: false,
    items,
    subtotal: items.reduce((n, i) => n + i.amount, 0),
    shipping,
    tax,
    discount,
    total,
  };
}

/**
 * Square can't filter orders by Open Sell's number, so: the customers with this email, their
 * orders from Open Sell's checkout, then the number. Shoppers Square didn't file as a customer
 * are found through recent payments by the same email.
 */
async function lookup(call: Call, opts: SquareSiteOptions, email: string, number: string): Promise<OrderReceipt | null> {
  const input = lookupInput(email, number);
  if (!input) return null;
  const address = input.email.toLowerCase();
  const customers = await call<{ customers?: { id: string }[] }>("POST", "/customers/search", { query: { filter: { email_address: { exact: address } } }, limit: 100 }).catch(() => null);
  const ids = (customers?.customers ?? []).map((c) => c.id);
  if (ids.length) {
    const found = await call<{ orders?: SqOrder[] }>("POST", "/orders/search", {
      location_ids: [opts.locationId],
      query: { filter: { customer_filter: { customer_ids: ids.slice(0, 10) }, source_filter: { source_names: [SQUARE_SOURCE] } } },
      limit: 500,
    }).catch(() => null);
    const match = found?.orders?.find((o) => orderNumber(o) === input.number && paid(o));
    if (match) return receipt(call, match);
  }
  // Recent payments with this email (Square's hosted checkout always asks for one).
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const res = await call<{ payments?: SqPayment[]; cursor?: string }>("GET", `/payments?location_id=${encodeURIComponent(opts.locationId)}&sort_order=DESC&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`).catch(() => null);
    for (const p of res?.payments ?? []) {
      if (p.buyer_email_address?.toLowerCase() !== address || !p.order_id) continue;
      const order = await getOrder(call, p.order_id);
      if (order && orderNumber(order) === input.number && paid(order)) return receipt(call, order);
    }
    cursor = res?.cursor;
    if (!cursor) break;
  }
  return null;
}
