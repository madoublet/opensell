import { afterEach, describe, expect, it } from "vitest";
import { SquareCommerce } from "./square.ts";

/** A fake Square API: routes by "METHOD /path" (query string dropped), recording every call. */
function fakeSquare(routes: Record<string, (body: any, url: URL) => unknown>) {
  const calls: { route: string; body: any; url: URL }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const route = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/v2/, "")}`;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ route, body, url });
    const handler = routes[route] ?? Object.entries(routes).find(([k]) => k.endsWith("*") && route.startsWith(k.slice(0, -1)))?.[1];
    if (!handler) return Response.json({ errors: [{ detail: `No fake for ${route}` }] }, { status: 404 });
    return Response.json(handler(body, url));
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

let restore = () => {};
afterEach(() => restore());

const location = { "GET /locations/L1": () => ({ location: { id: "L1", currency: "USD", status: "ACTIVE" } }) };

const shoe = {
  type: "ITEM",
  id: "ITEM1",
  custom_attribute_values: { "app:opensell_options": { key: "opensell_options", string_value: "Size / Color" }, opensell_features: { string_value: "Suede upper\nRubber sole" }, opensell_ships: { boolean_value: true } },
  item_data: {
    name: "Dress Sneaker",
    description_plaintext: "A dress sneaker.",
    image_ids: ["IMG1"],
    variations: [
      { type: "ITEM_VARIATION", id: "V2", item_variation_data: { name: "11 / Black", price_money: { amount: 5000, currency: "USD" }, track_inventory: true } },
      { type: "ITEM_VARIATION", id: "V1", item_variation_data: { name: "10 / Black", price_money: { amount: 4500, currency: "USD" }, track_inventory: true, image_ids: ["IMG2"] } },
    ],
  },
};
const images = [
  { type: "IMAGE", id: "IMG1", image_data: { url: "https://sq/shoe.jpg" } },
  { type: "IMAGE", id: "IMG2", image_data: { url: "https://sq/black.jpg" } },
];

describe("SquareCommerce", () => {
  it("reads catalog items as products: options from variation names, features, photos and stock", async () => {
    const fake = fakeSquare({
      ...location,
      "POST /catalog/search": () => ({ objects: [shoe], related_objects: images }),
      "POST /inventory/counts/batch-retrieve": () => ({ counts: [{ catalog_object_id: "V1", quantity: "3", state: "IN_STOCK" }] }),
    });
    restore = fake.restore;
    const [p] = await new SquareCommerce({ accessToken: "t", locationId: "L1", sandbox: true }).listProducts();
    expect(p).toMatchObject({
      id: "ITEM1",
      name: "Dress Sneaker",
      features: ["Suede upper", "Rubber sole"],
      shippable: true,
      trackInventory: true,
      options: [
        { name: "Size", values: ["11", "10"] },
        { name: "Color", values: ["Black"] },
      ],
      unitAmount: 4500,
      currency: "usd",
      images: ["https://sq/shoe.jpg"],
      dashboardUrl: "https://app.squareupsandbox.com/dashboard/items/library/ITEM1",
    });
    expect(p!.variants.map((v) => [v.priceId, v.label, v.unitAmount, v.stock, v.image])).toEqual([
      ["V2", "11 / Black", 5000, 0, null],
      ["V1", "10 / Black", 4500, 3, "https://sq/black.jpg"],
    ]);
  });

  it("creates an item with one variation per variant, its attributes and stock counts", async () => {
    let upserted: any;
    const fake = fakeSquare({
      ...location,
      "POST /catalog/search": (b) => (b.object_types[0] === "CUSTOM_ATTRIBUTE_DEFINITION" ? { objects: [] } : { objects: [] }),
      "POST /catalog/batch-upsert": () => ({}),
      "POST /catalog/object": (b) => {
        upserted ??= b.object;
        return { catalog_object: { ...b.object, id: "NEW" }, id_mappings: [{ client_object_id: "#variation-0", object_id: "VA" }, { client_object_id: "#variation-1", object_id: "VB" }] };
      },
      "GET /catalog/object/NEW": () => ({ object: { ...upserted, id: "NEW" }, related_objects: [] }),
      "POST /inventory/changes/batch-create": () => ({}),
      "POST /inventory/counts/batch-retrieve": () => ({ counts: [] }),
    });
    restore = fake.restore;
    await new SquareCommerce({ accessToken: "t", locationId: "L1" }).createProduct({
      name: "Tee",
      unitAmount: 2500,
      currency: "usd",
      features: ["Soft cotton"],
      shippable: true,
      trackInventory: true,
      options: [{ name: "Size", values: ["S", "M"] }],
      variants: [
        { options: { Size: "S" }, unitAmount: 2500, stock: 4 },
        { options: { Size: "M" }, unitAmount: 2700, stock: 2 },
      ],
    });
    // Open Sell's three attributes are defined once.
    const defs = fake.calls.find((c) => c.route === "POST /catalog/batch-upsert")!.body.batches[0].objects.map((o: any) => o.custom_attribute_definition_data.key);
    expect(defs).toEqual(["opensell_options", "opensell_features", "opensell_ships"]);
    expect(upserted.custom_attribute_values).toEqual({ opensell_options: { string_value: "Size" }, opensell_features: { string_value: "Soft cotton" }, opensell_ships: { boolean_value: true } });
    expect(upserted.item_data.variations.map((v: any) => [v.item_variation_data.name, v.item_variation_data.price_money, v.item_variation_data.track_inventory])).toEqual([
      ["S", { amount: 2500, currency: "USD" }, true],
      ["M", { amount: 2700, currency: "USD" }, true],
    ]);
    const counts = fake.calls.find((c) => c.route === "POST /inventory/changes/batch-create")!.body.changes.map((c: any) => [c.physical_count.catalog_object_id, c.physical_count.quantity]);
    expect(counts).toEqual([
      ["VA", "4"],
      ["VB", "2"],
    ]);
  });

  it("refuses subscriptions, discount codes and features that don't fit Square's field", async () => {
    const square = new SquareCommerce({ accessToken: "t", locationId: "L1" });
    await expect(square.createProduct({ name: "Box", unitAmount: 900, currency: "usd", interval: "month" })).rejects.toThrow(/subscriptions/);
    await expect(square.createDiscount()).rejects.toThrow(/discount codes/);
    await expect(square.createProduct({ name: "Box", unitAmount: 900, currency: "usd", features: Array(15).fill("x".repeat(20)) })).rejects.toThrow(/255 characters/);
  });

  it("lists only paid orders from Open Sell's checkout, with the buyer from the payment", async () => {
    const fake = fakeSquare({
      ...location,
      "POST /orders/search": () => ({
        orders: [
          { id: "ORD1", created_at: "2026-12-20T10:00:00Z", state: "OPEN", metadata: { opensell_order: "ABCD2345" }, total_money: { amount: 4500, currency: "USD" }, tenders: [{ id: "PAY1" }], line_items: [{ name: "Dress Sneaker", variation_name: "10 / Black", quantity: "1", catalog_object_id: "V1", total_money: { amount: 4500 }, metadata: { product_id: "ITEM1" } }] },
          { id: "ORD2", created_at: "2026-12-20T09:00:00Z", state: "DRAFT", total_money: { amount: 100, currency: "USD" } },
        ],
      }),
      "GET /payments/PAY1": () => ({ payment: { id: "PAY1", customer_id: "C1", buyer_email_address: "ann@example.com" } }),
      "POST /customers/bulk-retrieve": () => ({ responses: { C1: { customer: { id: "C1", given_name: "Ann", family_name: "Lee", created_at: "2026-01-01T00:00:00Z" } } } }),
    });
    restore = fake.restore;
    const orders = await new SquareCommerce({ accessToken: "t", locationId: "L1" }).listOrders();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: "ORD1", number: "ABCD2345", customerEmail: "ann@example.com", customerName: "Ann Lee", amountTotal: 4500, lineItems: [{ description: "Dress Sneaker (10 / Black)", productId: "ITEM1", priceId: "V1" }] });
    const search = fake.calls.find((c) => c.route === "POST /orders/search")!.body;
    expect(search.query.filter.source_filter).toEqual({ source_names: ["Open Sell"] });
  });

  it("marks an order shipped in its metadata", async () => {
    let sent: any;
    const fake = fakeSquare({
      ...location,
      "GET /orders/ORD1": () => ({ order: { id: "ORD1", version: 3, location_id: "L1", created_at: "2026-12-20T10:00:00Z", state: "OPEN", metadata: { opensell_order: "ABCD2345" }, tenders: [{ id: "PAY1" }] } }),
      "PUT /orders/ORD1": (b) => ((sent = b), { order: { id: "ORD1", created_at: "2026-12-20T10:00:00Z", state: "OPEN", metadata: b.order.metadata, tenders: [{ id: "PAY1" }] } }),
      "GET /payments/PAY1": () => ({ payment: { id: "PAY1" } }),
    });
    restore = fake.restore;
    const order = await new SquareCommerce({ accessToken: "t", locationId: "L1" }).setOrderShipping("ORD1", { trackingUrl: "https://track.example/1" });
    expect(sent.order.version).toBe(3);
    expect(sent.order.metadata).toMatchObject({ opensell_order: "ABCD2345", opensell_tracking_url: "https://track.example/1" });
    expect(order.trackingUrl).toBe("https://track.example/1");
    expect(order.shippedAt).toBeInstanceOf(Date);
  });

  it("adds a customer, records consent in the opt-in group and keeps details in Open Sell's attribute", async () => {
    let attr: any;
    const fake = fakeSquare({
      "GET /customers/groups": () => ({ groups: [{ id: "G1", name: "Email marketing (Open Sell)" }] }),
      "GET /customers/custom-attribute-definitions/opensell": () => ({ custom_attribute_definition: { key: "opensell" } }),
      "POST /customers/search": () => ({ customers: [] }),
      "POST /customers": (b) => ({ customer: { id: "C9", created_at: "2026-12-28T00:00:00Z", email_address: b.email_address, given_name: b.given_name, family_name: b.family_name } }),
      "GET /customers/C9/custom-attributes/opensell": () => (attr ? { custom_attribute: { value: attr } } : {}),
      "PUT /customers/C9/groups/G1": () => ({}),
      "POST /customers/C9/custom-attributes/opensell": (b) => ((attr = b.custom_attribute.value), {}),
    });
    restore = fake.restore;
    const { customer, created } = await new SquareCommerce({ accessToken: "t", locationId: "L1" }).upsertCustomer({ email: "Ann@Example.com", name: "Ann Lee", source: "Registrations", marketingOptIn: true, details: { shoe_size: "10" } });
    expect(created).toBe(true);
    expect(customer).toMatchObject({ id: "C9", name: "Ann Lee", email: "ann@example.com", marketingOptIn: true, source: "Registrations", details: { shoe_size: "10" } });
    expect(fake.calls.some((c) => c.route === "PUT /customers/C9/groups/G1")).toBe(true);
    expect(JSON.parse(attr).marketing_opt_in_at).toMatch(/^\d{4}-/);
  });
});
