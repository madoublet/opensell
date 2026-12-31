import type { APIRoute } from "astro";
import { AssistantSettingsSchema, BrandSchema, CartSettingsSchema, getTheme, initialIcon, LANGUAGE_CODES, LANGUAGES, SHIPPING_COUNTRIES } from "@opensell/site";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { ensureReviews } from "../../../lib/reviews.ts";
import { themePreview } from "../../../lib/theme-preview.ts";
import { commerceInfo } from "../../../lib/commerce.ts";

/** Everything on the Settings page: store details, brand colours over the theme, and the cart. */
export const GET: APIRoute = async () => {
  const { storefront, env } = await getContext();
  const site = await storefront.store.getSite();
  const [target, key] = await Promise.all([storefront.publisher.target(), storefront.assistantKey.current()]);
  const theme = getTheme(site.theme);
  return json({
    commerce: commerceInfo(env),
    store: {
      title: site.title,
      tagline: site.tagline,
      logo: site.logo ? { url: `/site${site.logo.src}`, alt: site.logo.alt } : null,
      // What shows in the browser tab: the uploaded icon, or the store's initial in the theme's colours.
      favicon: { url: site.favicon ? `/site${site.favicon.icon}` : initialIcon(site.title, site.brand.primary ?? theme.tokens.primary, site.brand.primaryText ?? theme.tokens.primaryFg), custom: Boolean(site.favicon) },
      email: site.email,
      social: site.social,
      aiCrawlers: site.aiCrawlers,
    },
    brand: site.brand,
    cart: site.cart,
    shippingCountries: SHIPPING_COUNTRIES, // the countries checkout can ship to, for the picker
    thankYou: site.thankYou,
    reviews: site.reviews,
    wishlist: site.wishlist,
    languages: site.languages,
    languageOptions: LANGUAGE_CODES.map((code) => ({ code, name: LANGUAGES[code].name, english: LANGUAGES[code].english })),
    turnstile: {
      enabled: site.turnstile.enabled,
      ready: Boolean(site.turnstile.siteKey && target?.turnstileSecret), // keys in place
      managed: Boolean(target?.turnstileManaged), // Open Sell created the widget
      published: Boolean(storefront.liveUrl),
      host: storefront.liveUrl ? new URL(storefront.liveUrl).hostname : null,
    },
    // The shopping assistant; `key` says whose OpenRouter key it uses (never the key itself).
    assistant: { ...site.assistant, key: key?.source ?? null },
    theme: { id: theme.id, name: theme.name, preview: themePreview(theme) }, // shows what "theme default" means
  });
};

const Patch = z.object({
  store: z
    .object({
      title: z.string().min(1).max(80).optional(),
      tagline: z.string().max(200).optional(),
      email: z.email().nullable().optional(),
      social: z.array(z.string().regex(/^https:\/\/\S+$/, "Social links must start with https://")).max(8).optional(),
      aiCrawlers: z.enum(["allow", "block"]).optional(),
    })
    .optional(),
  brand: BrandSchema.partial().optional(),
  cart: CartSettingsSchema.partial().optional(),
  thankYou: z.object({ heading: z.string().min(1).max(120).optional(), message: z.string().max(600).optional() }).optional(),
  assistant: AssistantSettingsSchema.partial().optional(),
  reviews: z.object({ enabled: z.boolean().optional(), moderate: z.boolean().optional(), heading: z.string().min(1).max(60).optional() }).optional(),
  wishlist: z.object({ enabled: z.boolean().optional(), label: z.string().min(1).max(30).optional() }).optional(),
  languages: z
    .object({ main: z.enum(LANGUAGE_CODES as [string, ...string[]]).optional(), others: z.array(z.enum(LANGUAGE_CODES as [string, ...string[]])).max(10).optional(), auto: z.boolean().optional() })
    .optional(),
});

/** Saves any section: { store?, brand?, cart?, thankYou?, assistant? }. One checkpoint, so it can be undone. */
export const PATCH: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    const raw = (await request.json()) as Record<string, Record<string, unknown> | undefined>;
    const patch = Patch.parse(raw);
    // .partial() still fills in schema defaults for fields that weren't sent; keep only what was.
    for (const section of ["brand", "cart", "assistant"] as const) {
      const given = patch[section] as Record<string, unknown> | undefined;
      if (given) for (const k of Object.keys(given)) if (!(k in (raw[section] ?? {}))) delete given[k];
    }
    const checkpointId = await c.history.begin({ label: "Saved settings", source: "settings" });
    const site = await c.storefront.store.getSite();
    await c.storefront.store.saveSite({ ...site, ...patch.store, brand: { ...site.brand, ...patch.brand }, cart: { ...site.cart, ...patch.cart }, thankYou: { ...site.thankYou, ...patch.thankYou }, assistant: { ...site.assistant, ...patch.assistant }, reviews: { ...site.reviews, ...patch.reviews }, wishlist: { ...site.wishlist, ...patch.wishlist }, languages: { ...site.languages, ...patch.languages } as typeof site.languages });
    await c.history.finish(checkpointId);
    const saved = await c.storefront.store.getSite();
    if (saved.reviews.enabled) await ensureReviews(c.apps, c.forms, saved.reviews); // the Reviews screen needs it straight away
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
