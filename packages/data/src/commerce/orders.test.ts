import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { toOrder } from "./stripe.ts";

const session = (extra: object) =>
  ({ id: "cs_test_abcdefgh12345678", created: 1_700_000_000, amount_total: 12000, currency: "usd", customer: null, customer_details: null, line_items: { data: [] }, payment_status: "paid", mode: "payment", metadata: {}, payment_intent: "pi_1", ...extra }) as unknown as Stripe.Checkout.Session;

describe("orders", () => {
  it("carries the shipping address checkout collected, when there is one", () => {
    const address = { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" };
    expect(toOrder(session({ collected_information: { shipping_details: { name: "Ann Lee", address } } }), "https://dashboard.stripe.com/test").shippingAddress).toEqual({
      name: "Ann Lee",
      line1: "1 Main St",
      line2: null,
      city: "Portland",
      state: "OR",
      postalCode: "97201",
      country: "US",
    });
    expect(toOrder(session({ collected_information: null }), "").shippingAddress).toBeNull();
  });
});
