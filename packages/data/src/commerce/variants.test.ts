import { describe, expect, it } from "vitest";
import { allCombinations, validateVariants } from "./stripe.ts";

const options = [
  { name: "Size", values: ["9", "10"] },
  { name: "Color", values: ["White", "Black"] },
];

describe("variants", () => {
  it("lists every combination of the options", () => {
    expect(allCombinations(options)).toEqual([
      { Size: "9", Color: "White" },
      { Size: "9", Color: "Black" },
      { Size: "10", Color: "White" },
      { Size: "10", Color: "Black" },
    ]);
  });

  it("accepts a subset of combinations with their own prices", () => {
    expect(() => validateVariants(options, [{ options: { Size: "9", Color: "White" }, unitAmount: 12000 }, { options: { Size: "10", Color: "White" }, unitAmount: 12500 }])).not.toThrow();
  });

  it("rejects variants that don't fit the options, duplicates and missing prices", () => {
    expect(() => validateVariants(options, [{ options: { Size: "12", Color: "White" }, unitAmount: 1 }])).toThrow("Size from");
    expect(() => validateVariants(options, [{ options: { Size: "9", Color: "White" }, unitAmount: 1 }, { options: { Size: "9", Color: "White" }, unitAmount: 2 }])).toThrow("twice");
    expect(() => validateVariants(options, [{ options: { Size: "9", Color: "White" }, unitAmount: 1.5 }])).toThrow("price");
    expect(() => validateVariants([{ name: "Size", values: ["9", "9"] }], [])).toThrow("distinct");
    expect(() => validateVariants([{ name: "Size", values: Array.from({ length: 80 }, (_, i) => `Value ${i}`) }], [])).toThrow("500");
  });
});
