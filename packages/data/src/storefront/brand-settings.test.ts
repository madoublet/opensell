import { describe, expect, it } from "vitest";
import { BrandSettingsStore } from "./brand-settings.ts";
import { MemorySiteConfig } from "./site-config.ts";

describe("BrandSettingsStore", () => {
  it("saves overrides, compiles only the set tokens to CSS, and resets with null", async () => {
    const config = new MemorySiteConfig();
    const store = new BrandSettingsStore(config);
    await store.update({ colors: { brand: "#1d4ed8", onBrand: "#ffffff" }, radius: 8 });
    const css = config.values.get("brand.css")!;
    expect(css).toContain("--color-brand: #1d4ed8;");
    expect(css).toContain("--radius-lg: 8px;");
    expect(css).not.toContain("--color-bg");
    await store.update({ colors: { brand: null } });
    expect((await store.get()).colors).toMatchObject({ brand: null, onBrand: "#ffffff" });
    expect(config.values.get("brand.css")).not.toContain("--color-brand");
    await expect(store.update({ colors: { text: "red; } body { display: none" } })).rejects.toThrow();
  });
});
