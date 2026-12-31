import { lookupInput, orderNumber, safeTracking, type CartItem, type CheckoutOptions, type CheckoutResult, type OrderReceipt, type SiteCommerce } from "./types.ts";

/**
 * Stripe for the storefront: Checkout Sessions, with variants as prices (metadata
 * `opensell_options`) and stock in price metadata (`opensell_stock`), as @opensell/data's
 * StripeCommerce writes them. Completed checkouts lower stock through the webhook.
 */
export function stripeSiteCommerce(opts: { secretKey: string; webhookSecret?: string }): SiteCommerce {
  const call = <T>(method: "GET" | "POST", path: string, params?: URLSearchParams) => stripe<T>(opts.secretKey, method, path, params);
  return {
    provider: "stripe",
    cartItems: (ids) => getProducts(call, ids),
    stock: (productId) => productStock(call, productId),
    checkout: (lines, o) => createCheckout(call, lines, o),
    async receipt(token) {
      if (!/^cs_(test|live)_[A-Za-z0-9]{10,100}$/.test(token)) return null;
      const s = await getSession(call, token);
      if (!s || s.status !== "complete" || Date.now() / 1000 - s.created > 86_400) return null;
      return receipt(s);
    },
    lookup: (email, number) => lookupOrder(call, email, number),
    async webhook(request) {
      if (!opts.webhookSecret) return new Response("Webhook secret not configured", { status: 503 });
      const body = await request.text();
      if (!(await verifyStripeSignature(body, request.headers.get("stripe-signature"), opts.webhookSecret))) return new Response("Bad signature", { status: 400 });
      const event = JSON.parse(body) as { type: string; data: { object: { id: string } } };
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        try {
          await applyOrderToStock(call, event.data.object.id);
        } catch (err) {
          return new Response(err instanceof Error ? err.message : String(err), { status: 500 }); // Stripe retries; Open Sell's check is the backstop
        }
      }
      return Response.json({ received: true });
    },
  };
}

type Call = <T>(method: "GET" | "POST", path: string, params?: URLSearchParams) => Promise<T>;

interface StripePrice {
  id: string;
  product?: string;
  unit_amount: number | null;
  currency: string;
  active: boolean;
  recurring: { interval?: string; interval_count?: number } | null;
  metadata?: Record<string, string>;
}

async function stripe<T>(key: string, method: "GET" | "POST", path: string, params?: URLSearchParams): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1${path}${method === "GET" && params ? `?${params}` : ""}`, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: method === "POST" ? params : undefined,
  });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe request failed (${res.status})`);
  return body;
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

async function getProducts(call: Call, ids: string[]): Promise<CartItem[]> {
  const unique = [...new Set(ids)].filter((id) => /^prod_[A-Za-z0-9]+(@price_[A-Za-z0-9]+)?$/.test(id)).slice(0, 50);
  const items = await Promise.all(
    unique.map(async (id) => {
      const [productId, variantPrice] = id.split("@") as [string, string | undefined];
      try {
        const p = await call<{ id: string; name: string; images: string[]; active: boolean; shippable?: boolean | null; default_price: StripePrice | null; metadata?: Record<string, string> }>(
          "GET",
          `/products/${productId}`,
          new URLSearchParams({ "expand[]": "default_price" }),
        );
        if (!p.active) return null;
        let price: StripePrice | null;
        let name = p.name;
        let image = p.images[0] ?? null;
        if (variantPrice) {
          price = await call<StripePrice>("GET", `/prices/${variantPrice}`);
          if (price.product !== p.id || !price.active) return null;
          const options = parseJson<Record<string, string>>(price.metadata?.opensell_options, {});
          if (Object.keys(options).length) name = `${p.name} (${Object.values(options).join(" / ")})`;
          image = price.metadata?.image || image;
        } else {
          price = p.default_price?.active ? p.default_price : null;
          price ??= (await call<{ data: StripePrice[] }>("GET", "/prices", new URLSearchParams({ product: p.id, active: "true", limit: "1" }))).data[0] ?? null;
        }
        if (!price || price.unit_amount == null) return null;
        return { id, name, image, variantId: price.id, unitAmount: price.unit_amount, recurring: Boolean(price.recurring), stock: stockOf(price, p.metadata?.opensell_track_inventory === "yes"), shippable: p.shippable !== false } satisfies CartItem;
      } catch {
        return null;
      }
    }),
  );
  return items.filter((i) => i !== null);
}

async function createCheckout(call: Call, items: { item: CartItem; quantity: number }[], o: CheckoutOptions): Promise<CheckoutResult> {
  // Any subscription makes it a subscription checkout (one-off items go on the first invoice).
  const recurring = items.some((i) => i.item.recurring);
  // Stripe replaces {CHECKOUT_SESSION_ID}, so the thank-you page can show this order.
  const params = new URLSearchParams({ mode: recurring ? "subscription" : "payment", success_url: `${o.returnTo}/thank-you?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${o.returnTo}/shop` });
  // Every buyer becomes a Stripe customer, so they show up in Open Sell's Customers.
  if (!recurring) params.set("customer_creation", "always");
  // The order number for the receipt, "find your order" and the assistant. Stripe's receipt
  // shows the payment's description, so shoppers have it in their email.
  params.set("metadata[opensell_order]", o.number);
  if (recurring) params.set("subscription_data[description]", `Order ${o.number}`);
  else {
    params.set("payment_intent_data[description]", `Order ${o.number}`);
    params.set("payment_intent_data[metadata][opensell_order]", o.number);
  }
  if (o.promoCodes) params.set("allow_promotion_codes", "true");
  if (o.localCurrency) params.set("adaptive_pricing[enabled]", "true");
  if (o.lang) params.set("locale", o.lang);
  // Ask where to send it, in the countries the store ships to, when anything in the cart ships.
  if (o.shipTo?.length && items.some((i) => i.item.shippable)) {
    o.shipTo.forEach((country, i) => params.set(`shipping_address_collection[allowed_countries][${i}]`, country));
  }
  items.forEach(({ item, quantity }, i) => {
    params.set(`line_items[${i}][price]`, item.variantId);
    params.set(`line_items[${i}][quantity]`, String(quantity));
  });
  return { url: (await call<{ url: string }>("POST", "/checkout/sessions", params)).url };
}

interface StripeSession {
  id: string;
  status: string;
  created: number;
  currency: string;
  amount_subtotal: number | null;
  amount_total: number | null;
  metadata?: Record<string, string> | null;
  total_details?: { amount_shipping?: number; amount_tax?: number; amount_discount?: number };
  customer_details?: { email?: string | null; name?: string | null } | null;
  mode: string;
  line_items?: { data: { description: string | null; quantity: number | null; amount_total: number; price: { product: { images?: string[] } | string } | null }[] };
  payment_intent?: { latest_charge?: { amount_refunded?: number; refunded?: boolean } | string | null } | string | null;
}

const getSession = (call: Call, id: string) =>
  call<StripeSession>("GET", `/checkout/sessions/${id}`, new URLSearchParams([["expand[]", "line_items.data.price.product"], ["expand[]", "payment_intent.latest_charge"]])).catch(() => null);

function receipt(s: StripeSession): OrderReceipt {
  const charge = typeof s.payment_intent === "object" && s.payment_intent && typeof s.payment_intent.latest_charge === "object" ? s.payment_intent.latest_charge : null;
  const shippedAt = s.metadata?.opensell_shipped_at || null;
  return {
    number: orderNumber(s),
    date: new Date(s.created * 1000).toISOString(),
    status: charge?.refunded ? "refunded" : shippedAt ? "shipped" : "confirmed",
    shippedAt,
    trackingUrl: safeTracking(s.metadata?.opensell_tracking_url),
    partlyRefunded: Boolean(charge && !charge.refunded && (charge.amount_refunded ?? 0) > 0),
    email: s.customer_details?.email ?? null,
    firstName: s.customer_details?.name?.split(" ")[0] ?? null,
    currency: s.currency,
    subscription: s.mode === "subscription",
    items: (s.line_items?.data ?? []).map((li) => ({
      name: li.description ?? "Item",
      quantity: li.quantity ?? 1,
      amount: li.amount_total,
      image: typeof li.price?.product === "object" ? (li.price.product.images?.[0] ?? null) : null,
    })),
    subtotal: s.amount_subtotal ?? 0,
    shipping: s.total_details?.amount_shipping ?? 0,
    tax: s.total_details?.amount_tax ?? 0,
    discount: s.total_details?.amount_discount ?? 0,
    total: s.amount_total ?? 0,
  };
}

/**
 * Stripe filters checkouts by email (case-sensitively, so as typed and lowercased); the number
 * (8 random characters) is the secret part.
 */
async function lookupOrder(call: Call, email: string, number: string): Promise<OrderReceipt | null> {
  const input = lookupInput(email, number);
  if (!input) return null;
  for (const address of [...new Set([input.email, input.email.toLowerCase()])]) {
    const list = await call<{ data: StripeSession[] }>("GET", "/checkout/sessions", new URLSearchParams({ "customer_details[email]": address, status: "complete", limit: "100" })).catch(() => null);
    const match = list?.data.find((s) => orderNumber(s) === input.number);
    if (match) {
      const s = await getSession(call, match.id);
      return s ? receipt(s) : null;
    }
  }
  return null;
}

async function productStock(call: Call, productId: string) {
  if (!/^prod_[A-Za-z0-9]+$/.test(productId)) return { stock: null, variants: {} };
  const p = await call<{ metadata?: Record<string, string>; default_price: StripePrice | null }>("GET", `/products/${productId}`, new URLSearchParams({ "expand[]": "default_price" }));
  const tracked = p.metadata?.opensell_track_inventory === "yes";
  const prices = await call<{ data: StripePrice[] }>("GET", "/prices", new URLSearchParams({ product: productId, active: "true", limit: "100" }));
  return {
    stock: stockOf(p.default_price, tracked),
    variants: Object.fromEntries(prices.data.map((pr) => [pr.id, stockOf(pr, tracked)])),
  };
}

/** Lowers stock for a completed checkout's items, once (the session is marked first). */
async function applyOrderToStock(call: Call, sessionId: string): Promise<boolean> {
  const session = await call<{ status: string; metadata?: Record<string, string>; line_items?: { data: { quantity: number | null; price: StripePrice | null }[] } }>(
    "GET",
    `/checkout/sessions/${sessionId}`,
    new URLSearchParams({ "expand[]": "line_items.data.price" }),
  );
  if (session.status !== "complete" || session.metadata?.opensell_stock_applied) return false;
  await call("POST", `/checkout/sessions/${sessionId}`, new URLSearchParams({ "metadata[opensell_stock_applied]": new Date().toISOString() }));
  for (const item of session.line_items?.data ?? []) {
    const current = stockOf(item.price, true);
    if (!item.price || current === null) continue;
    await call("POST", `/prices/${item.price.id}`, new URLSearchParams({ "metadata[opensell_stock]": String(Math.max(0, current - (item.quantity ?? 1))) }));
  }
  return true;
}

/** Checks Stripe's signature header (t=…,v1=…): HMAC-SHA256 over "t.body", within 5 minutes. */
export async function verifyStripeSignature(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  const t = Number(/(?:^|,)t=(\d+)/.exec(header)?.[1]);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const signatures = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return signatures.some((s) => s.length === expected.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}
