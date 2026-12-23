import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Block, EmDashContent } from "@opensell/data";

/**
 * Open Sell's default "Store" theme, layered on EmDash's marketing template when Open Sell
 * creates a site: a minimal retail stylesheet, Geist headlines, store page blocks, and
 * starter content (home with featured products, menus, contact page).
 */

/** Page blocks the storefront kit renders (components in storefront/src/components/opensell). */
export const STORE_BLOCK_TYPES = [
  {
    def: {
      slug: "opensell_products",
      label: "Products",
      description: "A grid of products from your Stripe catalog, with add-to-cart buttons",
      icon: "shopping-bag",
      category: "Open Sell",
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
    component: { name: "OpenSellProducts", path: "./opensell/ProductsBlock.astro" },
  },
  {
    def: {
      slug: "opensell_form",
      label: "Form",
      description: "A sign-up or enquiry form that saves into one of your Open Sell apps",
      icon: "clipboard-text",
      category: "Open Sell",
      fields: [
        { slug: "headline", label: "Headline", type: "string" },
        { slug: "form", label: "Form (its ID in Open Sell)", type: "string", required: true },
        { slug: "body", label: "Intro text (leave a blank line between paragraphs)", type: "text" },
        { slug: "anchor_id", label: "Anchor ID (for links like /#signup)", type: "string" },
      ],
    },
    component: { name: "OpenSellForm", path: "./opensell/FormBlock.astro" },
  },
  {
    def: {
      slug: "opensell_html",
      label: "Custom design",
      description: "A one-off section designed in HTML and CSS, for layouts no other block covers",
      icon: "code",
      category: "Open Sell",
      fields: [
        { slug: "label", label: "Name (shown in the editor, e.g. Split hero)", type: "string" },
        { slug: "html", label: "HTML", type: "text", required: true },
        { slug: "css", label: "CSS (scoped to this section)", type: "text" },
        { slug: "anchor_id", label: "Anchor ID (for links like /#story)", type: "string" },
      ],
    },
    component: { name: "OpenSellHtml", path: "./opensell/HtmlBlock.astro" },
  },
] as const;

export interface Carry {
  title?: string | null;
  tagline?: string | null;
  heroHeadline?: string;
  heroSubheadline?: string;
  formBlock?: Block; // an existing opensell_form block to keep on the new home page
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
      _type: "opensell_products",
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
  await upsertPage(content, "home", "Home", home);

  await upsertPage(content, "contact", "Contact", [
        {
          _type: "marketing_hero",
          _version: 1,
          _key: key("contact-hero"),
          headline: "Get in touch",
          subheadline: "Questions about an order, sizing or anything else? We usually reply within one business day.",
          centered: true,
        },
      ]).catch(() => {});
  await content.deletePage("pricing").catch(() => {}); // the template's SaaS pricing page

  await applyMenus(content, siteDir, storeMenus(Boolean(carry.formBlock)));
}

/** Saves a page, creating it if the site doesn't have it (a fresh site without sample content has no pages). */
async function upsertPage(content: EmDashContent, slug: string, title: string, blocks: Block[]) {
  const exists = (await content.listPages()).some((p) => p.slug === slug);
  if (exists) await content.savePage(slug, { title, blocks });
  else await content.createPage({ slug, title, blocks });
}

/** Registers the kit's page blocks (products grid, forms, custom design) with EmDash and allows them on pages. */
export async function registerStoreBlocks(content: EmDashContent, log: (line: string) => void) {
  for (const { def } of STORE_BLOCK_TYPES) {
    try {
      await content.ensureBlockType(def as unknown as Parameters<EmDashContent["ensureBlockType"]>[0]);
      await content.allowBlockType("pages", "content", def.slug);
    } catch (err) {
      log(`Couldn't add the ${def.label} block type: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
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
