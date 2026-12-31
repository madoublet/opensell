import { afterEach, describe, expect, it } from "vitest";
import { handleApi, type ApiEnv } from "../api.ts";
import { squareSiteCommerce } from "./square.ts";

function fakeSquare(routes: Record<string, (body: any, url: URL) => unknown>) {
  const calls: { route: string; body: any }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const route = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/v2/, "")}`;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ route, body });
    const handler = routes[route];
    return handler ? Response.json(handler(body, url)) : Response.json({ errors: [{ detail: `No fake for ${route}` }] }, { status: 404 });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

let restore = () => {};
afterEach(() => restore());

const item = {
  type: "ITEM",
  id: "ITEM1",
  custom_attribute_values: { opensell_options: { string_value: "Size" } },
  item_data: {
    name: "Runner",
    variations: [
      { type: "ITEM_VARIATION", id: "VAR10", item_variation_data: { name: "10", price_money: { amount: 12000, currency: "USD" }, track_inventory: true } },
      { type: "ITEM_VARIATION", id: "VAR11", item_variation_data: { name: "11", price_money: { amount: 12000, currency: "USD" } } },
    ],
  },
};

const post = (path: string, body: object) =>
  new Request(`https://shop.example${path}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" }, body: JSON.stringify(body) });

const env = (extra: Partial<ApiEnv> = {}): ApiEnv => ({
  commerce: squareSiteCommerce({ accessToken: "t", locationId: "L1", sandbox: true }),
  salt: "s",
  forms: async () => [],
  submitForm: async () => {},
  countStats: async () => {},
  countVisitor: async () => {},
  ...extra,
});

describe("Square storefront", () => {
  it("checks stock, then opens a payment link for an order stamped with Open Sell's number", async () => {
    const fake = fakeSquare({
      "POST /catalog/batch-retrieve": () => ({ objects: [item], related_objects: [] }),
      "POST /inventory/counts/batch-retrieve": () => ({ counts: [{ catalog_object_id: "VAR10", quantity: "2" }] }),
      "POST /online-checkout/payment-links": () => ({ payment_link: { id: "PL1", version: 1, url: "https://square.link/u/abc", order_id: "ORDERID123456" } }),
      "PUT /online-checkout/payment-links/PL1": () => ({}),
    });
    restore = fake.restore;
    const tooMany = await handleApi(post("/api/checkout", { lines: [{ id: "ITEM1@VAR10", quantity: 3 }] }), env());
    expect((await tooMany!.json()).error).toBe("Only 2 left of Runner (10). Lower the quantity to check out.");

    const res = await handleApi(post("/api/checkout", { lines: [{ id: "ITEM1@VAR10", quantity: 2 }, { id: "ITEM1", quantity: 1 }] }), env({ shipTo: ["US"] }));
    expect(await res!.json()).toEqual({ url: "https://square.link/u/abc" });
    const link = fake.calls.find((c) => c.route === "POST /online-checkout/payment-links")!.body;
    // A product with options can't be bought without picking one, so only the variant line goes through.
    expect(link.order.line_items).toEqual([{ catalog_object_id: "VAR10", quantity: "2", metadata: { product_id: "ITEM1" } }]);
    expect(link.order).toMatchObject({ location_id: "L1", source: { name: "Open Sell" }, metadata: { opensell_order: expect.stringMatching(/^[A-Z2-9]{8}$/) } });
    expect(link.checkout_options.ask_for_shipping_address).toBe(true);
    const update = fake.calls.find((c) => c.route === "PUT /online-checkout/payment-links/PL1")!.body;
    expect(update.payment_link.checkout_options.redirect_url).toBe("https://shop.example/thank-you?session_id=ORDERID123456");
  });

  it("shows the thank-you receipt for a paid order, and finds it again by email and number", async () => {
    const order = {
      id: "ORDERID123456",
      created_at: new Date(Date.now() - 60_000).toISOString(),
      state: "OPEN",
      metadata: { opensell_order: "ABCD2345" },
      total_money: { amount: 13500, currency: "USD" },
      total_tax_money: { amount: 0 },
      total_service_charge_money: { amount: 1500 },
      tenders: [{ id: "PAY1" }],
      line_items: [{ name: "Runner", variation_name: "10", quantity: "1", total_money: { amount: 12000 } }],
    };
    const fake = fakeSquare({
      "GET /orders/ORDERID123456": () => ({ order }),
      "GET /payments/PAY1": () => ({ payment: { id: "PAY1", buyer_email_address: "ann@example.com", customer_id: "C1" } }),
      "GET /customers/C1": () => ({ customer: { given_name: "Ann" } }),
      "POST /customers/search": () => ({ customers: [{ id: "C1" }] }),
      "POST /orders/search": () => ({ orders: [order] }),
    });
    restore = fake.restore;
    const receipt = await (await handleApi(new Request("https://shop.example/api/order/ORDERID123456"), env()))!.json();
    expect(receipt).toMatchObject({ number: "ABCD2345", status: "confirmed", email: "ann@example.com", firstName: "Ann", currency: "usd", items: [{ name: "Runner (10)", quantity: 1, amount: 12000 }], subtotal: 12000, shipping: 1500, total: 13500 });

    const found = await handleApi(post("/api/orders/lookup", { email: "Ann@Example.com", number: "abcd2345" }), env());
    expect((await found!.json()).number).toBe("ABCD2345");
    const missed = await handleApi(post("/api/orders/lookup", { email: "ann@example.com", number: "ZZZZ9999" }), env());
    expect(missed!.status).toBe(404);
  });
});
