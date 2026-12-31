import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeFavicon } from "./media.ts";

describe("makeFavicon", () => {
  it("makes a 32px icon that keeps transparency and a solid 180px home-screen icon from a wide image", async () => {
    // A wide red mark on a transparent background, like a wordmark logo.
    const wide = await sharp({ create: { width: 400, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 300, height: 60, channels: 4, background: { r: 220, g: 20, b: 60, alpha: 1 } } }).png().toBuffer(), left: 50, top: 20 }])
      .png()
      .toBuffer();
    const { icon, appleTouch } = await makeFavicon(new Uint8Array(wide), "#fbf8f3");
    const small = await sharp(icon).metadata();
    const big = await sharp(appleTouch).metadata();
    expect([small.width, small.height, small.format, small.hasAlpha]).toEqual([32, 32, "png", true]);
    expect([big.width, big.height, big.format]).toEqual([180, 180, "png"]);
    expect((await sharp(appleTouch).stats()).isOpaque).toBe(true);
    const corner = await sharp(appleTouch).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    expect([...corner.subarray(0, 3)]).toEqual([0xfb, 0xf8, 0xf3]); // the theme background, not black
  });
});
