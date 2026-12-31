/**
 * The live site's dynamic side, independent of where it's hosted. Every deploy target (the
 * Cloudflare Worker, the AWS Lambda, …) is a thin adapter that serves the static files itself and
 * hands /api/* requests to `handleSite`, with its own storage behind `SiteData`:
 *
 *   - the storefront routes in api.ts (checkout, stock, forms, events, Stripe webhook, assistant);
 *   - /api/opensell/admin, how Open Sell reads and writes the site (shared-secret protected):
 *     ping, get/set settings (e.g. the published "forms"), claim/ack queued form
 *     submissions, analytics counters, and the shopping assistant's recent answers.
 *
 * Only Web APIs (fetch, crypto.subtle), so it runs on any JavaScript runtime.
 */
import { handleApi } from "./api.ts";
import { stripeSiteCommerce } from "./commerce/stripe.ts";
import { squareSiteCommerce } from "./commerce/square.ts";
import { shopifySiteCommerce } from "./commerce/shopify.ts";
import type { SiteCommerce } from "./commerce/types.ts";
import type { AssistantConfig } from "./assistant.ts";
import type { SiteForm } from "./sections.ts";

export interface Submission {
  id: string;
  form_id: string;
  data: string;
  created_at: string;
}
export interface StatRow {
  day: string;
  kind: string;
  key: string;
  count: number;
}
export interface AssistantLogEntry {
  id: string;
  at: string;
  question: string;
  answer: string;
  tools: string;
  cost_micro: number;
}

/** The site's own small store: settings, queued form submissions, counters and the assistant's log. */
export interface SiteData {
  /** Creates tables or whatever else the store needs; called before every request (make it cheap after the first). */
  ensure(): Promise<void>;
  getConfig(): Promise<Record<string, string>>;
  /** Sets settings; null deletes one. */
  setConfig(entries: Record<string, string | null>): Promise<void>;
  addSubmission(s: Submission): Promise<void>;
  /** Claims up to `limit` submissions for 60 seconds, so two collectors never get the same one. */
  claimSubmissions(limit: number): Promise<Submission[]>;
  deleteSubmissions(ids: string[]): Promise<void>;
  /** Adds to a day's counters. */
  addStats(day: string, increments: { kind: string; key: string; n: number }[]): Promise<void>;
  stats(since: string): Promise<{ rows: StatRow[]; visitors: { day: string; count: number }[] }>;
  /** Notes an anonymised visitor for a day (counted once per day). */
  addVisitor(day: string, hash: string): Promise<void>;
  logAssistant(entry: AssistantLogEntry): Promise<void>;
  assistantLog(limit: number): Promise<AssistantLogEntry[]>;
  /** Housekeeping now and then: visitors older than ~13 months, assistant answers older than 30 days. */
  prune(kind: "visitors" | "assistant"): Promise<void>;
}

/** Per-visitor limits against spam and abuse. Each host enforces them its own way. */
export const RATE_LIMITS = {
  form: { limit: 5, period: 60 }, // website form submissions
  checkout: { limit: 20, period: 60 }, // checkouts started
  event: { limit: 120, period: 60 }, // page views and shopping events
  assistant: { limit: 10, period: 60 }, // shopping assistant messages
  lookup: { limit: 5, period: 60 }, // "find your order" lookups
} as const;
export type LimitKind = keyof typeof RATE_LIMITS;

/** The site's settings that aren't in any file, set at publish. */
export interface SiteOptions {
  turnstile: boolean; // forms require a Turnstile token
  assistant: AssistantConfig | null; // the shopping assistant (null: off)
  shipTo: string[]; // countries checkout collects a shipping address in
  promoCodes?: boolean; // checkout takes discount codes
  localCurrency?: boolean; // checkout charges shoppers in their own currency (Stripe Adaptive Pricing)
  commerce?: CommerceOptions; // which payment provider sells (missing: Stripe)
}

/**
 * The payment provider and its non-secret settings; its key is a secret (STRIPE_SECRET_KEY,
 * SQUARE_ACCESS_TOKEN, SHOPIFY_CLIENT_SECRET or SHOPIFY_ACCESS_TOKEN).
 */
export type CommerceOptions = { provider: "stripe" } | { provider: "square"; locationId: string; sandbox: boolean } | { provider: "shopify"; shop: string; clientId?: string };

/** The site's secrets, from the host's secret store. */
export interface SiteSecrets {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  SQUARE_ACCESS_TOKEN?: string;
  SHOPIFY_CLIENT_SECRET?: string;
  SHOPIFY_ACCESS_TOKEN?: string;
  OPENSELL_SECRET?: string;
  TURNSTILE_SECRET?: string;
  OPENROUTER_API_KEY?: string;
}

export interface SiteHost {
  data: SiteData;
  secrets: SiteSecrets;
  options: SiteOptions;
  /** Reads one of the site's published files ("/products.json"), for the shopping assistant. */
  readFile(path: string): Promise<string | null>;
  /** False when this visitor has gone over a rate limit (missing: no limits). */
  allow?(kind: LimitKind, key: string): Promise<boolean>;
}

const today = () => new Date().toISOString().slice(0, 10);
const newId = () => `${Date.now().toString(36)}-${crypto.randomUUID()}`;

async function forms(data: SiteData): Promise<SiteForm[]> {
  const value = (await data.getConfig()).forms;
  try {
    return value ? Object.values(JSON.parse(value) as Record<string, SiteForm>) : [];
  } catch {
    return [];
  }
}

async function admin(request: Request, host: SiteHost): Promise<Response> {
  const secret = host.secrets.OPENSELL_SECRET;
  if (!secret) return Response.json({ error: "OPENSELL_SECRET isn't set on this site" }, { status: 503 });
  const given = request.headers.get("x-opensell-secret") ?? "";
  if (!(await sameSecret(given, secret))) return Response.json({ error: "Not allowed" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { op?: string; keys?: string[]; entries?: Record<string, string | null>; limit?: number; ids?: string[]; since?: string };
  const { data } = host;
  switch (body.op) {
    case "ping":
      return Response.json({ ok: true, kit: 3, static: true });
    case "get": {
      const values = await data.getConfig();
      const want = body.keys?.length ? new Set(body.keys) : null;
      return Response.json({ values: Object.fromEntries(Object.entries(values).filter(([k]) => !want || want.has(k))) });
    }
    case "set":
      await data.setConfig(body.entries ?? {});
      return Response.json({ ok: true });
    case "submissions":
      return Response.json({ submissions: await data.claimSubmissions(Math.min(100, Math.max(1, body.limit ?? 50))) });
    case "ack": {
      const ids = (body.ids ?? []).slice(0, 100);
      if (ids.length) await data.deleteSubmissions(ids);
      return Response.json({ ok: true });
    }
    case "stats": {
      const since = /^\d{4}-\d{2}-\d{2}$/.test(body.since ?? "") ? body.since! : "1970-01-01";
      return Response.json(await data.stats(since));
    }
    case "assistant":
      return Response.json({ entries: await data.assistantLog(Math.min(200, Math.max(1, body.limit ?? 50))) });
    default:
      return Response.json({ error: "Unknown operation" }, { status: 400 });
  }
}

/** Constant-time comparison of two secrets (by their SHA-256). */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  const u = new Uint8Array(x!);
  const v = new Uint8Array(y!);
  return a.length > 0 && u.reduce((d, byte, i) => d | (byte ^ v[i]!), 0) === 0;
}

/** Headers on every API response: nothing is cached or sniffed, and no page can frame it. */
function secure(response: Response): Response {
  const r = new Response(response.body, response);
  r.headers.set("x-content-type-options", "nosniff");
  r.headers.set("cache-control", "no-store");
  r.headers.set("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
  r.headers.set("referrer-policy", "no-referrer");
  return r;
}

/** Answers an /api/* request on the live site; null for anything else (the host serves static files). */
export async function handleSite(request: Request, host: SiteHost): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  return secure(await api(request, host, url));
}

async function api(request: Request, host: SiteHost, url: URL): Promise<Response> {
  const { data, secrets, options } = host;
  await data.ensure();
  if (url.pathname === "/api/opensell/admin" && request.method === "POST") return admin(request, host);
  // The previous site's Stripe webhook address keeps working.
  if (url.pathname === "/api/opensell/stripe-webhook") request = new Request(new URL("/api/stripe-webhook", url), request);

  const response = await handleApi(request, {
    commerce: siteCommerce(secrets, options.commerce),
    salt: secrets.OPENSELL_SECRET ?? "opensell",
    turnstileSecret: options.turnstile ? secrets.TURNSTILE_SECRET : undefined,
    shipTo: options.shipTo,
    promoCodes: options.promoCodes,
    localCurrency: options.localCurrency,
    allow: host.allow,
    assistant:
      options.assistant && secrets.OPENROUTER_API_KEY
        ? {
            config: options.assistant,
            key: secrets.OPENROUTER_API_KEY,
            readFile: host.readFile,
            usedToday: async () => (await data.stats(today())).rows.find((r) => r.day === today() && r.kind === "assistant" && r.key === "messages")?.count ?? 0,
            record: async (entry) => {
              const micro = Math.round(entry.cost * 1_000_000);
              await data.logAssistant({ id: newId(), at: new Date().toISOString(), question: entry.question.slice(0, 1500), answer: entry.answer, tools: entry.tools.join(","), cost_micro: micro });
              await data.addStats(today(), [{ kind: "assistant", key: "cost_micro", n: micro }]);
              if (Math.random() < 0.02) await data.prune("assistant");
            },
            countMessage: () => data.addStats(today(), [{ kind: "assistant", key: "messages", n: 1 }]),
          }
        : undefined,
    forms: () => forms(data),
    submitForm: (formId, values) => data.addSubmission({ id: newId(), form_id: formId, data: JSON.stringify(values), created_at: new Date().toISOString() }),
    countStats: async (increments) => {
      const list = Object.entries(increments).map(([kindKey, n]) => {
        const i = kindKey.indexOf(":");
        return { kind: kindKey.slice(0, i), key: kindKey.slice(i + 1, i + 301), n };
      });
      if (list.length) await data.addStats(today(), list);
    },
    countVisitor: async (hash) => {
      await data.addVisitor(today(), hash);
      // Now and then, forget visitors older than ~13 months (daily counts are kept).
      if (Math.random() < 0.01) await data.prune("visitors");
    },
  });
  return response ?? new Response("Not found", { status: 404 });
}

/** The storefront's payment provider, from its settings and the host's secrets; undefined until it has a key. */
export function siteCommerce(secrets: SiteSecrets, options: CommerceOptions | undefined): SiteCommerce | undefined {
  if (options?.provider === "square") {
    return secrets.SQUARE_ACCESS_TOKEN && options.locationId ? squareSiteCommerce({ accessToken: secrets.SQUARE_ACCESS_TOKEN, locationId: options.locationId, sandbox: options.sandbox }) : undefined;
  }
  if (options?.provider === "shopify") {
    const ready = secrets.SHOPIFY_ACCESS_TOKEN || (options.clientId && secrets.SHOPIFY_CLIENT_SECRET);
    return ready ? shopifySiteCommerce({ shop: options.shop, clientId: options.clientId, clientSecret: secrets.SHOPIFY_CLIENT_SECRET, accessToken: secrets.SHOPIFY_ACCESS_TOKEN }) : undefined;
  }
  return secrets.STRIPE_SECRET_KEY ? stripeSiteCommerce({ secretKey: secrets.STRIPE_SECRET_KEY, webhookSecret: secrets.STRIPE_WEBHOOK_SECRET }) : undefined;
}

declare const __OPENSELL_COMMERCE__: CommerceOptions;
declare const __OPENSELL_TURNSTILE__: boolean;
declare const __OPENSELL_ASSISTANT__: AssistantConfig | null;
declare const __OPENSELL_SHIP_TO__: string[];
declare const __OPENSELL_PROMO_CODES__: boolean;
declare const __OPENSELL_LOCAL_CURRENCY__: boolean;

/**
 * The settings a deploy target bakes into its bundle at publish (esbuild `define`, see
 * `siteDefines` in @opensell/deploy). Outside such a bundle everything is off.
 */
export function publishedOptions(): SiteOptions {
  return {
    turnstile: typeof __OPENSELL_TURNSTILE__ !== "undefined" && __OPENSELL_TURNSTILE__,
    assistant: typeof __OPENSELL_ASSISTANT__ !== "undefined" ? __OPENSELL_ASSISTANT__ : null,
    shipTo: typeof __OPENSELL_SHIP_TO__ !== "undefined" ? __OPENSELL_SHIP_TO__ : [],
    promoCodes: typeof __OPENSELL_PROMO_CODES__ !== "undefined" && __OPENSELL_PROMO_CODES__,
    localCurrency: typeof __OPENSELL_LOCAL_CURRENCY__ !== "undefined" && __OPENSELL_LOCAL_CURRENCY__,
    commerce: typeof __OPENSELL_COMMERCE__ !== "undefined" ? __OPENSELL_COMMERCE__ : { provider: "stripe" },
  };
}
