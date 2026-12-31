import { z } from "zod";
import { cx, html, raw, type Raw } from "./html.ts";
import { icon } from "./icons.ts";
import { sanitizeHtml } from "./sanitize.ts";

/**
 * App islands: storefront content an installed app supplies at publish time (see docs/apps.md).
 * The app returns data in one of these formats and Open Sell draws it with theme tokens, so no
 * app code or styling reaches the site. Images must already be site media: Open Sell copies an
 * app's images in before building, so shoppers' browsers never contact the app.
 */

const short = z.string().max(300);
const long = z.string().max(4000);
/** Links: a site path or https:// only. */
const href = z.string().max(2000).regex(/^(\/[^\s]*|https:\/\/[^\s]+)$/, "a site path or an https:// link");
/** Images: https:// as the app returns them; Open Sell swaps in a /media/ copy before building. */
const src = z.string().max(2000).regex(/^(\/media\/[\w.\-/]+|https:\/\/[^\s]+)$/, "an https:// image");

export const IslandBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), text: short, level: z.union([z.literal(2), z.literal(3)]).default(2) }),
  z.object({ type: z.literal("text"), text: long, tone: z.enum(["default", "muted"]).default("default") }),
  z.object({ type: z.literal("rating"), value: z.number().min(0).max(5), count: z.number().int().min(0).optional(), label: short.optional() }),
  z.object({
    type: z.literal("list"),
    items: z
      .array(z.object({ title: short.optional(), text: long, meta: short.optional(), rating: z.number().min(0).max(5).optional() }))
      .min(1)
      .max(20),
  }),
  z.object({ type: z.literal("image"), src, alt: short.default("") }),
  z.object({ type: z.literal("button"), label: z.string().min(1).max(80), href }),
  z.object({ type: z.literal("table"), rows: z.array(z.array(short).min(1).max(6)).min(1).max(30), header: z.boolean().default(false) }),
]);
export type IslandBlock = z.infer<typeof IslandBlockSchema>;

export const IslandContentSchema = z.discriminatedUnion("format", [
  z.object({ format: z.literal("blocks"), blocks: z.array(IslandBlockSchema).max(40) }),
  z.object({ format: z.literal("html"), html: z.string().max(50000) }),
]);
export type IslandContent = z.infer<typeof IslandContentSchema>;

/** Where islands can go. */
export const ISLAND_SLOTS = ["product.below-details", "page.section"] as const;
export type IslandSlot = (typeof ISLAND_SLOTS)[number];

/** The cache key for an island's render: product islands render per product, page islands once. */
export const islandKey = (app: string, island: string, productId?: string) => (productId ? `${app}/${island}/${productId}` : `${app}/${island}`);

/** Every https image an island refers to, so Open Sell can copy them into the site's media. */
export function islandImages(c: IslandContent): string[] {
  if (c.format === "blocks") return c.blocks.flatMap((b) => (b.type === "image" && b.src.startsWith("https://") ? [b.src] : []));
  return [...c.html.matchAll(/<img\b[^>]*\ssrc\s*=\s*["'](https:\/\/[^"']+)["']/gi)].map((m) => m[1]!);
}

/** Replaces image URLs with their site copies; images without a copy are dropped. */
export function localizeIsland(c: IslandContent, copies: Map<string, string>): IslandContent {
  if (c.format === "blocks")
    return {
      format: "blocks",
      blocks: c.blocks.flatMap((b): IslandBlock[] => (b.type !== "image" ? [b] : copies.has(b.src) || b.src.startsWith("/media/") ? [{ ...b, src: copies.get(b.src) ?? b.src }] : [])),
    };
  return {
    format: "html",
    html: c.html.replace(/<img\b[^>]*>/gi, (tag) => {
      const m = tag.match(/\ssrc\s*=\s*["']([^"']+)["']/i);
      const copy = m && copies.get(m[1]!);
      return copy ? tag.replace(m[0], ` src="${copy}"`) : "";
    }),
  };
}

function stars(value: number): Raw {
  const full = Math.round(value);
  return html`<span class="inline-flex gap-0.5 text-fg" aria-label="${value.toFixed(1)} out of 5">${[1, 2, 3, 4, 5].map((i) =>
    html`<span class="${cx("size-4", i > full && "opacity-25")}">${icon("star", "size-4 fill-current")}</span>`,
  )}</span>`;
}

const BLOCKS: { [K in IslandBlock["type"]]: (b: Extract<IslandBlock, { type: K }>) => Raw } = {
  heading: (b) => (b.level === 3 ? html`<h3 class="text-lg">${b.text}</h3>` : html`<h2 class="text-2xl">${b.text}</h2>`),
  text: (b) => html`<p class="${cx("whitespace-pre-line", b.tone === "muted" && "text-muted-fg")}">${b.text}</p>`,
  rating: (b) => html`<div class="flex items-center gap-2 text-sm">${stars(b.value)}<span class="font-medium">${b.value.toFixed(1)}</span>${b.count != null ? html`<span class="text-muted-fg">${b.label ?? `${b.count} ${b.count === 1 ? "review" : "reviews"}`}</span>` : b.label ? html`<span class="text-muted-fg">${b.label}</span>` : ""}</div>`,
  list: (b) => html`<ul class="divide-y divide-border border-y border-border">${b.items.map(
    (i) => html`<li class="space-y-2 py-5">
      ${i.rating != null ? stars(i.rating) : ""}
      ${i.title ? html`<p class="font-medium">${i.title}</p>` : ""}
      <p class="whitespace-pre-line text-muted-fg">${i.text}</p>
      ${i.meta ? html`<p class="text-xs text-muted-fg">${i.meta}</p>` : ""}
    </li>`,
  )}</ul>`,
  image: (b) => html`<img src="${b.src}" alt="${b.alt}" class="w-full rounded-card bg-muted object-cover" loading="lazy">`,
  button: (b) => html`<a href="${b.href}" class="inline-flex w-fit items-center rounded-button border border-border px-5 py-2.5 text-sm font-semibold transition hover:bg-muted" ${raw(b.href.startsWith("https://") ? 'rel="noopener nofollow"' : "")}>${b.label}</a>`,
  table: (b) => html`<div class="overflow-x-auto"><table class="w-full text-left text-sm">${b.rows.map((row, r) =>
    html`<tr class="border-b border-border">${row.map((cell) => (b.header && r === 0 ? html`<th class="py-2 pr-4 font-semibold">${cell}</th>` : html`<td class="py-2 pr-4 text-muted-fg">${cell}</td>`))}</tr>`,
  )}</table></div>`,
};

/** Draws an island's content with theme tokens only. HTML islands are sanitized and lose inline styles. */
export function renderIsland(c: IslandContent): Raw {
  if (c.format === "blocks") return html`<div class="flex flex-col gap-5">${c.blocks.map((b) => BLOCKS[b.type](b as never))}</div>`;
  const clean = sanitizeHtml(c.html)
    .replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*(?!https:\/\/|\/)[^"']*\2/gi, '$1="#"');
  return html`<div class="space-y-4 [&_a]:underline">${raw(clean)}</div>`;
}
