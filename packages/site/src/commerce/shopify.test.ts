import { afterEach, describe, expect, it } from "vitest";
import { handleApi, type ApiEnv } from "../api.ts";
import { shopifySiteCommerce } from "./shopify.ts";

/** A fake Shopify: Admin and Storefront GraphQL routed by operation name, recording every call. */
function fakeShopify(ops: Record<string, (vars: any) => unknown>) {
  const calls: { op: string; vars: any; gql: string; url: string; headers: Headers }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body));
    const op = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "anonymous";
    calls.push({ op, vars: variables, gql: query, url: String(input), headers: new Headers(init?.headers) });
    const handler = ops[op];
    return handler ? Response.json({ data: handler(variables) }) : Response.json({ errors: [{ message: `No fake for ${op}` }] });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

let restore = () => {};
afterEach(() => restore());

const post = (path: string, body: object) =>
  new Request(`https://shop.example${path}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1", "cf-connecting-ip": "203.0.113.9" }, body: JSON.stringify(body) });

const env = (): ApiEnv => ({
  commerce: shopifySiteCommerce({ shop: "demo.myshopify.com", accessToken: "shpat_x" }),
  salt: "s",
  forms: async () => [],
  submitForm: async () => {},
  countStats: async () => {},
  countVisitor: async () => {},
});

const product = {
  id: "gid://shopify/Product/100",
  title: "Runner",
  status: "ACTIVE",
  hasOnlyDefaultVariant: false,
  featuredMedia: null,
  variants: {
    nodes: [
      { id: "gid://shopify/ProductVariant/200", price: "120.00", inventoryPolicy: "DENY", inventoryQuantity: 2, selectedOptions: [{ name: "Size", value: "10" }], media: { nodes: [] }, inventoryItem: { tracked: true, requiresShipping: true } },
      { id: "gid://shopify/ProductVariant/201", price: "120.00", inventoryPolicy: "CONTINUE", inventoryQuantity: 0, selectedOptions: [{ name: "Size", value: "11" }], media: { nodes: [] }, inventoryItem: { tracked: true, requiresShipping: true } },
    ],
  },
};

const order = {
  name: "#1001",
  email: "ann@example.com",
  createdAt: new Date(Date.now() - 60_000).toISOString(),
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  customer: { firstName: "Ann" },
  customAttributes: [{ key: "opensell_order", value: "ABCD2345" }],
  subtotalPriceSet: { shopMoney: { amount: "120.00" } },
  totalShippingPriceSet: { shopMoney: { amount: "5.00" } },
  totalTaxSet: { shopMoney: { amount: "0.00" } },
  totalDiscountsSet: { shopMoney: { amount: "0.00" } },
  totalPriceSet: { shopMoney: { amount: "125.00", currencyCode: "USD" } },
  fulfillments: [{ status: "SUCCESS", createdAt: "2026-12-21T10:00:00Z", trackingInfo: [{ url: "https://track.example/1" }] }],
  lineItems: { nodes: [{ title: "Runner", variantTitle: "10", quantity: 1, originalTotalSet: { shopMoney: { amount: "120.00" } }, image: null }] },
};

describe("Shopify storefront", () => {
  it("checks stock, then makes a Storefront cart in the shopper's language and hands back Shopify's checkout", async () => {
    const fake = fakeShopify({
      OpenSellCartProducts: () => ({ shop: { currencyCode: "USD" }, nodes: [product] }),
      OpenSellCheckout: () => ({ cartCreate: { cart: { id: "gid://shopify/Cart/hWN1a2b3c4d5e6?key=secret", checkoutUrl: "https://demo.myshopify.com/cart/c/hWN1a2b3c4d5e6?key=secret" }, userErrors: [] } }),
    });
    restore = fake.restore;
    const tooMany = await handleApi(post("/api/checkout", { lines: [{ id: "100@200", quantity: 3 }] }), env());
    expect((await tooMany!.json()).error).toBe("Only 2 left of Runner (10). Lower the quantity to check out.");

    // Size 11 keeps selling at zero (Shopify's "continue selling when out of stock"), so it isn't limited.
    const res = await handleApi(post("/api/checkout", { lines: [{ id: "100@200", quantity: 2 }, { id: "100@201", quantity: 4 }, { id: "100", quantity: 1 }], lang: "fr", prefix: "/fr" }), env());
    expect(await res!.json()).toEqual({ url: "https://demo.myshopify.com/cart/c/hWN1a2b3c4d5e6?key=secret", pending: "hWN1a2b3c4d5e6" });
    const cart = fake.calls.find((c) => c.op === "OpenSellCheckout")!;
    expect(cart.url).toBe("https://demo.myshopify.com/api/2026-10/graphql.json");
    expect(cart.headers.get("shopify-storefront-private-token")).toBe("shpat_x");
    expect(cart.headers.get("shopify-storefront-buyer-ip")).toBe("203.0.113.9");
    expect(cart.gql).toContain("@inContext(language: FR)");
    expect(cart.vars.input).toEqual({
      lines: [
        { merchandiseId: "gid://shopify/ProductVariant/200", quantity: 2 },
        { merchandiseId: "gid://shopify/ProductVariant/201", quantity: 4 },
      ],
      attributes: [{ key: "opensell_order", value: expect.stringMatching(/^[A-Z2-9]{8}$/) }],
    });
  });

  it("finds the order a pending cart became, and finds it again by email and Shopify's order number", async () => {
    const fake = fakeShopify({ OpenSellOrders: (v) => ({ orders: { nodes: v.query.includes("ann@example.com") || v.query === "cart_token:hWN1a2b3c4d5e6" ? [order] : [] } }) });
    restore = fake.restore;
    const receipt = await (await handleApi(new Request("https://shop.example/api/order/hWN1a2b3c4d5e6"), env()))!.json();
    expect(receipt).toMatchObject({ number: "1001", status: "shipped", trackingUrl: "https://track.example/1", firstName: "Ann", currency: "usd", items: [{ name: "Runner (10)", amount: 12000 }], shipping: 500, total: 12500 });
    expect(fake.calls[0]!.vars.query).toBe("cart_token:hWN1a2b3c4d5e6");

    const found = await handleApi(post("/api/orders/lookup", { email: "Ann@Example.com", number: "#1001" }), env());
    expect((await found!.json()).number).toBe("1001");
    const byOwnNumber = await handleApi(post("/api/orders/lookup", { email: "ann@example.com", number: "abcd2345" }), env());
    expect(byOwnNumber!.status).toBe(200);
    const missed = await handleApi(post("/api/orders/lookup", { email: "ann@example.com", number: "1002" }), env());
    expect(missed!.status).toBe(404);
  });
});
