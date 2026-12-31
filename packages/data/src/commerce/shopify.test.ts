import { afterEach, describe, expect, it } from "vitest";
import { ShopifyCommerce } from "./shopify.ts";

/** A fake Shopify: answers the token grant and routes GraphQL by operation name, recording every call. */
function fakeShopify(ops: Record<string, (vars: any) => unknown>) {
  const calls: { op: string; vars: any; token: string | null }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/admin/oauth/access_token") {
      const form = new URLSearchParams(String(init?.body));
      calls.push({ op: "token", vars: Object.fromEntries(form), token: null });
      return Response.json({ access_token: "tok", scope: "read_products", expires_in: 86399 });
    }
    const { query, variables } = JSON.parse(String(init?.body));
    const op = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "anonymous";
    calls.push({ op, vars: variables, token: new Headers(init?.headers).get("x-shopify-access-token") });
    const handler = ops[op];
    return handler ? Response.json({ data: handler(variables) }) : Response.json({ errors: [{ message: `No fake for ${op}` }] });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

let restore = () => {};
afterEach(() => restore());

const shop = { OpenSellShop: () => ({ shop: { currencyCode: "USD" }, location: { id: "gid://shopify/Location/1" } }) };

const variant = (id: number, size: string, price: string, qty: number | null) => ({
  id: `gid://shopify/ProductVariant/${id}`,
  price,
  inventoryQuantity: qty,
  selectedOptions: [{ name: "Size", value: size }],
  media: { nodes: [] },
  inventoryItem: { id: `gid://shopify/InventoryItem/${id}`, tracked: qty !== null, requiresShipping: true },
});
const runner = {
  id: "gid://shopify/Product/100",
  title: "Runner",
  description: "Light.",
  status: "ACTIVE",
  hasOnlyDefaultVariant: false,
  options: [{ name: "Size", optionValues: [{ name: "10" }, { name: "11" }] }],
  features: { value: '["Breathable","Recycled sole"]' },
  media: { nodes: [{ id: "gid://shopify/MediaImage/9", image: { url: "https://cdn.shopify.com/runner.jpg" } }] },
  variants: { nodes: [variant(201, "11", "125.00", 0), variant(200, "10", "120.00", 3)] },
};

const connect = () => new ShopifyCommerce({ shop: "Demo-Store", clientId: "client", clientSecret: "secret" });

describe("ShopifyCommerce", () => {
  it("gets a token with the app's client credentials once, and reads products with options, features and stock", async () => {
    const fake = fakeShopify({ ...shop, OpenSellProducts: () => ({ products: { nodes: [runner], pageInfo: { hasNextPage: false, endCursor: null } } }) });
    restore = fake.restore;
    const commerce = connect();
    const [p] = await commerce.listProducts();
    await commerce.listProducts();
    expect(fake.calls.filter((c) => c.op === "token")).toEqual([{ op: "token", vars: { grant_type: "client_credentials", client_id: "client", client_secret: "secret" }, token: null }]);
    expect(fake.calls.filter((c) => c.op !== "token").every((c) => c.token === "tok")).toBe(true);
    expect(p).toMatchObject({
      id: "100",
      name: "Runner",
      features: ["Breathable", "Recycled sole"],
      options: [{ name: "Size", values: ["10", "11"] }],
      unitAmount: 12000,
      currency: "usd",
      trackInventory: true,
      images: ["https://cdn.shopify.com/runner.jpg"],
      dashboardUrl: "https://admin.shopify.com/store/demo-store/products/100",
    });
    expect(p!.variants.map((v) => [v.priceId, v.label, v.unitAmount, v.stock])).toEqual([
      ["200", "10", 12000, 3],
      ["201", "11", 12500, 0],
    ]);
  });

  it("creates a product with productSet, publishes it and sets each variant's stock at the primary location", async () => {
    let created: any;
    const fake = fakeShopify({
      ...shop,
      OpenSellProductSet: (v) => ((created = v.input), { productSet: { product: { id: "gid://shopify/Product/100" }, userErrors: [] } }),
      OpenSellPublications: () => ({ publications: { nodes: [{ id: "gid://shopify/Publication/1" }, { id: "gid://shopify/Publication/2" }] } }),
      OpenSellPublish: () => ({ publishablePublish: { userErrors: [] } }),
      OpenSellProduct: () => ({ product: runner }),
      OpenSellSetStock: () => ({ inventorySetQuantities: { userErrors: [] } }),
    });
    restore = fake.restore;
    await connect().createProduct({
      name: "Runner",
      unitAmount: 12000,
      currency: "usd",
      features: ["Breathable"],
      trackInventory: true,
      options: [{ name: "Size", values: ["10", "11"] }],
      variants: [
        { options: { Size: "10" }, unitAmount: 12000, stock: 3 },
        { options: { Size: "11" }, unitAmount: 12500, stock: 5 },
      ],
    });
    expect(created.productOptions).toEqual([{ name: "Size", values: [{ name: "10" }, { name: "11" }] }]);
    expect(created.variants.map((v: any) => [v.optionValues, v.price, v.inventoryItem])).toEqual([
      [[{ optionName: "Size", name: "10" }], "120.00", { tracked: true, requiresShipping: true }],
      [[{ optionName: "Size", name: "11" }], "125.00", { tracked: true, requiresShipping: true }],
    ]);
    expect(created.metafields).toEqual([{ namespace: "opensell", key: "features", type: "list.single_line_text_field", value: '["Breathable"]' }]);
    expect(fake.calls.find((c) => c.op === "OpenSellPublish")!.vars.input).toEqual([{ publicationId: "gid://shopify/Publication/1" }, { publicationId: "gid://shopify/Publication/2" }]);
    const stock = fake.calls.find((c) => c.op === "OpenSellSetStock")!.vars.input;
    expect(stock.quantities).toEqual([
      { inventoryItemId: "gid://shopify/InventoryItem/201", locationId: "gid://shopify/Location/1", quantity: 5, changeFromQuantity: null },
      { inventoryItemId: "gid://shopify/InventoryItem/200", locationId: "gid://shopify/Location/1", quantity: 3, changeFromQuantity: null },
    ]);
  });

  it("gives a product without options Shopify's default variant, and keeps existing variants by id on a price change", async () => {
    let set: any;
    const plain = { ...runner, hasOnlyDefaultVariant: true, options: [{ name: "Title", optionValues: [{ name: "Default Title" }] }], variants: { nodes: [{ ...variant(300, "Default Title", "10.00", null), selectedOptions: [{ name: "Title", value: "Default Title" }] }] } };
    const fake = fakeShopify({ ...shop, OpenSellProduct: () => ({ product: plain }), OpenSellProductSet: (v) => ((set = v), { productSet: { product: { id: plain.id }, userErrors: [] } }) });
    restore = fake.restore;
    const p = await connect().updateProduct("100", { unitAmount: 1500 });
    expect(p.options).toEqual([]);
    expect(set.identifier).toEqual({ id: "gid://shopify/Product/100" });
    expect(set.input.productOptions).toEqual([{ name: "Title", values: [{ name: "Default Title" }] }]);
    expect(set.input.variants).toMatchObject([{ id: "gid://shopify/ProductVariant/300", price: "15.00", optionValues: [{ optionName: "Title", name: "Default Title" }] }]);
  });

  it("lists paid orders with Shopify's order number and marks one shipped as a fulfillment", async () => {
    const order = (fulfilled: boolean) => ({
      id: "gid://shopify/Order/5001",
      name: "#1001",
      createdAt: "2026-12-20T10:00:00Z",
      email: "ann@example.com",
      cancelledAt: null,
      displayFinancialStatus: "PAID",
      customer: { id: "gid://shopify/Customer/7", displayName: "Ann Lee" },
      totalPriceSet: { shopMoney: { amount: "120.00", currencyCode: "USD" } },
      shippingAddress: { name: "Ann Lee", address1: "1 Main St", address2: null, city: "Portland", provinceCode: "OR", zip: "97201", countryCodeV2: "US" },
      fulfillments: fulfilled ? [{ status: "SUCCESS", createdAt: "2026-12-21T10:00:00Z", trackingInfo: [{ url: "https://track.example/1" }] }] : [],
      lineItems: { nodes: [{ title: "Runner", variantTitle: "10", quantity: 1, originalTotalSet: { shopMoney: { amount: "120.00" } }, product: { id: "gid://shopify/Product/100" }, variant: { id: "gid://shopify/ProductVariant/200" } }] },
    });
    let shipped = false;
    const fake = fakeShopify({
      OpenSellOrders: () => ({ orders: { nodes: [order(shipped), { ...order(false), id: "gid://shopify/Order/5000", displayFinancialStatus: "PENDING" }], pageInfo: { hasNextPage: false, endCursor: null } } }),
      OpenSellOrderFulfillment: () => ({ order: { fulfillments: [], fulfillmentOrders: { nodes: [{ id: "gid://shopify/FulfillmentOrder/1", status: "OPEN" }] } } }),
      OpenSellShip: () => ((shipped = true), { fulfillmentCreate: { fulfillment: { id: "gid://shopify/Fulfillment/1" }, userErrors: [] } }),
    });
    restore = fake.restore;
    const commerce = connect();
    const orders = await commerce.listOrders();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: "5001", number: "1001", amountTotal: 12000, customerEmail: "ann@example.com", customerName: "Ann Lee", shippingAddress: { city: "Portland", country: "US" }, lineItems: [{ description: "Runner (10)", productId: "100", priceId: "200" }] });
    const updated = await commerce.setOrderShipping("5001", { trackingUrl: "https://track.example/1" });
    expect(fake.calls.find((c) => c.op === "OpenSellShip")!.vars.fulfillment).toEqual({ lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: "gid://shopify/FulfillmentOrder/1" }], notifyCustomer: true, trackingInfo: { url: "https://track.example/1" } });
    expect(updated.trackingUrl).toBe("https://track.example/1");
  });

  it("adds a customer with Shopify's own marketing consent and keeps source and details in a metafield", async () => {
    let input: any;
    const fake = fakeShopify({
      OpenSellCustomers: () => ({ customers: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } }),
      OpenSellCustomerCreate: (v) => ((input = v.input), { customerCreate: { customer: { id: "gid://shopify/Customer/9" }, userErrors: [] } }),
      OpenSellCustomer: () => ({
        customer: { id: "gid://shopify/Customer/9", firstName: "Ann", lastName: "Lee", createdAt: "2026-12-28T00:00:00Z", defaultEmailAddress: { emailAddress: "ann@example.com", marketingState: "SUBSCRIBED", marketingUpdatedAt: "2026-12-28T00:00:00Z" }, defaultPhoneNumber: null, profile: { value: input.metafields[0].value } },
      }),
    });
    restore = fake.restore;
    const { customer, created } = await connect().upsertCustomer({ email: "Ann@Example.com", name: "Ann Lee", source: "Registrations", marketingOptIn: true, details: { shoe_size: "10" } });
    expect(created).toBe(true);
    expect(input).toMatchObject({ email: "ann@example.com", firstName: "Ann", lastName: "Lee", emailMarketingConsent: { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN" } });
    expect(customer).toMatchObject({ id: "9", name: "Ann Lee", marketingOptIn: true, source: "Registrations", details: { shoe_size: "10" } });
  });

  it("creates discount codes that shoppers type at Shopify's checkout", async () => {
    let discount: any;
    const node = { id: "gid://shopify/DiscountCodeNode/77", discount: { __typename: "DiscountCodeBasic", status: "ACTIVE", createdAt: "2026-12-28T00:00:00Z", endsAt: null, usageLimit: 100, asyncUsageCount: 0, codes: { nodes: [{ code: "SPRING20" }] }, customerGets: { value: { percentage: 0.2 }, items: {} }, minimumRequirement: { greaterThanOrEqualToSubtotal: { amount: "50.0" } } } };
    const fake = fakeShopify({
      ...shop,
      OpenSellDiscounts: () => ({ discountNodes: { nodes: [] } }),
      OpenSellDiscountCreate: (v) => ((discount = v.discount), { discountCodeBasicCreate: { codeDiscountNode: { id: node.id }, userErrors: [] } }),
      OpenSellDiscount: () => ({ discountNode: node }),
    });
    restore = fake.restore;
    const d = await connect().createDiscount({ code: "spring20", percentOff: 20, maxRedemptions: 100, minimumAmount: 5000 });
    expect(discount).toMatchObject({ code: "SPRING20", context: { all: "ALL" }, usageLimit: 100, customerGets: { value: { percentage: 0.2 }, items: { all: true } }, minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: "50.00" } } });
    expect(d).toMatchObject({ id: "77", code: "SPRING20", active: true, percentOff: 20, minimumAmount: 5000, maxRedemptions: 100 });
    await expect(connect().createDiscount({ code: "FIRST10", percentOff: 10, firstTimeOnly: true })).rejects.toThrow(/first orders/);
  });
});
