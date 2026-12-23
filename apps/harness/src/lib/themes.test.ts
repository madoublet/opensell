import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemorySiteConfig } from "@opensell/data";
import { describe, expect, it, vi } from "vitest";
import { applyTheme, currentTheme, googleFontsUrl, listThemes, publishThemes } from "./themes.ts";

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

  it("publishes every theme into the site's settings, writing only what changed", async () => {
    const config = new MemorySiteConfig();
    await publishThemes(config, themesDir);
    const manifest = JSON.parse(config.values.get("themes")!);
    expect(Object.keys(manifest)).toEqual(expect.arrayContaining(["store", "bold", "boutique"]));
    expect(manifest.bold).toMatchObject({ name: "Bold", fonts: expect.stringContaining("fonts.googleapis.com") });
    expect(config.values.get("theme-css:bold")).toContain("--font-display");
    const set = vi.spyOn(config, "set");
    await publishThemes(config, themesDir);
    expect(set).toHaveBeenCalledWith({});
  });

  it("switches themes and rejects unknown ones", async () => {
    const config = new MemorySiteConfig();
    expect((await applyTheme(config, themesDir, "bold")).name).toBe("Bold");
    expect(await currentTheme(config)).toBe("bold");
    await expect(applyTheme(config, themesDir, "nope")).rejects.toThrow("No theme");
  });
});
