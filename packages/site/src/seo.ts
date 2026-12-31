import { formatMoney, priceLabel, unitsLeft, type CatalogProduct } from "./catalog.ts";
import type { Page, Section, Site } from "./schema.ts";

/**
 * Making the store readable by search engines and AI: JSON-LD structured data for every page,
 * plus the machine-readable files published at the site root:
 *
 *   /llms.txt        the store at a glance for AI assistants (llmstxt.org)
 *   /llms-full.txt   every page's text and every product's details, as Markdown
 *   /agents.md       how AI shopping agents should browse and send shoppers to buy
 *   /products.json   the catalogue: prices, variants, availability
 *   /sitemap.xml, /robots.txt
 *
 * `origin` is the live site's address (https://…); without it links stay relative.
 */

export const pagePath = (slug: string) => (slug === "home" ? "/" : `/${slug}`);
export const productPath = (p: CatalogProduct) => `/products/${p.slug}`;
const decimal = (minor: number, currency: string) => (["jpy", "krw", "vnd", "clp", "isk", "ugx"].includes(currency.toLowerCase()) ? String(minor) : (minor / 100).toFixed(2));
const abs = (origin: string, path: string) => (/^https?:\/\//.test(path) ? path : `${origin}${path}`);

// ---------- JSON-LD ----------

export function storeJsonLd(site: Site, origin: string): object[] {
  const store = {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    "@id": `${origin}/#store`,
    name: site.title,
    url: `${origin}/`,
    ...(site.tagline ? { description: site.tagline } : {}),
    ...(site.logo ? { logo: abs(origin, site.logo.src) } : {}),
    ...(site.social.length ? { sameAs: site.social } : {}),
    ...(site.email ? { email: site.email } : {}),
  };
  const website = { "@context": "https://schema.org", "@type": "WebSite", "@id": `${origin}/#website`, name: site.title, url: `${origin}/`, publisher: { "@id": `${origin}/#store` } };
  return [store, website];
}

function availability(stock: number | null) {
  return stock === 0 ? "https://schema.org/OutOfStock" : stock !== null && stock <= 5 ? "https://schema.org/LimitedAvailability" : "https://schema.org/InStock";
}

/** Option names schema.org understands directly; anything else becomes an additionalProperty. */
const KNOWN_PROPERTIES: Record<string, string> = { size: "size", colour: "color", color: "color", material: "material", pattern: "pattern" };

export function productJsonLd(p: CatalogProduct, site: Site, origin: string, rating: { value: number; count: number } | null = null): object[] {
  // Its reviews' average (from a records section on product pages), for search results' stars.
  const aggregateRating = rating ? { "@type": "AggregateRating", ratingValue: rating.value, reviewCount: rating.count, bestRating: 5, worstRating: 1 } : undefined;
  const url = abs(origin, productPath(p));
  const images = p.images.map((i) => abs(origin, i));
  const brand = { "@type": "Brand", name: site.title };
  const offer = (amount: number, stock: number | null, offerUrl = url) => ({
    "@type": "Offer",
    url: offerUrl,
    price: decimal(amount, p.currency),
    priceCurrency: p.currency.toUpperCase(),
    availability: p.trackInventory ? availability(stock) : "https://schema.org/InStock",
    seller: { "@id": `${origin}/#store` },
    ...(p.interval ? { priceSpecification: { "@type": "UnitPriceSpecification", price: decimal(amount, p.currency), priceCurrency: p.currency.toUpperCase(), billingDuration: 1, unitText: p.interval } } : {}),
  });
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Shop", item: abs(origin, "/shop") },
      { "@type": "ListItem", position: 2, name: p.name, item: url },
    ],
  };
  if (!p.variants.length) {
    return [
      { "@context": "https://schema.org", "@type": "Product", "@id": `${url}#product`, name: p.name, description: p.description || undefined, image: images, sku: p.id, url, brand, aggregateRating, offers: p.unitAmount != null ? offer(p.unitAmount, p.stock) : undefined },
      breadcrumbs,
    ];
  }
  // Variants: a ProductGroup whose members each have their own offer.
  return [
    {
      "@context": "https://schema.org",
      "@type": "ProductGroup",
      "@id": `${url}#product`,
      name: p.name,
      description: p.description || undefined,
      image: images,
      url,
      brand,
      aggregateRating,
      productGroupID: p.id,
      variesBy: p.options.map((o) => (KNOWN_PROPERTIES[o.name.toLowerCase()] ? `https://schema.org/${KNOWN_PROPERTIES[o.name.toLowerCase()]}` : o.name)),
      hasVariant: p.variants.map((v) => {
        const props: Record<string, string> = {};
        const extra: object[] = [];
        for (const [name, value] of Object.entries(v.options)) {
          const known = KNOWN_PROPERTIES[name.toLowerCase()];
          if (known) props[known] = value;
          else extra.push({ "@type": "PropertyValue", name, value });
        }
        return {
          "@type": "Product",
          name: `${p.name} (${v.label})`,
          sku: v.priceId,
          image: abs(origin, v.image ?? p.images[0] ?? ""),
          ...props,
          ...(extra.length ? { additionalProperty: extra } : {}),
          offers: offer(v.unitAmount, v.stock),
        };
      }),
    },
    breadcrumbs,
  ];
}

export function shopJsonLd(products: CatalogProduct[], origin: string): object[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "Shop",
      itemListElement: products.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: abs(origin, productPath(p)), name: p.name })),
    },
  ];
}

export function pageJsonLd(page: Page): object[] {
  const faqs = page.sections.filter((s): s is Extract<Section, { type: "faq" }> => s.type === "faq").flatMap((s) => s.items);
  if (!faqs.length) return [];
  return [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })),
    },
  ];
}

// ---------- Machine-readable files ----------

/** Crawlers that collect for AI models and assistants; search engines aren't in this list. */
const AI_CRAWLERS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "anthropic-ai", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "CCBot", "Bytespider", "meta-externalagent", "Amazonbot", "cohere-ai"];

export function robotsTxt(site: Site, origin: string): string {
  const lines = ["# The store's pages are open to search engines.", "User-agent: *", "Allow: /", "Disallow: /api/", ""];
  if (site.aiCrawlers === "block") {
    lines.push("# The store has chosen not to be read by AI crawlers and assistants.");
    for (const bot of AI_CRAWLERS) lines.push(`User-agent: ${bot}`, "Disallow: /", "");
  } else {
    lines.push("# AI assistants are welcome: see /llms.txt and /agents.md for a summary and how to help shoppers buy.", "");
  }
  if (origin) lines.push(`Sitemap: ${origin}/sitemap.xml`);
  return lines.join("\n") + "\n";
}

export function sitemapXml(pages: Page[], products: CatalogProduct[], origin: string, lastmod: string, otherLanguages: string[] = []): string {
  const paths = [...pages.map((p) => pagePath(p.slug)), "/shop", ...products.map(productPath)];
  // Each language's copy is listed too (it links its siblings with hreflang in the page itself).
  const urls = [...paths, ...otherLanguages.flatMap((l) => paths.map((u) => `/${l}${u === "/" ? "/" : u}`))];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(abs(origin, u))}</loc><lastmod>${lastmod}</lastmod></url>`).join("\n")}\n</urlset>\n`;
}

/** Plain text for Markdown files: no stray newlines, and the "]" / ")" that would break links escaped. */
const one = (s: string) => s.replace(/\s+/g, " ").trim();
const linkText = (s: string) => one(s).replace(/[[\]]/g, "");

function stockText(p: CatalogProduct): string {
  const left = unitsLeft(p);
  return left === null ? "" : left === 0 ? " Sold out." : left <= 5 ? ` Only ${left} left.` : "";
}

export function llmsTxt(site: Site, pages: Page[], products: CatalogProduct[], origin: string): string {
  const out = [`# ${linkText(site.title)}`, ""];
  if (site.tagline) out.push(`> ${one(site.tagline)}`, "");
  out.push(
    `${linkText(site.title)} is an online store. Prices are in ${(products[0]?.currency ?? site.currency).toUpperCase()}. Payment happens on Stripe Checkout; this site never asks for card details.`,
    "",
    "## Products",
    "",
  );
  if (!products.length) out.push("Nothing for sale right now.");
  for (const p of products) out.push(`- [${linkText(p.name)}](${abs(origin, productPath(p))}): ${priceLabel(p)}.${stockText(p)}${p.description ? ` ${one(p.description).slice(0, 200)}` : ""}`);
  out.push("", "## Pages", "", `- [Shop](${abs(origin, "/shop")}): every product`);
  for (const p of pages) out.push(`- [${linkText(p.title)}](${abs(origin, pagePath(p.slug))})${p.description ? `: ${one(p.description)}` : ""}`);
  out.push(
    "",
    "## For AI agents",
    "",
    `- [How to help shoppers here](${abs(origin, "/agents.md")}): finding products and sending a shopper to buy`,
    `- [Product catalogue (JSON)](${abs(origin, "/products.json")}): prices, variants and availability`,
    "",
    "## Optional",
    "",
    `- [Everything on this site as text](${abs(origin, "/llms-full.txt")})`,
    "",
  );
  return out.join("\n");
}

function sectionMarkdown(s: Section, products: CatalogProduct[], origin: string): string {
  const h = (t?: string) => (t ? `### ${one(t)}\n\n` : "");
  const link = (l?: { label: string; href: string }) => (l ? `\n\n[${linkText(l.label)}](${abs(origin, l.href)})` : "");
  switch (s.type) {
    case "promo":
      return `${h(s.heading)}${s.text ?? ""}${link(s.button)}`;
    case "products": {
      const byId = new Map(products.map((p) => [p.id, p]));
      const list = (s.productIds.length ? s.productIds.map((id) => byId.get(id)).filter((p) => p !== undefined) : products).slice(0, s.limit);
      return `${h(s.heading)}${list.map((p) => `- [${linkText(p.name)}](${abs(origin, productPath(p))}): ${priceLabel(p)}`).join("\n")}`;
    }
    case "categories":
      return `${h(s.heading)}${s.items.map((c) => `- [${linkText(c.title)}](${abs(origin, c.href)})`).join("\n")}`;
    case "features":
    case "incentives":
      return `${h("heading" in s ? s.heading : undefined)}${s.items.map((f) => `- **${one(f.title)}**${f.text ? `: ${one(f.text)}` : ""}`).join("\n")}`;
    case "image_text":
      return `${h(s.heading)}${s.body}${link(s.button)}`;
    case "testimonials":
      return `${h(s.heading)}${s.items.map((t) => `> ${one(t.quote)}\n> — ${one(t.author)}${t.rating ? ` (${t.rating}/5)` : ""}`).join("\n\n")}`;
    case "faq":
      return `${h(s.heading ?? "Questions")}${s.items.map((q) => `**${one(q.question)}**\n\n${q.answer}`).join("\n\n")}`;
    case "text":
      return `${h(s.heading)}${s.body}`;
    case "gallery":
      return h(s.heading);
    case "form":
      return `${h(s.heading)}${s.text ?? ""}\n\n(A sign-up form for people; agents shouldn't submit it.)`;
    case "custom":
      return one(s.html.replace(/<[^>]+>/g, " "));
    case "app":
      return ""; // rendered from an app at publish; not part of the page's own text
    case "records":
      return h(s.heading); // visitor-written records (reviews…) aren't the store's own words
  }
}

export function llmsFullTxt(site: Site, pages: Page[], products: CatalogProduct[], origin: string): string {
  const out = [`# ${linkText(site.title)}`, ""];
  if (site.tagline) out.push(`> ${one(site.tagline)}`, "");
  for (const page of pages) {
    out.push(`## ${one(page.title)}`, "", `URL: ${abs(origin, pagePath(page.slug))}`, "");
    for (const s of page.sections) {
      const md = sectionMarkdown(s, products, origin).trim();
      if (md) out.push(md, "");
    }
  }
  out.push("## Products", "");
  for (const p of products) {
    out.push(`### ${one(p.name)}`, "", `URL: ${abs(origin, productPath(p))}`, `Price: ${priceLabel(p)}.${stockText(p)}`, "");
    if (p.description) out.push(p.description, "");
    if (p.features.length) out.push(...p.features.map((f) => `- ${one(f)}`), "");
    if (p.variants.length) {
      out.push(`Options: ${p.options.map((o) => `${o.name} (${o.values.join(", ")})`).join("; ")}`, "");
      for (const v of p.variants) out.push(`- ${v.label}: ${formatMoney(v.unitAmount, p.currency)}${p.trackInventory ? (v.stock === 0 ? ", sold out" : v.stock !== null ? `, ${v.stock} left` : "") : ""}`);
      out.push("");
    }
  }
  return out.join("\n");
}

export function agentsMd(site: Site, origin: string): string {
  return `# ${linkText(site.title)}: guide for AI agents

This is an online store built with Open Sell. You're welcome to read it and help people shop here.

## Find products

- [/llms.txt](${abs(origin, "/llms.txt")}): the store and its products at a glance.
- [/products.json](${abs(origin, "/products.json")}): every product with its price, currency, options, variants and whether it's in stock. Prices are in minor units (cents) with a \`price\` string alongside.
- [/sitemap.xml](${abs(origin, "/sitemap.xml")}): every page. Product pages also carry schema.org Product data (JSON-LD).

## Help someone buy

- Send the shopper to the product page (\`url\` in products.json) so they can choose options and check out.
- A link to \`${abs(origin, "/cart/add/<id>")}\` adds an item to their cart when they open it, where \`<id>\` is a product's \`id\`, or a variant's \`id\` (\`<product>@<variant>\`) from products.json.
- Checkout happens on Stripe, with the shopper. Never enter payment details on someone's behalf, and don't call the store's /api routes: they only accept requests from the store's own pages.

## Be accurate

- Prices and stock change; check products.json or the product page before quoting them. Shipping and returns are described on the store's pages.
- Someone who has already ordered can check it at [/orders](${abs(origin, "/orders")}) with their email and the order number from their receipt; send them there rather than asking for those details yourself.
${site.email ? `- Questions about orders: ${site.email}\n` : ""}`;
}

/** The catalogue for agents and feeds. Public information only: what the product pages show. */
export function productsJson(site: Site, products: CatalogProduct[], origin: string) {
  return {
    store: { name: site.title, url: abs(origin, "/"), currency: (products[0]?.currency ?? site.currency).toLowerCase() },
    updated: new Date().toISOString().slice(0, 10),
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      url: abs(origin, productPath(p)),
      description: p.description,
      images: p.images.map((i) => abs(origin, i)),
      features: p.features,
      price: priceLabel(p),
      amount: p.unitAmount,
      currency: p.currency,
      interval: p.interval,
      available: unitsLeft(p) !== 0,
      options: p.options,
      variants: p.variants.map((v) => ({ id: `${p.id}@${v.priceId}`, options: v.options, price: formatMoney(v.unitAmount, p.currency), amount: v.unitAmount, available: !p.trackInventory || v.stock !== 0 })),
    })),
  };
}

/** JSON-LD as a script tag's content: `<` escaped so content can't close the tag. */
export const ldJson = (data: object) => JSON.stringify(data).replace(/</g, "\\u003c");
