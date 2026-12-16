import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_MESSAGE_MAX_LENGTH,
  type LanGroupCommand,
  type LanGroupId,
  type LanGroupRequirementId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  conversationEntries,
  conversationMarkdown,
  defaultSummary,
  planShare,
  redactWorkspacePaths,
  sendLanGroupShare,
  type ShareEntry,
} from "./shareContent.logic";

const row = (
  id: string,
  item: Record<string, unknown>,
  visibility: OrchestrationV2ProjectedTurnItem["visibility"] = "local",
) =>
  ({
    position: 0,
    visibility,
    sourceThreadId: "thread-1",
    sourceItemId: id,
    item,
  }) as unknown as OrchestrationV2ProjectedTurnItem;

const user = (text: string, extra: Record<string, unknown> = {}) => ({
  type: "user_message",
  createdBy: "user",
  text,
  attachments: [],
  ...extra,
});
const ai = (text: string, extra: Record<string, unknown> = {}) => ({
  type: "assistant_message",
  text,
  streaming: false,
  ...extra,
});

const entry = (id: string, author: ShareEntry["author"], text: string): ShareEntry => ({
  id,
  author,
  fromThread: null,
  text,
  attachments: [],
  unfinished: false,
});

describe("conversationEntries", () => {
  it("keeps only what people wrote and the AI answered, without the thread's folders", () => {
    const shot = {
      type: "image",
      id: "att-1",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 9,
    };
    const entries = conversationEntries(
      [
        row("u1", user("Fix C:\\work\\app\\src\\a.ts", { attachments: [shot] })),
        row("r1", { type: "reasoning", text: "thinking", streaming: false }),
        row("c1", { type: "command_execution", command: "ls" }),
        row("a0", ai("Looking at the file", { phase: "commentary" })),
        row("a1", ai("Done in C:/work/app/src/a.ts, not C:/work/app2")),
        row("s1", user("hidden", {}), "synthetic"),
        row("w1", user("script", { workflowScript: true })),
        row("k1", user("/compact", { idleCompaction: "onReturn" })),
        row("p1", user("from the parent"), "inherited"),
        row(
          "l1",
          user("hi", { linkedSender: { environmentId: "e", threadId: "t", title: "Other" } }),
        ),
        row("g1", user("by an agent", { createdBy: "agent" })),
        row("a2", ai("still going", { streaming: true })),
      ],
      ["C:\\work\\app"],
    );
    expect(entries.map((value) => [value.id, value.author, value.text, value.unfinished])).toEqual([
      ["u1", "user", "Fix .\\src\\a.ts", false],
      ["a1", "ai", "Done in ./src/a.ts, not C:/work/app2", false],
      ["p1", "user", "from the parent", false],
      ["l1", "thread", "hi", false],
      ["g1", "agent", "by an agent", false],
      ["a2", "ai", "still going", true],
    ]);
    expect(entries[0]?.attachments).toEqual([shot]);
    expect(entries[3]?.fromThread).toBe("Other");
  });
});

describe("redactWorkspacePaths", () => {
  it("rewrites the folder in either separator and leaves a root alone", () => {
    expect(redactWorkspacePaths("/home/me/app/x and /home/me/app", ["/home/me/app/", "/"])).toBe(
      "./x and .",
    );
  });
});

describe("defaultSummary", () => {
  it("starts from the last finished answer and marks a cut one", () => {
    expect(
      defaultSummary([
        entry("1", "ai", "first"),
        entry("2", "user", "q"),
        entry("3", "ai", "last"),
      ]),
    ).toBe("last");
    const long = defaultSummary([entry("1", "ai", "x".repeat(LAN_GROUP_MESSAGE_MAX_LENGTH + 10))]);
    expect(long.length).toBeLessThanOrEqual(LAN_GROUP_MESSAGE_MAX_LENGTH);
    expect(long.endsWith("[Excerpt: the AI's full answer is longer.]")).toBe(true);
    expect(defaultSummary([entry("1", "user", "only a question")])).toBe("");
  });
});

describe("conversationMarkdown", () => {
  it("says what it holds and counts the files it leaves out", () => {
    const files = [
      { type: "file", id: "a", name: "a.txt", mimeType: "text/plain", sizeBytes: 1 },
      { type: "file", id: "b", name: "b.txt", mimeType: "text/plain", sizeBytes: 1 },
    ] as const;
    const text = conversationMarkdown({
      title: "Export",
      entries: [{ ...entry("1", "user", "look"), attachments: files }, entry("2", "ai", "ok")],
      whole: true,
      sharedAttachmentIds: new Set(["a"]),
    });
    expect(text).toBe(
      [
        "# Export",
        "> The whole conversation: 2 messages. Only messages are included: no tool activity, reasoning or hidden messages.",
        "## User\n\nlook\n\n_Attached: a.txt_\n\n_1 attachment not shared._",
        "## AI\n\nok",
      ].join("\n\n") + "\n",
    );
  });
});

describe("planShare", () => {
  const file = { key: "f", name: "f.txt", mimeType: "text/plain", sizeBytes: 10 };
  const markdown = (text: string) => ({ text, count: 2 });

  it("sends a conversation that fits in the message itself", () => {
    expect(
      planShare({
        kind: "conversation",
        title: "T",
        body: "Look",
        markdown: markdown("# T\n"),
        files: [],
      }),
    ).toEqual({ ok: true, text: "Look\n\n# T", markdown: null, files: [] });
  });

  it("sends a longer one whole as a file under a line that names it", () => {
    const long = "y".repeat(LAN_GROUP_MESSAGE_MAX_LENGTH + 1);
    expect(
      planShare({
        kind: "conversation",
        title: "My: chat",
        body: "",
        markdown: markdown(long),
        files: [file],
      }),
    ).toEqual({
      ok: true,
      text: "The whole conversation, 2 messages, is in the attached file My_ chat.md.",
      markdown: { name: "My_ chat.md", text: long },
      files: [file],
    });
  });

  it.each([
    [
      "conversation-too-large",
      {
        kind: "selection",
        body: "",
        markdown: markdown("z".repeat(LAN_GROUP_ATTACHMENT_MAX_BYTES + 1)),
        files: [],
      },
    ],
    [
      "too-many-files",
      {
        kind: "conversation",
        body: "",
        markdown: markdown("z".repeat(LAN_GROUP_MESSAGE_MAX_LENGTH + 1)),
        files: [file, { ...file, key: "2" }, { ...file, key: "3" }, { ...file, key: "4" }],
      },
    ],
    [
      "no-messages",
      { kind: "selection", body: "x", markdown: { text: "# T\n", count: 0 }, files: [] },
    ],
    ["empty", { kind: "summary", body: "  ", markdown: null, files: [] }],
    ["no-files", { kind: "files", body: "only a note", markdown: null, files: [] }],
    [
      "file-too-large",
      {
        kind: "files",
        body: "",
        markdown: null,
        files: [{ ...file, sizeBytes: LAN_GROUP_ATTACHMENT_MAX_BYTES + 1 }],
      },
    ],
  ] as const)("refuses rather than cut: %s", (reason, input) => {
    expect(planShare({ title: "T", ...input })).toMatchObject({ ok: false, reason });
  });
});

describe("sendLanGroupShare", () => {
  const GROUP = "group-1" as LanGroupId;

  it("uploads the conversation file and the chosen files, then sends one message that mentions nobody", async () => {
    let next = 0;
    const command = vi.fn(async (_groupId: LanGroupId, value: LanGroupCommand) =>
      value.type === "attachment.upload" ? { attachmentId: `att-${++next}` as never } : {},
    );
    await sendLanGroupShare({
      requestId: "share-1",
      groupId: GROUP,
      kind: "conversation",
      title: " Chat ",
      requirementId: "req-1" as LanGroupRequirementId,
      plan: {
        ok: true,
        text: "line",
        markdown: { name: "Chat.md", text: "# Chat\n" },
        files: [{ key: "f", name: "f.txt", mimeType: "", sizeBytes: 2 }],
      },
      readFile: async () => new Blob(["hi"], { type: "text/plain" }),
      command,
    });
    expect(command.mock.calls.map(([, value]) => value)).toEqual([
      {
        type: "attachment.upload",
        name: "Chat.md",
        mimeType: "text/markdown",
        base64: btoa("# Chat\n"),
        purpose: "message",
      },
      {
        type: "attachment.upload",
        name: "f.txt",
        mimeType: "text/plain",
        base64: btoa("hi"),
        purpose: "message",
      },
      {
        type: "message.send",
        text: "line",
        mentions: [],
        replyTo: null,
        attachmentIds: ["att-1", "att-2"],
        share: { kind: "conversation", title: "Chat", requirementId: "req-1" },
      },
    ]);
  });

  it("sends nothing when a file is larger than the group takes", async () => {
    const command = vi.fn(async () => ({}));
    await expect(
      sendLanGroupShare({
        requestId: "share-2",
        groupId: GROUP,
        kind: "files",
        title: "f",
        requirementId: null,
        plan: {
          ok: true,
          text: "",
          markdown: null,
          files: [{ key: "f", name: "f.bin", mimeType: "", sizeBytes: null }],
        },
        readFile: async () => new Blob([new Uint8Array(LAN_GROUP_ATTACHMENT_MAX_BYTES + 1)]),
        command,
      }),
    ).rejects.toThrow("f.bin is larger than 4 MiB.");
    expect(command).not.toHaveBeenCalled();
  });
});
