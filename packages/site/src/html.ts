/**
 * A tiny HTML templating helper: `html` escapes every interpolated value unless it is `raw`
 * (or an array of them), so content from pages and Stripe can't inject markup.
 */
export class Raw {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

export const raw = (s: string) => new Raw(s);

export function escape(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type Value = Raw | string | number | boolean | null | undefined | Value[];

function part(v: Value): string {
  if (v == null || v === false || v === true) return "";
  if (Array.isArray(v)) return v.map(part).join("");
  if (v instanceof Raw) return v.value;
  return escape(v);
}

export function html(strings: TemplateStringsArray, ...values: Value[]): Raw {
  let out = strings[0]!;
  values.forEach((v, i) => (out += part(v) + strings[i + 1]!));
  return new Raw(out);
}

/** Joins class names, skipping falsy ones. */
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
