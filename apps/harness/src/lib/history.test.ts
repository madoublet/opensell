import { describe, expect, it } from "vitest";
import { diff, type Snapshot } from "./history.ts";

const base: Snapshot = {
  pages: [
    { id: "p1", slug: "home", title: "Home", revisionId: "r1" },
    { id: "p2", slug: "contact", title: "Contact", revisionId: "r2" },
  ],
  settings: { title: "Stride & Co.", tagline: "Sneakers", logo: null },
  menus: [{ name: "primary", label: "Primary", items: [{ label: "Shop", url: "/shop" }] }],
  config: { theme: "store", brand: null, "brand.css": null, "custom.css": null, cart: "{}" },
};

describe("history diff", () => {
  it("reports nothing for identical snapshots", () => {
    expect(diff(base, structuredClone(base))).toEqual([]);
  });

  it("names each kind of change in merchant terms", () => {
    const after = structuredClone(base);
    after.pages[0]!.revisionId = "r9"; // home edited
    after.pages = after.pages.filter((p) => p.id !== "p2"); // contact removed
    after.pages.push({ id: "p3", slug: "about", title: "About", revisionId: "r3" }); // about added
    after.settings.tagline = "New";
    after.config.theme = "bold";
    after.config["custom.css"] = "a{}";
    expect(diff(base, after).map((c) => c.label)).toEqual([
      "Home page",
      "Added the About page",
      "Removed the Contact page",
      "Store name, tagline or logo",
      "Theme",
      "Custom styles",
    ]);
  });

  it("reads snapshots taken before settings moved into the site", () => {
    const old = { ...structuredClone(base), config: undefined } as unknown as Snapshot;
    expect(diff(old, structuredClone(old))).toEqual([]);
  });
});
