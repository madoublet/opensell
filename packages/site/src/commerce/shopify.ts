import { lookupInput, safeTracking, type CartItem, type CheckoutOptions, type CheckoutResult, type OrderReceipt, type SiteCommerce } from "./types.ts";

/** Shopify API version Open Sell is written against (Admin and Storefront GraphQL). */
export const SHOPIFY_VERSION = "2026-10";

export interface ShopifySiteOptions {
  /** The store's myshopify.com domain, e.g. "my-store.myshopify.com". */
  shop: string;
  /** A Dev Dashboard app's client id and secret (client credentials grant: tokens last 24 hours)… */
  clientId?: string;
  clientSecret?: string;
  /** …or an older admin-created app's access token, which doesn't expire. */
  accessToken?: string;
}

/**
 * Headless Shopify for the storefront. Products and variants are Shopify's (cart ids are their
 * numeric ids, `PRODUCT@VARIANT`); stock is the variant's available quantity when Shopify tracks
 * it and won't oversell. Checkout is a Storefront API cart sent to Shopify's own checkout, which
 * ends on Shopify's order status page (it can't return to the site), so the shopper's cart is
 * emptied once the order shows up (`pending`, the cart's token). Shopify lowers stock itself.
 */
export function shopifySiteCommerce(opts: ShopifySiteOptions): SiteCommerce {
  const admin = shopifyClient(opts);
  return {
    provider: "shopify",
    cartItems: (ids) => cartItems(admin, ids),
    async stock(productId) {
      const [p] = await products(admin, [productId]);
      if (!p) return { stock: null, variants: {} };
      const variants = Object.fromEntries(p.variants.map((v) => [v.id, v.stock]));
      return { stock: p.hasOptions ? null : (p.variants[0]?.stock ?? null), variants };
    },
    checkout: (lines, o) => checkout(admin, lines, o),
    async receipt(token) {
      if (!/^[A-Za-z0-9_-]{10,120}$/.test(token)) return null;
      const [order] = await findOrders(admin, `cart_token:${token}`, 1);
      if (!order || !paid(order) || Date.now() - Date.parse(order.createdAt) > 7 * 86_400_000) return null;
      return receipt(order);
    },
    async lookup(email, number) {
      const input = lookupInput(email, number);
      if (!input) return null;
      const orders = await findOrders(admin, `email:"${input.email.toLowerCase().replace(/["\\]/g, "")}"`, 50);
      const match = orders.find((o) => o.email?.toLowerCase() === input.email.toLowerCase() && paid(o) && shopifyOrderNumbers(o).includes(input.number));
      return match ? receipt(match) : null;
    },
  };
}

type Gql = <T>(query: string, variables?: Record<string, unknown>, api?: "admin" | "storefront", buyerIp?: string) => Promise<T>;

/** Tokens from the client credentials grant, per app and store, reused until shortly before they expire. */
const tokens = new Map<string, { token: string; expires: number }>();

/** A store's Shopify access token: the pasted one, or one from the client credentials grant. */
export async function shopifyToken(opts: ShopifySiteOptions): Promise<string> {
  if (opts.accessToken) return opts.accessToken;
  if (!opts.clientId || !opts.clientSecret) throw new Error("Shopify isn't connected yet");
  const key = `${opts.shop}:${opts.clientId}`;
  const cached = tokens.get(key);
  if (cached && cached.expires > Date.now() + 5 * 60_000) return cached.token;
  const res = await fetch(`https://${opts.shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: opts.clientId, client_secret: opts.clientSecret }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !json.access_token) throw new Error(`Shopify didn't accept the app's client id and secret${json.error_description || json.error ? `: ${json.error_description ?? json.error}` : ""}`);
  tokens.set(key, { token: json.access_token, expires: Date.now() + (json.expires_in ?? 86_399) * 1000 });
  return json.access_token;
}

/**
 * GraphQL against the store's Admin API, or its Storefront API with the same token sent as a
 * private (server-side) token; the app needs the Storefront ("unauthenticated_…") scopes for that.
 */
export function shopifyClient(opts: ShopifySiteOptions): Gql {
  return async <T>(query: string, variables: Record<string, unknown> = {}, api: "admin" | "storefront" = "admin", buyerIp?: string): Promise<T> => {
    const token = await shopifyToken(opts);
    const url = api === "admin" ? `https://${opts.shop}/admin/api/${SHOPIFY_VERSION}/graphql.json` : `https://${opts.shop}/api/${SHOPIFY_VERSION}/graphql.json`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(api === "admin" ? { "x-shopify-access-token": token } : { "shopify-storefront-private-token": token, ...(buyerIp ? { "Shopify-Storefront-Buyer-IP": buyerIp } : {}) }) },
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message?: string }[] | string };
    const error = typeof json.errors === "string" ? json.errors : json.errors?.[0]?.message;
    if (!res.ok || error || !json.data) throw new Error(error ?? `Shopify request failed (${res.status})`);
    return json.data;
  };
}

/** Shopify's global ids ("gid://shopify/Product/123") and the numeric ids the storefront uses. */
export const shopifyGid = (type: string, id: string) => (id.startsWith("gid://") ? id : `gid://shopify/${type}/${id}`);
export const shopifyId = (gid: string) => gid.split("?")[0]!.split("/").pop()!;

/** Shopify money ("12.50") in minor units for the currency. */
export function toMinor(amount: string | number | null | undefined, currency: string): number {
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return Math.round(Number(amount ?? 0) * 10 ** digits);
}

// ---------- Catalog ----------

const PRODUCTS = `#graphql
query OpenSellCartProducts($ids: [ID!]!) {
  shop { currencyCode }
  nodes(ids: $ids) {
    ... on Product {
      id
      title
      status
      hasOnlyDefaultVariant
      featuredMedia { preview { image { url } } }
      variants(first: 100) {
        nodes {
          id
          price
          inventoryPolicy
          inventoryQuantity
          selectedOptions { name value }
          media(first: 1) { nodes { preview { image { url } } } }
          inventoryItem { tracked requiresShipping }
        }
      }
    }
  }
}`;

interface ShopifyCartProduct {
  id: string;
  name: string;
  active: boolean;
  hasOptions: boolean;
  image: string | null;
  variants: { id: string; label: string; amount: number; stock: number | null; shippable: boolean; image: string | null }[];
}

interface GqlProduct {
  id: string;
  title: string;
  status: string;
  hasOnlyDefaultVariant: boolean;
  featuredMedia?: { preview?: { image?: { url?: string } | null } | null } | null;
  variants: {
    nodes: {
      id: string;
      price: string;
      inventoryPolicy: string;
      inventoryQuantity: number | null;
      selectedOptions: { name: string; value: string }[];
      media: { nodes: { preview?: { image?: { url?: string } | null } | null }[] };
      inventoryItem: { tracked: boolean; requiresShipping: boolean };
    }[];
  };
}

async function products(admin: Gql, ids: string[]): Promise<ShopifyCartProduct[]> {
  const wanted = [...new Set(ids)].filter((id) => /^\d{1,20}$/.test(id));
  if (!wanted.length) return [];
  const data = await admin<{ shop: { currencyCode: string }; nodes: (GqlProduct | null)[] }>(PRODUCTS, { ids: wanted.map((id) => shopifyGid("Product", id)) }).catch(() => null);
  if (!data) return [];
  const currency = data.shop.currencyCode;
  return data.nodes
    .filter((p): p is GqlProduct => Boolean(p?.id))
    .map((p) => ({
      id: shopifyId(p.id),
      name: p.title,
      active: p.status === "ACTIVE",
      hasOptions: !p.hasOnlyDefaultVariant,
      image: p.featuredMedia?.preview?.image?.url ?? null,
      variants: p.variants.nodes.map((v) => ({
        id: shopifyId(v.id),
        label: v.selectedOptions.map((o) => o.value).join(" / "),
        amount: toMinor(v.price, currency),
        // Stock only counts when Shopify tracks it and stops selling at zero.
        stock: v.inventoryItem.tracked && v.inventoryPolicy === "DENY" ? Math.max(0, v.inventoryQuantity ?? 0) : null,
        shippable: v.inventoryItem.requiresShipping,
        image: v.media.nodes[0]?.preview?.image?.url ?? null,
      })),
    }));
}

async function cartItems(admin: Gql, ids: string[]): Promise<CartItem[]> {
  const unique = [...new Set(ids)].filter((id) => /^\d{1,20}(@\d{1,20})?$/.test(id)).slice(0, 50);
  const found = new Map((await products(admin, unique.map((id) => id.split("@")[0]!))).map((p) => [p.id, p]));
  return unique.flatMap((id) => {
    const [productId, variantId] = id.split("@") as [string, string | undefined];
    const p = found.get(productId);
    if (!p?.active) return [];
    // A product without options sells its one variant; with options, the shopper picks one.
    const v = variantId ? p.variants.find((x) => x.id === variantId) : p.hasOptions ? undefined : p.variants[0];
    if (!v) return [];
    return [{ id, name: p.hasOptions ? `${p.name} (${v.label})` : p.name, image: v.image ?? p.image, variantId: v.id, unitAmount: v.amount, recurring: false, stock: v.stock, shippable: v.shippable }];
  });
}

// ---------- Checkout ----------

const CART_CREATE = `#graphql
mutation OpenSellCheckout($input: CartInput!) @inContext(language: LANG) {
  cartCreate(input: $input) {
    cart { id checkoutUrl }
    userErrors { field message }
  }
}`;

async function checkout(admin: Gql, lines: { item: CartItem; quantity: number }[], o: CheckoutOptions): Promise<CheckoutResult> {
  const input = {
    lines: lines.map(({ item, quantity }) => ({ merchandiseId: shopifyGid("ProductVariant", item.variantId), quantity })),
    attributes: [{ key: "opensell_order", value: o.number }],
  };
  type Created = { cartCreate: { cart: { id: string; checkoutUrl: string } | null; userErrors: { message: string }[] } };
  // Checkout speaks the shopper's language when the store has it in Shopify; otherwise Shopify's default.
  const create = (lang: string | undefined) => admin<Created>(lang ? CART_CREATE.replace("LANG", lang.toUpperCase()) : CART_CREATE.replace(" @inContext(language: LANG)", ""), { input }, "storefront", o.buyerIp);
  const data = await create(o.lang).catch((err) => (o.lang ? create(undefined) : Promise.reject(err)));
  const cart = data.cartCreate.cart;
  if (!cart) throw new Error(data.cartCreate.userErrors[0]?.message ?? "Shopify couldn't start checkout");
  // The cart's token ties it to the order Shopify makes from it (orders' cart_token).
  return { url: cart.checkoutUrl, pending: shopifyId(cart.id) };
}

// ---------- Orders ----------

const ORDERS = `#graphql
query OpenSellOrders($query: String!, $first: Int!) {
  orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
    nodes {
      name
      email
      createdAt
      cancelledAt
      displayFinancialStatus
      customer { firstName }
      customAttributes { key value }
      subtotalPriceSet { shopMoney { amount } }
      totalShippingPriceSet { shopMoney { amount } }
      totalTaxSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } }
      totalPriceSet { shopMoney { amount currencyCode } }
      fulfillments(first: 5) { status createdAt trackingInfo(first: 1) { url } }
      lineItems(first: 50) {
        nodes {
          title
          variantTitle
          quantity
          originalTotalSet { shopMoney { amount } }
          image { url }
        }
      }
    }
  }
}`;

export interface ShopifyOrder {
  name: string;
  email: string | null;
  createdAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  customer: { firstName: string | null } | null;
  customAttributes: { key: string; value: string | null }[];
  subtotalPriceSet: { shopMoney: { amount: string } } | null;
  totalShippingPriceSet: { shopMoney: { amount: string } } | null;
  totalTaxSet: { shopMoney: { amount: string } } | null;
  totalDiscountsSet: { shopMoney: { amount: string } } | null;
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  fulfillments: { status: string; createdAt: string; trackingInfo: { url: string | null }[] }[];
  lineItems: { nodes: { title: string; variantTitle: string | null; quantity: number; originalTotalSet: { shopMoney: { amount: string } }; image: { url: string } | null }[] };
}

const findOrders = (admin: Gql, query: string, first: number) =>
  admin<{ orders: { nodes: ShopifyOrder[] } }>(ORDERS, { query, first })
    .then((d) => d.orders.nodes)
    .catch(() => [] as ShopifyOrder[]);

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);
const paid = (o: ShopifyOrder) => !o.cancelledAt && PAID.has(o.displayFinancialStatus ?? "");

/** The numbers a shopper may know an order by: Shopify's ("#1001" → "1001") and Open Sell's. */
export function shopifyOrderNumbers(o: { name: string; customAttributes?: { key: string; value: string | null }[] }): string[] {
  const own = o.customAttributes?.find((a) => a.key === "opensell_order")?.value;
  return [o.name.replace(/^#/, "").toUpperCase(), ...(own ? [own.toUpperCase()] : [])];
}

function receipt(o: ShopifyOrder): OrderReceipt {
  const currency = o.totalPriceSet.shopMoney.currencyCode;
  const minor = (m: { shopMoney: { amount: string } } | null) => toMinor(m?.shopMoney.amount, currency);
  const shipped = o.fulfillments.find((f) => f.status === "SUCCESS");
  return {
    number: o.name.replace(/^#/, ""),
    date: o.createdAt,
    status: o.displayFinancialStatus === "REFUNDED" ? "refunded" : shipped ? "shipped" : "confirmed",
    shippedAt: shipped?.createdAt ?? null,
    trackingUrl: safeTracking(shipped?.trackingInfo[0]?.url),
    partlyRefunded: o.displayFinancialStatus === "PARTIALLY_REFUNDED",
    email: o.email,
    firstName: o.customer?.firstName ?? null,
    currency: currency.toLowerCase(),
    subscription: false,
    items: o.lineItems.nodes.map((li) => ({
      name: li.variantTitle && li.variantTitle !== "Default Title" ? `${li.title} (${li.variantTitle})` : li.title,
      quantity: li.quantity,
      amount: minor(li.originalTotalSet),
      image: li.image?.url ?? null,
    })),
    subtotal: minor(o.subtotalPriceSet),
    shipping: minor(o.totalShippingPriceSet),
    tax: minor(o.totalTaxSet),
    discount: minor(o.totalDiscountsSet),
    total: minor(o.totalPriceSet),
  };
}
