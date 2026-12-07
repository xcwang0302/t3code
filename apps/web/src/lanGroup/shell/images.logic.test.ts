import { LAN_GROUP_ATTACHMENT_MAX_BYTES, LAN_GROUP_MESSAGE_MAX_IMAGES } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  acceptImages,
  base64ToBytes,
  bytesToBase64,
  firstRejection,
  type ImageCandidate,
} from "./images.logic";

const png = (name: string, size = 1_000): ImageCandidate => ({ name, type: "image/png", size });

describe("images a chat message can carry", () => {
  it("takes images of a type browsers show and turns away the rest with why", () => {
    const { accepted, rejected } = acceptImages(0, [
      png("shot.png"),
      { name: "notes.pdf", type: "application/pdf", size: 10 },
      { name: "huge.jpg", type: "image/jpeg", size: LAN_GROUP_ATTACHMENT_MAX_BYTES + 1 },
      { name: "icon.svg", type: "image/svg+xml", size: 10 },
    ]);
    expect(accepted.map((file) => file.name)).toEqual(["shot.png"]);
    expect(rejected.map((entry) => [entry.file.name, entry.reason])).toEqual([
      ["notes.pdf", "type"],
      ["huge.jpg", "size"],
      ["icon.svg", "type"],
    ]);
  });

  it("stops at the most images one message carries, counting those already added", () => {
    const files = Array.from({ length: 4 }, (_, index) => png(`${index}.png`));
    const { accepted, rejected } = acceptImages(LAN_GROUP_MESSAGE_MAX_IMAGES - 2, files);
    expect(accepted.map((file) => file.name)).toEqual(["0.png", "1.png"]);
    expect(rejected.map((entry) => entry.reason)).toEqual(["count", "count"]);
  });

  it("explains the rejections by the one that matters most", () => {
    expect(firstRejection([])).toBeNull();
    expect(firstRejection([{ reason: "type" }, { reason: "size" }])).toBe("size");
    expect(firstRejection([{ reason: "type" }, { reason: "count" }])).toBe("count");
  });

  it("round-trips bytes through base64, past the chunk size", () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, index) => index % 256);
    const base64 = bytesToBase64(bytes);
    expect(base64).toBe(Buffer.from(bytes).toString("base64"));
    expect(base64ToBytes(base64)).toEqual(bytes);
  });
});
