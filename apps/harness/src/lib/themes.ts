import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteConfig } from "@opensell/data";

/**
 * Site themes live in apps/harness/themes/<id>/: theme.json (name, description, fonts,
 * preview colours) and theme.css (design tokens and a few rules, including the
 * --font-body / --font-display families).
 *
 * Every theme is published into the managed site's Open Sell settings ("themes": a manifest
 * with Google Fonts URLs; "theme-css:<id>": the stylesheet; "theme": the active one). The
 * site's Open Sell middleware links the active theme, or a previewed one (?os_theme=<id>),
 * into each page. Switching is instant: no rebuild, no restart, and content is untouched,
 * locally and on Cloudflare alike.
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

/** Publishes every theme's stylesheet and the manifest into the site's settings. */
export async function publishThemes(config: SiteConfig, themesDir: string) {
  const themes = listThemes(themesDir);
  const manifest = Object.fromEntries(themes.map((t) => [t.id, { name: t.name, fonts: googleFontsUrl(t) }]));
  const current = await config.get(["themes", ...themes.map((t) => `theme-css:${t.id}`)]);
  const changed: Record<string, string> = {};
  const manifestJson = JSON.stringify(manifest);
  if (current.themes !== manifestJson) changed.themes = manifestJson;
  for (const t of themes) {
    const css = readFileSync(join(themesDir, t.id, "theme.css"), "utf8");
    if (current[`theme-css:${t.id}`] !== css) changed[`theme-css:${t.id}`] = css;
  }
  await config.set(changed); // only what changed, so publishing on every start is cheap and keeps cache-busting stamps stable
}

export async function currentTheme(config: SiteConfig): Promise<string | null> {
  return (await config.get(["theme"])).theme ?? null;
}

/** Switches the site's look. Instant: the site's middleware reads the choice on the next request. */
export async function applyTheme(config: SiteConfig, themesDir: string, id: string): Promise<ThemeInfo> {
  const theme = listThemes(themesDir).find((t) => t.id === id);
  if (!theme) throw new Error(`No theme called "${id}"`);
  await publishThemes(config, themesDir);
  await config.set({ theme: id });
  return theme;
}

/**
 * The template's own src/styles/theme.css stays empty in an Open Sell site: the active theme
 * comes from the middleware, and this file is for the merchant's own overrides on top.
 */
export const THEME_OVERRIDES_STUB = `/*
  Your overrides. Open Sell adds the active theme's stylesheet to every page (switch themes
  in Open Sell > Themes); anything here applies on top of the template's defaults but under
  the theme. Edit freely.
*/
`;
