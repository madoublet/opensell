import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CartSettingsStore } from "./cart-settings.ts";

const kitDefaults = JSON.parse(
  readFileSync(new URL("../../../../apps/harness/storefront/src/storerig/cart.config.json", import.meta.url), "utf8"),
);

describe("CartSettingsStore", () => {
  it("defaults match the storefront kit's cart.config.json", () => {
    const store = new CartSettingsStore(join(mkdtempSync(join(tmpdir(), "sr-")), "missing.json"));
    expect(store.get()).toEqual(kitDefaults);
  });

  it("merges colours, validates, and writes the file the drawer reads", () => {
    const path = join(mkdtempSync(join(tmpdir(), "sr-")), "src/storerig/cart.config.json");
    const store = new CartSettingsStore(path);
    store.update({ title: "Your bag", colors: { accent: "#1eff7a" } });
    const next = store.update({ colors: { accentText: "#041f10" }, freeShippingThreshold: 15000 });
    expect(next).toMatchObject({ title: "Your bag", freeShippingThreshold: 15000, colors: { accent: "#1eff7a", accentText: "#041f10", background: null } });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(next);
    expect(() => store.update({ width: 2000 })).toThrow();
    expect(() => store.update({ colors: { accent: "red; background: url(x)" } })).toThrow();
  });

  it("falls back to defaults when the file is unreadable", () => {
    const path = join(mkdtempSync(join(tmpdir(), "sr-")), "cart.config.json");
    writeFileSync(path, "{ not json");
    expect(new CartSettingsStore(path).get().title).toBe("Your cart");
  });
});
