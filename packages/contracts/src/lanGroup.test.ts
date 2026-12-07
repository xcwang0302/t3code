import { describe, expect, it } from "vite-plus/test";

import * as Schema from "effect/Schema";

import {
  formatLanGroupInviteUrl,
  LAN_GROUP_AVATAR_MAX_LENGTH,
  LanGroupAvatar,
  parseLanGroupInviteUrl,
} from "./lanGroup.ts";

const fingerprint = "ab".repeat(32);

describe("LAN group invite links", () => {
  it("round-trips the host, code and certificate fingerprint", () => {
    const url = formatLanGroupInviteUrl({
      hostUrl: "https://192.168.1.24:3774/",
      code: "c0de",
      certFingerprint: fingerprint,
    });
    expect(url).toBe(`https://192.168.1.24:3774/lan-group/join#code=c0de&fp=${fingerprint}`);
    expect(parseLanGroupInviteUrl(url)).toEqual({
      hostUrl: "https://192.168.1.24:3774",
      code: "c0de",
      certFingerprint: fingerprint,
    });
  });

  it("rejects plain http, other paths and a malformed fingerprint", () => {
    expect(parseLanGroupInviteUrl(`http://h:1/lan-group/join#code=c&fp=${fingerprint}`)).toBeNull();
    expect(parseLanGroupInviteUrl(`https://h:1/other#code=c&fp=${fingerprint}`)).toBeNull();
    expect(parseLanGroupInviteUrl("https://h:1/lan-group/join#code=c&fp=abc")).toBeNull();
    expect(parseLanGroupInviteUrl("not a url")).toBeNull();
  });
});

describe("LAN group avatars", () => {
  const isAvatar = Schema.is(LanGroupAvatar);

  it("accepts a small PNG, JPEG or WebP data URL", () => {
    expect(isAvatar("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isAvatar("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(isAvatar("data:image/webp;base64,UklGRg==")).toBe(true);
  });

  it("rejects other types, other URLs and oversized pictures", () => {
    expect(isAvatar("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isAvatar("data:text/html;base64,PGI+")).toBe(false);
    expect(isAvatar("https://example.com/me.png")).toBe(false);
    expect(isAvatar(`data:image/png;base64,${"A".repeat(LAN_GROUP_AVATAR_MAX_LENGTH)}`)).toBe(
      false,
    );
  });
});
