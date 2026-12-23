import { describe, expect, it } from "vitest";
import type { Customer } from "@opensell/data";
import { groupCustomers } from "./customers.ts";

const c = (id: string, email: string | null, created: string, extra: Partial<Customer> = {}): Customer => ({
  id, email, name: null, phone: null, createdAt: new Date(created), source: null, marketingOptIn: false, marketingOptInAt: null, details: {}, dashboardUrl: "", ...extra,
});

describe("groupCustomers", () => {
  it("combines records that share an email (any case) and totals their orders", () => {
    const people = groupCustomers(
      [
        c("cus_1", "Matt@Example.com", "2019-01-01", { name: "Matt" }),
        c("cus_2", "matt@example.com", "2024-01-01", { source: "Registrations", marketingOptIn: true }),
        c("cus_3", null, "2024-02-01", { name: "No email" }),
      ],
      new Map([
        ["cus_1", { orders: 2, spent: 5000, currency: "usd" }],
        ["cus_2", { orders: 1, spent: 1500, currency: "usd" }],
      ]),
    );
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      key: "matt@example.com",
      name: "Matt",
      ids: ["cus_2", "cus_1"],
      source: "Registrations",
      marketingOptIn: true,
      joined: new Date("2019-01-01").toISOString(),
      totals: { orders: 3, spent: 6500, currency: "usd" },
    });
    expect(people[1]).toMatchObject({ key: "cus_3", email: null, ids: ["cus_3"] });
  });
});
