import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  formatLanGroupInviteUrl,
  LAN_GROUP_SHARE_TITLE_MAX_LENGTH,
  LanGroupCommand,
  LanGroupMessage,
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

describe("LAN group shares", () => {
  const decodeMessage = Schema.decodeUnknownSync(LanGroupMessage);
  const decodeCommand = Schema.decodeUnknownSync(LanGroupCommand);
  const message = {
    id: "m1",
    seq: 1,
    author: { type: "member", memberId: "a" },
    text: "We picked option B.",
    mentions: [],
    replyTo: null,
    card: null,
    createdAt: "2026-12-16T00:00:00.000Z",
    updatedAt: "2026-12-16T00:00:00.000Z",
  };
  const send = { type: "message.send", text: "Notes", mentions: [], replyTo: null };

  it("keeps messages written before shares existed", () => {
    expect(decodeMessage(message).share).toBeUndefined();
  });

  it("carries a share on messages and on message.send", () => {
    const share = { kind: "summary", title: "Export plan", requirementId: "r1" };
    expect(decodeMessage({ ...message, share }).share).toEqual(share);
    expect(decodeCommand({ ...send, share: { kind: "files", title: "Logs" } })).toMatchObject({
      share: { kind: "files", title: "Logs" },
    });
  });

  it("rejects an unknown kind, an empty title and one over the limit", () => {
    expect(() => decodeCommand({ ...send, share: { kind: "thread", title: "x" } })).toThrow();
    expect(() => decodeCommand({ ...send, share: { kind: "summary", title: "  " } })).toThrow();
    const long = "x".repeat(LAN_GROUP_SHARE_TITLE_MAX_LENGTH + 1);
    expect(() => decodeCommand({ ...send, share: { kind: "summary", title: long } })).toThrow();
  });
});
