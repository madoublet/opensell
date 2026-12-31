import type { FieldDef, RecordValue } from "@opensell/data";
import { api, money } from "../../lib/client.ts";

/** Product names by Stripe id, for product fields (filled by loadProductNames). */
export const productNames = new Map<string, string>();
let loading: Promise<void> | null = null;

/** Loads the store's product names once; resolves when they're known (or Stripe isn't set up). */
export function loadProductNames(): Promise<void> {
  loading ??= api<{ products: { id: string; name: string }[] }>("/api/products")
    .then((r) => r.products.forEach((p) => productNames.set(p.id, p.name)))
    .catch(() => void (loading = null));
  return loading;
}

export function formatValue(field: FieldDef | undefined, value: RecordValue | undefined, currency = "usd"): string {
  if (value == null || value === "" || !field) return "";
  if (field.widget === "money") return money(Number(value), currency);
  if (field.widget === "product") return productNames.get(String(value)) ?? String(value);
  switch (field.type) {
    case "boolean":
      return value ? "Yes" : "No";
    case "datetime":
      return field.widget === "date"
        ? new Date(`${value}T00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
        : new Date(String(value)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    default:
      return String(value);
  }
}

export const isNumeric = (f: FieldDef) => f.type === "number" || f.type === "integer";

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local calendar date of a stored value: date-only strings as-is, UTC datetimes converted to local time. */
export function localDateOf(field: FieldDef | undefined, value: RecordValue | undefined): string | null {
  if (value == null || value === "") return null;
  return field?.widget === "date" ? String(value) : localDate(new Date(String(value)));
}
