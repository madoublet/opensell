import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const Color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\))$/, "a CSS colour like #1a7f37")
  .nullable();

/**
 * Brand overrides layered on whichever theme is active: colours and corner rounding.
 * Saved as JSON in the managed site (src/storerig/brand.json) and compiled to
 * public/storerig/brand.css, which the site's middleware links after the theme.
 * null means "use the theme's value".
 */
export const BrandSettingsSchema = z.object({
  colors: z
    .object({
      brand: Color.default(null).describe("Buttons and key highlights"),
      onBrand: Color.default(null).describe("Text on buttons"),
      accent: Color.default(null).describe("Small accents: badges, progress bars, marks"),
      background: Color.default(null).describe("Page background"),
      surface: Color.default(null).describe("Cards and panels"),
      text: Color.default(null).describe("Main text colour"),
    })
    .default({ brand: null, onBrand: null, accent: null, background: null, surface: null, text: null }),
  radius: z.number().int().min(0).max(32).nullable().default(null).describe("Corner rounding in px for cards and photos; null keeps the theme's"),
});
export type BrandSettings = z.infer<typeof BrandSettingsSchema>;

export const BrandSettingsPatchSchema = z.object({
  colors: BrandSettingsSchema.shape.colors.unwrap().partial().optional(),
  radius: BrandSettingsSchema.shape.radius.optional(),
});
export type BrandSettingsPatch = z.infer<typeof BrandSettingsPatchSchema>;

export class BrandSettingsStore {
  private jsonPath: string;
  private cssPath: string;

  constructor(paths: { json: string; css: string }) {
    this.jsonPath = paths.json;
    this.cssPath = paths.css;
  }

  get(): BrandSettings {
    let saved: unknown = {};
    try {
      if (existsSync(this.jsonPath)) saved = JSON.parse(readFileSync(this.jsonPath, "utf8"));
    } catch {}
    const parsed = BrandSettingsSchema.safeParse(saved);
    return parsed.success ? parsed.data : BrandSettingsSchema.parse({});
  }

  update(patch: BrandSettingsPatch): BrandSettings {
    const current = this.get();
    const next = BrandSettingsSchema.parse({
      colors: { ...current.colors, ...patch.colors },
      radius: patch.radius === undefined ? current.radius : patch.radius,
    });
    for (const [path, body] of [
      [this.jsonPath, JSON.stringify(next, null, 2) + "\n"],
      [this.cssPath, brandCss(next)],
    ] as const) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    }
    return next;
  }
}

/** The CSS the site loads: only the tokens the merchant actually set. */
export function brandCss(b: BrandSettings): string {
  const c = b.colors;
  const decls: string[] = [];
  const set = (token: string, value: string | null) => value && decls.push(`  ${token}: ${value};`);
  set("--color-brand", c.brand);
  set("--color-on-brand", c.onBrand);
  set("--color-accent", c.accent);
  set("--color-bg", c.background);
  set("--color-surface", c.surface);
  set("--color-text", c.text);
  if (b.radius !== null) {
    const r = b.radius;
    for (const [token, value] of [["--radius-sm", r * 0.5], ["--radius", r * 0.75], ["--radius-lg", r], ["--radius-xl", r * 1.15], ["--radius-media", r * 1.3]] as const) {
      set(token, `${Math.round(value)}px`);
    }
  }
  return `/* StoreRig brand settings (edit in StoreRig > Settings). Generated: don't edit by hand. */\n${decls.length ? `:root {\n${decls.join("\n")}\n}\n` : ""}`;
}
