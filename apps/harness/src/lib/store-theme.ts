import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Block, EmDashContent } from "@storerig/data";

/**
 * StoreRig's default "Store" theme, layered on EmDash's marketing template when StoreRig
 * creates a site: a minimal retail stylesheet, Geist headlines, store page blocks, and
 * starter content (home with featured products, menus, contact page).
 */

/** Page blocks the storefront kit renders (components in storefront/src/components/storerig). */
export const STORE_BLOCK_TYPES = [
  {
    def: {
      slug: "storerig_products",
      label: "Products",
      description: "A grid of products from your Stripe catalog, with add-to-cart buttons",
      icon: "shopping-bag",
      category: "StoreRig",
      fields: [
        { slug: "headline", label: "Headline", type: "string" },
        { slug: "subheadline", label: "Subheadline", type: "text" },
        { slug: "products", label: "Product IDs, comma-separated (leave empty for the newest)", type: "string" },
        { slug: "limit", label: "How many (when no IDs are given)", type: "integer", validation: { min: 1, max: 24 } },
        { slug: "columns", label: "Columns", type: "select", validation: { options: ["2", "3", "4"] } },
        { slug: "link_label", label: "Link text (e.g. Shop all)", type: "string" },
        { slug: "link_url", label: "Link (starts with /, https:// or #)", type: "url" },
        { slug: "anchor_id", label: "Anchor ID (for links like /#featured)", type: "string" },
      ],
    },
    component: { name: "StoreRigProducts", path: "./storerig/ProductsBlock.astro" },
  },
  {
    def: {
      slug: "storerig_form",
      label: "Form",
      description: "A sign-up or enquiry form that saves into one of your StoreRig apps",
      icon: "clipboard-text",
      category: "StoreRig",
      fields: [
        { slug: "headline", label: "Headline", type: "string" },
        { slug: "form", label: "Form (its ID in StoreRig)", type: "string", required: true },
        { slug: "body", label: "Intro text (leave a blank line between paragraphs)", type: "text" },
        { slug: "anchor_id", label: "Anchor ID (for links like /#signup)", type: "string" },
      ],
    },
    component: { name: "StoreRigForm", path: "./storerig/FormBlock.astro" },
  },
  {
    def: {
      slug: "storerig_html",
      label: "Custom design",
      description: "A one-off section designed in HTML and CSS, for layouts no other block covers",
      icon: "code",
      category: "StoreRig",
      fields: [
        { slug: "label", label: "Name (shown in the editor, e.g. Split hero)", type: "string" },
        { slug: "html", label: "HTML", type: "text", required: true },
        { slug: "css", label: "CSS (scoped to this section)", type: "text" },
        { slug: "anchor_id", label: "Anchor ID (for links like /#story)", type: "string" },
      ],
    },
    component: { name: "StoreRigHtml", path: "./storerig/HtmlBlock.astro" },
  },
] as const;

export interface Carry {
  title?: string | null;
  tagline?: string | null;
  heroHeadline?: string;
  heroSubheadline?: string;
  formBlock?: Block; // an existing storerig_form block to keep on the new home page
}

const key = (name: string) => `sr-${name}`;

/** Store starter content. Replaces the template's sample pages and menus. */
export async function seedStoreContent(content: EmDashContent, siteDir: string, carry: Carry, storeName: string) {
  const title = carry.title || storeName;
  await content.updateSettings({ title, tagline: carry.tagline || "Thoughtfully made goods, shipped to your door." });

  const home: Block[] = [
    {
      _type: "marketing_hero",
      _version: 1,
      _key: key("hero"),
      eyebrow: "New arrivals",
      eyebrow_url: "/shop",
      headline: carry.heroHeadline || `Welcome to ${title}.`,
      subheadline: carry.heroSubheadline || "Everyday essentials, made well and priced fairly. Free returns on every order.",
      primary_cta_label: "Shop all",
      primary_cta_url: "/shop",
    },
    {
      _type: "storerig_products",
      _version: 1,
      _key: key("featured"),
      headline: "Featured",
      link_label: "Shop all",
      link_url: "/shop",
      limit: 8,
      columns: "4",
      anchor_id: "featured",
    },
    ...(carry.formBlock ? [{ ...carry.formBlock, _key: key("signup"), anchor_id: carry.formBlock.anchor_id ?? "signup" }] : []),
    {
      _type: "marketing_features",
      _version: 1,
      _key: key("why"),
      eyebrow: "Why shop with us",
      headline: "The details, taken care of.",
      features: [
        { icon: "lock", title: "Secure checkout", description: "Pay safely with Stripe. Cards, Apple Pay and Google Pay accepted." },
        { icon: "clock", title: "Fast dispatch", description: "Orders placed before 2pm ship the same day." },
        { icon: "check", title: "Free returns", description: "Changed your mind? Send it back within 30 days." },
      ],
      anchor_id: "why",
    },
    {
      _type: "marketing_faq",
      _version: 1,
      _key: key("faq"),
      headline: "Questions, answered",
      items: [
        { question: "How long does shipping take?", answer: "Most orders arrive in 3–5 business days. You'll get tracking by email as soon as yours ships." },
        { question: "What's your returns policy?", answer: "Return unused items within 30 days for a full refund. Just reply to your order email to start a return." },
        { question: "Which payment methods do you accept?", answer: "All major cards, Apple Pay and Google Pay, processed securely by Stripe." },
      ],
      anchor_id: "faq",
    },
    {
      _type: "marketing_cta",
      _version: 1,
      _key: key("cta"),
      headline: "Find your next favourite.",
      body: "New pieces land regularly. Browse the full collection.",
      primary_cta_label: "Shop the collection",
      primary_cta_url: "/shop",
    },
  ];
  await content.savePage("home", { title: "Home", blocks: home });

  await content
    .savePage("contact", {
      title: "Contact",
      blocks: [
        {
          _type: "marketing_hero",
          _version: 1,
          _key: key("contact-hero"),
          headline: "Get in touch",
          subheadline: "Questions about an order, sizing or anything else? We usually reply within one business day.",
          centered: true,
        },
      ],
    })
    .catch(() => {});
  await content.deletePage("pricing").catch(() => {}); // the template's SaaS pricing page

  await applyMenus(content, siteDir, storeMenus(Boolean(carry.formBlock)));
}

export interface MenuDef {
  name: string;
  label?: string;
  items: { label: string; url: string; cssClasses?: string }[];
}

export function storeMenus(hasSignup: boolean): MenuDef[] {
  return [
    {
      name: "primary",
      items: [
        { label: "Shop", url: "/shop" },
        ...(hasSignup ? [{ label: "Drops", url: "/#signup" }] : []),
        { label: "FAQ", url: "/#faq" },
        { label: "Contact", url: "/contact" },
      ],
    },
    { name: "footer_product", label: "Shop", items: [{ label: "All products", url: "/shop" }, { label: "Featured", url: "/#featured" }] },
    { name: "footer_company", label: "Help", items: [{ label: "FAQ", url: "/#faq" }, { label: "Contact", url: "/contact" }] },
    { name: "footer_support", label: "Store", items: [{ label: "Why shop with us", url: "/#why" }] },
  ];
}

/**
 * Sets menus through the API *and* in the site's seed/seed.json. EmDash re-applies seed
 * menus' items when it starts, so a menu changed only through the API reverts on the
 * next restart (e.g. a theme switch). Any future menu editing must do the same.
 */
export async function applyMenus(content: EmDashContent, siteDir: string, menus: MenuDef[]) {
  for (const m of menus) await content.setMenu(m.name, m);
  const seedPath = join(siteDir, "seed/seed.json");
  if (!existsSync(seedPath)) return;
  const seed = JSON.parse(readFileSync(seedPath, "utf8")) as { menus?: { name: string; label: string; items: unknown[] }[] };
  for (const m of menus) {
    const entry = seed.menus?.find((x) => x.name === m.name);
    if (!entry) continue;
    if (m.label) entry.label = m.label;
    entry.items = m.items.map((i) => ({ type: "custom", label: i.label, url: i.url, ...(i.cssClasses ? { cssClasses: i.cssClasses } : {}) }));
  }
  writeFileSync(seedPath, JSON.stringify(seed, null, "\t") + "\n");
}
