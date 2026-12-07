import { LAN_GROUP_AVATAR_MAX_LENGTH } from "@t3tools/contracts";

const AVATAR_SIZES = [96, 64];

/** A picked image, center-cropped to a square and shrunk to fit the group's avatar limit. */
export async function shrinkAvatar(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    for (const size of AVATAR_SIZES) {
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas is unavailable.");
      context.drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      let dataUrl = canvas.toDataURL("image/webp", 0.85);
      // Safari cannot encode WebP and hands back a PNG, which is much larger for photos.
      if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      if (dataUrl.length <= LAN_GROUP_AVATAR_MAX_LENGTH) return dataUrl;
    }
    throw new Error("The picture is too detailed to use.");
  } finally {
    bitmap.close();
  }
}
