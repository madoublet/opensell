import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppsRepo, MemoryCommerce, migrate, openSqlite, type ContentProvider, type NewProduct, type ProductUpdate, type Block } from "@opensell/data";
import { storeTools } from "./tools.ts";

function fakeContent() {
  let blocks: Block[] = [
    { _type: "marketing_hero", _version: 1, _key: "hero", headline: "Old", image: { src: "x" } },
    { _type: "marketing_cta", _version: 1, _key: "cta", headline: "Buy" },
  ];
  const page = () => ({ id: "p1", slug: "home", title: "Home", blocks });
  const content: ContentProvider = {
    name: "fake",
    siteUrl: "http://site",
    adminUrl: "http://site/admin",
    isReachable: async () => true,
    getSettings: async () => ({ title: "Site", tagline: null }),
    updateSettings: async (s) => ({ title: s.title ?? "Site", tagline: s.tagline ?? null }),
    listPages: async () => [],
    getPage: async () => page(),
    savePage: async (_slug, input) => {
      blocks = input.blocks ?? blocks;
      return page();
    },
    createPage: async (p) => ({ id: "p2", ...p }),
    listBlockTypes: async () => [{ type: "marketing_features", label: "Features", description: null, version: 2, fields: [] }],
  };
  return content;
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
  const content = fakeContent();
  const db = openSqlite(":memory:");
  await migrate(db);
  const apps = new AppsRepo(db);
  const tools = new Map(storeTools({ commerce, content, apps, cart: null, forms: null, themes: null, images: null, builder: null, styles: null, brand: null }).map((t) => [t.name, t]));
  return { tools, created, updated, apps, commerce };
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
    const content = fakeContent();
    const names = storeTools({ commerce: null, content, apps: new AppsRepo(db), cart: null, forms: null, themes: null, images: null, builder: null, styles: null, brand: null }).map((t) => t.name);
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

  it("update_page_block merges fields, keeps block identity, and null clears a field", async () => {
    const { tools } = await setup();
    const page = (await tools.get("update_page_block")!.run({ page: "home", block_key: "hero", fields: { headline: "New", image: null, _type: "evil" } })) as { blocks: Block[] };
    expect(page.blocks[0]).toEqual({ _type: "marketing_hero", _version: 1, _key: "hero", headline: "New" });
    expect(page.blocks[1]!.headline).toBe("Buy");
  });

  it("add_page_block inserts after a block with the type's current version", async () => {
    const { tools } = await setup();
    const page = (await tools.get("add_page_block")!.run({ page: "home", block_type: "marketing_features", fields: { headline: "Why us" }, after_block_key: "hero" })) as { blocks: Block[] };
    expect(page.blocks.map((b) => b._type)).toEqual(["marketing_hero", "marketing_features", "marketing_cta"]);
    expect(page.blocks[1]).toMatchObject({ _version: 2, headline: "Why us" });
    expect(page.blocks[1]!._key).toMatch(/^sr-/);
    await expect(tools.get("add_page_block")!.run({ page: "home", block_type: "nope", fields: {} })).rejects.toThrow("Unknown block type");
  });

  it("update_product maps billing: an interval makes a subscription, one_time removes it", async () => {
    const { tools, updated } = await setup();
    const tool = tools.get("update_product")!;
    await tool.run(tool.input.parse({ product_id: "prod_7", interval: "month" }));
    await tool.run(tool.input.parse({ product_id: "prod_7", interval: "one_time" }));
    expect(updated.map((u) => u.interval)).toEqual(["month", null]);
  });
});
