import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BrandSettingsStore } from "./brand-settings.ts";

describe("BrandSettingsStore", () => {
  it("saves overrides, compiles only the set tokens to CSS, and resets with null", () => {
    const dir = mkdtempSync(join(tmpdir(), "sr-"));
    const store = new BrandSettingsStore({ json: join(dir, "brand.json"), css: join(dir, "public/brand.css") });
    expect(readFileSync.length).toBeGreaterThan(0);
    store.update({ colors: { brand: "#1d4ed8", onBrand: "#ffffff" }, radius: 8 });
    const css = readFileSync(join(dir, "public/brand.css"), "utf8");
    expect(css).toContain("--color-brand: #1d4ed8;");
    expect(css).toContain("--radius-lg: 8px;");
    expect(css).not.toContain("--color-bg");
    store.update({ colors: { brand: null } });
    expect(store.get().colors).toMatchObject({ brand: null, onBrand: "#ffffff" });
    expect(readFileSync(join(dir, "public/brand.css"), "utf8")).not.toContain("--color-brand");
    expect(() => store.update({ colors: { text: "red; } body { display: none" } })).toThrow();
  });
});
