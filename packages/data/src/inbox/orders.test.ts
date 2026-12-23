import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommerceProvider, Order } from "../commerce/types.ts";
import { migrate, openSqlite, type Db } from "../db/index.ts";
import { orderToInboxItem, syncOrders } from "./orders.ts";
import { InboxRepo } from "./repo.ts";

const order: Order = {
  id: "cs_test_1",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  amountTotal: 4500,
  currency: "usd",
  customerEmail: "ella@example.com",
  customerName: "Ella B.",
  lineItems: [{ description: "Gift card", quantity: 2, amountTotal: 4500 }],
  paymentStatus: "paid",
  mode: "payment",
  dashboardUrl: "",
};

function fakeCommerce(orders: Order[]): CommerceProvider {
  return {
    name: "fake",
    listProducts: async () => [],
    createProduct: async () => {
      throw new Error("unused");
    },
    updateProduct: async () => {
      throw new Error("unused");
    },
    createCheckoutLink: async () => "",
    listOrders: async () => orders,
    parseOrderWebhook: async () => null,
  };
}

describe("orderToInboxItem", () => {
  it("summarises customer and line items", () => {
    const item = orderToInboxItem("stripe", order);
    expect(item.title).toBe("New order from Ella B.");
    expect(item.body).toBe("2 × Gift card");
    expect(item.amount).toBe(4500);
    expect(item.externalId).toBe("cs_test_1");
  });
});

describe("syncOrders", () => {
  let db: Db;
  beforeEach(async () => {
    db = openSqlite(":memory:");
    await migrate(db);
  });
  afterEach(() => db.destroy());

  it("adds new orders once and is idempotent", async () => {
    const inbox = new InboxRepo(db);
    const commerce = fakeCommerce([order]);

    expect(await syncOrders(commerce, inbox)).toBe(1);
    expect(await syncOrders(commerce, inbox)).toBe(0);
    expect(await inbox.unreadCount()).toBe(1);

    const [item] = await inbox.list();
    await inbox.markRead(item!.id);
    expect(await inbox.unreadCount()).toBe(0);
  });
});
