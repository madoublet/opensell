import { z } from "zod";
import type { CatalogProduct } from "./catalog.ts";
import type { PublicCollection } from "./records.ts";
import type { Page, Section, Site } from "./schema.ts";
import type { SiteForm } from "./sections.ts";

/**
 * Languages. The site is written in its main language; each extra language is a copy of the
 * whole site under /<code>/ (/fr/shop, /fr/products/…), built from the same content with a
 * translation table: `translations/<code>.json` in the site folder, mapping each text exactly as
 * it's written to its translation. Open Sell fills the tables (see the harness's translator); a
 * text without a translation shows as written, so a half-translated site still works.
 *
 * Codes are ones Stripe Checkout also speaks, so checkout opens in the shopper's language.
 */
export const LANGUAGES = {
  en: { name: "English", english: "English" },
  fr: { name: "Français", english: "French" },
  de: { name: "Deutsch", english: "German" },
  es: { name: "Español", english: "Spanish" },
  it: { name: "Italiano", english: "Italian" },
  pt: { name: "Português", english: "Portuguese" },
  nl: { name: "Nederlands", english: "Dutch" },
  sv: { name: "Svenska", english: "Swedish" },
  da: { name: "Dansk", english: "Danish" },
  nb: { name: "Norsk", english: "Norwegian (Bokmål)" },
  fi: { name: "Suomi", english: "Finnish" },
  pl: { name: "Polski", english: "Polish" },
  cs: { name: "Čeština", english: "Czech" },
  ro: { name: "Română", english: "Romanian" },
  hu: { name: "Magyar", english: "Hungarian" },
  el: { name: "Ελληνικά", english: "Greek" },
  tr: { name: "Türkçe", english: "Turkish" },
  ja: { name: "日本語", english: "Japanese" },
  ko: { name: "한국어", english: "Korean" },
  zh: { name: "中文（简体）", english: "Simplified Chinese" },
  id: { name: "Bahasa Indonesia", english: "Indonesian" },
  vi: { name: "Tiếng Việt", english: "Vietnamese" },
  th: { name: "ไทย", english: "Thai" },
} as const;
export type LanguageCode = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as LanguageCode[];
export const LanguageCodeSchema = z.enum(LANGUAGE_CODES as [LanguageCode, ...LanguageCode[]]);

/** One language's table: text as written → translation. `manual` lists texts the merchant translated by hand (never replaced automatically). */
export const TranslationsSchema = z.object({
  strings: z.record(z.string(), z.string()).default({}),
  manual: z.array(z.string()).default([]),
});
export type Translations = z.infer<typeof TranslationsSchema>;

/** Looks a text up; `{name}` placeholders are filled from vars after translating. */
export type Translate = (text: string, vars?: Record<string, string | number>) => string;

/** A translator over a table. With `record`, every text asked for is collected (to find what needs translating). */
export function translator(strings: Record<string, string> = {}, record?: Set<string>): Translate {
  return (text, vars) => {
    if (record && text.trim()) record.add(text);
    let out = strings[text] ?? text;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  };
}

/** The Intl locale for prices and dates. */
export const intlLocale = (lang: string) => (lang === "en" ? "en-US" : lang);

/**
 * Texts the storefront script (runtime/store.js) shows, written exactly as there. They're
 * translated with the rest and handed to the script in its config (`ui`).
 */
export const RUNTIME_STRINGS = [
  "Add to cart",
  "Unavailable",
  "Sold out",
  "Only {n} left",
  "One fewer",
  "One more",
  "Remove",
  "Confirmed",
  "Shipped",
  "Refunded",
  "On its way since {date}.",
  "This order was refunded.",
  "Placed {date}.",
  "Your subscription is active.",
  "We're getting it ready.",
  "Part of it was refunded.",
  "Qty {n}",
  "Subtotal",
  "Discount",
  "Shipping",
  "Tax",
  "Total today",
  "Total",
  "Receipt sent to {email}",
  "Thanks, {name}!",
  "View",
  "Searching…",
  "{n} results for “{q}”",
  "1 result for “{q}”",
  "Nothing found for “{q}”. Try another word, or browse the shop.",
  "Search isn't available right now. Try browsing the shop.",
  "Thinking…",
  "Something went wrong.",
  "Checkout isn't available right now. Please try again.",
  "Something went wrong. Please try again.",
  "Sorry, I didn't catch that. Could you ask again?",
  "The assistant isn't available right now.",
];

// ---------- Localising content ----------

/** Section fields that hold words for shoppers (everything else is ids, links, images, settings). */
const TEXT_KEYS = new Set(["heading", "eyebrow", "text", "body", "label", "title", "question", "answer", "quote", "detail", "alt", "html", "empty"]);
/** Nested parts of a section that hold more of them. */
const NESTED_KEYS = new Set(["items", "button", "secondaryButton", "link", "image", "images"]);

function localizeValue(v: unknown, t: Translate): unknown {
  if (Array.isArray(v)) return v.map((x) => localizeValue(x, t));
  if (!v || typeof v !== "object") return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = typeof x === "string" && TEXT_KEYS.has(k) ? t(x) : NESTED_KEYS.has(k) ? localizeValue(x, t) : x;
  return out;
}

export const localizeSection = (s: Section, t: Translate): Section => localizeValue(s, t) as Section;

const link = (l: { label: string; href: string }, t: Translate) => ({ ...l, label: t(l.label) });

/** The site settings shoppers read, translated (the store's name stays as it is). */
export function localizeSite(site: Site, t: Translate): Site {
  return {
    ...site,
    tagline: site.tagline && t(site.tagline),
    announcement: site.announcement && t(site.announcement),
    logo: site.logo && { ...site.logo, alt: site.logo.alt && t(site.logo.alt) },
    navigation: {
      header: site.navigation.header.map((l) => link(l, t)),
      footer: site.navigation.footer.map((c) => ({ heading: t(c.heading), links: c.links.map((l) => link(l, t)) })),
    },
    cart: {
      ...site.cart,
      title: t(site.cart.title),
      checkoutLabel: t(site.cart.checkoutLabel),
      emptyText: t(site.cart.emptyText),
      note: site.cart.note && t(site.cart.note),
      freeShippingMessage: t(site.cart.freeShippingMessage),
      freeShippingReachedMessage: t(site.cart.freeShippingReachedMessage),
    },
    thankYou: { heading: t(site.thankYou.heading), message: site.thankYou.message && t(site.thankYou.message) },
    reviews: { ...site.reviews, heading: t(site.reviews.heading) },
    wishlist: { ...site.wishlist, label: t(site.wishlist.label) },
    assistant: { ...site.assistant, name: t(site.assistant.name), greeting: site.assistant.greeting && t(site.assistant.greeting) },
    productSections: site.productSections.map((s) => localizeSection(s, t)),
  };
}

export const localizePage = (p: Page, t: Translate): Page => ({ ...p, title: t(p.title), description: p.description && t(p.description), sections: p.sections.map((s) => localizeSection(s, t)) });

/** Names, descriptions and features. Option names and values are translated where they're shown, since carts and stock match on the originals. */
export const localizeProduct = (p: CatalogProduct, t: Translate): CatalogProduct => ({
  ...p,
  name: t(p.name),
  description: p.description && t(p.description),
  features: p.features.map((f) => t(f)),
});

export const localizeForm = (f: SiteForm, t: Translate): SiteForm => ({
  ...f,
  submitLabel: t(f.submitLabel),
  successMessage: t(f.successMessage),
  consentLabel: f.consentLabel && t(f.consentLabel),
  fields: f.fields.map((x) => ({ ...x, label: t(x.label) })),
});

export const localizeCollection = (c: PublicCollection, t: Translate): PublicCollection => ({ ...c, label: t(c.label), labelSingular: t(c.labelSingular) });

// ---------- Checking machine translations ----------

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
/** The parts of HTML a translation must leave alone: tags, classes and links. */
const shape = (s: string) =>
  [...s.matchAll(/<\/?([a-z][\w-]*)|\s(?:class|href|src)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]?.toLowerCase() ?? m[2]).join("|");

/** Whether a translation kept the original's placeholders and markup, so it can't break the page. */
export function translationFits(source: string, translated: string): boolean {
  if (!translated.trim()) return false;
  if (placeholders(source) !== placeholders(translated)) return false;
  if (source.includes("<") && shape(source) !== shape(translated)) return false;
  return true;
}
