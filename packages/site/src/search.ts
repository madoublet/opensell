import { plain, type RenderContext } from "./sections.ts";
import { intlLocale } from "./i18n.ts";
import { priceLabel, unitsLeft, type CatalogProduct } from "./catalog.ts";
import { cx, html, type Raw } from "./html.ts";
import { icon } from "./icons.ts";
import type { Page } from "./schema.ts";
import { container } from "./sections.ts";
import { pagePath, productPath } from "./seo.ts";

/** One searchable thing in /search.json. Paths are site-relative; the runtime adds the preview's base. */
export interface SearchEntry {
  kind: "product" | "page";
  title: string;
  url: string;
  text: string;
  image?: string;
  price?: string;
  available?: boolean;
}

/** Section fields that hold words a shopper might search for. */
const TEXT_KEYS = new Set(["heading", "text", "title", "body", "eyebrow", "question", "answer", "quote", "author", "detail", "html"]);

function words(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => words(v, out));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string") {
        if (TEXT_KEYS.has(k)) out.push(k === "html" ? v.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ") : v);
      } else words(v, out);
    }
  return out;
}

const squash = (parts: string[], max: number) => parts.join(" ").replace(/[#*_`[\]()]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** The search index: every product (name, description, features, options) and every content page. */
export function searchIndex(pages: Page[], products: CatalogProduct[], ctx: Pick<RenderContext, "t" | "lang"> = plain): SearchEntry[] {
  return [
    ...products.map((p) => ({
      kind: "product" as const,
      title: p.name,
      url: productPath(p),
      text: squash([p.description, ...p.features, ...p.options.flatMap((o) => [o.name, ...o.values])], 1500),
      image: p.images[0],
      price: priceLabel(p, ctx.t, intlLocale(ctx.lang)),
      available: unitsLeft(p) !== 0,
    })),
    ...pages.map((page) => ({ kind: "page" as const, title: page.title, url: pagePath(page.slug), text: squash([page.description ?? "", ...words(page.sections)], 3000) })),
  ];
}

/**
 * The search page. The form works without JavaScript (it reloads with ?q=); the runtime reads
 * /search.json, shows matches as you type and keeps ?q= in the address so results can be shared.
 */
export function searchPage(ctx: Pick<RenderContext, "t">): Raw {
  const { t } = ctx;
  return html`<div class="${cx(container, "py-12 sm:py-16")}" data-os-search>
    <h1 class="text-3xl sm:text-4xl">${t("Search")}</h1>
    <form action="/search" method="get" role="search" class="relative mt-8 max-w-2xl">
      <label for="os-search-q" class="sr-only">${t("Search the store")}</label>
      <span class="pointer-events-none absolute inset-y-0 left-4 flex items-center text-muted-fg">${icon("search", "size-5")}</span>
      <input id="os-search-q" data-os-search-input name="q" type="search" autocomplete="off" placeholder="${t("Search products and pages")}" autofocus
        class="w-full rounded-button border border-border bg-bg py-3.5 pr-4 pl-12 text-base text-fg placeholder:text-muted-fg focus:border-fg focus:outline-none [&::-webkit-search-cancel-button]:appearance-none">
    </form>
    <p data-os-search-status class="mt-6 text-sm text-muted-fg" aria-live="polite"></p>
    <div data-os-search-products class="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4" hidden></div>
    <div data-os-search-pages class="mt-12" hidden>
      <h2 class="font-sans text-sm font-semibold tracking-normal normal-case text-muted-fg">${t("Pages")}</h2>
      <ul data-os-search-page-list class="mt-3 divide-y divide-border border-y border-border"></ul>
    </div>
    <noscript><p class="mt-6 text-muted-fg">${t("Search needs JavaScript.")} <a href="/shop" class="underline">${t("Browse the shop")}</a></p></noscript>
  </div>`;
}
