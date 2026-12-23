/** An image ready to send to the assistant: base64 data plus a preview URL for the chat. */
export interface PreparedImage {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  data: string;
  preview: string; // data: URL
  name: string;
}

/** Models read images up to about this size; larger ones only cost more. */
const MAX_EDGE = 1568;
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Shrinks a pasted or uploaded image to what the model can use, keeping PNG for screenshots
 * (sharp text and UI edges) when that stays small, and JPEG otherwise. GIFs are sent as-is.
 */
export async function prepareImage(file: File | Blob, name = "image"): Promise<PreparedImage> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WebP or GIF image");
  if (file.type === "image/gif") {
    if (file.size > MAX_BYTES) throw new Error("That GIF is over 5 MB");
    const url = await asDataUrl(file);
    return { mimeType: "image/gif", data: url.split(",")[1]!, preview: url, name };
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let url = canvas.toDataURL("image/png");
  let mimeType: PreparedImage["mimeType"] = "image/png";
  if (file.type !== "image/png" || url.length * 0.75 > 1.5 * 1024 * 1024) {
    url = canvas.toDataURL("image/jpeg", 0.88);
    mimeType = "image/jpeg";
  }
  if (url.length * 0.75 > MAX_BYTES) throw new Error("That image is too large");
  return { mimeType, data: url.split(",")[1]!, preview: url, name };
}

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
