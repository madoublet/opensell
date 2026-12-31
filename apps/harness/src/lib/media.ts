import sharp from "sharp";

/**
 * Makes an image web-ready before it goes into the site's media: at most 1600px on its long
 * side; photos become WebP (quality 80, typically a tenth of a camera or AI-generated PNG/JPEG);
 * images with real transparency (logos, cut-outs) stay PNG, compressed.
 */
export async function optimizeImage(data: Uint8Array, filename: string): Promise<{ data: Uint8Array; filename: string; mimeType: string }> {
  const base = filename.replace(/\.[^.]+$/, "");
  const img = sharp(data, { failOn: "none" }).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
  const { hasAlpha } = await sharp(data).metadata();
  const transparent = hasAlpha ? !(await sharp(data).stats()).isOpaque : false;
  if (transparent) return { data: new Uint8Array(await img.png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer()), filename: `${base}.png`, mimeType: "image/png" };
  return { data: new Uint8Array(await img.webp({ quality: 80 }).toBuffer()), filename: `${base}.webp`, mimeType: "image/webp" };
}

/**
 * Browser icons from one image: trimmed of empty borders and centred on a square, as a 32px
 * tab icon (transparency kept) and a 180px home-screen icon (phones need a solid background,
 * so transparent parts become `background`).
 */
export async function makeFavicon(data: Uint8Array, background = "#ffffff"): Promise<{ icon: Uint8Array; appleTouch: Uint8Array }> {
  const trimmed = await sharp(data, { failOn: "none" }).rotate().trim({ threshold: 10 }).png().toBuffer().catch(() => sharp(data).png().toBuffer());
  const square = (size: number, pad: number, bg: { r: number; g: number; b: number; alpha: number }) =>
    sharp(trimmed)
      .resize({ width: size - pad * 2, height: size - pad * 2, fit: "contain", background: bg })
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: bg })
      .png({ compressionLevel: 9 })
      .toBuffer();
  const hex = /^#?([0-9a-f]{6})$/i.exec(background)?.[1] ?? "ffffff";
  const solid = { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), alpha: 1 };
  const [icon, appleTouch] = await Promise.all([square(32, 1, { r: 0, g: 0, b: 0, alpha: 0 }), square(180, 18, solid)]);
  return { icon: new Uint8Array(icon), appleTouch: new Uint8Array(await sharp(appleTouch).flatten({ background: solid }).png().toBuffer()) };
}
