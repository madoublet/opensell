import { cleanHistory, runAssistant, type AssistantEnv } from "./assistant.ts";
import type { SiteForm } from "./sections.ts";
import { newOrderNumber, PRODUCT_ID, type CartItem, type CheckoutResult, type OrderReceipt, type SiteCommerce } from "./commerce/types.ts";

export type { OrderReceipt } from "./commerce/types.ts";

/**
 * The storefront's few dynamic routes, as one portable handler: it runs in the site's
 * Cloudflare Worker and inside Open Sell's preview. Only Web APIs (fetch, crypto.subtle).
 *
 *   POST /api/checkout            cart lines → the provider's hosted checkout (Stripe Checkout, a Square payment link)
 *   GET  /api/stock/<product>     live stock for a product page (pages are static)
 *   GET  /api/products/<id>       name, price and image, for /cart/add/<id> links
 *   POST /api/forms/<form id>     a website form submission
 *   POST /api/event               page views and shopping events for the dashboard
 *   POST /api/<provider>-webhook  the provider's webhook, when it has one (Stripe: completed checkouts lower stock)
 *   GET  /api/order/<token>       the thank-you page's receipt (paid in the last 24 hours)
 *   POST /api/orders/lookup       "find your order": email + order number → receipt and shipping status
 *   POST /api/assistant           the shopping assistant (streams its reply; see assistant.ts)
 */
export interface ApiEnv {
  /** The payment provider (Stripe, Square…); missing until one is set up. */
  commerce?: SiteCommerce;
  forms(): Promise<SiteForm[]>;
  /** Saves (or queues) a valid form submission. */
  submitForm(formId: string, values: Record<string, unknown>): Promise<void>;
  /** Adds to today's counters, e.g. { "pageview:/shop": 1, "device:mobile": 1 }. */
  countStats(increments: Record<string, number>): Promise<void>;
  /** Notes an anonymised visitor for today. */
  countVisitor(hash: string): Promise<void>;
  /** Salt for visitor hashes (a site secret), so they can't be reversed. */
  salt: string;
  /** Where the site is served (e.g. "https://shop.example", or Open Sell's "http://localhost:4400/site"
   * preview); checkout sends shoppers back here. Defaults to the request's origin. */
  siteUrl?: string;
  /** Turnstile secret: when set, every form submission must carry a token Cloudflare accepts. */
  turnstileSecret?: string;
  /** Countries checkout asks for a shipping address in (site.cart.shipTo); empty or missing doesn't ask. */
  shipTo?: string[];
  /** Checkout lets shoppers enter a discount (promotion) code. */
  promoCodes?: boolean;
  /** Shoppers pay in their own currency (Stripe Adaptive Pricing). */
  localCurrency?: boolean;
  /** The shopping assistant, when it's on and has an OpenRouter key. */
  assistant?: Omit<AssistantEnv, "siteUrl">;
  /** Rate limiting: false when this client has made too many requests of this kind lately. */
  allow?(kind: LimitKind, key: string): Promise<boolean>;
}

type LimitKind = "form" | "checkout" | "event" | "assistant" | "lookup";

/** The header the storefront's own script sends with every API call (see runtime/store.js). */
export const SITE_REQUEST_HEADER = "x-opensell-site";
const MAX_BODY = 32 * 1024;

/**
 * CSRF and cross-site abuse: the store has no logins, so nothing can be done "as" a shopper,
 * but other sites mustn't be able to post sign-ups or create checkouts through it. A write is
 * accepted only when the browser says it came from this site (Sec-Fetch-Site / Origin), it
 * carries the site's own header (a cross-site page can't add one without CORS permission,
 * which is never granted) and it's JSON. Provider webhooks are checked by signature instead.
 */
export function crossSiteReason(request: Request, url: URL): string | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return "cross-site request";
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return "foreign origin";
  if (!site && !origin) return "no origin";
  if (request.headers.get(SITE_REQUEST_HEADER) !== "1") return "missing request header";
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return "not JSON";
  return null;
}

/** Reads a JSON body of at most 32 KB. */
async function readJson(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) throw new HttpError(413, "Too much data");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Too much data");
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, "Invalid request");
  }
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const clientKey = (request: Request) => request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
const security = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

export async function handleApi(request: Request, env: ApiEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^.*?\/api\//, "/api/"); // the preview mounts the site under a prefix
  if (!path.startsWith("/api/")) return null;
  try {
    const webhook = env.commerce?.webhook && path === `/api/${env.commerce.provider}-webhook`;
    if (request.method === "POST" && !webhook) {
      const reason = crossSiteReason(request, url);
      if (reason) return Response.json({ error: "This request has to come from the store's own pages" }, { status: 403, headers: { ...security, "x-refused": reason } });
    }
    const limited = async (kind: LimitKind) => env.allow && !(await env.allow(kind, clientKey(request)));
    if (path === "/api/checkout" && request.method === "POST") {
      if (await limited("checkout")) return Response.json({ error: "Too many tries. Please wait a minute and try again." }, { status: 429, headers: security });
      const body = (await readJson(request)) as { lines?: { id: string; quantity: number }[]; lang?: unknown; prefix?: unknown };
      const origin = (env.siteUrl ?? url.origin).replace(/\/+$/, "");
      // The shopper's language: checkout speaks it, and sends them back to that copy of the site.
      const lang = typeof body.lang === "string" && /^[a-z]{2}$/.test(body.lang) ? body.lang : undefined; // site language codes are checkout locales
      const prefix = lang && body.prefix === `/${lang}` ? body.prefix : "";
      return Response.json(await createCheckout(env, body.lines ?? [], origin + prefix, lang, clientKey(request)));
    }
    let m = /^\/api\/order\/([A-Za-z0-9_-]{10,120})$/.exec(path);
    if (m && request.method === "GET") {
      if (await limited("event")) return Response.json({ error: "Too many requests" }, { status: 429, headers: security });
      const order = env.commerce ? await env.commerce.receipt(m[1]!).catch(() => null) : null;
      return order ? Response.json(order, { headers: security }) : Response.json({ error: "Not found" }, { status: 404, headers: security });
    }
    if (path === "/api/orders/lookup" && request.method === "POST") {
      if (await limited("lookup")) return Response.json({ error: "Too many tries. Please wait a minute and try again." }, { status: 429, headers: security });
      const body = await readJson(request);
      if (env.turnstileSecret && !(await turnstileOk(env.turnstileSecret, body["cf-turnstile-response"], clientKey(request))))
        return Response.json({ error: "Please confirm you're not a robot, then try again." }, { status: 400, headers: security });
      const order = await lookupOrder(env, String(body.email ?? ""), String(body.number ?? ""));
      return order
        ? Response.json(order, { headers: security })
        : Response.json({ error: "We couldn't find an order with that email and order number. Check both against your receipt." }, { status: 404, headers: security });
    }
    m = /^\/api\/stock\/([A-Za-z0-9_-]{4,64})$/.exec(path);
    if (m && request.method === "GET") {
      if (!env.commerce) return Response.json({ stock: null, variants: {} }, { headers: { "cache-control": "no-store" } });
      return Response.json(await env.commerce.stock(m[1]!), { headers: { "cache-control": "no-store" } });
    }
    m = /^\/api\/products\/([A-Za-z0-9_-]{4,64})$/.exec(path);
    if (m && request.method === "GET") {
      const [p] = env.commerce ? await env.commerce.cartItems([m[1]!]) : [];
      return p ? Response.json({ id: p.id, name: p.name, unitAmount: p.unitAmount, image: p.image, url: null }) : Response.json({ error: "Not found" }, { status: 404 });
    }
    m = /^\/api\/forms\/([\w-]+)$/.exec(path);
    if (m && request.method === "POST") {
      if (await limited("form")) return Response.json({ error: "Too many submissions. Please wait a minute and try again." }, { status: 429, headers: security });
      return await submitForm(env, m[1]!, request);
    }
    if (path === "/api/event" && request.method === "POST") {
      if (!(await limited("event"))) await recordEvent(env, request);
      return new Response(null, { status: 204, headers: security });
    }
    if (webhook && request.method === "POST") return await env.commerce!.webhook!(request);
    if (path === "/api/assistant" && request.method === "POST" && env.assistant) {
      if (await limited("assistant")) return Response.json({ error: "You're sending messages quickly. Please wait a minute and try again." }, { status: 429, headers: security });
      const body = await readJson(request);
      const history = cleanHistory(body.messages);
      if (!history) return Response.json({ error: "Invalid request" }, { status: 400, headers: security });
      const language = typeof body.lang === "string" && /^[a-z]{2}$/.test(body.lang) ? body.lang : undefined;
      return await runAssistant(history, { lookupOrder: (email, number) => lookupOrder(env, email, number), ...env.assistant, language, siteUrl: (env.siteUrl ?? url.origin).replace(/\/+$/, "") });
    }
    return Response.json({ error: "Not found" }, { status: 404, headers: security });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: err instanceof HttpError ? err.status : 400, headers: security });
  }
}

/** Loads the cart's items and checks they're in stock, then opens the provider's hosted checkout. */
async function createCheckout(env: ApiEnv, lines: { id: string; quantity: number }[], returnTo: string, lang?: string, ip?: string): Promise<CheckoutResult> {
  if (!env.commerce) throw new Error("Checkout isn't set up yet");
  const products = new Map((await env.commerce.cartItems(lines.map((l) => l.id))).map((p) => [p.id, p]));
  const items = lines
    .map((l) => ({ item: products.get(l.id), quantity: Math.min(99, Math.max(1, Math.floor(l.quantity))) }))
    .filter((l): l is { item: CartItem; quantity: number } => l.item !== undefined);
  if (items.length === 0) throw new Error("Your cart is empty");
  for (const { item, quantity } of items) {
    if (item.stock === 0) throw new Error(`${item.name} just sold out. Remove it to check out.`);
    if (item.stock !== null && quantity > item.stock) throw new Error(`Only ${item.stock} left of ${item.name}. Lower the quantity to check out.`);
  }
  return env.commerce.checkout(items, { returnTo, lang, number: newOrderNumber(), shipTo: env.shipTo, promoCodes: env.promoCodes, localCurrency: env.localCurrency, buyerIp: ip === "local" ? undefined : ip });
}

/** "Find your order": every miss looks the same, and lookups are rate limited. */
export async function lookupOrder(env: ApiEnv, email: string, number: string): Promise<OrderReceipt | null> {
  return env.commerce ? env.commerce.lookup(email, number).catch(() => null) : null;
}

// ---------- Forms ----------

async function submitForm(env: ApiEnv, formId: string, request: Request): Promise<Response> {
  const form = (await env.forms()).find((f) => f.id === formId);
  if (!form) return Response.json({ error: "This form isn't available" }, { status: 404 });
  const raw = await readJson(request);
  // A hidden field people never see; bots that fill every field get a polite "thanks" and nothing is saved.
  if (typeof raw._hp === "string" && raw._hp.trim()) return Response.json({ ok: true, message: form.successMessage }, { headers: security });
  if (env.turnstileSecret && !(await turnstileOk(env.turnstileSecret, raw["cf-turnstile-response"], clientKey(request)))) {
    return Response.json({ error: "Please complete the security check and try again." }, { status: 400, headers: security });
  }
  const values: Record<string, unknown> = {};
  for (const f of form.fields) {
    const v = raw[f.slug];
    const empty = v === undefined || v === null || v === "";
    if (f.required && empty) return Response.json({ error: `Please fill in ${f.label}.` }, { status: 400 });
    if (empty) continue;
    if (f.type === "boolean") values[f.slug] = v === true || v === "on" || v === "true";
    else {
      const s = String(v).slice(0, f.type === "text" ? 5000 : 500);
      if (f.widget === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return Response.json({ error: `${f.label} doesn't look like an email address.` }, { status: 400 });
      if (f.type === "select" && f.options && !f.options.includes(s)) return Response.json({ error: `Choose a ${f.label}.` }, { status: 400 });
      if (f.widget === "product" && !PRODUCT_ID.test(s)) return Response.json({ error: `Choose a ${f.label}.` }, { status: 400 });
      values[f.slug] = s;
    }
  }
  if (form.consentLabel) values._marketing = raw._marketing === true || raw._marketing === "on" || raw._marketing === "true";
  await env.submitForm(formId, values);
  return Response.json({ ok: true, message: form.successMessage });
}

/** Asks Cloudflare whether a Turnstile token is genuine (each token works once, for a few minutes). */
async function turnstileOk(secret: string, token: unknown, ip: string): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip && ip !== "local") body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    return Boolean(((await res.json()) as { success?: boolean }).success);
  } catch {
    return false;
  }
}

// ---------- Analytics ----------

/** A page view or shopping event: counted per day, with an anonymised daily visitor. No cookies. */
async function recordEvent(env: ApiEnv, request: Request): Promise<void> {
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua || /bot|crawl|spider|slurp|headless|lighthouse|preview/i.test(ua)) return;
  const e = (await readJson(request).catch(() => ({}))) as { type?: string; path?: string; referrer?: string; product?: string };
  const product = /^([A-Za-z0-9_-]{4,64})/.exec(e.product ?? "")?.[1];
  if (e.type === "add_to_cart" && product) return env.countStats({ "event:add_to_cart": 1, [`add_to_cart:${product}`]: 1 });
  if (e.type === "checkout") return env.countStats({ "event:checkout": 1 });
  if (e.type === "wishlist" && product) return env.countStats({ "event:wishlist": 1, [`wishlist:${product}`]: 1 });
  if (e.type !== "pageview" || typeof e.path !== "string") return;

  const path = e.path.slice(0, 200).replace(/\/+$/, "") || "/";
  const inc: Record<string, number> = { [`pageview:${path}`]: 1 };
  if (product) inc[`product_view:${product}`] = 1;
  let source = "(direct)";
  try {
    const host = e.referrer ? new URL(e.referrer).hostname.replace(/^www\./, "") : "";
    const own = new URL(request.url).hostname.replace(/^www\./, "");
    if (host && host !== own) source = host;
    else if (host) source = ""; // moving around the site isn't a new source
  } catch {}
  if (source) inc[`referrer:${source}`] = 1;
  inc[`device:${/ipad|tablet/i.test(ua) ? "tablet" : /mobi|android|iphone/i.test(ua) ? "mobile" : "desktop"}`] = 1;
  const country = request.headers.get("cf-ipcountry") ?? (request as unknown as { cf?: { country?: string } }).cf?.country;
  if (country && country !== "XX") inc[`country:${country}`] = 1;
  await env.countStats(inc);

  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const day = new Date().toISOString().slice(0, 10);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}|${ip}|${ua}|${env.salt}`));
  await env.countVisitor([...new Uint8Array(digest).slice(0, 10)].map((b) => b.toString(16).padStart(2, "0")).join(""));
}
