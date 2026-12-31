import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppsRepo, MemoryCommerce, migrate, openSqlite, type NewProduct, type ProductUpdate } from "@opensell/data";
import { SiteStore, type Page } from "@opensell/site";
import { storeTools } from "./tools.ts";

async function fakeWebsite() {
  const store = new SiteStore(await mkdtemp(join(tmpdir(), "os-site-")));
  await store.ensure({ title: "Test Store" });
  return { store, pageUrl: (slug: string) => `/site/${slug === "home" ? "" : slug}` };
}

async function setup() {
  const created: NewProduct[] = [];
  const updated: ({ id: string } & ProductUpdate)[] = [];
  const commerce = new MemoryCommerce();
  commerce.createProduct = async (p: NewProduct) => {
    created.push(p);
    return { id: "prod_1", name: p.name, description: null, active: true, features: [], shippable: null, trackInventory: false, stock: null, options: [], variants: [], priceId: "price_1", unitAmount: p.unitAmount, currency: p.currency, interval: null, images: [], checkoutUrl: null, dashboardUrl: "" };
  };
  commerce.updateProduct = async (id: string, u: ProductUpdate) => {
    updated.push({ id, ...u });
    return { id, name: u.name ?? "X", description: null, active: true, features: [], shippable: null, trackInventory: false, stock: null, options: [], variants: [], priceId: "price_2", unitAmount: u.unitAmount ?? null, currency: "usd", interval: null, images: [], checkoutUrl: null, dashboardUrl: "" };
  };
  commerce.createCheckoutLink = async (id: string) => `https://pay.example/${id}`;
  const website = await fakeWebsite();
  const db = openSqlite(":memory:");
  await migrate(db);
  const apps = new AppsRepo(db);
  const tools = new Map(storeTools({ commerce, website, apps, forms: null, images: null, builder: null }).map((t) => [t.name, t]));
  return { tools, created, updated, apps, commerce, store: website.store };
}

describe("storeTools", () => {
  it("archives records by filter and adds people to customers without marketing consent", async () => {
    const { tools, apps, commerce } = await setup();
    await apps.create({
      slug: "registrations", label: "Registrations", labelSingular: "registration",
      fields: [{ slug: "name", label: "Name", type: "string" }, { slug: "email", label: "Email", type: "string", widget: "email" }],
      view: { type: "table", columns: ["name"] },
    });
    await apps.createRecord("registrations", { name: "Ann", email: "ann@example.com" });
    const run = (name: string, input: unknown) => tools.get(name)!.run(tools.get(name)!.input.parse(input), { emit: () => {} } as never);
    expect(await run("add_records_to_customers", { app: "registrations", all: true })).toMatchObject({ added: 1 });
    expect(commerce.customers[0]).toMatchObject({ email: "ann@example.com", marketingOptIn: false, source: "Registrations" });
    await expect(run("archive_records", { app: "registrations" })).rejects.toThrow("Say which records");
    expect(await run("archive_records", { app: "registrations", all: true })).toEqual({ archived: 1 });
    expect(await apps.listRecords("registrations")).toEqual([]);
  });

  it("create_product applies defaults and maps to the commerce provider", async () => {
    const { tools, created } = await setup();
    const tool = tools.get("create_product")!;
    const input = tool.input.parse({ name: "Gift card", unit_amount: 2500, currency: "USD" });
    await tool.run(input);
    expect(created).toEqual([{ name: "Gift card", description: undefined, unitAmount: 2500, currency: "usd", interval: undefined }]);
  });

  it("create_product rejects a non-integer price", async () => {
    const { tools } = await setup();
    expect(tools.get("create_product")!.input.safeParse({ name: "X", unit_amount: 9.99 }).success).toBe(false);
  });

  it("create_checkout_link returns the url", async () => {
    const { tools } = await setup();
    expect(await tools.get("create_checkout_link")!.run({ product_id: "prod_1" })).toEqual({ url: "https://pay.example/prod_1" });
  });

  it("omits commerce tools until Stripe is configured", async () => {
    const db = openSqlite(":memory:");
    const names = storeTools({ commerce: null, website: await fakeWebsite(), apps: new AppsRepo(db), forms: null, images: null, builder: null }).map((t) => t.name);
    expect(names).not.toContain("create_product");
    expect(names).toContain("create_app");
  });

  it("create_app and add_record go through the apps repo", async () => {
    const { tools } = await setup();
    const def = tools.get("create_app")!.input.parse({
      slug: "clients",
      label: "Clients",
      labelSingular: "client",
      fields: [{ slug: "name", label: "Name", type: "string", required: true }],
      view: { type: "table" },
    });
    await tools.get("create_app")!.run(def);
    const rec = await tools.get("add_record")!.run({ app: "clients", values: { name: "Ella" } });
    expect(rec).toMatchObject({ values: { name: "Ella" } });
  });

  it("every tool schema converts to JSON Schema", async () => {
    const { tools } = await setup();
    for (const t of tools.values()) expect(() => z.toJSONSchema(t.input, { io: "input" })).not.toThrow();
  });

  it("update_product converts a price change and archive into a commerce update", async () => {
    const { tools, updated } = await setup();
    const tool = tools.get("update_product")!;
    await tool.run(tool.input.parse({ product_id: "prod_9", unit_amount: 1800 }));
    await tool.run(tool.input.parse({ product_id: "prod_9", archived: true }));
    expect(updated).toEqual([
      { id: "prod_9", name: undefined, description: undefined, unitAmount: 1800, interval: undefined, active: undefined },
      { id: "prod_9", name: undefined, description: undefined, unitAmount: undefined, interval: undefined, active: false },
    ]);
  });

  it("update_section merges fields, keeps id and type, and null removes an optional field", async () => {
    const { tools, store } = await setup();
    await tools.get("update_section")!.run({ page: "home", id: "promo", changes: { heading: "New drop", eyebrow: null, type: "faq", id: "evil" } });
    const home = (await store.getPage("home"))!;
    expect(home.sections[0]).toMatchObject({ id: "promo", type: "promo", heading: "New drop", button: { label: "Shop now", href: "/shop" } });
    expect(home.sections[0]).not.toHaveProperty("eyebrow");
    await expect(tools.get("update_section")!.run({ page: "home", id: "promo", changes: { layout: "sideways" } })).rejects.toThrow();
  });

  it("add_section validates, adds an id, and inserts after another section; move and remove work", async () => {
    const { tools, store } = await setup();
    const r = (await tools.get("add_section")!.run({ page: "home", section: { type: "testimonials", items: [{ quote: "Love them", author: "Ann", rating: 5 }] }, after: "promo" })) as { sections: { id: string; type: string }[] };
    expect(r.sections.map((s) => s.type)).toEqual(["promo", "testimonials", "incentives", "products", "faq"]);
    expect(r.sections[1]!.id).toBe("testimonials-1");
    await expect(tools.get("add_section")!.run({ page: "home", section: { type: "nope" } })).rejects.toThrow();
    await tools.get("move_section")!.run({ page: "home", id: "testimonials-1", position: 0 });
    await tools.get("remove_section")!.run({ page: "home", id: "faq" });
    expect(((await store.getPage("home")) as Page).sections.map((s) => s.id)).toEqual(["testimonials-1", "promo", "incentives", "products"]);
  });

  it("create_page refuses reserved addresses; update_website merges brand and validates the theme", async () => {
    const { tools, store } = await setup();
    await expect(tools.get("create_page")!.run({ slug: "shop", title: "Shop", sections: [] })).rejects.toThrow("used by the store");
    await tools.get("create_page")!.run({ slug: "lookbook", title: "Lookbook", sections: [{ type: "text", body: "Hello" }] });
    expect((await store.getPage("lookbook"))!.sections[0]).toMatchObject({ id: "text-1", type: "text", align: "left" });
    await tools.get("update_website")!.run({ brand: { primary: "#e11d48" }, announcement: "Free shipping" });
    await tools.get("update_website")!.run({ brand: { accent: "#000" } });
    const site = await store.getSite();
    expect(site.brand).toMatchObject({ primary: "#e11d48", accent: "#000" });
    expect(site.announcement).toBe("Free shipping");
    await expect(tools.get("update_website")!.run({ theme: "neon" })).rejects.toThrow("Unknown theme");
  });

  it("update_product maps billing: an interval makes a subscription, one_time removes it", async () => {
    const { tools, updated } = await setup();
    const tool = tools.get("update_product")!;
    await tool.run(tool.input.parse({ product_id: "prod_7", interval: "month" }));
    await tool.run(tool.input.parse({ product_id: "prod_7", interval: "one_time" }));
    expect(updated.map((u) => u.interval)).toEqual(["month", null]);
  });
});
