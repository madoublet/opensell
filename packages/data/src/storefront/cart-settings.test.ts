import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CartSettingsStore } from "./cart-settings.ts";
import { MemorySiteConfig } from "./site-config.ts";

/** The drawer's built-in defaults (Cart.astro), used when the site has no saved cart settings. */
const kitDefaults = (() => {
  const source = readFileSync(new URL("../../../../apps/harness/storefront/src/components/opensell/Cart.astro", import.meta.url), "utf8");
  const literal = /const defaults: CartConfig = (\{[\s\S]*?\n\});/.exec(source)?.[1];
  if (!literal) throw new Error("Couldn't find the defaults in Cart.astro");
  return new Function(`return (${literal})`)();
})();

describe("CartSettingsStore", () => {
  it("defaults match the storefront kit's drawer", async () => {
    expect(await new CartSettingsStore(new MemorySiteConfig()).get()).toEqual(kitDefaults);
  });

  it("merges colours, validates, and saves what the drawer reads", async () => {
    const config = new MemorySiteConfig();
    const store = new CartSettingsStore(config);
    await store.update({ title: "Your bag", colors: { accent: "#1eff7a" } });
    const next = await store.update({ colors: { accentText: "#041f10" }, freeShippingThreshold: 15000 });
    expect(next).toMatchObject({ title: "Your bag", freeShippingThreshold: 15000, colors: { accent: "#1eff7a", accentText: "#041f10", background: null } });
    expect(JSON.parse(config.values.get("cart")!)).toEqual(next);
    await expect(store.update({ width: 2000 })).rejects.toThrow();
    await expect(store.update({ colors: { accent: "red; background: url(x)" } })).rejects.toThrow();
  });

  it("falls back to defaults when the saved value is unreadable", async () => {
    const config = new MemorySiteConfig();
    config.values.set("cart", "{ not json");
    expect((await new CartSettingsStore(config).get()).title).toBe("Your cart");
  });
});
