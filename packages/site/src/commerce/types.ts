/**
 * The storefront's side of the payment provider: what the site's own backend needs from Stripe,
 * Square or another provider to sell (cart items, live stock, a hosted checkout, receipts). Each
 * provider implements it with Web APIs only (fetch, crypto.subtle), so it runs on every host.
 * Open Sell's admin talks to the same provider through @opensell/data's CommerceProvider.
 */
export interface SiteCommerce {
  readonly provider: string;
  /** Cart items that can still be bought (unknown or retired ones are left out). Ids are `product` or `product@variant`. */
  cartItems(ids: string[]): Promise<CartItem[]>;
  /** Live stock for a product page (pages are static): the product's, and each variant's by variant id. Null: not tracked. */
  stock(productId: string): Promise<{ stock: number | null; variants: Record<string, number | null> }>;
  /** Starts a hosted checkout for these lines and returns its URL. Stock has already been checked. */
  checkout(lines: { item: CartItem; quantity: number }[], opts: CheckoutOptions): Promise<CheckoutResult>;
  /**
   * The thank-you page's receipt, from the token the provider put in the return address (or the
   * checkout's `pending` token). Only recent, paid orders.
   */
  receipt(token: string): Promise<OrderReceipt | null>;
  /** "Find your order": the shopper's email and order number must both match a paid order. */
  lookup(email: string, number: string): Promise<OrderReceipt | null>;
  /** The provider's webhook (POST /api/<provider>-webhook), when it needs one. */
  webhook?(request: Request): Promise<Response>;
}

export interface CartItem {
  id: string; // product, or product@variant
  name: string;
  image: string | null;
  /** The provider's sellable thing: a Stripe price, a Square item variation. */
  variantId: string;
  unitAmount: number;
  recurring: boolean;
  stock: number | null;
  /** False only when the product is marked as not shipped (a service, a download). */
  shippable: boolean;
}

export interface CheckoutResult {
  url: string;
  /**
   * For checkouts that don't come back to the thank-you page (Shopify's): a token the shopper's
   * browser keeps and checks with GET /api/order/<token>, emptying the cart once the order exists.
   */
  pending?: string;
}

export interface CheckoutOptions {
  /** Where shoppers come back to, including the language prefix (e.g. "https://shop.example/fr"). */
  returnTo: string;
  /** The shopper's language (a Stripe Checkout locale). */
  lang?: string;
  /** The short order number for this checkout (newOrderNumber()). */
  number: string;
  /** Countries to ask for a shipping address in, when anything in the cart ships. */
  shipTo?: string[];
  /** Shoppers can type a discount code. */
  promoCodes?: boolean;
  /** Shoppers pay in their own currency (Stripe Adaptive Pricing). */
  localCurrency?: boolean;
  /** The shopper's IP address, for providers that rate limit and screen bots by it (Shopify). */
  buyerIp?: string;
}

/**
 * What a shopper may see of their order: items, totals, email, first name, and where it's at
 * (paid, shipped with a tracking link, refunded). Never the address or payment details.
 */
export interface OrderReceipt {
  number: string;
  date: string;
  status: "confirmed" | "shipped" | "refunded";
  shippedAt: string | null;
  trackingUrl: string | null;
  partlyRefunded: boolean;
  email: string | null;
  firstName: string | null;
  currency: string;
  subscription: boolean;
  items: { name: string; quantity: number; amount: number; image: string | null }[];
  subtotal: number;
  shipping: number;
  tax: number;
  discount: number;
  total: number;
}

/** Product and variant ids as the storefront passes them around (cart lines, links, events): no slashes or spaces. */
export const PRODUCT_ID = /^[A-Za-z0-9_-]{4,64}$/;
export const CART_ID = /^[A-Za-z0-9_-]{4,64}(@[A-Za-z0-9_-]{4,64})?$/;

/** Order numbers: 8 characters without look-alikes (0/O, 1/I/L). */
const ORDER_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newOrderNumber(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => ORDER_ALPHABET[b % ORDER_ALPHABET.length]).join("");
}
/** An order's number: Open Sell's (in metadata), or the provider id's last 8 for older orders. */
export const orderNumber = (s: { id: string; metadata?: Record<string, string> | null }) => s.metadata?.opensell_order || s.id.slice(-8).toUpperCase();

/** Cleans up what a shopper typed into "find your order"; null when it can't be a real email and number. */
export function lookupInput(email: string, number: string): { email: string; number: string } | null {
  const e = email.trim();
  const n = number.trim().replace(/^#/, "").toUpperCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(e) || !/^[A-Z0-9]{4,12}$/.test(n)) return null; // Shopify's numbers can be 4 digits
  return { email: e, number: n };
}

/** A tracking link a shopper may follow (https only). */
export const safeTracking = (url: string | null | undefined) => (url && /^https:\/\//.test(url) ? url : null);
