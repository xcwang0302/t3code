import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_IMAGE_MIME_TYPES,
  LAN_GROUP_MESSAGE_MAX_IMAGES,
} from "@t3tools/contracts";

/** What the composer checks of a picked, pasted or dropped file. */
export interface ImageCandidate {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export type ImageRejection = "type" | "size" | "count";

/**
 * The files that can go with the message, in order: images of a type browsers show, small enough
 * to upload, while the message has room. The rest come back with why.
 */
export function acceptImages<File extends ImageCandidate>(
  alreadyAttached: number,
  files: ReadonlyArray<File>,
): {
  readonly accepted: ReadonlyArray<File>;
  readonly rejected: ReadonlyArray<{ readonly file: File; readonly reason: ImageRejection }>;
} {
  const accepted: Array<File> = [];
  const rejected: Array<{ readonly file: File; readonly reason: ImageRejection }> = [];
  for (const file of files) {
    if (!LAN_GROUP_IMAGE_MIME_TYPES.includes(file.type)) {
      rejected.push({ file, reason: "type" });
    } else if (file.size > LAN_GROUP_ATTACHMENT_MAX_BYTES) {
      rejected.push({ file, reason: "size" });
    } else if (alreadyAttached + accepted.length >= LAN_GROUP_MESSAGE_MAX_IMAGES) {
      rejected.push({ file, reason: "count" });
    } else {
      accepted.push(file);
    }
  }
  return { accepted, rejected };
}

/** The worst reason among rejections, so one message explains them: count, then size, then type. */
export function firstRejection(
  rejected: ReadonlyArray<{ readonly reason: ImageRejection }>,
): ImageRejection | null {
  for (const reason of ["count", "size", "type"] as const) {
    if (rejected.some((entry) => entry.reason === reason)) return reason;
  }
  return null;
}

const CHUNK = 0x8000;

/** Base64 of the bytes, as `attachment.upload` takes them. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
