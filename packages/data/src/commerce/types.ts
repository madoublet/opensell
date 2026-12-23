/**
 * Commerce provider contract. Stripe is the system of record for products,
 * prices and orders; StoreRig reads and writes through this interface and
 * never owns that data itself.
 */
export interface Product {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  priceId: string | null;
  unitAmount: number | null; // minor units (cents)
  currency: string | null;
  interval: string | null; // billing interval for subscriptions, e.g. "month"
  images: string[];
  checkoutUrl: string | null;
  dashboardUrl: string; // where to manage it in the provider's own dashboard
}

export type BillingInterval = "day" | "week" | "month" | "year";

export interface NewProduct {
  name: string;
  description?: string;
  unitAmount: number; // minor units (cents)
  currency: string; // ISO 4217, lowercase
  /** Set for a subscription (charged every interval); omit for a one-time price. */
  interval?: BillingInterval;
}

export interface ProductUpdate {
  name?: string;
  description?: string;
  /** New price in minor units. Becomes the default price; existing prices and links keep working. */
  unitAmount?: number;
  currency?: string;
  /** Billing for the new price: an interval makes it a subscription, null one-time. Omit to keep the current billing. */
  interval?: BillingInterval | null;
  /** false archives the product (hidden from the store, history kept). */
  active?: boolean;
  /** Replaces the product's images (publicly reachable URLs; the first is the main image). */
  images?: string[];
}

export interface Order {
  id: string;
  createdAt: Date;
  amountTotal: number; // minor units
  currency: string;
  customerEmail: string | null;
  customerName: string | null;
  lineItems: { description: string; quantity: number; amountTotal: number }[];
  paymentStatus: string; // "paid", "unpaid", "no_payment_required"
  mode: string; // "payment" (one-off) or "subscription"
  dashboardUrl: string; // the payment (or session) in the provider's dashboard
}

export interface CommerceProvider {
  readonly name: string;
  listProducts(): Promise<Product[]>;
  createProduct(input: NewProduct): Promise<Product>;
  updateProduct(id: string, input: ProductUpdate): Promise<Product>;
  /** Returns a hosted checkout URL that can be shared or embedded on the site. */
  createCheckoutLink(productId: string): Promise<string>;
  /** Newest first. Pass the last order's id as `startingAfter` for the next page. */
  listOrders(opts?: { since?: Date; limit?: number; startingAfter?: string }): Promise<Order[]>;
  /** Verifies and parses a webhook payload. Returns null for events that are not new orders. */
  parseOrderWebhook(rawBody: string, signature: string): Promise<Order | null>;
}
