import { translator, type Translate } from "./i18n.ts";

/**
 * Products as the storefront needs them. Built from Stripe products (Open Sell's
 * `Product`, passed structurally so this package doesn't depend on the data layer).
 */
export interface CatalogVariant {
  priceId: string;
  options: Record<string, string>;
  label: string;
  unitAmount: number;
  image: string | null;
  stock: number | null;
}

export interface CatalogProduct {
  id: string;
  slug: string; // URL: /products/<slug>
  name: string;
  description: string;
  images: string[];
  features: string[];
  priceId: string | null;
  unitAmount: number | null;
  currency: string;
  interval: string | null;
  options: { name: string; values: string[] }[];
  variants: CatalogVariant[];
  trackInventory: boolean;
  stock: number | null;
}

interface SourceProduct {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  features: string[];
  trackInventory: boolean;
  stock: number | null;
  options: { name: string; values: string[] }[];
  variants: { priceId: string; options: Record<string, string>; label: string; unitAmount: number; image: string | null; stock: number | null }[];
  priceId: string | null;
  unitAmount: number | null;
  currency: string | null;
  interval: string | null;
  images: string[];
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "product"
  );
}

/** Active, priced products with unique URL slugs (a clash gets part of its Stripe id). */
export function toCatalog(products: SourceProduct[], fallbackCurrency: string): CatalogProduct[] {
  const taken = new Set<string>();
  return products
    .filter((p) => p.active && (p.priceId || p.variants.length))
    .map((p) => {
      let slug = slugify(p.name);
      if (taken.has(slug)) slug = `${slug}-${p.id.slice(-6).toLowerCase()}`;
      taken.add(slug);
      return {
        id: p.id,
        slug,
        name: p.name,
        description: p.description ?? "",
        images: p.images,
        features: p.features,
        priceId: p.priceId,
        unitAmount: p.unitAmount,
        currency: p.currency ?? fallbackCurrency,
        interval: p.interval,
        options: p.options,
        variants: p.variants.map((v) => ({ priceId: v.priceId, options: v.options, label: v.label, unitAmount: v.unitAmount, image: v.image, stock: v.stock })),
        trackInventory: p.trackInventory,
        stock: p.stock,
      };
    });
}

export function formatMoney(minor: number, currency: string, locale = "en-US"): string {
  const zeroDecimal = ["jpy", "krw", "vnd", "clp", "isk", "ugx"].includes(currency.toLowerCase());
  return new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase() }).format(zeroDecimal ? minor : minor / 100);
}

/** "$120", "From $95", "$12 / month". */
export function priceLabel(p: CatalogProduct, t: Translate = translator(), locale = "en-US"): string {
  const amounts = p.variants.length ? p.variants.map((v) => v.unitAmount) : p.unitAmount != null ? [p.unitAmount] : [];
  if (!amounts.length) return "";
  const min = Math.min(...amounts);
  const price = formatMoney(min, p.currency, locale);
  const label = amounts.some((a) => a !== min) ? t("From {price}", { price }) : price;
  return p.interval ? t(`{price} / ${p.interval}`, { price: label }) : label;
}

/** Units left across the product (null when it doesn't track inventory). */
export function unitsLeft(p: CatalogProduct): number | null {
  if (!p.trackInventory) return null;
  if (p.variants.length) return p.variants.reduce((n, v) => n + Math.max(0, v.stock ?? 0), 0);
  return Math.max(0, p.stock ?? 0);
}
