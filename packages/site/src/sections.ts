import { priceLabel, unitsLeft, type CatalogProduct } from "./catalog.ts";
import { intlLocale, translator, type LanguageCode, type Translate } from "./i18n.ts";
import { cx, html, raw, type Raw } from "./html.ts";
import { icon } from "./icons.ts";
import { markdown } from "./markdown.ts";
import { islandKey, renderIsland, type IslandContent } from "./islands.ts";
import { renderRecords, type PublicCollection } from "./records.ts";
import { sanitizeHtml } from "./sanitize.ts";
import type { Section, Site } from "./schema.ts";
import { getTheme } from "./themes.ts";

/** A website form as the site shows it (the definition lives in Open Sell). */
export interface SiteForm {
  id: string;
  submitLabel: string;
  successMessage: string;
  consentLabel: string | null;
  fields: { slug: string; label: string; type: string; widget?: string; options?: string[]; required?: boolean }[];
}

export interface RenderContext {
  site: Site;
  /** Turnstile site key for forms, when spam protection is on (the preview uses Cloudflare's test key). */
  turnstileKey?: string | null;
  products: CatalogProduct[];
  forms: SiteForm[];
  /** Installed apps' island renders, by islandKey(). A missing one is left out of the page. */
  islands?: Map<string, IslandContent>;
  /** Custom data apps' published records, by app slug (records sections). */
  collections?: Record<string, PublicCollection>;
  /** The product whose page this is (product sections: its records, and forms' product field). */
  product?: CatalogProduct;
  /** The storefront's own wording in this page's language (content arrives already translated). */
  t: Translate;
  /** This page's language, its path prefix ("" for the main language, "/fr"…) and all the site's languages (main first). */
  lang: LanguageCode;
  prefix: string;
  languages: LanguageCode[];
}

/** For pieces drawn outside a full page context (tests, islands): English, as written. */
export const plain: Pick<RenderContext, "t" | "lang"> = { t: translator(), lang: "en" };

// Shared pieces. Classes only use theme tokens (bg-bg, text-fg, bg-primary…), so themes restyle everything.
export const container = "mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8";
const sectionY = "py-16 sm:py-24";
const prose = "space-y-4 [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_h2]:text-xl [&_h3]:text-lg [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5";

export function button(link: { label: string; href: string }, variant: "primary" | "secondary" | "light" = "primary"): Raw {
  const style = {
    primary: "bg-primary text-primary-fg hover:opacity-90",
    secondary: "border border-border bg-bg text-fg hover:bg-muted",
    light: "bg-primary-fg text-primary hover:opacity-90", // on dark sections: the theme's button-text colour (white, cream, volt…)
  }[variant];
  return html`<a href="${link.href}" class="${cx("inline-flex items-center justify-center rounded-button px-6 py-3 text-sm font-semibold transition", style)}">${link.label}</a>`;
}

function heading(text: string | undefined, sub?: string, center = false): Raw {
  if (!text && !sub) return raw("");
  return html`<div class="${cx("mb-10 max-w-2xl", center && "mx-auto text-center")}">
    ${text ? html`<h2 class="text-2xl sm:text-3xl">${text}</h2>` : ""}
    ${sub ? html`<p class="mt-3 text-base text-muted-fg">${sub}</p>` : ""}
  </div>`;
}

function image(src: string, alt: string, className: string, eager = false): Raw {
  return html`<img src="${src}" alt="${alt}" class="${className}" ${raw(eager ? 'fetchpriority="high"' : 'loading="lazy"')} decoding="async">`;
}

export function productCard(p: CatalogProduct, ctx: Pick<RenderContext, "t" | "lang"> = plain): Raw {
  const { t } = ctx;
  const left = unitsLeft(p);
  return html`<a href="/products/${p.slug}" class="group block">
    <div class="relative aspect-square overflow-hidden rounded-card bg-muted">
      ${p.images[0] ? image(p.images[0], p.name, "size-full object-cover transition duration-300 group-hover:scale-[1.03]") : ""}
      ${left === 0 ? html`<span class="absolute top-3 left-3 rounded-button bg-bg/90 px-2.5 py-1 text-xs font-medium text-fg">${t("Sold out")}</span>` : ""}
    </div>
    <div class="mt-4 flex items-start justify-between gap-3 text-sm">
      <h3 class="font-sans font-medium tracking-normal normal-case text-fg">${p.name}</h3>
      <p class="shrink-0 font-medium text-fg">${priceLabel(p, t, intlLocale(ctx.lang))}</p>
    </div>
    ${p.options.length ? html`<p class="mt-1 text-sm text-muted-fg">${p.options.map((o) => (ctx.lang === "en" ? `${o.values.length} ${o.name.toLowerCase()}s` : `${t(o.name)}: ${o.values.length}`)).join(" · ")}</p>` : ""}
  </a>`;
}

export function productGrid(products: CatalogProduct[], columns = 4, ctx: Pick<RenderContext, "t" | "lang"> = plain): Raw {
  const cols = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[columns] ?? "sm:grid-cols-2 lg:grid-cols-4";
  return html`<div class="${cx("grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6", cols)}">${products.map((p) => productCard(p, ctx))}</div>`;
}

// ---------- Sections ----------

export function renderSection(s: Section, ctx: RenderContext, index: number): Raw {
  const body = SECTIONS[s.type](s as never, ctx, index);
  return html`<section id="${s.id}" data-section="${s.type}">${body}</section>`;
}

type Renderers = { [K in Section["type"]]: (s: Extract<Section, { type: K }>, ctx: RenderContext, index: number) => Raw };

const SECTIONS: Renderers = {
  promo(s, _ctx, index) {
    const eager = index === 0;
    const tone = { light: "bg-bg text-fg", dark: "bg-dark text-dark-fg", brand: "bg-primary text-primary-fg" }[s.tone];
    const sub = s.tone === "light" ? "text-muted-fg" : "opacity-80";
    const buttons = (onDark: boolean) =>
      s.button || s.secondaryButton
        ? html`<div class="mt-8 flex flex-wrap gap-3">
            ${s.button ? button(s.button, onDark ? "light" : "primary") : ""}
            ${s.secondaryButton ? html`<a href="${s.secondaryButton.href}" class="inline-flex items-center px-2 py-3 text-sm font-semibold underline-offset-4 hover:underline">${s.secondaryButton.label} <span aria-hidden="true" class="ml-1">→</span></a>` : ""}
          </div>`
        : "";
    const copy = (onDark: boolean, center = false) => html`
      ${s.eyebrow ? html`<p class="${cx("mb-4 text-sm font-semibold tracking-wide uppercase", s.tone === "light" && !onDark ? "text-accent" : "opacity-80")}">${s.eyebrow}</p>` : ""}
      <h1 class="${cx("text-4xl sm:text-5xl lg:text-6xl", center && "mx-auto max-w-3xl")}">${s.heading}</h1>
      ${s.text ? html`<p class="${cx("mt-6 max-w-xl text-lg", onDark ? "opacity-85" : sub, center && "mx-auto")}">${s.text}</p>` : ""}
      ${center ? html`<div class="flex justify-center">${buttons(onDark)}</div>` : buttons(onDark)}`;

    if (s.layout === "overlay" && s.image)
      return html`<div class="relative isolate overflow-hidden bg-dark text-white">
        ${image(s.image.src, s.image.alt, "absolute inset-0 -z-10 size-full object-cover", eager)}
        <div class="absolute inset-0 -z-10 bg-gradient-to-r from-black/70 via-black/40 to-transparent" aria-hidden="true"></div>
        <div class="${cx(container, "py-28 sm:py-40")}"><div class="max-w-2xl">${copy(true)}</div></div>
      </div>`;
    if (s.layout === "centered" || !s.image)
      return html`<div class="${tone}"><div class="${cx(container, "py-24 text-center sm:py-32")}">${copy(s.tone !== "light", true)}</div></div>`;
    return html`<div class="${tone}">
      <div class="${cx(container, "grid items-center gap-10 py-16 sm:py-20 lg:grid-cols-2 lg:gap-16")}">
        <div>${copy(s.tone !== "light")}</div>
        <div class="aspect-[4/3] overflow-hidden rounded-card bg-muted lg:aspect-square">${image(s.image.src, s.image.alt, "size-full object-cover", eager)}</div>
      </div>
    </div>`;
  },

  products(s, ctx) {
    const byId = new Map(ctx.products.map((p) => [p.id, p]));
    const list = (s.productIds.length ? s.productIds.map((id) => byId.get(id)).filter((p) => p !== undefined) : ctx.products).slice(0, s.limit);
    return html`<div class="${cx(container, sectionY)}">
      <div class="flex items-end justify-between gap-6">
        ${heading(s.heading, s.text)}
        ${s.link ? html`<a href="${s.link.href}" class="mb-10 hidden shrink-0 text-sm font-semibold sm:block">${s.link.label} <span aria-hidden="true">→</span></a>` : ""}
      </div>
      ${list.length ? productGrid(list, s.columns, ctx) : html`<p class="text-muted-fg">${ctx.t("Products will appear here.")}</p>`}
    </div>`;
  },

  categories(s) {
    const cols = s.items.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
    return html`<div class="${cx(container, sectionY)}">
      ${heading(s.heading)}
      <div class="${cx("grid gap-4 sm:gap-6", cols)}">
        ${s.items.map(
          (c) => html`<a href="${c.href}" class="group relative isolate block aspect-[4/5] overflow-hidden rounded-card bg-muted">
            ${image(c.image.src, c.image.alt, "absolute inset-0 -z-10 size-full object-cover transition duration-300 group-hover:scale-[1.03]")}
            <div class="absolute inset-0 -z-10 bg-gradient-to-t from-black/60 to-transparent to-50%" aria-hidden="true"></div>
            <div class="absolute inset-x-0 bottom-0 p-6"><h3 class="text-xl text-white">${c.title}</h3><p class="mt-1 text-sm font-medium text-white/80">Shop now →</p></div>
          </a>`,
        )}
      </div>
    </div>`;
  },

  features(s) {
    if (s.layout === "list")
      return html`<div class="${cx(container, sectionY)}">
        ${heading(s.heading, s.text)}
        <dl class="grid gap-x-10 gap-y-8 sm:grid-cols-2">
          ${s.items.map(
            (f) => html`<div class="flex gap-4">
              ${f.icon ? html`<div class="grid size-10 shrink-0 place-items-center rounded-button bg-muted text-fg">${icon(f.icon)}</div>` : ""}
              <div><dt class="font-semibold">${f.title}</dt>${f.text ? html`<dd class="mt-1 text-muted-fg">${f.text}</dd>` : ""}</div>
            </div>`,
          )}
        </dl>
      </div>`;
    const cols = s.items.length % 3 === 0 ? "lg:grid-cols-3" : s.items.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4";
    return html`<div class="${cx(container, sectionY)}">
      ${heading(s.heading, s.text, true)}
      <dl class="${cx("grid gap-10", cols)}">
        ${s.items.map(
          (f) => html`<div class="text-center">
            ${f.icon ? html`<div class="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-muted text-fg">${icon(f.icon, "size-6")}</div>` : ""}
            <dt class="font-semibold">${f.title}</dt>
            ${f.text ? html`<dd class="mt-2 text-sm text-muted-fg">${f.text}</dd>` : ""}
          </div>`,
        )}
      </dl>
    </div>`;
  },

  incentives(s) {
    return html`<div class="${s.tone === "muted" ? "bg-muted" : "border-y border-border"}">
      <div class="${cx(container, "grid gap-8 py-10 sm:grid-cols-2", s.items.length >= 3 && "lg:grid-cols-" + s.items.length)}">
        ${s.items.map(
          (i) => html`<div class="flex items-start gap-3">
            ${i.icon ? html`<span class="mt-0.5 text-fg">${icon(i.icon, "size-6")}</span>` : ""}
            <div><p class="text-sm font-semibold">${i.title}</p>${i.text ? html`<p class="mt-1 text-sm text-muted-fg">${i.text}</p>` : ""}</div>
          </div>`,
        )}
      </div>
    </div>`;
  },

  image_text(s) {
    return html`<div class="${cx(container, sectionY, "grid items-center gap-10 lg:grid-cols-2 lg:gap-16")}">
      <div class="${cx("aspect-[4/3] overflow-hidden rounded-card bg-muted", s.imageSide === "left" ? "lg:order-first" : "lg:order-last")}">${image(s.image.src, s.image.alt, "size-full object-cover")}</div>
      <div>
        <h2 class="text-2xl sm:text-3xl">${s.heading}</h2>
        <div class="${cx("mt-6 text-muted-fg", prose)}">${markdown(s.body)}</div>
        ${s.button ? html`<div class="mt-8">${button(s.button)}</div>` : ""}
      </div>
    </div>`;
  },

  testimonials(s, ctx) {
    const stars = (n: number) => html`<div class="mb-4 flex gap-0.5 text-accent" aria-label="${ctx.t("{n} out of 5 stars", { n })}">${Array.from({ length: 5 }, (_, i) => icon("star", cx("size-4", i < n ? "fill-current" : "opacity-30")))}</div>`;
    return html`<div class="bg-muted"><div class="${cx(container, sectionY)}">
      ${heading(s.heading, undefined, true)}
      <div class="${cx("grid gap-6", s.items.length >= 3 ? "lg:grid-cols-3" : s.items.length === 2 ? "md:grid-cols-2" : "mx-auto max-w-2xl")}">
        ${s.items.map(
          (t) => html`<figure class="flex flex-col rounded-card bg-bg p-8">
            ${t.rating ? stars(t.rating) : ""}
            <blockquote class="flex-1 text-fg">“${t.quote}”</blockquote>
            <figcaption class="mt-6 text-sm"><span class="font-semibold">${t.author}</span>${t.detail ? html`<span class="text-muted-fg"> · ${t.detail}</span>` : ""}</figcaption>
          </figure>`,
        )}
      </div>
    </div></div>`;
  },

  faq(s, ctx) {
    return html`<div class="${cx(container, sectionY, "max-w-3xl")}">
      ${heading(s.heading ?? ctx.t("Questions"), undefined, true)}
      <div class="divide-y divide-border border-y border-border">
        ${s.items.map(
          (q) => html`<details class="group py-5">
            <summary class="flex cursor-pointer list-none items-center justify-between gap-6 font-medium [&::-webkit-details-marker]:hidden">${q.question}<span class="text-muted-fg transition group-open:rotate-45">${icon("plus")}</span></summary>
            <div class="${cx("mt-3 text-muted-fg", prose)}">${markdown(q.answer)}</div>
          </details>`,
        )}
      </div>
    </div>`;
  },

  text(s) {
    return html`<div class="${cx(container, sectionY, "max-w-3xl", s.align === "center" && "text-center")}">
      ${s.heading ? html`<h2 class="mb-6 text-2xl sm:text-3xl">${s.heading}</h2>` : ""}
      <div class="${cx("text-lg text-muted-fg", prose)}">${markdown(s.body)}</div>
    </div>`;
  },

  gallery(s) {
    return html`<div class="${cx(container, sectionY)}">
      ${heading(s.heading)}
      <div class="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-3">
        ${s.images.map((img) => html`<div class="aspect-square overflow-hidden rounded-card bg-muted">${image(img.src, img.alt, "size-full object-cover")}</div>`)}
      </div>
    </div>`;
  },

  form(s, ctx) {
    const form = ctx.forms.find((f) => f.id === s.formId);
    return html`<div class="${cx(container, sectionY, "max-w-xl")}">
      ${heading(s.heading, s.text, true)}
      ${form ? renderForm(form, ctx.turnstileKey, getTheme(ctx.site.theme).scheme, ctx) : html`<p class="text-center text-muted-fg">${ctx.t("This form isn't set up yet.")}</p>`}
    </div>`;
  },

  records(s, ctx) {
    return html`<div class="${cx(container, sectionY)}"><div class="${cx(s.layout !== "cards" && "max-w-3xl")}">${renderRecords(s, { ...ctx, currency: ctx.site.currency })}</div></div>`;
  },

  custom(s) {
    return raw(sanitizeHtml(s.html));
  },
  app(s, ctx) {
    const content = ctx.islands?.get(islandKey(s.app, s.island));
    return content ? html`<div class="${cx(container, sectionY)}"><div class="max-w-3xl">${renderIsland(content)}</div></div>` : raw("");
  },
};

const input = "block w-full rounded-button border border-border bg-bg px-3.5 py-2.5 text-fg placeholder:text-muted-fg focus:border-fg focus:outline-none";

/** Website forms post to the site's /api/forms/<id>; the runtime script shows the result inline. */
export function renderForm(form: SiteForm, turnstileKey?: string | null, scheme: "light" | "dark" = "light", ctx?: Partial<Pick<RenderContext, "products" | "product" | "t">>): Raw {
  const t = ctx?.t ?? plain.t;
  return html`<form data-os-form="${form.id}" action="/api/forms/${form.id}" method="post" class="relative space-y-5">
    ${form.fields.map((f) => {
      const id = `f-${form.id}-${f.slug}`;
      const req = f.required ? raw("required") : "";
      const label = html`<label for="${id}" class="mb-1.5 block text-sm font-medium">${f.label}${f.required ? "" : html` <span class="font-normal text-muted-fg">${t("(optional)")}</span>`}</label>`;
      // A product field: filled in on a product page, otherwise the shopper picks one.
      if (f.widget === "product") {
        if (ctx?.product) return html`<input type="hidden" name="${f.slug}" value="${ctx.product.id}">`;
        return html`<div>${label}<select id="${id}" name="${f.slug}" class="${input}" ${req}><option value="">${t("Choose…")}</option>${(ctx?.products ?? []).map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></div>`;
      }
      if (f.type === "text") return html`<div>${label}<textarea id="${id}" name="${f.slug}" rows="4" class="${input}" ${req}></textarea></div>`;
      if (f.type === "boolean") return html`<label class="flex items-center gap-2.5 text-sm"><input type="checkbox" name="${f.slug}" class="size-4 accent-current"> ${f.label}</label>`;
      // A 1–5 rating: stars to tap (radios, so it works without JavaScript).
      if (f.type === "select" && f.options?.length && f.options.every((o) => /^[1-5]$/.test(o))) {
        const values = [...f.options].sort((a, b) => Number(b) - Number(a)); // 5 first in the markup; shown 1–5
        return html`<fieldset><legend class="mb-1.5 block text-sm font-medium">${f.label}</legend>
          <div class="flex flex-row-reverse justify-end gap-1">${values.map(
            (v, i) => html`<input type="radio" id="${id}-${v}" name="${f.slug}" value="${v}" class="peer sr-only" ${raw(i === values.length - 1 && f.required ? "required" : "")}><label for="${id}-${v}" class="cursor-pointer text-border transition peer-checked:text-accent hover:text-accent peer-focus-visible:outline-2 peer-focus-visible:outline-fg" title="${t("{n} out of 5", { n: v })}"><svg viewBox="0 0 20 20" class="size-8 fill-current" aria-hidden="true"><path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.5 7.7l5.9-.9z"/></svg><span class="sr-only">${t("{n} out of 5", { n: v })}</span></label>`,
          )}</div></fieldset>`;
      }
      if (f.type === "select")
        return html`<div>${label}<select id="${id}" name="${f.slug}" class="${input}" ${req}><option value="">${t("Choose…")}</option>${(f.options ?? []).map((o) => html`<option value="${o}">${t(o)}</option>`)}</select></div>`;
      const type = f.widget === "email" ? "email" : f.widget === "phone" ? "tel" : f.widget === "url" ? "url" : f.type === "integer" || f.type === "number" ? "number" : f.widget === "date" ? "date" : f.type === "datetime" ? "datetime-local" : "text";
      return html`<div>${label}<input id="${id}" name="${f.slug}" type="${type}" class="${input}" ${req}></div>`;
    })}
    <div class="absolute -left-[9999px]" aria-hidden="true"><label>${t("Leave this empty")} <input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></div>
    ${form.consentLabel ? html`<label class="flex items-start gap-2.5 text-sm text-muted-fg"><input type="checkbox" name="_marketing" class="mt-0.5 size-4"> ${form.consentLabel}</label>` : ""}
    ${turnstileKey ? html`<div class="cf-turnstile" data-sitekey="${turnstileKey}" data-size="flexible" data-theme="${scheme}"></div>` : ""}
    <button type="submit" class="w-full rounded-button bg-primary px-6 py-3 text-sm font-semibold text-primary-fg transition hover:opacity-90 disabled:opacity-60">${form.submitLabel}</button>
    <p data-os-form-message class="text-center text-sm" role="status" hidden></p>
    <template data-success>${form.successMessage}</template>
  </form>`;
}
