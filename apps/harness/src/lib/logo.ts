import sharp from "sharp";

/**
 * Turns a generated logo (usually a mark on a big white canvas) into something that sits well
 * in a site header: whitespace trimmed, near-white made transparent (with a soft edge so
 * anti-aliasing stays smooth), PNG.
 */
export async function prepareLogo(input: Uint8Array): Promise<{ data: Uint8Array; mimeType: string }> {
  const trimmed = await sharp(input).trim({ background: "#ffffff", threshold: 24 }).toBuffer();
  const { data, info } = await sharp(trimmed).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const lightest = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    // 250+ is background; 200–250 fades out, so edges against white stay smooth.
    if (lightest >= 250) data[i + 3] = 0;
    else if (lightest > 200) data[i + 3] = Math.round((data[i + 3]! * (250 - lightest)) / 50);
  }
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .resize({ height: 240, withoutEnlargement: true }) // plenty for a header, light to load
    .png()
    .toBuffer();
  return { data: new Uint8Array(png), mimeType: "image/png" };
}
