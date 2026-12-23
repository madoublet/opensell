import { z } from "zod";
import type { SiteConfig } from "./site-config.ts";

const Color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\))$/, "a CSS colour like #1a7f37")
  .nullable();

/**
 * Brand overrides layered on whichever theme is active: colours and corner rounding.
 * Saved as JSON in the managed site (src/opensell/brand.json) and compiled to
 * public/opensell/brand.css, which the site's middleware links after the theme.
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

/** Brand colour overrides, kept in the site's Open Sell settings: "brand" (the values) and "brand.css" (what the site links). */
export class BrandSettingsStore {
  private config: SiteConfig;

  constructor(config: SiteConfig) {
    this.config = config;
  }

  async get(): Promise<BrandSettings> {
    const { brand } = await this.config.get(["brand"]);
    let saved: unknown = {};
    try {
      if (brand) saved = JSON.parse(brand);
    } catch {}
    const parsed = BrandSettingsSchema.safeParse(saved);
    return parsed.success ? parsed.data : BrandSettingsSchema.parse({});
  }

  async update(patch: BrandSettingsPatch): Promise<BrandSettings> {
    const current = await this.get();
    const next = BrandSettingsSchema.parse({
      colors: { ...current.colors, ...patch.colors },
      radius: patch.radius === undefined ? current.radius : patch.radius,
    });
    await this.config.set({ brand: JSON.stringify(next), "brand.css": brandCss(next) });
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
  return `/* Open Sell brand settings (edit in Open Sell > Settings). Generated: don't edit by hand. */\n${decls.length ? `:root {\n${decls.join("\n")}\n}\n` : ""}`;
}
