// Added by StoreRig: server-side Stripe calls for the cart. Never import this from client code.

export interface CartProduct {
  id: string;
  name: string;
  image: string | null;
  priceId: string;
  unitAmount: number;
  currency: string;
  recurring: boolean;
  interval: string | null; // "month", "year"… for subscriptions
  intervalCount: number; // e.g. 3 for "every 3 months"
}

export interface CartLine {
  product: string;
  quantity: number;
}

async function stripe<T>(method: "GET" | "POST", path: string, params?: URLSearchParams): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Checkout isn't set up yet (STRIPE_SECRET_KEY is missing)");
  const url = `https://api.stripe.com/v1${path}${method === "GET" && params ? `?${params}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: method === "POST" ? params : undefined,
  });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe request failed (${res.status})`);
  return body;
}

interface StripePrice {
  id: string;
  unit_amount: number | null;
  currency: string;
  active: boolean;
  recurring: unknown;
}

/** Loads sellable products: active, with a default price or, failing that, any active price. */
export async function getProducts(ids: string[]): Promise<CartProduct[]> {
  const unique = [...new Set(ids)].filter((id) => /^prod_[A-Za-z0-9]+$/.test(id)).slice(0, 50);
  const products = await Promise.all(
    unique.map(async (id) => {
      try {
        const p = await stripe<{ id: string; name: string; images: string[]; active: boolean; default_price: StripePrice | null }>(
          "GET",
          `/products/${id}`,
          new URLSearchParams({ "expand[]": "default_price" }),
        );
        if (!p.active) return null;
        let price = p.default_price?.active ? p.default_price : null;
        price ??= (await stripe<{ data: StripePrice[] }>("GET", "/prices", new URLSearchParams({ product: id, active: "true", limit: "1" }))).data[0] ?? null;
        if (!price || price.unit_amount == null) return null;
        return {
          id: p.id,
          name: p.name,
          image: p.images[0] ?? null,
          priceId: price.id,
          unitAmount: price.unit_amount,
          currency: price.currency,
          recurring: Boolean(price.recurring),
          interval: (price.recurring as { interval?: string } | null)?.interval ?? null,
          intervalCount: (price.recurring as { interval_count?: number } | null)?.interval_count ?? 1,
        } satisfies CartProduct;
      } catch {
        return null; // unknown or deleted product: drop it from the cart
      }
    }),
  );
  return products.filter((p) => p !== null);
}

export interface CatalogProduct {
  id: string;
  name: string;
  description: string | null;
  images: string[];
  unitAmount: number;
  currency: string;
  interval: string | null; // subscriptions
}

let catalogCache: { at: number; products: CatalogProduct[] } | null = null;

/**
 * Every active product that can be bought (has a price), newest first. Cached for 30s so
 * busy pages don't hammer Stripe; the shop updates within half a minute of a change.
 */
export async function listCatalog(): Promise<CatalogProduct[]> {
  if (catalogCache && Date.now() - catalogCache.at < 30_000) return catalogCache.products;
  type P = { id: string; name: string; description: string | null; images: string[]; default_price: StripePrice | null };
  const products: P[] = [];
  const prices = new Map<string, StripePrice>();
  for (let after: string | undefined, page = 0; page < 10; page++) {
    const params = new URLSearchParams({ active: "true", limit: "100", "expand[]": "data.default_price" });
    if (after) params.set("starting_after", after);
    const res = await stripe<{ data: P[]; has_more: boolean }>("GET", "/products", params);
    products.push(...res.data);
    if (!res.has_more) break;
    after = res.data[res.data.length - 1]?.id;
  }
  // Products without a default price can still sell through another active price.
  if (products.some((p) => !p.default_price?.active)) {
    const res = await stripe<{ data: (StripePrice & { product: string })[] }>("GET", "/prices", new URLSearchParams({ active: "true", limit: "100" }));
    for (const price of res.data) if (!prices.has(price.product)) prices.set(price.product, price);
  }
  const catalog = products.flatMap((p) => {
    const price = (p.default_price?.active ? p.default_price : null) ?? prices.get(p.id);
    if (!price || price.unit_amount == null) return [];
    const recurring = price.recurring as { interval?: string } | null;
    return [{ id: p.id, name: p.name, description: p.description, images: p.images, unitAmount: price.unit_amount, currency: price.currency, interval: recurring?.interval ?? null }];
  });
  catalogCache = { at: Date.now(), products: catalog };
  return catalog;
}

export async function getCatalogProduct(id: string): Promise<CatalogProduct | null> {
  return (await listCatalog()).find((p) => p.id === id) ?? null;
}

export function formatPrice(p: Pick<CatalogProduct, "unitAmount" | "currency" | "interval">): string {
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency.toUpperCase() }).format(p.unitAmount / 100);
  return p.interval ? `${amount} / ${p.interval}` : amount;
}

/** Creates a hosted Stripe Checkout Session for the cart and returns its URL. */
export async function createCheckout(lines: CartLine[], origin: string, cancelUrl: string): Promise<string> {
  const products = new Map((await getProducts(lines.map((l) => l.product))).map((p) => [p.id, p]));
  const items = lines
    .map((l) => ({ product: products.get(l.product), quantity: Math.min(99, Math.max(1, Math.floor(l.quantity))) }))
    .filter((l): l is { product: CartProduct; quantity: number } => l.product !== undefined);
  if (items.length === 0) throw new Error("Your cart is empty");

  // Any subscription makes it a subscription checkout; one-off items in the same cart are
  // charged once, on the first invoice (Stripe supports mixing them).
  const recurring = items.some((i) => i.product.recurring);
  const params = new URLSearchParams({
    mode: recurring ? "subscription" : "payment",
    success_url: `${origin}/?order=success`,
    cancel_url: cancelUrl,
  });
  items.forEach((item, i) => {
    params.set(`line_items[${i}][price]`, item.product.priceId);
    params.set(`line_items[${i}][quantity]`, String(item.quantity));
  });
  const session = await stripe<{ url: string }>("POST", "/checkout/sessions", params);
  return session.url;
}
