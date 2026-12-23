import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { prepareLogo } from "./logo.ts";

describe("prepareLogo", () => {
  it("trims the white canvas and makes the background transparent", async () => {
    // A 400×300 white canvas with a 100×40 dark mark in the middle.
    const mark = await sharp({ create: { width: 100, height: 40, channels: 3, background: "#222222" } }).png().toBuffer();
    const input = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffffff" } })
      .composite([{ input: mark, left: 150, top: 130 }])
      .jpeg()
      .toBuffer();
    const out = await prepareLogo(new Uint8Array(input));
    const meta = await sharp(out.data).metadata();
    expect(out.mimeType).toBe("image/png");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.width).toBeLessThan(140); // trimmed close to the mark
    expect(meta.height).toBeLessThan(80);
  });
});
