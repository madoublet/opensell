// Added by Open Sell: server-side Stripe calls for the cart. Never import this from client code.

export interface CartProduct {
  id: string; // a cart item id: the product (prod_…) or one of its variants (prod_…@price_…)
  name: string; // includes the variant, e.g. "Everyday Runner (Size 10 / White)"
  image: string | null;
  priceId: string;
  unitAmount: number;
  currency: string;
  recurring: boolean;
  interval: string | null; // "month", "year"… for subscriptions
  intervalCount: number; // e.g. 3 for "every 3 months"
  stock: number | null; // units left when the product tracks inventory
}

export interface CartLine {
  product: string; // cart item id, see CartProduct.id
  quantity: number;
}

/**
 * Variants follow Open Sell's convention on top of plain Stripe: the product's metadata
 * `opensell_options` lists the options (JSON [{ name, values }]); each variant is an active
 * price on the product whose metadata `opensell_options` holds its choice (JSON { Size: "10" })
 * and, optionally, `image` (a photo for that variant).
 */
export interface ProductOption {
  name: string;
  values: string[];
}

export interface CatalogVariant {
  id: string; // cart item id (prod_…@price_…)
  priceId: string;
  options: Record<string, string>;
  label: string; // "Size 10 / White"
  unitAmount: number;
  currency: string;
  interval: string | null;
  image: string | null;
  stock: number | null; // units left when the product tracks inventory
}

/** Units on hand from price metadata (null: not tracked). */
export function stockOf(price: { metadata?: Record<string, string> } | null | undefined, tracked: boolean): number | null {
  const raw = price?.metadata?.opensell_stock;
  if (!tracked || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

const parseJson = <T>(raw: string | undefined, fallback: T): T => {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

export const variantLabel = (options: Record<string, string>) => Object.values(options).join(" / ");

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
  product?: string;
  unit_amount: number | null;
  currency: string;
  active: boolean;
  recurring: unknown;
  metadata?: Record<string, string>;
}

/** Loads cart items (products or variants, see CartProduct.id) that can still be bought. */
export async function getProducts(ids: string[]): Promise<CartProduct[]> {
  const unique = [...new Set(ids)].filter((id) => /^prod_[A-Za-z0-9]+(@price_[A-Za-z0-9]+)?$/.test(id)).slice(0, 50);
  const products = await Promise.all(
    unique.map(async (id) => {
      const [productId, variantPrice] = id.split("@") as [string, string | undefined];
      try {
        const p = await stripe<{ id: string; name: string; images: string[]; active: boolean; default_price: StripePrice | null; metadata?: Record<string, string> }>(
          "GET",
          `/products/${productId}`,
          new URLSearchParams({ "expand[]": "default_price" }),
        );
        if (!p.active) return null;
        let price: StripePrice | null;
        let name = p.name;
        let image = p.images[0] ?? null;
        if (variantPrice) {
          price = await stripe<StripePrice>("GET", `/prices/${variantPrice}`);
          if (price.product !== p.id || !price.active) return null; // a variant that was removed, or doesn't belong here
          const options = parseJson<Record<string, string>>(price.metadata?.opensell_options, {});
          if (Object.keys(options).length) name = `${p.name} (${variantLabel(options)})`;
          image = price.metadata?.image || image;
        } else {
          price = p.default_price?.active ? p.default_price : null;
          price ??= (await stripe<{ data: StripePrice[] }>("GET", "/prices", new URLSearchParams({ product: p.id, active: "true", limit: "1" }))).data[0] ?? null;
        }
        if (!price || price.unit_amount == null) return null;
        return {
          id,
          name,
          image,
          priceId: price.id,
          unitAmount: price.unit_amount,
          currency: price.currency,
          recurring: Boolean(price.recurring),
          interval: (price.recurring as { interval?: string } | null)?.interval ?? null,
          intervalCount: (price.recurring as { interval_count?: number } | null)?.interval_count ?? 1,
          stock: stockOf(price, p.metadata?.opensell_track_inventory === "yes"),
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
  features: string[]; // short selling points (Stripe's marketing features)
  unitAmount: number; // the lowest price when variants differ
  currency: string;
  interval: string | null; // subscriptions
  options: ProductOption[]; // empty for products without variants
  variants: CatalogVariant[];
  priceVaries: boolean; // variants don't all cost the same ("From $X")
  stock: number | null; // units left (all variants together) when tracking inventory
  soldOut: boolean;
}

let catalogCache: { at: number; products: CatalogProduct[] } | null = null;

/**
 * Every active product that can be bought (has a price), newest first. Cached for 30s so
 * busy pages don't hammer Stripe; the shop updates within half a minute of a change.
 */
export async function listCatalog(): Promise<CatalogProduct[]> {
  if (catalogCache && Date.now() - catalogCache.at < 30_000) return catalogCache.products;
  type P = {
    id: string;
    name: string;
    description: string | null;
    images: string[];
    default_price: StripePrice | null;
    metadata: Record<string, string>;
    marketing_features?: { name?: string }[];
  };
  const products: P[] = [];
  for (let after: string | undefined, page = 0; page < 10; page++) {
    const params = new URLSearchParams({ active: "true", limit: "100", "expand[]": "data.default_price" });
    if (after) params.set("starting_after", after);
    const res = await stripe<{ data: P[]; has_more: boolean }>("GET", "/products", params);
    products.push(...res.data);
    if (!res.has_more) break;
    after = res.data[res.data.length - 1]?.id;
  }
  // Every active price, grouped by product: variants, and a fallback when there's no default price.
  const pricesByProduct = new Map<string, StripePrice[]>();
  for (let after: string | undefined, page = 0; page < 10; page++) {
    const params = new URLSearchParams({ active: "true", limit: "100" });
    if (after) params.set("starting_after", after);
    const res = await stripe<{ data: StripePrice[]; has_more: boolean }>("GET", "/prices", params);
    for (const price of res.data) if (price.product) pricesByProduct.set(price.product, [...(pricesByProduct.get(price.product) ?? []), price]);
    if (!res.has_more) break;
    after = res.data[res.data.length - 1]?.id;
  }
  const catalog = products.flatMap((p): CatalogProduct[] => {
    const prices = (pricesByProduct.get(p.id) ?? []).filter((x) => x.unit_amount != null);
    const options = parseJson<ProductOption[]>(p.metadata?.opensell_options, []).filter((o) => o.name && o.values?.length);
    const features = (p.marketing_features ?? []).map((f) => f.name ?? "").filter(Boolean);
    const tracked = p.metadata?.opensell_track_inventory === "yes";
    const base = { id: p.id, name: p.name, description: p.description, images: p.images, features };
    if (options.length) {
      const variants = prices
        .map((price) => ({ price, choice: parseJson<Record<string, string>>(price.metadata?.opensell_options, {}) }))
        .filter(({ choice }) => options.every((o) => o.values.includes(choice[o.name] ?? "")))
        .map(({ price, choice }): CatalogVariant => {
          const ordered = Object.fromEntries(options.map((o) => [o.name, choice[o.name]!]));
          return {
            id: `${p.id}@${price.id}`,
            priceId: price.id,
            options: ordered,
            label: variantLabel(ordered),
            unitAmount: price.unit_amount!,
            currency: price.currency,
            interval: (price.recurring as { interval?: string } | null)?.interval ?? null,
            image: price.metadata?.image || null,
            stock: stockOf(price, tracked),
          };
        });
      if (variants.length === 0) return [];
      // List variants the way the options list values (S, M, L), not by when prices were made.
      const rank = (v: CatalogVariant) => options.map((o) => o.values.indexOf(v.options[o.name] ?? ""));
      variants.sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! - rb[i]!;
        return 0;
      });
      const cheapest = variants.reduce((a, b) => (b.unitAmount < a.unitAmount ? b : a));
      const counted = variants.map((v) => v.stock).filter((n): n is number => n !== null);
      const stock = tracked && counted.length ? counted.reduce((a, b) => a + b, 0) : null;
      return [
        {
          ...base,
          unitAmount: cheapest.unitAmount,
          currency: cheapest.currency,
          interval: cheapest.interval,
          options,
          variants,
          priceVaries: variants.some((v) => v.unitAmount !== cheapest.unitAmount),
          stock,
          soldOut: tracked && variants.every((v) => v.stock === 0),
        },
      ];
    }
    const price = (p.default_price?.active ? p.default_price : null) ?? prices[0];
    if (!price || price.unit_amount == null) return [];
    const recurring = price.recurring as { interval?: string } | null;
    const stock = stockOf(price, tracked);
    return [{ ...base, unitAmount: price.unit_amount, currency: price.currency, interval: recurring?.interval ?? null, options: [], variants: [], priceVaries: false, stock, soldOut: stock === 0 }];
  });
  catalogCache = { at: Date.now(), products: catalog };
  return catalog;
}

export async function getCatalogProduct(id: string): Promise<CatalogProduct | null> {
  return (await listCatalog()).find((p) => p.id === id) ?? null;
}

export function formatPrice(p: Pick<CatalogProduct, "unitAmount" | "currency" | "interval"> & { priceVaries?: boolean }): string {
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency.toUpperCase() }).format(p.unitAmount / 100);
  const each = p.interval ? `${amount} / ${p.interval}` : amount;
  return p.priceVaries ? `From ${each}` : each;
}

/** Creates a hosted Stripe Checkout Session for the cart and returns its URL. */
export async function createCheckout(lines: CartLine[], origin: string, cancelUrl: string): Promise<string> {
  const products = new Map((await getProducts(lines.map((l) => l.product))).map((p) => [p.id, p]));
  const items = lines
    .map((l) => ({ product: products.get(l.product), quantity: Math.min(99, Math.max(1, Math.floor(l.quantity))) }))
    .filter((l): l is { product: CartProduct; quantity: number } => l.product !== undefined);
  if (items.length === 0) throw new Error("Your cart is empty");
  for (const { product, quantity } of items) {
    if (product.stock === 0) throw new Error(`${product.name} just sold out. Remove it to check out.`);
    if (product.stock !== null && quantity > product.stock) throw new Error(`Only ${product.stock} left of ${product.name}. Lower the quantity to check out.`);
  }

  // Any subscription makes it a subscription checkout; one-off items in the same cart are
  // charged once, on the first invoice (Stripe supports mixing them).
  const recurring = items.some((i) => i.product.recurring);
  const params = new URLSearchParams({
    mode: recurring ? "subscription" : "payment",
    success_url: `${origin}/?order=success`,
    cancel_url: cancelUrl,
  });
  // Make every buyer a Stripe customer (one-off purchases would otherwise be "guests" that
  // don't show up in Open Sell's Customers). Subscriptions always create one.
  if (!recurring) params.set("customer_creation", "always");
  items.forEach((item, i) => {
    params.set(`line_items[${i}][price]`, item.product.priceId);
    params.set(`line_items[${i}][quantity]`, String(item.quantity));
  });
  const session = await stripe<{ url: string }>("POST", "/checkout/sessions", params);
  return session.url;
}

/**
 * Reduces stock for a completed checkout's items, once: the session is marked with
 * `opensell_stock_applied`, which Open Sell's own order check respects too.
 */
export async function applyOrderToStock(sessionId: string): Promise<boolean> {
  const session = await stripe<{ status: string; metadata?: Record<string, string>; line_items?: { data: { quantity: number | null; price: StripePrice | null }[] } }>(
    "GET",
    `/checkout/sessions/${sessionId}`,
    new URLSearchParams({ "expand[]": "line_items.data.price" }),
  );
  if (session.status !== "complete" || session.metadata?.opensell_stock_applied) return false;
  await stripe("POST", `/checkout/sessions/${sessionId}`, new URLSearchParams({ "metadata[opensell_stock_applied]": new Date().toISOString() }));
  for (const item of session.line_items?.data ?? []) {
    const current = stockOf(item.price, true);
    if (!item.price || current === null) continue; // not tracked
    const next = Math.max(0, current - (item.quantity ?? 1));
    await stripe("POST", `/prices/${item.price.id}`, new URLSearchParams({ "metadata[opensell_stock]": String(next) }));
  }
  catalogCache = null; // show the new stock straight away
  return true;
}
