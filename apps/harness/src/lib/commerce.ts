import { normalizeShop, SHOPIFY_CAPABILITIES, ShopifyCommerce, SQUARE_CAPABILITIES, SquareCommerce, STRIPE_CAPABILITIES, StripeCommerce, type CommerceCapabilities, type CommerceProvider } from "@opensell/data";
import type { CommerceOptions } from "@opensell/site/backend";

/**
 * The store's payment provider: one per store, picked in Settings → Keys (COMMERCE_PROVIDER).
 * Products, customers, orders and checkout all live there. Stripe is the default.
 */
export type CommerceName = "stripe" | "square" | "shopify";
export const COMMERCE_PROVIDERS: { value: CommerceName; label: string }[] = [
  { value: "stripe", label: "Stripe" },
  { value: "square", label: "Square" },
  { value: "shopify", label: "Shopify" },
];

export function commerceName(env: Record<string, string | undefined>): CommerceName {
  return env.COMMERCE_PROVIDER === "square" || env.COMMERCE_PROVIDER === "shopify" ? env.COMMERCE_PROVIDER : "stripe";
}

/** Whether the chosen provider has its key (no network calls). */
export function commerceReady(env: Record<string, string | undefined>): boolean {
  const name = commerceName(env);
  if (name === "square") return Boolean(env.SQUARE_ACCESS_TOKEN);
  if (name === "shopify") return Boolean(env.SHOPIFY_STORE && (env.SHOPIFY_ACCESS_TOKEN || (env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET)));
  return Boolean(env.STRIPE_SECRET_KEY);
}

/** The access scopes Open Sell's Shopify app needs (docs/setup.md lists them for the merchant). */
export const SHOPIFY_SCOPES = [
  "read_products", "write_products", "read_inventory", "write_inventory", "read_locations",
  "read_orders", "write_orders", "read_merchant_managed_fulfillment_orders", "write_merchant_managed_fulfillment_orders",
  "read_customers", "write_customers", "read_discounts", "write_discounts", "read_publications", "write_publications",
  "unauthenticated_read_product_listings", "unauthenticated_write_checkouts", "unauthenticated_read_checkouts",
];

export const squareSandbox = (env: Record<string, string | undefined>) => env.SQUARE_ENVIRONMENT !== "production";

/** Open Sell's side of the provider; null until it has a key. */
export function createCommerce(env: Record<string, string | undefined>): CommerceProvider | null {
  if (commerceName(env) === "square") {
    return env.SQUARE_ACCESS_TOKEN ? new SquareCommerce({ accessToken: env.SQUARE_ACCESS_TOKEN, locationId: env.SQUARE_LOCATION_ID, sandbox: squareSandbox(env) }) : null;
  }
  if (commerceName(env) === "shopify") {
    return commerceReady(env) ? new ShopifyCommerce({ shop: env.SHOPIFY_STORE!, clientId: env.SHOPIFY_CLIENT_ID, clientSecret: env.SHOPIFY_CLIENT_SECRET, accessToken: env.SHOPIFY_ACCESS_TOKEN }) : null;
  }
  return env.STRIPE_SECRET_KEY ? new StripeCommerce({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET }) : null;
}

/** The provider's key(s) the website's backend gets as secrets. */
export function commerceSecrets(env: Record<string, string | undefined>): Record<string, string> {
  const name = commerceName(env);
  if (name === "square") return { SQUARE_ACCESS_TOKEN: env.SQUARE_ACCESS_TOKEN ?? "" };
  if (name === "shopify") return env.SHOPIFY_ACCESS_TOKEN ? { SHOPIFY_ACCESS_TOKEN: env.SHOPIFY_ACCESS_TOKEN, SHOPIFY_CLIENT_SECRET: "" } : { SHOPIFY_CLIENT_SECRET: env.SHOPIFY_CLIENT_SECRET ?? "", SHOPIFY_ACCESS_TOKEN: "" };
  return { STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY ?? "" };
}

/** What the website's backend needs to know about the provider (its key goes separately, as a secret). */
export async function siteCommerceOptions(env: Record<string, string | undefined>, commerce: CommerceProvider | null): Promise<CommerceOptions> {
  if (commerceName(env) === "square" && commerce instanceof SquareCommerce) {
    const { id } = await commerce.location();
    return { provider: "square", locationId: id, sandbox: squareSandbox(env) };
  }
  if (commerceName(env) === "shopify" && env.SHOPIFY_STORE) {
    // A pasted access token wins over the app's credentials (the backend gets whichever is set).
    return { provider: "shopify", shop: normalizeShop(env.SHOPIFY_STORE), ...(env.SHOPIFY_ACCESS_TOKEN ? {} : { clientId: env.SHOPIFY_CLIENT_ID }) };
  }
  return { provider: "stripe" };
}

/** What the admin screens need to know: the provider's name and what it can do, set up or not. */
export interface CommerceInfo {
  name: CommerceName;
  label: string;
  ready: boolean;
  capabilities: CommerceCapabilities;
}

export function commerceInfo(env: Record<string, string | undefined>): CommerceInfo {
  const name = commerceName(env);
  if (name === "square") return { name, label: "Square", ready: commerceReady(env), capabilities: SQUARE_CAPABILITIES };
  if (name === "shopify") return { name, label: "Shopify", ready: commerceReady(env), capabilities: SHOPIFY_CAPABILITIES };
  return { name, label: "Stripe", ready: commerceReady(env), capabilities: STRIPE_CAPABILITIES };
}
