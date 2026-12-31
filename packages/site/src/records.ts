import { formatMoney, type CatalogProduct } from "./catalog.ts";
import { cx, html, type Raw } from "./html.ts";
import { intlLocale, translator, type Translate } from "./i18n.ts";
import { RecordsSection, REVIEWS_APP, type Section } from "./schema.ts";

/**
 * Records a custom data app publishes to the website (approved reviews, team members, events…),
 * built into the pages at publish. Open Sell only passes the fields the app chose to publish, and
 * never email or phone fields. Everything here is escaped: records come from site visitors.
 */
export type RecordValue = string | number | boolean | null;
export interface PublicCollection {
  slug: string;
  label: string;
  labelSingular: string;
  fields: { slug: string; label: string; type: string; widget?: string; options?: string[] }[];
  records: { id: string; createdAt: string; values: Record<string, RecordValue> }[];
}

type RecordsSection = Extract<Section, { type: "records" }>;

/** Built-in reviews on product pages: that product's approved reviews, newest first. */
export const REVIEWS_SECTION: RecordsSection = RecordsSection.parse({
  id: "reviews",
  type: "records",
  app: REVIEWS_APP,
  layout: "reviews",
  show: { rating: "rating", title: "title", body: "body", meta: ["name"], date: true },
  productField: "product",
  limit: 60,
  empty: "No reviews yet. Be the first to share what you think.",
});
type Ctx = { collections?: Record<string, PublicCollection>; products: CatalogProduct[]; product?: CatalogProduct; currency: string; t?: Translate; lang?: string };

/** The section's records: on a product page with a productField, only that product's. */
export function sectionRecords(s: RecordsSection, ctx: Pick<Ctx, "collections" | "product">) {
  const c = ctx.collections?.[s.app];
  if (!c) return { collection: null, records: [] };
  const records = s.productField && ctx.product ? c.records.filter((r) => r.values[s.productField!] === ctx.product!.id) : c.records;
  return { collection: c, records };
}

/** A 1–5 rating from a number or a select like "4" or "4 stars". */
export function ratingOf(v: RecordValue): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

/** Average rating and count for a set of records, for the summary and structured data. */
export function averageRating(records: PublicCollection["records"], field: string | undefined) {
  if (!field) return null;
  const ratings = records.map((r) => ratingOf(r.values[field] ?? null)).filter((n): n is number => n !== null);
  return ratings.length ? { value: Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10, count: ratings.length } : null;
}

/** The product's rating from its page's review sections, if any. */
export function productRating(sections: Section[], ctx: Pick<Ctx, "collections" | "product">) {
  for (const s of sections) {
    if (s.type !== "records" || !s.show.rating || !s.productField) continue;
    const r = averageRating(sectionRecords(s, ctx).records, s.show.rating);
    if (r) return r;
  }
  return null;
}

export function stars(n: number, size = "size-4", t: Translate = translator()): Raw {
  const full = Math.round(n);
  return html`<span class="inline-flex text-accent" role="img" aria-label="${t("{n} out of 5 stars", { n })}">${[1, 2, 3, 4, 5].map(
    (i) => html`<svg viewBox="0 0 20 20" class="${cx(size, i <= full ? "fill-current" : "fill-current opacity-25")}" aria-hidden="true"><path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.5 7.7l5.9-.9z"/></svg>`,
  )}</span>`;
}

/** One value as text: money, dates, yes/no, and product names instead of ids. */
function show(field: PublicCollection["fields"][number] | undefined, v: RecordValue, ctx: Ctx): Raw | string {
  if (v === null || v === "" || !field) return "";
  if (field.widget === "product") {
    const p = ctx.products.find((x) => x.id === v);
    return p ? html`<a href="/products/${p.slug}" class="underline underline-offset-4">${p.name}</a>` : "";
  }
  if (field.widget === "money" && typeof v === "number") return formatMoney(v, ctx.currency, intlLocale(ctx.lang ?? "en"));
  if (field.type === "boolean") return v ? field.label : "";
  if (field.type === "datetime" && typeof v === "string") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(intlLocale(ctx.lang ?? "en"), { year: "numeric", month: "short", day: "numeric", timeZone: field.widget === "date" ? "UTC" : undefined });
  }
  if (field.widget === "url" && typeof v === "string" && /^https:\/\//.test(v)) return html`<a href="${v}" rel="nofollow ugc noopener" class="underline underline-offset-4">${new URL(v).hostname}</a>`;
  return String(v);
}

const date = (iso: string, lang = "en") => new Date(iso).toLocaleDateString(intlLocale(lang), { year: "numeric", month: "short", day: "numeric" });

export function renderRecords(s: RecordsSection, ctx: Ctx): Raw {
  const t = ctx.t ?? translator();
  const star = (n: number, size?: string) => stars(n, size, t);
  const { collection, records: all } = sectionRecords(s, ctx);
  const records = all.slice(0, s.limit);
  const f = (slug: string | undefined) => (slug ? collection?.fields.find((x) => x.slug === slug) : undefined);
  const value = (r: PublicCollection["records"][number], slug: string | undefined) => (slug ? show(f(slug), r.values[slug] ?? null, ctx) : "");
  const meta = (r: PublicCollection["records"][number]) => {
    const parts = [...s.show.meta.map((m) => value(r, m)).filter((x) => x !== ""), ...(s.show.date ? [date(r.createdAt, ctx.lang)] : [])];
    return parts.length ? html`<p class="text-sm text-muted-fg">${parts.map((p, i) => html`${i ? " · " : ""}${p}`)}</p>` : "";
  };
  const header =
    s.heading || s.text
      ? html`<div class="mb-8 max-w-2xl">${s.heading ? html`<h2 class="text-2xl sm:text-3xl">${s.heading}</h2>` : ""}${s.text ? html`<p class="mt-3 text-muted-fg">${s.text}</p>` : ""}</div>`
      : "";
  if (!records.length) return html`${header}<p class="text-muted-fg">${s.empty}</p>`;

  if (s.layout === "reviews") {
    const avg = averageRating(all, s.show.rating);
    return html`${header}
      ${avg ? html`<div class="mb-8 flex items-center gap-3">${star(avg.value, "size-5")}<p class="text-sm"><span class="font-semibold">${avg.value.toFixed(1)}</span> <span class="text-muted-fg">${t("from {n} {label}", { n: avg.count, label: (avg.count === 1 ? collection!.labelSingular : collection!.label).toLowerCase() })}</span></p></div>` : ""}
      <ul class="divide-y divide-border border-y border-border">${records.map((r) => {
        const rating = s.show.rating ? ratingOf(r.values[s.show.rating] ?? null) : null;
        const title = value(r, s.show.title);
        const body = value(r, s.show.body);
        return html`<li class="space-y-2 py-6">
          ${rating ? star(rating) : ""}
          ${title ? html`<h3 class="font-sans text-base font-semibold tracking-normal normal-case">${title}</h3>` : ""}
          ${body ? html`<p class="whitespace-pre-line text-fg">${body}</p>` : ""}
          ${meta(r)}
        </li>`;
      })}</ul>`;
  }

  if (s.layout === "list") {
    return html`${header}<ul class="divide-y divide-border border-y border-border">${records.map(
      (r) => html`<li class="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
        <div>${s.show.title ? html`<p class="font-medium">${value(r, s.show.title)}</p>` : ""}${s.show.body ? html`<p class="whitespace-pre-line text-muted-fg">${value(r, s.show.body)}</p>` : ""}</div>
        ${meta(r)}
      </li>`,
    )}</ul>`;
  }

  return html`${header}<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">${records.map((r) => {
    const img = s.show.image ? r.values[s.show.image] : null;
    return html`<article class="overflow-hidden rounded-card border border-border bg-bg">
      ${typeof img === "string" && /^https:\/\//.test(img) ? html`<img src="${img}" alt="" class="aspect-[4/3] w-full object-cover" loading="lazy">` : ""}
      <div class="space-y-2 p-5">
        ${s.show.rating && ratingOf(r.values[s.show.rating] ?? null) ? star(ratingOf(r.values[s.show.rating] ?? null)!) : ""}
        ${s.show.title ? html`<h3 class="font-sans text-base font-semibold tracking-normal normal-case">${value(r, s.show.title)}</h3>` : ""}
        ${s.show.body ? html`<p class="whitespace-pre-line text-sm text-muted-fg">${value(r, s.show.body)}</p>` : ""}
        ${meta(r)}
      </div>
    </article>`;
  })}</div>`;
}

/** The records' words, for search and llms.txt. */
export function recordsText(s: RecordsSection, ctx: Pick<Ctx, "collections">): string {
  const c = ctx.collections?.[s.app];
  if (!c) return "";
  const slugs = [s.show.title, s.show.body].filter((x): x is string => Boolean(x));
  return c.records
    .slice(0, s.limit)
    .map((r) => slugs.map((k) => r.values[k] ?? "").join(" "))
    .join(" ");
}

