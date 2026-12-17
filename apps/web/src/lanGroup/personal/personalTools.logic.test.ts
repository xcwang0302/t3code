import {
  EnvironmentId,
  LanGroupAttachmentId,
  LanGroupId,
  LanGroupMemberId,
  LanGroupMessageId,
  LanGroupTaskId,
  type LanGroupAttachment,
  type LanGroupMember,
  type LanGroupMessage,
  type LanGroupTask,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appendToPrompt,
  handoffMaterial,
  handoffPrompt,
  mayUsePersonalTools,
  openPersonalCards,
  personalCardInput,
} from "./personalTools.logic";

const me = LanGroupMemberId.make("me");
const other = LanGroupMemberId.make("other");
const at = "2026-12-16T00:00:00.000Z";

const file = (id: string): LanGroupAttachment => ({
  id: LanGroupAttachmentId.make(id),
  name: `${id}.txt`,
  mimeType: "text/plain",
  bytes: 3,
});

const message = (id: string, text: string, attachments: LanGroupAttachment[]): LanGroupMessage => ({
  id: LanGroupMessageId.make(id),
  seq: 1,
  author: { type: "member", memberId: other },
  text,
  mentions: [],
  replyTo: null,
  card: null,
  attachments,
  createdAt: at,
  updatedAt: at,
});

const members = [{ id: other, name: "Ana" } as LanGroupMember];
const task: LanGroupTask = {
  id: LanGroupTaskId.make("t1"),
  groupId: LanGroupId.make("g"),
  requirementId: null,
  title: "Fix login",
  details: "It loops.",
  acceptanceCriteria: ["Signs in once"],
  assignee: { type: "member", memberId: me },
  review: { mode: "none" },
  waitsOn: [],
  column: "todo",
  requestedBy: other,
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  order: 0,
  docLinks: [],
  sourceMessageId: null,
  attachments: [file("shot"), file("log")],
  createdAt: at,
  updatedAt: at,
  completedAt: null,
};
const snapshot = {
  members,
  messages: [message("m1", "Please look", [file("log")]), message("m2", "Not this", [file("x")])],
  tasks: [task],
  requirements: [],
};

describe("mayUsePersonalTools", () => {
  it("is only for the requester on a full T3 Code", () => {
    expect(mayUsePersonalTools("rpc", me, me)).toBe(true);
    expect(mayUsePersonalTools("rpc", me, other)).toBe(false);
    expect(mayUsePersonalTools("browser", me, me)).toBe(false);
    expect(mayUsePersonalTools("fake", me, me)).toBe(false);
  });
});

describe("handoffMaterial", () => {
  it("carries a pinned comparison into a private draft even after the original scrolls out of the snapshot", () => {
    const item = {
      ...message("old", "Comparison", []),
      assistant: {
        kind: "table" as const,
        requesterId: me,
        columns: ["A", "B"],
        rows: [["1", "2"]],
      },
    };
    const data = handoffMaterial(
      { ...snapshot, pinnedMessages: [item] },
      { messageIds: [item.id] },
    );
    expect(data.text).toContain("A\tB\n1\t2");
    expect(data.text).not.toContain("Not this");
  });

  it("takes the state of the requested task rather than the fallback message alone", () => {
    const item = {
      ...message("board", "Current tasks", []),
      assistant: { kind: "board" as const, requesterId: me, taskId: task.id },
    };
    const data = handoffMaterial({ ...snapshot, messages: [item] }, { messageIds: [item.id] });
    expect(data.text).toContain(task.title);
    expect(data.text).not.toContain("Not this");
  });

  it("builds from the pointed-at sources, with each file once", () => {
    const material = handoffMaterial(snapshot, {
      messageIds: [LanGroupMessageId.make("m1")],
      taskId: task.id,
    });
    expect(material.title).toBe("Fix login");
    expect(material.text).toBe("Fix login\n\nIt loops.\n\n- Signs in once\n\nAna: Please look");
    expect(material.attachments.map((entry) => entry.id)).toEqual(["log", "shot"]);
  });

  it("prefers the AI's own summary and title, keeping the sources' files", () => {
    const material = handoffMaterial(snapshot, {
      title: " Login bug ",
      text: "Summary",
      messageIds: [LanGroupMessageId.make("m1")],
    });
    expect(material).toEqual({ title: "Login bug", text: "Summary", attachments: [file("log")] });
  });
});

describe("drafts", () => {
  it("quotes group text and adds it below what the draft already holds", () => {
    expect(handoffPrompt("T", "a\nb")).toBe("> T\n> \n> a\n> b\n\n");
    expect(handoffPrompt(" ", " ")).toBe("");
    expect(appendToPrompt("my words \n", "> x\n\n")).toBe("my words\n\n> x\n\n");
    expect(appendToPrompt("  ", "> x\n\n")).toBe("> x\n\n");
  });

  it("names a personal card from the title or the text's first line", () => {
    expect(personalCardInput("", "First\nmore")).toEqual({
      title: "First",
      details: "First\nmore",
    });
    expect(personalCardInput(" ", " ")).toBeNull();
    expect(personalCardInput("x".repeat(300), "")?.title).toHaveLength(200);
  });
});

describe("openPersonalCards", () => {
  it("keeps this computer's unfinished cards, work under way first", () => {
    const here = EnvironmentId.make("here");
    const card = (id: string, extra: object) => ({
      id,
      environmentId: here,
      column: "todo" as const,
      archivedAt: null,
      pinned: false,
      updatedAt: at,
      ...extra,
    });
    const cards = [
      card("old-todo", { updatedAt: "2026-01-01T00:00:00.000Z" }),
      card("todo", {}),
      card("pinned", { pinned: true }),
      card("doing", { column: "doing" }),
      card("done", { column: "done" }),
      card("archived", { archivedAt: at }),
      card("elsewhere", { environmentId: EnvironmentId.make("other") }),
    ];
    expect(openPersonalCards(cards, here, 4).map((entry) => entry.id)).toEqual([
      "doing",
      "pinned",
      "todo",
      "old-todo",
    ]);
  });
});
