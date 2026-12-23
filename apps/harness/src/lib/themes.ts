import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Site themes live in apps/harness/themes/<id>/: theme.json (name, description, fonts,
 * preview colours) and theme.css (design tokens and a few rules, including the
 * --font-body / --font-display families).
 *
 * Every theme is published into the managed site as a static file
 * (public/storerig/themes/<id>.css) with a manifest of Google Fonts URLs. The site's
 * StoreRig middleware links the active theme (from .storerig/theme.json), or a previewed
 * one (?sr_theme=<id>), into each page. Switching is instant: no rebuild, no restart,
 * and content is untouched.
 */
export interface ThemeFont {
  name: string;
  weights: number[];
  styles?: string[];
}

export interface ThemeInfo {
  id: string;
  name: string;
  description: string;
  fonts: { body: ThemeFont; display: ThemeFont };
  preview: Record<string, string | number | boolean>;
}

export function listThemes(themesDir: string): ThemeInfo[] {
  if (!existsSync(themesDir)) return [];
  return readdirSync(themesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(themesDir, e.name, "theme.json")))
    .map((e) => JSON.parse(readFileSync(join(themesDir, e.name, "theme.json"), "utf8")) as ThemeInfo)
    .sort((a, b) => (a.id === "store" ? -1 : b.id === "store" ? 1 : a.name.localeCompare(b.name)));
}

/** A Google Fonts stylesheet URL for a theme's two typefaces. */
export function googleFontsUrl(theme: ThemeInfo): string {
  const families = [theme.fonts.body, theme.fonts.display].map((f) => {
    const name = encodeURIComponent(f.name).replace(/%20/g, "+");
    const italic = f.styles?.includes("italic");
    const weights = [...f.weights].sort((a, b) => a - b);
    return italic
      ? `family=${name}:ital,wght@${[...weights.map((w) => `0,${w}`), ...weights.map((w) => `1,${w}`)].join(";")}`
      : `family=${name}:wght@${weights.join(";")}`;
  });
  return `https://fonts.googleapis.com/css2?${families.join("&")}&display=swap`;
}

/** Copies every theme's stylesheet into the site and writes the manifest the middleware reads. */
export function publishThemes(siteDir: string, themesDir: string) {
  const out = join(siteDir, "public/storerig/themes");
  mkdirSync(out, { recursive: true });
  const manifest: Record<string, { name: string; css: string; fonts: string }> = {};
  for (const theme of listThemes(themesDir)) {
    copyFileSync(join(themesDir, theme.id, "theme.css"), join(out, `${theme.id}.css`));
    manifest[theme.id] = { name: theme.name, css: `/storerig/themes/${theme.id}.css`, fonts: googleFontsUrl(theme) };
  }
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

/**
 * The template's own src/styles/theme.css stays empty in a StoreRig site: the active theme
 * comes from the middleware, and this file is for the merchant's own overrides on top.
 */
export const THEME_OVERRIDES_STUB = `/*
  Your overrides. StoreRig adds the active theme's stylesheet to every page (switch themes
  in StoreRig > Themes); anything here applies on top of the template's defaults but under
  the theme. Edit freely.
*/
`;
