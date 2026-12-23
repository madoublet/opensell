import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { googleFontsUrl, listThemes, publishThemes } from "./themes.ts";

const themesDir = new URL("../../themes", import.meta.url).pathname;

describe("themes", () => {
  it("ships Minimal first plus at least two others, each with a stylesheet declaring its fonts", () => {
    const themes = listThemes(themesDir);
    expect(themes[0]!.id).toBe("store");
    expect(themes.map((t) => t.id)).toEqual(expect.arrayContaining(["bold", "boutique"]));
    for (const t of themes) {
      const css = readFileSync(join(themesDir, t.id, "theme.css"), "utf8");
      expect(css).toContain(`--font-display: "${t.fonts.display.name}"`);
      expect(css).toContain(`--font-body: "${t.fonts.body.name}"`);
    }
  });

  it("builds Google Fonts URLs, with italics when a face has them", () => {
    const boutique = listThemes(themesDir).find((t) => t.id === "boutique")!;
    const url = googleFontsUrl(boutique);
    expect(url).toContain("family=DM+Sans:wght@400;500;600;700");
    expect(url).toContain("family=Fraunces:ital,wght@0,400;0,500;0,600;1,400;1,500;1,600");
    expect(url).toMatch(/&display=swap$/);
  });

  it("publishes every theme into the site with a manifest for the middleware", () => {
    const site = mkdtempSync(join(tmpdir(), "sr-site-"));
    publishThemes(site, themesDir);
    const manifest = JSON.parse(readFileSync(join(site, "public/storerig/themes/manifest.json"), "utf8"));
    expect(Object.keys(manifest)).toEqual(expect.arrayContaining(["store", "bold", "boutique"]));
    expect(manifest.bold).toMatchObject({ name: "Bold", css: "/storerig/themes/bold.css" });
    expect(existsSync(join(site, "public/storerig/themes/bold.css"))).toBe(true);
  });
});
