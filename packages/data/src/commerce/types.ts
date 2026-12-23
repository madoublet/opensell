/**
 * Commerce provider contract. Stripe is the system of record for products,
 * prices and orders; Open Sell reads and writes through this interface and
 * never owns that data itself.
 */
/**
 * Variants (sizes, colours…) on top of plain Stripe: each variant is its own price on the
 * product. The product's metadata `opensell_options` lists the options (JSON [{ name, values }]);
 * each variant price's metadata `opensell_options` holds its choice (JSON { Size: "10" }) and,
 * optionally, `image`. Stripe allows up to 8 images and 15 marketing features per product.
 *
 * Inventory also lives in Stripe: with the product's metadata `opensell_track_inventory: "yes"`,
 * each sellable price carries `opensell_stock` (units on hand). Completed checkouts reduce it
 * (see applyOrderToStock), and the storefront won't sell more than that.
 */
export interface ProductOption {
  name: string; // e.g. "Size"
  values: string[]; // e.g. ["9", "10", "11"]
}

export interface ProductVariant {
  priceId: string;
  options: Record<string, string>; // e.g. { Size: "10", Color: "White" }
  label: string; // "10 / White"
  unitAmount: number;
  currency: string;
  interval: string | null;
  image: string | null;
  stock: number | null; // units on hand when the product tracks inventory
}

/** A variant as the merchant wants it: its choice, price, optional photo and stock. */
export interface VariantInput {
  options: Record<string, string>;
  unitAmount: number;
  image?: string | null;
  stock?: number | null;
}

export const MAX_PRODUCT_IMAGES = 8;
export const MAX_PRODUCT_FEATURES = 15;

export interface Product {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  features: string[]; // short selling points shown on the product page
  shippable: boolean | null;
  trackInventory: boolean;
  stock: number | null; // units on hand for a product without variants (variants carry their own)
  options: ProductOption[]; // empty when the product has no variants
  variants: ProductVariant[];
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
  images?: string[];
  features?: string[];
  shippable?: boolean;
  trackInventory?: boolean;
  /** Units on hand, for a product without variants that tracks inventory. */
  stock?: number | null;
  /** With variants, `unitAmount` is the default for variants that don't set their own. */
  options?: ProductOption[];
  variants?: VariantInput[];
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
  features?: string[];
  shippable?: boolean;
  trackInventory?: boolean;
  /** Units on hand, for a product without variants. Use VariantInput.stock for variants. */
  stock?: number | null;
  /**
   * Replaces the product's options and variants: `options` lists them, `variants` every
   * combination to sell. Unchanged variants keep their prices; changed prices get a new Stripe
   * price; variants left out stop being sold. `options: []` turns variants off.
   */
  options?: ProductOption[];
  variants?: VariantInput[];
}

export interface Order {
  id: string;
  createdAt: Date;
  amountTotal: number; // minor units
  currency: string;
  customerId: string | null; // the provider's customer, when the order has one
  customerEmail: string | null;
  customerName: string | null;
  lineItems: { description: string; quantity: number; amountTotal: number }[];
  paymentStatus: string; // "paid", "unpaid", "no_payment_required"
  mode: string; // "payment" (one-off) or "subscription"
  dashboardUrl: string; // the payment (or session) in the provider's dashboard
}

/**
 * A customer, kept by the provider (Stripe). Open Sell adds a little context in metadata:
 * where they came from, whether they agreed to marketing email, and details from the app
 * record that added them (e.g. shoe size).
 */
export interface Customer {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  createdAt: Date;
  source: string | null; // e.g. "Registrations" or "Checkout"
  marketingOptIn: boolean;
  marketingOptInAt: string | null; // ISO time they agreed
  details: Record<string, string>; // other metadata, e.g. { shoe_size: "10" }
  dashboardUrl: string;
}

export interface CustomerInput {
  email: string;
  name?: string | null;
  phone?: string | null;
  /** Where they came from; only set on new customers. */
  source?: string;
  /** true records consent (with the time). false or omitted never removes an earlier consent. */
  marketingOptIn?: boolean;
  /** Merged into the customer's details. */
  details?: Record<string, string>;
}

export interface Subscription {
  id: string;
  status: string; // active, past_due, canceled, …
  description: string;
  amount: number | null; // minor units per interval
  currency: string | null;
  interval: string | null;
  currentPeriodEnd: Date | null;
  dashboardUrl: string;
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
  /** Newest first. `query` matches name or email. Pass the last customer's id as `startingAfter` for the next page. */
  listCustomers(opts?: { query?: string; limit?: number; startingAfter?: string }): Promise<{ customers: Customer[]; hasMore: boolean }>;
  getCustomer(id: string): Promise<Customer | null>;
  findCustomerByEmail(email: string): Promise<Customer | null>;
  /**
   * Every customer record with this email (case-insensitive). Stripe doesn't treat email as
   * unique: checkout makes a new customer per purchase, so one person can have many.
   */
  listCustomersByEmail(email: string): Promise<Customer[]>;
  /** Finds the customer with this email (case-insensitive) and updates them, or creates one. */
  upsertCustomer(input: CustomerInput): Promise<{ customer: Customer; created: boolean }>;
  listCustomerOrders(customerId: string): Promise<Order[]>;
  /** Completed orders placed with this email, whichever customer record they belong to. Newest first. */
  listOrdersByEmail(email: string): Promise<Order[]>;
  listCustomerSubscriptions(customerId: string): Promise<Subscription[]>;
  /** Sets units on hand for one sellable price (a variant, or a product's price). */
  setStock(priceId: string, stock: number | null): Promise<void>;
  /**
   * Reduces stock for a completed order's items, once: the order is marked as applied, so
   * calling it again (webhook and polling both) does nothing. Returns whether it applied.
   */
  applyOrderToStock(orderId: string): Promise<boolean>;
}
