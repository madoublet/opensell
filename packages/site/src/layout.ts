import { formatMoney, priceLabel, unitsLeft, type CatalogProduct } from "./catalog.ts";
import { intlLocale, LANGUAGES, localizeSection, RUNTIME_STRINGS } from "./i18n.ts";
import { cx, html, raw, type Raw } from "./html.ts";
import { icon } from "./icons.ts";
import { markdown } from "./markdown.ts";
import { islandKey, renderIsland } from "./islands.ts";
import { averageRating, renderRecords, REVIEWS_SECTION, sectionRecords, stars } from "./records.ts";
import { REVIEWS_FORM } from "./schema.ts";
import { container, productGrid, renderForm, renderSection, type RenderContext } from "./sections.ts";
import { ldJson } from "./seo.ts";
import { getTheme, type Theme } from "./themes.ts";

export interface DocumentOptions {
  /** A path prefix the site is served under (Open Sell's preview uses /site); "" when live. */
  base?: string;
  title: string;
  description?: string;
  path: string;
  theme: Theme;
  cssHref: string;
  /** Extra JSON the runtime reads (e.g. a product's variants), keyed by element id. */
  data?: Record<string, unknown>;
  /** The live site's address (https://…), for canonical and social links; "" in the preview. */
  origin?: string;
  /** Social preview image (a site path or https URL). */
  image?: string;
  ogType?: "website" | "product";
  /** schema.org structured data for this page (JSON-LD). */
  jsonLd?: object[];
  /** Keep this page out of search results (e.g. the thank-you page). */
  noindex?: boolean;
  /** Product price for social previews. */
  price?: { amount: string; currency: string };
}

/** The full page: head, announcement, header, main, footer, cart drawer and the runtime script. */
export function document(ctx: RenderContext, opts: DocumentOptions, main: Raw): string {
  const { site } = ctx;
  const title = opts.path === "/" ? site.title : `${opts.title} · ${site.title}`;
  return (
    "<!doctype html>" +
    html`<html lang="${ctx.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${opts.description || site.tagline ? html`<meta name="description" content="${opts.description || site.tagline}">` : ""}
${opts.noindex ? html`<meta name="robots" content="noindex">` : ""}
${head(ctx, opts, title)}
${opts.theme.fonts.google ? html`<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${opts.theme.fonts.google}">` : ""}
<link rel="stylesheet" href="${opts.cssHref}">
<script src="/assets/store.js" defer></script>
${/class="cf-turnstile[" ]/.test(main.value) ? html`<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}
</head>
<body class="flex min-h-dvh flex-col bg-bg font-sans text-fg">
${site.announcement ? html`<div class="bg-dark px-4 py-2.5 text-center text-sm font-medium text-dark-fg">${site.announcement}</div>` : ""}
${header(ctx, opts.path, opts.theme)}
<main class="flex-1">${main}</main>
${footer(ctx)}
${cartDrawer(ctx)}
${ctx.site.wishlist.enabled ? wishlistDrawer(ctx) : ""}
${site.assistant.enabled ? assistantChat(ctx) : ""}
<script type="application/json" id="os-config">${raw(
      json({
        currency: site.currency,
        base: opts.base ?? "",
        lang: ctx.lang,
        prefix: ctx.prefix,
        locale: intlLocale(ctx.lang),
        // The storefront script's wording in this language (none needed for English as written).
        ...(ctx.lang !== "en" ? { ui: Object.fromEntries(RUNTIME_STRINGS.map((s) => [s, ctx.t(s)]).filter(([a, b]) => a !== b)) } : {}),
        cart: { openOnAdd: site.cart.openOnAdd, goal: site.cart.freeShippingThreshold, goalMessage: site.cart.freeShippingMessage, goalReached: site.cart.freeShippingReachedMessage },
        ...(site.assistant.enabled ? { assistant: { greeting: site.assistant.greeting } } : {}),
      }),
    )}</script>
${Object.entries(opts.data ?? {}).map(([id, value]) => html`<script type="application/json" id="${id}">${raw(json(value))}</script>`)}
</body>
</html>`.value
  );
}

/** Canonical URL, social previews, AI-readable links and the page's JSON-LD. */
function head(ctx: RenderContext, opts: DocumentOptions, title: string): Raw {
  const origin = opts.origin ?? "";
  const at = (prefix: string) => `${prefix}${opts.path === "/" ? "/" : opts.path}`;
  const url = origin ? `${origin}${at(ctx.prefix)}` : "";
  // Each language's copy of this page, so search engines show shoppers theirs. hreflang before href: links in this form keep their address (see withPrefix).
  const alternates =
    ctx.languages.length > 1 && !opts.noindex
      ? html`${ctx.languages.map((l, i) => html`<link rel="alternate" hreflang="${l}" href="${origin}${at(i === 0 ? "" : `/${l}`)}">`)}<link rel="alternate" hreflang="x-default" href="${origin}${at("")}">`
      : "";
  const image = opts.image ?? ctx.site.logo?.src;
  const imageUrl = image ? (/^https?:/.test(image) ? image : `${origin}${image}`) : null;
  const description = opts.description || ctx.site.tagline;
  return html`${url ? html`<link rel="canonical" href="${url}">` : ""}
${alternates}
<meta property="og:site_name" content="${ctx.site.title}">
<meta property="og:type" content="${opts.ogType ?? "website"}">
<meta property="og:title" content="${title}">
${description ? html`<meta property="og:description" content="${description}">` : ""}
${url ? html`<meta property="og:url" content="${url}">` : ""}
${imageUrl ? html`<meta property="og:image" content="${imageUrl}">` : ""}
${opts.price ? html`<meta property="product:price:amount" content="${opts.price.amount}"><meta property="product:price:currency" content="${opts.price.currency}">` : ""}
<meta name="twitter:card" content="${imageUrl && opts.ogType === "product" ? "summary_large_image" : "summary"}">
${favicon(ctx.site, opts.theme)}
<link rel="alternate" type="text/markdown" title="This site for AI assistants" href="/llms.txt">
<link rel="sitemap" type="application/xml" href="/sitemap.xml">
${(opts.jsonLd ?? []).map((d) => html`<script type="application/ld+json">${raw(ldJson(d))}</script>`)}`;
}

/** The uploaded browser icon, or the store's initial in the theme's button colours. */
function favicon(site: RenderContext["site"], theme: Theme): Raw {
  if (site.favicon) return html`<link rel="icon" type="image/png" sizes="32x32" href="${site.favicon.icon}"><link rel="apple-touch-icon" href="${site.favicon.appleTouch}">`;
  return html`<link rel="icon" href="${initialIcon(site.title, site.brand.primary ?? theme.tokens.primary, site.brand.primaryText ?? theme.tokens.primaryFg)}">`;
}

/** The default browser icon: the store's first letter on a rounded square, as a data: URL. */
export function initialIcon(title: string, background: string, color: string): string {
  const letter = escapeXml((title.trim()[0] ?? "S").toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${escapeXml(background)}"/><text x="32" y="44" font-family="system-ui,sans-serif" font-size="34" font-weight="700" fill="${escapeXml(color)}" text-anchor="middle">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** JSON safe to embed in a <script> tag. */
function json(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c");
}

function header(ctx: RenderContext, path: string, theme: Theme): Raw {
  const { site } = ctx;
  const nav = site.navigation.header;
  // On dark themes a logo (usually dark artwork) sits on a light chip so it stays visible.
  const brand = site.logo
    ? html`<img src="${site.logo.src}" alt="${site.logo.alt || site.title}" class="${cx("h-8 w-auto", theme.scheme === "dark" && "box-content rounded-button bg-white px-2 py-1")}">`
    : html`<span class="font-display text-lg font-bold tracking-tight">${site.title}</span>`;
  const link = (l: { label: string; href: string }) =>
    html`<a href="${l.href}" class="${cx("text-sm font-medium transition hover:text-fg", l.href === path ? "text-fg" : "text-muted-fg")}">${l.label}</a>`;
  return html`<header class="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
    <div class="${cx(container, "flex h-16 items-center gap-6")}">
      ${nav.length ? html`<button type="button" data-os-menu-toggle class="-ml-2 p-2 text-fg md:hidden" aria-label="${ctx.t("Menu")}" aria-expanded="false">${icon("menu", "size-6")}</button>` : ""}
      <a href="/" class="mr-auto shrink-0 md:mr-0">${brand}</a>
      <nav class="mr-auto hidden gap-8 md:flex" aria-label="${ctx.t("Main")}">${nav.map(link)}</nav>
      <div class="-mr-2 flex items-center gap-1">
        ${languageMenu(ctx, path)}
        <a href="/search" class="p-2 text-fg" aria-label="${ctx.t("Search")}">${icon("search", "size-6")}</a>
        <a href="/orders" class="p-2 text-fg" aria-label="${ctx.t("Your orders")}" title="${ctx.t("Your orders")}">${icon("user-round", "size-6")}</a>
        ${site.wishlist.enabled
          ? html`<button type="button" data-os-wish-open class="relative p-2 text-fg" aria-label="${site.wishlist.label}" title="${site.wishlist.label}">${icon("heart", "size-6")}<span data-os-wish-count class="absolute top-0.5 right-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-fg" hidden></span></button>`
          : ""}
        <button type="button" data-os-cart-open class="relative flex items-center gap-1.5 p-2 text-fg" aria-label="${ctx.t("Open cart")}">
          ${icon("shopping-bag", "size-6")}
          <span data-os-cart-count class="text-sm font-medium tabular-nums">0</span>
        </button>
      </div>
    </div>
    ${nav.length ? html`<nav data-os-menu class="border-t border-border md:hidden" aria-label="${ctx.t("Main")}" hidden><div class="${cx(container, "flex flex-col gap-4 py-4")}">${nav.map(link)}</div></nav>` : ""}
  </header>`;
}

/**
 * Switches language on the same page: a small menu in the header (no script needed). Links carry
 * hreflang before href, which keeps their addresses as written (see withPrefix in render.ts).
 */
function languageMenu(ctx: RenderContext, path: string): Raw {
  if (ctx.languages.length < 2) return raw("");
  const at = (l: string, i: number) => `${i === 0 ? "" : `/${l}`}${path === "/" && i !== 0 ? "/" : path}`;
  return html`<details class="relative" data-os-lang>
    <summary class="flex cursor-pointer list-none items-center gap-1 p-2 text-sm font-medium text-fg uppercase [&::-webkit-details-marker]:hidden" aria-label="${ctx.t("Language")}" title="${ctx.t("Language")}">${icon("globe", "size-5")}<span class="hidden sm:inline">${ctx.lang}</span></summary>
    <ul class="absolute right-0 z-40 mt-2 min-w-44 rounded-card border border-border bg-bg py-2 shadow-lg">${ctx.languages.map(
      (l, i) => html`<li><a hreflang="${l}" href="${at(l, i)}" lang="${l}" class="${cx("block px-4 py-2 text-sm hover:bg-muted", l === ctx.lang ? "font-semibold text-fg" : "text-muted-fg")}" ${raw(l === ctx.lang ? 'aria-current="true"' : "")}>${LANGUAGES[l].name}</a></li>`,
    )}</ul>
  </details>`;
}

function footer(ctx: RenderContext): Raw {
  const { site } = ctx;
  const cols = site.navigation.footer;
  return html`<footer class="mt-16 border-t border-border">
    <div class="${cx(container, "grid gap-10 py-12", cols.length > 0 && "md:grid-cols-[2fr_repeat(var(--cols),1fr)]")}" style="--cols:${cols.length}">
      <div class="max-w-xs">
        <p class="font-display text-lg font-bold tracking-tight">${site.title}</p>
        ${site.tagline ? html`<p class="mt-2 text-sm text-muted-fg">${site.tagline}</p>` : ""}
      </div>
      ${cols.map(
        (c) => html`<div>
          <h3 class="font-sans text-sm font-semibold tracking-normal normal-case">${c.heading}</h3>
          <ul class="mt-4 space-y-3">${c.links.map((l) => html`<li><a href="${l.href}" class="text-sm text-muted-fg hover:text-fg">${l.label}</a></li>`)}</ul>
        </div>`,
      )}
    </div>
    <div class="${cx(container, "flex flex-wrap justify-between gap-4 border-t border-border py-6 text-xs text-muted-fg")}"><span>© ${new Date().getFullYear()} ${site.title}</span><a href="/orders" class="hover:text-fg">${ctx.t("Find your order")}</a></div>
  </footer>`;
}

/**
 * The shopping assistant: a button in the corner that opens a chat panel (full screen on phones).
 * Messages are drawn by the runtime, which streams replies from /api/assistant.
 */
function assistantChat(ctx: RenderContext): Raw {
  const a = ctx.site.assistant;
  return html`<button type="button" data-os-chat-open class="fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full bg-primary py-3 pr-5 pl-4 text-sm font-semibold text-primary-fg shadow-lg transition hover:opacity-90 data-[open]:hidden" aria-haspopup="dialog">
    ${icon("message-circle", "size-5")}<span>${a.name}</span>
  </button>
  <div data-os-chat class="fixed inset-0 z-40 flex flex-col bg-bg sm:inset-auto sm:right-4 sm:bottom-4 sm:h-[min(640px,calc(100dvh-2rem))] sm:w-[400px] sm:rounded-card sm:border sm:border-border sm:shadow-2xl" role="dialog" aria-label="${a.name}" hidden>
    <div class="flex items-center gap-3 border-b border-border px-5 py-4">
      <span class="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-fg">${icon("sparkles", "size-4")}</span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-semibold">${a.name}</p>
        <p class="text-xs text-muted-fg">${ctx.t("Answers can be wrong. Check details before you buy.")}</p>
      </div>
      <button type="button" data-os-chat-reset class="p-2 text-muted-fg hover:text-fg" aria-label="${ctx.t("Start a new chat")}" title="${ctx.t("New chat")}">${icon("rotate-ccw", "size-4")}</button>
      <button type="button" data-os-chat-close class="-mr-2 p-2 text-muted-fg hover:text-fg" aria-label="${ctx.t("Close chat")}">${icon("x", "size-5")}</button>
    </div>
    <div data-os-chat-log class="flex-1 space-y-4 overflow-y-auto px-5 py-5" aria-live="polite"></div>
    <form data-os-chat-form class="flex items-end gap-2 border-t border-border p-3">
      <label for="os-chat-input" class="sr-only">${ctx.t("Message")}</label>
      <textarea id="os-chat-input" data-os-chat-input rows="1" maxlength="1500" placeholder="${ctx.t("Ask about products, sizes, shipping…")}" class="max-h-32 min-h-11 flex-1 resize-none rounded-button border border-border bg-bg px-4 py-2.5 text-sm text-fg placeholder:text-muted-fg focus:border-fg focus:outline-none"></textarea>
      <button type="submit" data-os-chat-send class="grid size-11 shrink-0 place-items-center rounded-button bg-primary text-primary-fg transition hover:opacity-90 disabled:opacity-40" aria-label="${ctx.t("Send")}">${icon("arrow-up", "size-5")}</button>
    </form>
  </div>`;
}

/** The slide-out cart. Lines are drawn by the runtime from the cart in localStorage. */
function cartDrawer(ctx: RenderContext): Raw {
  const c = ctx.site.cart;
  // Slides in from the right while the backdrop fades; the runtime toggles data-open (and hidden once closed).
  return html`<div data-os-cart class="group fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="${c.title}" hidden>
    <div data-os-cart-close class="absolute inset-0 bg-black/30 opacity-0 transition-opacity duration-300 ease-out group-data-[open]:opacity-100 motion-reduce:transition-none"></div>
    <div data-os-cart-panel class="absolute inset-y-0 right-0 flex w-full max-w-md translate-x-full flex-col bg-bg shadow-xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-data-[open]:translate-x-0 motion-reduce:transition-none">
      <div class="flex items-center justify-between border-b border-border px-6 py-5">
        <h2 class="font-sans text-lg font-semibold tracking-normal normal-case">${c.title}</h2>
        <button type="button" data-os-cart-close class="-m-2 p-2 text-muted-fg hover:text-fg" aria-label="${ctx.t("Close cart")}">${icon("x", "size-6")}</button>
      </div>
      <div data-os-cart-goal class="border-b border-border px-6 py-4" hidden>
        <p data-os-cart-goal-text class="text-sm"></p>
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div data-os-cart-goal-bar class="h-full rounded-full bg-accent transition-all" style="width:0%"></div></div>
      </div>
      <ul data-os-cart-lines class="flex-1 divide-y divide-border overflow-y-auto px-6"></ul>
      <p data-os-cart-empty class="flex-1 px-6 py-10 text-center text-sm text-muted-fg">${c.emptyText}</p>
      <div data-os-cart-footer class="border-t border-border px-6 py-6">
        <div class="flex justify-between text-base font-medium"><span>${ctx.t("Subtotal")}</span><span data-os-cart-subtotal></span></div>
        <p class="mt-1 text-sm text-muted-fg">${c.note}</p>
        ${c.localCurrency ? html`<p class="mt-1 text-sm text-muted-fg">${ctx.t("You can pay in your own currency at checkout.")}</p>` : ""}
        <p data-os-cart-error class="mt-3 text-sm text-red-600" role="alert" hidden></p>
        <button type="button" data-os-checkout class="mt-6 w-full rounded-button bg-primary px-6 py-3.5 text-sm font-semibold text-primary-fg transition hover:opacity-90 disabled:opacity-60">${c.checkoutLabel}</button>
      </div>
    </div>
  </div>`;
}

// ---------- Generated pages ----------

export function shopPage(ctx: RenderContext): Raw {
  return html`<div class="${cx(container, "py-12 sm:py-16")}">
    <div class="mb-10 border-b border-border pb-8">
      <h1 class="text-3xl sm:text-4xl">${ctx.t("Shop")}</h1>
      <p class="mt-3 text-muted-fg">${ctx.products.length === 1 ? ctx.t("1 product") : ctx.t("{n} products", { n: ctx.products.length })}</p>
    </div>
    ${ctx.products.length ? productGrid(ctx.products, 4, ctx) : html`<p class="text-muted-fg">${ctx.t("Nothing for sale yet. Check back soon.")}</p>`}
  </div>`;
}

/** A product overview: gallery, price, option pickers, add to cart, description and features. */
export function productPage(ctx: RenderContext, p: CatalogProduct): Raw {
  const left = unitsLeft(p);
  const related = ctx.products.filter((o) => o.id !== p.id).slice(0, 4);
  const images = p.images.length ? p.images : [];
  return html`<div class="${cx(container, "py-10 sm:py-16")}">
    <nav class="mb-8 text-sm text-muted-fg" aria-label="${ctx.t("Breadcrumb")}"><a href="/shop" class="hover:text-fg">${ctx.t("Shop")}</a> <span aria-hidden="true">/</span> <span class="text-fg">${p.name}</span></nav>
    <div class="grid gap-10 lg:grid-cols-2 lg:gap-16">
      <div data-os-gallery>
        <div class="aspect-square overflow-hidden rounded-card bg-muted">
          ${images[0] ? html`<img data-os-gallery-main src="${images[0]}" alt="${p.name}" class="size-full object-cover" fetchpriority="high">` : ""}
        </div>
        ${images.length > 1
          ? html`<div class="mt-4 grid grid-cols-5 gap-3">${images.map(
              (src, i) => html`<button type="button" data-os-gallery-thumb="${src}" class="${cx("aspect-square overflow-hidden rounded-card bg-muted ring-offset-2 ring-offset-bg", i === 0 && "ring-2 ring-fg")}" aria-label="${ctx.t("Photo {n}", { n: i + 1 })}"><img src="${src}" alt="" class="size-full object-cover" loading="lazy"></button>`,
            )}</div>`
          : ""}
      </div>
      <div>
        <h1 class="text-3xl sm:text-4xl">${p.name}</h1>
        <p data-os-price class="mt-4 text-2xl">${priceLabel(p, ctx.t, intlLocale(ctx.lang))}</p>
        ${ratingSummary(ctx, p)}
        <form data-os-product="${p.id}" class="mt-8 space-y-6">
          ${p.options.map(
            (o) => html`<fieldset>
              <legend class="mb-3 text-sm font-medium">${ctx.t(o.name)}</legend>
              <div class="flex flex-wrap gap-2">
                ${o.values.map(
                  (v, i) => html`<label class="cursor-pointer">
                    <input type="radio" name="${o.name}" value="${v}" class="peer sr-only" ${raw(i === 0 ? "checked" : "")}>
                    <span class="block min-w-12 rounded-button border border-border px-4 py-2.5 text-center text-sm font-medium transition peer-checked:border-fg peer-checked:bg-fg peer-checked:text-bg peer-focus-visible:ring-2 peer-focus-visible:ring-fg peer-disabled:cursor-not-allowed peer-disabled:opacity-40 peer-disabled:line-through">${ctx.t(v)}</span>
                  </label>`,
                )}
              </div>
            </fieldset>`,
          )}
          <p data-os-stock class="text-sm text-muted-fg" ${raw(left != null && left > 0 && left <= 5 ? "" : "hidden")}>${left != null && left > 0 ? ctx.t("Only {n} left", { n: left }) : ""}</p>
          <button type="submit" data-os-add class="w-full rounded-button bg-primary px-8 py-4 text-base font-semibold text-primary-fg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50" ${raw(left === 0 ? "disabled" : "")}>${left === 0 ? ctx.t("Sold out") : ctx.t("Add to cart")}</button>
          ${ctx.site.wishlist.enabled
            ? html`<button type="button" data-os-wish="/products/${p.slug}" aria-pressed="false" class="flex w-full items-center justify-center gap-2 rounded-button border border-border px-8 py-3.5 text-sm font-semibold text-fg transition hover:bg-muted aria-pressed:[&_svg]:fill-current">${icon("heart", "size-5")}<span data-os-wish-label data-add="${ctx.t("Save to {list}", { list: ctx.site.wishlist.label.toLowerCase() })}" data-remove="${ctx.t("Saved to {list}", { list: ctx.site.wishlist.label.toLowerCase() })}">${ctx.t("Save to {list}", { list: ctx.site.wishlist.label.toLowerCase() })}</span></button>`
            : ""}
        </form>
        ${p.description ? html`<div class="mt-10 space-y-4 border-t border-border pt-8 text-muted-fg">${markdown(p.description)}</div>` : ""}
        ${p.features.length
          ? html`<ul class="mt-8 space-y-3 border-t border-border pt-8">${p.features.map((f) => html`<li class="flex gap-3 text-sm">${icon("check", "size-5 shrink-0 text-fg")}<span>${f}</span></li>`)}</ul>`
          : ""}
      </div>
    </div>
    ${productReviews(ctx, p)}
    ${productIslands(ctx, p)}
  </div>
  ${ctx.site.productSections.map((s, i) => renderSection(s, { ...ctx, product: p }, i))}
  ${related.length
    ? html`<div class="${cx(container, "pb-16 sm:pb-24")}"><div class="mt-8"><h2 class="mb-8 text-2xl">${ctx.t("You may also like")}</h2>${productGrid(related, 4, ctx)}</div></div>`
    : ""}`;
}

/** Stars and a count under the price, linking down to the reviews. */
function ratingSummary(ctx: RenderContext, p: CatalogProduct): Raw {
  if (!ctx.site.reviews.enabled) return raw("");
  const r = averageRating(sectionRecords(REVIEWS_SECTION, { ...ctx, product: p }).records, "rating");
  if (!r) return raw("");
  return html`<a href="#reviews" class="mt-3 inline-flex items-center gap-2 text-sm text-muted-fg hover:text-fg">${stars(r.value, undefined, ctx.t)}<span><span class="font-medium text-fg">${r.value.toFixed(1)}</span> · ${r.count === 1 ? ctx.t("1 review") : ctx.t("{n} reviews", { n: r.count })}</span></a>`;
}

/** Built-in product reviews: the approved ones, and a form to write one (checked like every form). */
function productReviews(ctx: RenderContext, p: CatalogProduct): Raw {
  if (!ctx.site.reviews.enabled) return raw("");
  const form = ctx.forms.find((f) => f.id === REVIEWS_FORM);
  return html`<section id="reviews" class="mt-20 max-w-3xl scroll-mt-24 border-t border-border pt-12">
    <h2 class="mb-6 text-2xl">${ctx.site.reviews.heading}</h2>
    ${renderRecords(localizeSection(REVIEWS_SECTION, ctx.t) as typeof REVIEWS_SECTION, { ...ctx, product: p, currency: ctx.site.currency })}
    ${form
      ? html`<details class="group mt-8">
          <summary class="inline-flex cursor-pointer list-none items-center gap-2 rounded-button border border-border px-5 py-2.5 text-sm font-semibold transition hover:bg-muted [&::-webkit-details-marker]:hidden">${icon("pencil", "size-4")} ${ctx.t("Write a review")}</summary>
          <div class="mt-6 max-w-xl">${renderForm(form, ctx.turnstileKey, getTheme(ctx.site.theme).scheme, { ...ctx, product: p })}</div>
        </details>`
      : ""}
  </section>`;
}

/** The slide-out wishlist, like the cart. The runtime draws the saved products from /search.json. */
function wishlistDrawer(ctx: RenderContext): Raw {
  const label = ctx.site.wishlist.label;
  return html`<div data-os-wishlist class="group fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="${label}" hidden>
    <div data-os-wish-close class="absolute inset-0 bg-black/30 opacity-0 transition-opacity duration-300 ease-out group-data-[open]:opacity-100 motion-reduce:transition-none"></div>
    <div class="absolute inset-y-0 right-0 flex w-full max-w-md translate-x-full flex-col bg-bg shadow-xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-data-[open]:translate-x-0 motion-reduce:transition-none">
      <div class="flex items-center justify-between border-b border-border px-6 py-5">
        <h2 class="font-sans text-lg font-semibold tracking-normal normal-case">${label}</h2>
        <button type="button" data-os-wish-close class="-m-2 p-2 text-muted-fg hover:text-fg" aria-label="${ctx.t("Close {list}", { list: label.toLowerCase() })}">${icon("x", "size-6")}</button>
      </div>
      <ul data-os-wish-lines class="flex-1 divide-y divide-border overflow-y-auto px-6"></ul>
      <p data-os-wish-empty class="flex-1 px-6 py-10 text-center text-sm text-muted-fg">${ctx.t("Nothing saved yet. Tap the heart on a product to keep it here. Your {list} stays on this device.", { list: label.toLowerCase() })}</p>
    </div>
  </div>`;
}

/** Apps' islands for this product (reviews, size guides…), rendered at publish. */
function productIslands(ctx: RenderContext, p: CatalogProduct): Raw {
  const parts = ctx.site.productIslands.flatMap(({ app, island }) => {
    const content = ctx.islands?.get(islandKey(app, island, p.id));
    return content ? [html`<div class="mt-16 max-w-3xl" data-os-island="${app}/${island}">${renderIsland(content)}</div>`] : [];
  });
  return html`${parts}`;
}

/** What the product page's runtime needs: options, variants with stock, and how to show prices. */
export function productData(p: CatalogProduct, ctx: Pick<RenderContext, "t" | "lang">) {
  return {
    id: p.id,
    name: p.name,
    image: p.images[0] ?? null,
    currency: p.currency,
    priceId: p.priceId,
    unitAmount: p.unitAmount,
    trackInventory: p.trackInventory,
    stock: p.stock,
    options: p.options.map((o) => o.name),
    variants: p.variants.map((v) => ({ priceId: v.priceId, options: v.options, label: ctx.t(v.label), unitAmount: v.unitAmount, price: formatMoney(v.unitAmount, p.currency, intlLocale(ctx.lang)), image: v.image, stock: v.stock })),
  };
}

/**
 * Where checkout sends shoppers after paying (?session_id=…). The merchant's heading and message
 * show straight away; the runtime clears the cart and fills in the receipt from /api/order.
 */
export function thankYouPage(ctx: RenderContext): Raw {
  const t = ctx.site.thankYou;
  return html`<div class="${cx(container, "max-w-2xl py-16 sm:py-24")}" data-os-thank-you>
    <div class="text-center">
      <div class="mx-auto mb-6 grid size-14 place-items-center rounded-full bg-muted">${icon("check", "size-7")}</div>
      <p data-os-order-greeting class="mb-2 text-sm font-semibold text-accent" hidden></p>
      <h1 class="text-3xl sm:text-4xl">${t.heading}</h1>
      ${t.message ? html`<p class="mx-auto mt-4 max-w-xl text-lg text-muted-fg">${t.message}</p>` : ""}
    </div>
    ${receiptBox(ctx, false)}
    <div class="mt-10 text-center"><a href="/shop" class="inline-flex rounded-button bg-primary px-6 py-3 text-sm font-semibold text-primary-fg hover:opacity-90">${ctx.t("Keep shopping")}</a></div>
    <p class="mt-6 text-center text-sm text-muted-fg">${ctx.t("Keep your order number to check on your order any time.")} <a href="/orders" class="font-medium text-fg underline underline-offset-2">${ctx.t("Find your order")}</a></p>
  </div>`;
}

/** An order's receipt, filled in by the runtime (thank-you and "find your order" pages). */
function receiptBox(ctx: RenderContext, withStatus: boolean): Raw {
  return html`<section data-os-order class="mt-12 rounded-card border border-border p-6 sm:p-8" aria-label="${ctx.t("Your order")}" hidden>
      <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-4">
        <h2 class="font-sans text-base font-semibold tracking-normal normal-case">${ctx.t("Order")} <span data-os-order-number></span></h2>
        <p data-os-order-email class="text-sm text-muted-fg"></p>
      </div>
      ${withStatus
        ? html`<div data-os-order-status class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-4">
            <span data-os-order-badge class="rounded-button bg-muted px-3 py-1 text-sm font-semibold"></span>
            <span data-os-order-detail class="text-sm text-muted-fg"></span>
            <a data-os-order-track class="ml-auto text-sm font-semibold underline underline-offset-2" target="_blank" rel="noopener" hidden>${ctx.t("Track your package")}</a>
          </div>`
        : ""}
      <ul data-os-order-items class="divide-y divide-border"></ul>
      <dl data-os-order-totals class="space-y-2 border-t border-border pt-4 text-sm"></dl>
    </section>`;
}

/**
 * "Find your order": email + order number (from the receipt) shows the order and whether it has
 * shipped. No accounts; the runtime posts to /api/orders/lookup.
 */
export function ordersPage(ctx: RenderContext): Raw {
  const field = "mt-2 w-full rounded-button border border-border bg-bg px-4 py-3 text-base text-fg placeholder:text-muted-fg focus:border-fg focus:outline-none";
  return html`<div class="${cx(container, "max-w-2xl py-16 sm:py-24")}" data-os-lookup>
    <h1 class="text-3xl sm:text-4xl">${ctx.t("Find your order")}</h1>
    <p class="mt-4 text-muted-fg">${ctx.t("Enter the email you used at checkout and the order number from your receipt to see what you ordered and whether it's on its way.")}</p>
    <form data-os-lookup-form class="mt-10 grid gap-5 sm:grid-cols-2">
      <label class="block text-sm font-medium">${ctx.t("Email")}<input name="email" type="email" required autocomplete="email" class="${field}"></label>
      <label class="block text-sm font-medium">${ctx.t("Order number")}<input name="number" required autocomplete="off" placeholder="${ctx.t("e.g. {example}", { example: "7KQ2M9XA" })}" maxlength="14" class="${cx(field, "uppercase")}"></label>
      ${ctx.turnstileKey ? html`<div class="cf-turnstile sm:col-span-2" data-sitekey="${ctx.turnstileKey}" data-size="flexible" data-theme="${getTheme(ctx.site.theme).scheme}"></div>` : ""}
      <div class="sm:col-span-2">
        <button type="submit" class="rounded-button bg-primary px-6 py-3 text-sm font-semibold text-primary-fg transition hover:opacity-90 disabled:opacity-50">${ctx.t("Find my order")}</button>
        <p data-os-lookup-error class="mt-3 text-sm text-red-600" role="alert" hidden></p>
      </div>
    </form>
    ${receiptBox(ctx, true)}
    <p class="mt-10 text-sm text-muted-fg">${ctx.t("Need to change or cancel an order?")} ${ctx.site.email ? html`${ctx.t("Email us at")} <a href="mailto:${ctx.site.email}" class="font-medium text-fg underline underline-offset-2">${ctx.site.email}</a>` : ctx.t("Get in touch and we'll help.")}</p>
  </div>`;
}

export function notFoundPage(ctx: RenderContext): Raw {
  return html`<div class="${cx(container, "max-w-2xl py-24 text-center sm:py-32")}">
    <p class="text-sm font-semibold text-accent">404</p>
    <h1 class="mt-3 text-3xl sm:text-4xl">${ctx.t("Page not found")}</h1>
    <p class="mt-4 text-muted-fg">${ctx.t("The page you're looking for isn't here.")}</p>
    <div class="mt-10"><a href="/" class="text-sm font-semibold">${ctx.t("Back to the home page")} →</a></div>
  </div>`;
}
