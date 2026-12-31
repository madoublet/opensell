import { describe, expect, it } from "vitest";
import { MemoryCommerce } from "./memory.ts";

describe("discount codes", () => {
  it("creates codes in upper case, refuses duplicates while active, and turns them off", async () => {
    const c = new MemoryCommerce();
    const d = await c.createDiscount({ code: "summer20", percentOff: 20, maxRedemptions: 50 });
    expect(d).toMatchObject({ code: "SUMMER20", active: true, percentOff: 20, maxRedemptions: 50, timesRedeemed: 0 });
    await expect(c.createDiscount({ code: "SUMMER20", percentOff: 10 })).rejects.toThrow(/already an active code/);
    await expect(c.createDiscount({ code: "no spaces", percentOff: 10 })).rejects.toThrow(/letters, digits/);
    await c.setDiscountActive(d.id, false);
    expect((await c.createDiscount({ code: "SUMMER20", amountOff: 500 })).amountOff).toBe(500); // free again once the old one is off
    expect((await c.listDiscounts()).map((x) => x.active)).toEqual([true, false]);
  });
});
