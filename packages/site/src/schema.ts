import { z } from "zod";
import { LANGUAGE_CODES, LanguageCodeSchema } from "./i18n.ts";

/**
 * The store's website as data. Open Sell keeps it as JSON files in a site folder (`site.json`
 * plus `pages/<slug>.json`), renders it to static HTML with one compiled Tailwind stylesheet,
 * and publishes that. Pages are lists of typed sections the assistant fills in; `custom` is
 * the escape hatch for anything the typed sections can't do.
 */

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "lowercase letters, digits and dashes");
const text = z.string().max(2000);
/** A link: a site path ("/shop", "/products/runner", "#faq") or an https:// / mailto: address. */
const href = z.string().regex(/^(\/[^\s]*|#[\w-]+|https:\/\/[^\s]+|mailto:[^\s]+|tel:[^\s]+)$/, "a site path, #anchor, https://, mailto: or tel: link");
/** An image: a site media path ("/media/…") or an https:// URL (e.g. a Stripe product image). */
const imageSrc = z.string().regex(/^(\/media\/[\w.\-/]+|https:\/\/[^\s]+)$/, "/media/… or an https:// URL");
export const ImageSchema = z.object({ src: imageSrc, alt: z.string().max(300).default("") });
export const LinkSchema = z.object({ label: z.string().min(1).max(80), href });
/** Icon names from the Lucide set, kebab-case (e.g. "truck", "refresh-cw", "shield-check"). */
const icon = z.string().regex(/^[a-z0-9-]{1,40}$/).optional();

const base = { id };

export const PromoSection = z.object({
  ...base,
  type: z.literal("promo"),
  eyebrow: z.string().max(80).optional(),
  heading: z.string().min(1).max(160),
  text: text.optional(),
  button: LinkSchema.optional(),
  secondaryButton: LinkSchema.optional(),
  image: ImageSchema.optional(),
  /** split: text beside the image; overlay: text over a full-width image; centered: text only. */
  layout: z.enum(["split", "overlay", "centered"]).default("split"),
  tone: z.enum(["light", "dark", "brand"]).default("light"),
});

export const ProductsSection = z.object({
  ...base,
  type: z.literal("products"),
  heading: z.string().max(160).optional(),
  text: text.optional(),
  /** Product ids in display order; empty means every active product, newest first. */
  productIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{4,64}$/)).max(24).default([]),
  limit: z.number().int().min(1).max(24).default(8),
  columns: z.number().int().min(2).max(4).default(4),
  link: LinkSchema.optional(),
});

export const CategoriesSection = z.object({
  ...base,
  type: z.literal("categories"),
  heading: z.string().max(160).optional(),
  items: z.array(z.object({ title: z.string().min(1).max(80), image: ImageSchema, href })).min(1).max(6),
});

export const FeaturesSection = z.object({
  ...base,
  type: z.literal("features"),
  heading: z.string().max(160).optional(),
  text: text.optional(),
  items: z.array(z.object({ title: z.string().min(1).max(100), text: text.optional(), icon })).min(1).max(8),
  /** grid: cards in columns; list: icon rows, good for "why us" beside nothing else. */
  layout: z.enum(["grid", "list"]).default("grid"),
});

/** Shipping, returns, guarantees: short reassurance in a row. */
export const IncentivesSection = z.object({
  ...base,
  type: z.literal("incentives"),
  items: z.array(z.object({ title: z.string().min(1).max(80), text: z.string().max(200).optional(), icon })).min(1).max(4),
  tone: z.enum(["light", "muted"]).default("muted"),
});

export const ImageTextSection = z.object({
  ...base,
  type: z.literal("image_text"),
  heading: z.string().min(1).max(160),
  /** Markdown: paragraphs, **bold**, *italic*, [links](/path), and "- " lists. */
  body: z.string().max(5000),
  image: ImageSchema,
  imageSide: z.enum(["left", "right"]).default("right"),
  button: LinkSchema.optional(),
});

export const TestimonialsSection = z.object({
  ...base,
  type: z.literal("testimonials"),
  heading: z.string().max(160).optional(),
  items: z.array(z.object({ quote: z.string().min(1).max(600), author: z.string().min(1).max(80), detail: z.string().max(80).optional(), rating: z.number().int().min(1).max(5).optional() })).min(1).max(6),
});

export const FaqSection = z.object({
  ...base,
  type: z.literal("faq"),
  heading: z.string().max(160).optional(),
  items: z.array(z.object({ question: z.string().min(1).max(200), answer: z.string().min(1).max(2000) })).min(1).max(20),
});

export const TextSection = z.object({
  ...base,
  type: z.literal("text"),
  heading: z.string().max(160).optional(),
  /** Markdown, as in image_text. */
  body: z.string().max(20000),
  align: z.enum(["left", "center"]).default("left"),
});

export const GallerySection = z.object({
  ...base,
  type: z.literal("gallery"),
  heading: z.string().max(160).optional(),
  images: z.array(ImageSchema).min(1).max(12),
});

/** A website form (sign-ups, enquiries) defined in Open Sell; submissions land in custom data. */
export const FormSection = z.object({
  ...base,
  type: z.literal("form"),
  formId: z.string().min(1).max(64),
  heading: z.string().max(160).optional(),
  text: text.optional(),
});

/** Anything the typed sections can't do: HTML styled with Tailwind classes (scripts and handlers are removed). */
export const CustomSection = z.object({
  ...base,
  type: z.literal("custom"),
  html: z.string().max(50000),
});

/** Content from an installed app (docs/apps.md), rendered by Open Sell at publish from the app's island. */
const appId = z.string().regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/, "an app id like com.example.reviews");
const islandId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
export const AppSection = z.object({
  ...base,
  type: z.literal("app"),
  app: appId,
  island: islandId,
});

/**
 * Records a custom data app publishes (its `publish` setting: e.g. approved reviews), built into
 * the page. On a product page, `productField` keeps only that product's records.
 */
const fieldSlug = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
export const RecordsSection = z.object({
  ...base,
  type: z.literal("records"),
  app: fieldSlug.describe("The custom app's slug; it must publish records"),
  heading: z.string().max(160).optional(),
  text: text.optional(),
  layout: z.enum(["reviews", "cards", "list"]).default("cards").describe("reviews: star ratings with an average; cards: a grid; list: one per row"),
  show: z
    .object({
      title: fieldSlug.optional().describe("Field shown as each record's title"),
      body: fieldSlug.optional().describe("Field shown as its main text"),
      rating: fieldSlug.optional().describe("A 1–5 number or select field, shown as stars"),
      image: fieldSlug.optional().describe("A url field holding an image address"),
      meta: z.array(fieldSlug).max(4).default([]).describe("Small details under it, e.g. the reviewer's name"),
      date: z.boolean().default(false).describe("Show when it was added"),
    })
    .default({ meta: [], date: false }),
  productField: fieldSlug.optional().describe("A product field: on product pages only that product's records show"),
  limit: z.number().int().min(1).max(60).default(12),
  empty: z.string().max(200).default("Nothing here yet.").describe("Shown when there are no records"),
});

export const SectionSchema = z.discriminatedUnion("type", [
  PromoSection,
  ProductsSection,
  CategoriesSection,
  FeaturesSection,
  IncentivesSection,
  ImageTextSection,
  TestimonialsSection,
  FaqSection,
  TextSection,
  GallerySection,
  FormSection,
  CustomSection,
  AppSection,
  RecordsSection,
]);
export type Section = z.infer<typeof SectionSchema>;
export type SectionType = Section["type"];

export const PageSchema = z.object({
  /** "home" is the front page (/); others are served at /<slug>. */
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/),
  title: z.string().min(1).max(120),
  description: z.string().max(300).default(""),
  sections: z.array(SectionSchema).max(40).default([]),
});
export type Page = z.infer<typeof PageSchema>;

/** Built-in reviews: the managed custom data app and website form they live in (Open Sell owns both). */
export const REVIEWS_APP = "store_reviews";
export const REVIEWS_FORM = "store-reviews";

/** Paths the site generates itself, so pages can't use them. */
/** Language codes too: /fr/… is the French site. */
export const RESERVED_SLUGS = ["shop", "products", "cart", "api", "media", "assets", "thank-you", "404", "wishlist", "orders", "search", "data", "translations", ...LANGUAGE_CODES];

export const BrandSchema = z.object({
  primary: z.string().nullable().default(null), // buttons and highlights
  primaryText: z.string().nullable().default(null), // text on buttons
  background: z.string().nullable().default(null),
  surface: z.string().nullable().default(null), // quiet panels: incentive rows, image placeholders, testimonials
  text: z.string().nullable().default(null),
  accent: z.string().nullable().default(null),
  radius: z.enum(["none", "small", "medium", "large", "full"]).nullable().default(null),
});
export type Brand = z.infer<typeof BrandSchema>;

/** Countries Stripe Checkout can collect a shipping address in (ISO 3166-1 alpha-2). */
export const SHIPPING_COUNTRIES = "AC AD AE AF AG AI AL AM AO AQ AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VN VU WF WS XK YE YT ZA ZM ZW".split(" ");

export const CartSettingsSchema = z.object({
  title: z.string().max(60).default("Your cart"),
  checkoutLabel: z.string().max(40).default("Check out"),
  emptyText: z.string().max(200).default("Your cart is empty."),
  note: z.string().max(200).default("Shipping and taxes are calculated at checkout."),
  /** Open the drawer when something is added (otherwise only the count changes). */
  openOnAdd: z.boolean().default(true),
  /** Show progress towards free shipping over this amount (minor units); null hides it. Set the actual rate in Stripe. */
  freeShippingThreshold: z.number().int().positive().nullable().default(null),
  /** {amount} is what's left to spend, {threshold} the goal. */
  freeShippingMessage: z.string().max(120).default("You're {amount} away from free shipping"),
  freeShippingReachedMessage: z.string().max(120).default("You've got free shipping"),
  /** Countries checkout asks for a shipping address in (ISO codes like "US"); empty doesn't ask. Only when something in the cart ships. */
  shipTo: z.array(z.string().refine((c) => SHIPPING_COUNTRIES.includes(c), "Use a two-letter country code Stripe ships to, like US")).max(250).default([]),
  /** Checkout shows "Add promotion code", for the store's discount codes (made in Discounts or Stripe). */
  discountCodes: z.boolean().default(true),
  /** Stripe Adaptive Pricing: shoppers abroad see and pay the price in their own currency at checkout (Stripe converts; the site keeps showing the store's currency). */
  localCurrency: z.boolean().default(false),
});

export const AssistantSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  name: z.string().min(1).max(40).default("Shopping assistant"),
  greeting: z.string().max(300).default("Hi! Ask me anything about our products, sizes, shipping or returns."),
  /** Extra things the merchant wants it to know or do ("Our shoes run half a size small"). */
  instructions: z.string().max(2000).default(""),
  /** An OpenRouter model id. The default was the cheapest that handled every shopper scenario we tried
   * (products, sizes, cart, orders, refusing off-topic and injected instructions) as well as Claude Haiku, at about a quarter of the cost. */
  model: z.string().min(3).max(100).regex(/^[\w.-]+\/[\w.:-]+$/, "Use an OpenRouter model id, like deepseek/deepseek-v4.1-flash-1214").default("deepseek/deepseek-v4.1-flash-1214"),
  /** Most shopper messages it answers per day (a spending cap); then it suggests the contact page. */
  dailyLimit: z.number().int().min(1).max(10000).default(200),
});
export type AssistantSettings = z.infer<typeof AssistantSettingsSchema>;

export const SiteSchema = z.object({
  title: z.string().min(1).max(80),
  tagline: z.string().max(200).default(""),
  logo: ImageSchema.nullable().default(null),
  /** The browser-tab icon: a 32px icon plus a 180px one for phone home screens (Open Sell makes
   * both from one uploaded image). null uses the store's initial in the theme's colours. */
  favicon: z.object({ icon: imageSrc, appleTouch: imageSrc }).nullable().default(null),
  /** Cloudflare Turnstile on website forms (spam protection). The secret key never lives here:
   * Open Sell keeps it with the publish settings and gives it to the Worker. */
  turnstile: z.object({ enabled: z.boolean().default(false), siteKey: z.string().max(100).nullable().default(null) }).default({ enabled: false, siteKey: null }),
  /** The shopping assistant: a chat on every page that answers questions about the store, using an
   * OpenRouter model. The OpenRouter key never lives here: Open Sell keeps it and gives it to the Worker. */
  assistant: AssistantSettingsSchema.default(AssistantSettingsSchema.parse({})),
  /** Sections on every product page, below the details (e.g. its reviews and a review form). A
   * records section with a productField shows only that product's records; a form's product field
   * is filled in with the product and hidden. */
  productSections: z.array(SectionSchema).max(6).default([]),
  /** Product reviews, built in: stars and approved reviews on product pages, and a review form
   * (spam-checked like every form, with Turnstile when it's on). Reviews are kept in Open Sell's
   * managed Reviews data (REVIEWS_APP); with `moderate`, each waits for approval. */
  reviews: z
    .object({ enabled: z.boolean().default(false), moderate: z.boolean().default(true), heading: z.string().min(1).max(60).default("Reviews") })
    .default({ enabled: false, moderate: true, heading: "Reviews" }),
  /** A wishlist kept in each shopper's browser (there are no shopper accounts): a heart on product
   * pages, and a slide-out panel from the header, like the cart. */
  wishlist: z.object({ enabled: z.boolean().default(false), label: z.string().min(1).max(30).default("Wishlist") }).default({ enabled: false, label: "Wishlist" }),
  /** Installed apps' islands shown on every product page, below the details, in this order. */
  productIslands: z.array(z.object({ app: appId, island: islandId })).max(6).default([]),
  /** A short line above the header ("Free shipping over $75"); null for none. */
  announcement: z.string().max(140).nullable().default(null),
  theme: z.string().default("minimal"),
  brand: BrandSchema.default(BrandSchema.parse({})),
  navigation: z
    .object({
      header: z.array(LinkSchema).max(8).default([]),
      footer: z.array(z.object({ heading: z.string().min(1).max(40), links: z.array(LinkSchema).max(8) })).max(4).default([]),
    })
    .default({ header: [], footer: [] }),
  cart: CartSettingsSchema.default(CartSettingsSchema.parse({})),
  /** The page shoppers land on after paying (the order summary is added below it). */
  thankYou: z
    .object({
      heading: z.string().min(1).max(120).default("Thank you for your order"),
      message: z.string().max(600).default("We've emailed your receipt and we'll let you know when it's on its way."),
    })
    .default({ heading: "Thank you for your order", message: "We've emailed your receipt and we'll let you know when it's on its way." }),
  /** Whether AI crawlers and assistants (GPTBot, ClaudeBot, PerplexityBot…) may read the site. Search engines are always allowed. */
  aiCrawlers: z.enum(["allow", "block"]).default("allow"),
  /** The store's social profiles (https://…), linked in structured data so search and AI can tell it's the same business. */
  social: z.array(z.string().regex(/^https:\/\/[^\s]+$/)).max(8).default([]),
  /** Contact email shown to AI agents and in structured data. */
  email: z.email().nullable().default(null),
  /** The site's language (what it's written in) and the other languages it's offered in, each at /<code>/. With `auto`, Open Sell translates changed text when it publishes. */
  languages: z
    .object({ main: LanguageCodeSchema.default("en"), others: z.array(LanguageCodeSchema).max(10).default([]), auto: z.boolean().default(true) })
    .default({ main: "en", others: [], auto: true }),
  /** The ISO currency products are shown in when Stripe has none (e.g. "usd"). */
  currency: z.string().length(3).default("usd"),
});
export type Site = z.infer<typeof SiteSchema>;
