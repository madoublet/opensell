/**
 * The store's Cloudflare Worker. Static files (pages, CSS, script, media) are served by Workers
 * static assets without running this code; it only runs for /api/*, which `handleSite` answers
 * with the site's data in D1 and Cloudflare's rate-limiting bindings.
 */
import { handleSite, publishedOptions, type LimitKind, type SiteData } from "@opensell/site/backend";
import { d1Data, type D1Database } from "./d1.ts";

/** A Cloudflare rate-limiting binding (wrangler "ratelimits"). */
interface RateLimit {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  LIMIT_FORMS?: RateLimit;
  LIMIT_CHECKOUT?: RateLimit;
  LIMIT_EVENTS?: RateLimit;
  LIMIT_ASSISTANT?: RateLimit;
  LIMIT_LOOKUP?: RateLimit;
  ASSETS: { fetch(request: Request): Promise<Response> };
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  SQUARE_ACCESS_TOKEN?: string;
  SHOPIFY_CLIENT_SECRET?: string;
  SHOPIFY_ACCESS_TOKEN?: string;
  OPENSELL_SECRET?: string;
  TURNSTILE_SECRET?: string;
  OPENROUTER_API_KEY?: string;
}

const options = publishedOptions();
let data: SiteData | null = null; // one per isolate (the binding doesn't change)

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const response = await handleSite(request, {
      data: (data ??= d1Data(env.DB)),
      secrets: env,
      options,
      // The site's own published data, straight from its static assets.
      readFile: async (path) => {
        const res = await env.ASSETS.fetch(new Request(new URL(path, url)));
        return res.ok ? res.text() : null;
      },
      allow: async (kind: LimitKind, key) => {
        const limiter = { form: env.LIMIT_FORMS, checkout: env.LIMIT_CHECKOUT, event: env.LIMIT_EVENTS, assistant: env.LIMIT_ASSISTANT, lookup: env.LIMIT_LOOKUP }[kind];
        return limiter ? (await limiter.limit({ key })).success : true;
      },
    });
    return response ?? env.ASSETS.fetch(request);
  },
};
