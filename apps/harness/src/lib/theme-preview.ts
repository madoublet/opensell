import type { Theme } from "@opensell/site";

/** A theme's look in the shape the Themes and Settings screens draw swatches and cards from. */
export function themePreview(t: Theme) {
  const px = (v: string) => (v.endsWith("rem") ? Math.round(parseFloat(v) * 16) : parseInt(v, 10) || 0);
  return {
    bg: t.tokens.bg,
    surface: t.tokens.muted,
    text: t.tokens.fg,
    muted: t.tokens.mutedFg,
    brand: t.tokens.primary,
    onBrand: t.tokens.primaryFg,
    accent: t.tokens.accent,
    radius: Math.min(32, px(t.tokens.radiusCard)),
    buttonRadius: Math.min(99, px(t.tokens.radiusButton)),
    uppercase: t.tokens.headingCase === "uppercase",
    serif: /serif/i.test(t.fonts.display) && !/sans-serif/i.test(t.fonts.display.split(",")[0]!),
  };
}

/** The first family in a CSS font stack, e.g. "Archivo Black". */
export const fontName = (stack: string) => stack.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
