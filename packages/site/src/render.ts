import { createHash } from "node:crypto";
import type { CatalogProduct } from "./catalog.ts";
import { buildCss, runtimeJs } from "./css.ts";
import { html } from "./html.ts";
import type { IslandContent } from "./islands.ts";
import { productRating, REVIEWS_SECTION, type PublicCollection } from "./records.ts";
import { document, notFoundPage, ordersPage, productData, productPage, shopPage, thankYouPage } from "./layout.ts";
import type { Page, Site } from "./schema.ts";
import { searchIndex, searchPage } from "./search.ts";
import { renderSection, type RenderContext, type SiteForm } from "./sections.ts";
import { agentsMd, llmsFullTxt, llmsTxt, pageJsonLd, pagePath, productJsonLd, productsJson, robotsTxt, shopJsonLd, sitemapXml, storeJsonLd } from "./seo.ts";
import { getTheme, type Theme } from "./themes.ts";
import { localizeCollection, localizeForm, localizePage, localizeProduct, localizeSite, RUNTIME_STRINGS, translator, type LanguageCode, type Translate, type Translations } from "./i18n.ts";

export interface SiteInput {
  site: Site;
  pages: Page[];
  products: CatalogProduct[];
  forms: SiteForm[];
  /** Installed apps' island renders (by islandKey), already validated and with images copied into media. */
  islands?: Map<string, IslandContent>;
  /** Custom data apps' published records, by app slug (only published fields; see records.ts). */
  collections?: Record<string, PublicCollection>;
  /** Translation tables for the site's other languages, by language code. */
  translations?: Partial<Record<string, Translations>>;
}

/** Every file of the built site, keyed by URL path ("/index.html", "/products/runner/index.html", "/assets/…"). */
export type BuiltSite = Map<string, string>;

export { pagePath };

/** Cloudflare's documented always-pass test keys, so forms work in Open Sell's preview. */
export const TURNSTILE_TEST = { siteKey: "1x00000000000000000000AA", secret: "1x0000000000000000000000000000000AA" };

/**
 * Renders the whole site: content pages, shop, product pages, search, thank-you, 404, the CSS and
 * the runtime. Each extra language (site.languages.others) is a full copy under /<code>/, built
 * from the same content through its translation table.
 */
export async function buildSite(input: SiteInput, opts: { minify?: boolean; base?: string; origin?: string } = {}): Promise<BuiltSite> {
  const base = opts.base ?? "";
  const origin = (opts.origin ?? "").replace(/\/+$/, "");
  const { site, pages, products } = input;
  const theme = getTheme(input.site.theme);
  const languages = siteLanguages(site);
  const docs: [string, string][] = [];
  const searches: [string, string][] = [];
  for (const lang of languages) {
    const t = translator(input.translations?.[lang]?.strings);
    const out = renderLanguage(input, { lang, t, languages, base, origin, theme });
    docs.push(...out.docs);
    searches.push(out.search);
  }

  const css = await buildCss(
    docs.map(([, d]) => d),
    theme,
    input.site.brand,
    opts.minify ?? true,
  );
  // Content-hashed file names: each publish has its own, so a page can never get another
  // version's stylesheet (even mid-rollout), and browsers can cache them for good.
  const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 10);
  const cssFile = `/assets/site.${hash(css)}.css`;
  const js = runtimeJs();
  const jsFile = `/assets/store.${hash(js)}.js`;
  const files: BuiltSite = new Map();
  for (const [file, d] of docs)
    files.set(file, d.replace(`href="${base}${CSS_PLACEHOLDER}"`, `href="${base}${cssFile}"`).replace(`src="${base}/assets/store.js"`, `src="${base}${jsFile}"`));
  files.set(cssFile, css);
  files.set(jsFile, js);
  // For search engines and AI assistants (see seo.ts).
  files.set("/robots.txt", robotsTxt(site, origin));
  files.set("/sitemap.xml", sitemapXml(pages, products, origin, new Date().toISOString().slice(0, 10), languages.slice(1)));
  files.set("/llms.txt", llmsTxt(site, pages, products, origin));
  files.set("/llms-full.txt", llmsFullTxt(site, pages, products, origin));
  files.set("/agents.md", agentsMd(site, origin));
  for (const [file, json] of searches) files.set(file, json);
  files.set("/products.json", JSON.stringify(productsJson(site, products, origin), null, 2));
  return files;
}

const CSS_PLACEHOLDER = "/assets/site.css"; // becomes /assets/site.<hash>.css once the CSS is known

/** The main language first, then the others (each once). */
export function siteLanguages(site: Site): LanguageCode[] {
  return [site.languages.main, ...site.languages.others.filter((l, i, all) => l !== site.languages.main && all.indexOf(l) === i)];
}

/**
 * Every text a language's copy of the site shows that its translation table could cover: content,
 * settings, products and the storefront's own wording. For the main language that's only the
 * storefront's wording (its content is shown as written).
 */
export function translatableTexts(input: SiteInput, lang: LanguageCode): string[] {
  const record = new Set<string>(RUNTIME_STRINGS);
  renderLanguage(input, { lang, t: translator({}, record), languages: siteLanguages(input.site), base: "", origin: "", theme: getTheme(input.site.theme) });
  return [...record];
}

interface LanguageBuild {
  lang: LanguageCode;
  t: Translate;
  languages: LanguageCode[];
  base: string;
  origin: string;
  theme: Theme;
}

/** One language's pages (under /<code>/ unless it's the main language) and its search index. */
function renderLanguage(raw: SiteInput, b: LanguageBuild): { docs: [string, string][]; search: [string, string] } {
  const { lang, t, base, origin, theme } = b;
  const main = lang === b.languages[0];
  const prefix = main ? "" : `/${lang}`;
  // The main language is shown as written; others go through the table (and the storefront's wording always does, for a non-English main language).
  const c = main ? (s: string) => s : t;
  const site = main ? raw.site : localizeSite(raw.site, c);
  const pages = main ? raw.pages : raw.pages.map((p) => localizePage(p, c));
  const products = main ? raw.products : raw.products.map((p) => localizeProduct(p, c));
  const forms = main ? raw.forms : raw.forms.map((f) => localizeForm(f, c));
  const collections = raw.collections && !main ? Object.fromEntries(Object.entries(raw.collections).map(([k, v]) => [k, localizeCollection(v, c)])) : raw.collections;
  const turnstile = site.turnstile;
  const turnstileKey = turnstile.enabled && turnstile.siteKey ? (base ? TURNSTILE_TEST.siteKey : turnstile.siteKey) : null;
  const ctx: RenderContext = { site, products, forms, turnstileKey, islands: raw.islands, collections, t, lang, prefix, languages: b.languages };
  const docs: [string, string][] = [];
  const doc = (path: string, file: string, title: string, body: ReturnType<typeof html>, extra: Partial<Parameters<typeof document>[1]> = {}) =>
    docs.push([`${prefix}${file}`, withBase(withPrefix(document(ctx, { title, path, theme, cssHref: CSS_PLACEHOLDER, base, origin, ...extra }, body), prefix), base)]);

  const store = storeJsonLd(site, origin);
  for (const page of pages) {
    const path = pagePath(page.slug);
    const firstImage = page.sections.map((s) => ("image" in s && s.image ? s.image.src : null)).find(Boolean) ?? undefined;
    doc(path, path === "/" ? "/index.html" : `${path}/index.html`, page.title, html`${page.sections.map((s, i) => renderSection(s, ctx, i))}`, {
      description: page.description,
      image: firstImage,
      jsonLd: [...(path === "/" ? store : []), ...pageJsonLd(page)],
    });
  }
  doc("/shop", "/shop/index.html", t("Shop"), shopPage(ctx), { jsonLd: shopJsonLd(products, origin) });
  for (const p of products) {
    const amount = p.unitAmount ?? p.variants[0]?.unitAmount;
    doc(`/products/${p.slug}`, `/products/${p.slug}/index.html`, p.name, productPage(ctx, p), {
      description: p.description.replace(/\s+/g, " ").slice(0, 160),
      data: { "os-product": productData(p, ctx) },
      image: p.images[0],
      ogType: "product",
      price: amount != null ? { amount: (amount / 100).toFixed(2), currency: p.currency.toUpperCase() } : undefined,
      jsonLd: productJsonLd(p, site, origin, productRating([...(site.reviews.enabled ? [REVIEWS_SECTION] : []), ...site.productSections], { collections, product: p })),
    });
  }
  doc("/search", "/search/index.html", t("Search"), searchPage(ctx), { noindex: true });
  doc("/orders", "/orders/index.html", t("Find your order"), ordersPage(ctx), { noindex: true });
  doc("/thank-you", "/thank-you/index.html", t("Thank you"), thankYouPage(ctx), { noindex: true });
  // Hosts serve one /404.html for every missing address, so only the main language has one.
  if (main) doc("/404", "/404.html", t("Page not found"), notFoundPage(ctx));
  return { docs, search: [`${prefix}/search.json`, JSON.stringify(searchIndex(pages, products, ctx))] };
}

/**
 * Points a translated page's own links at its language (/shop → /fr/shop). Files, the API, cart
 * links and the language switcher (links with hreflang) are left alone.
 */
function withPrefix(doc: string, prefix: string): string {
  if (!prefix) return doc;
  return doc.replace(/(?<!hreflang="[\w-]+" )\bhref="\/(?!\/|assets\/|media\/|api\/|cart\/add\/|llms|sitemap\.xml|robots\.txt|products\.json|agents\.md)/g, `href="${prefix}/`);
}

/** Points the site's own links and files at `base` (for the preview); a no-op when live. */
function withBase(doc: string, base: string): string {
  if (!base) return doc;
  return doc.replace(/\b(href|src|action|data-os-gallery-thumb)="\/(?!\/)/g, `$1="${base}/`).replace(/"image":"\/(?!\/)/g, `"image":"${base}/`);
}
