import type {
  LanGroupAttachment,
  LanGroupAttachmentId,
  LanGroupDocLinkId,
  LanGroupId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupRequirement,
  LanGroupRequirementId,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupSnapshot, groupTask, ZHANGSAN } from "../ai/jobRequests.testkit";
import { contentResources, contentTable, messageLinks } from "./contentView.logic";

const AT = "2026-12-04T01:00:00.000Z";
const REQ = "req-export" as LanGroupRequirementId;
const SUB = "req-export-sub" as LanGroupRequirementId;
const OTHER = "req-other" as LanGroupRequirementId;

const file = (id: string): LanGroupAttachment => ({
  id: id as LanGroupAttachmentId,
  name: `${id}.pdf`,
  mimeType: "application/pdf",
  bytes: 10,
});

const message = (id: string, fields: Partial<LanGroupMessage> = {}): LanGroupMessage => ({
  id: id as LanGroupMessageId,
  seq: 1,
  author: { type: "member", memberId: ZHANGSAN },
  text: "",
  mentions: [],
  replyTo: null,
  card: null,
  createdAt: AT,
  updatedAt: AT,
  ...fields,
});

const doc = (id: string, url: string) => ({
  id: id as LanGroupDocLinkId,
  title: id,
  url,
  maintainerId: ZHANGSAN,
});

const requirement = (fields: Partial<LanGroupRequirement>): LanGroupRequirement => ({
  id: REQ,
  groupId: "group-export" as LanGroupId,
  parentId: null,
  title: fields.id ?? REQ,
  details: "",
  requestedBy: ZHANGSAN,
  ownerId: ZHANGSAN,
  defaultAssignee: null,
  reviewer: { type: "member", memberId: ZHANGSAN },
  waitsOn: [],
  order: 0,
  docLinks: [],
  reviewRound: 0,
  reviewProgress: null,
  draftId: null,
  sourceMessageId: null,
  archivedAt: null,
  createdAt: AT,
  updatedAt: AT,
  ...fields,
});

const progress = (prUrl: string) => ({
  round: 0,
  stage: "pr-opened" as const,
  prUrl,
  prTitle: "Excel export",
  checks: "passing" as const,
  branch: null,
  summary: null,
  screenshots: [file("shot")],
  updatedAt: AT,
});

const PR = "https://github.com/acme/app/pull/43";
const FEISHU = "https://acme.feishu.cn/docx/spec";

const snapshot = () =>
  groupSnapshot({
    requirements: [
      requirement({
        docLinks: [doc("spec", FEISHU)],
        sourceMessageId: "m-ask" as LanGroupMessageId,
      }),
      requirement({
        id: SUB,
        parentId: REQ,
        docLinks: [doc("design", "https://docs.acme.dev/design")],
      }),
      requirement({ id: OTHER, docLinks: [doc("other", "https://docs.acme.dev/other")] }),
      requirement({
        id: "req-gone" as LanGroupRequirementId,
        archivedAt: AT,
        docLinks: [doc("gone", "https://docs.acme.dev/gone")],
      }),
    ],
    tasks: [
      groupTask({
        id: "task-sub" as LanGroupTaskId,
        requirementId: SUB,
        attachments: [file("brief")],
        progress: progress(PR),
        sourceMessageId: "m-brief" as LanGroupMessageId,
      }),
      groupTask({
        id: "task-other" as LanGroupTaskId,
        requirementId: OTHER,
        progress: progress("https://github.com/acme/app/pull/7"),
      }),
    ],
    messages: [
      message("m-ask", { seq: 1, text: `需求文档 ${FEISHU}/ 看这个` }),
      message("m-brief", { seq: 2, attachments: [file("brief")] }),
      message("m-chat", {
        seq: 3,
        text: `PR 在 ${PR}，顺便 https://example.com/x`,
        attachments: [file("notes")],
      }),
    ],
  });

const keysOf = (links: ReadonlyArray<{ readonly url: string }>) => links.map((link) => link.url);

describe("contentResources", () => {
  it("gathers the whole group's files and links once each, leaving archived work out", () => {
    const resources = contentResources(snapshot(), { kind: "resources" });
    expect(resources.files.map((group) => [group.key, group.attachments.map((a) => a.id)])).toEqual(
      [
        ["message:m-chat", ["notes"]],
        ["message:m-brief", ["brief", "shot"]],
      ],
    );
    // The task asked for in that message joins its files, so the group opens the task too.
    expect(resources.files[1]?.source.taskId).toBe("task-sub");
    expect(keysOf(resources.pullRequests)).toEqual([PR, "https://github.com/acme/app/pull/7"]);
    expect(keysOf(resources.docs)).toEqual([
      FEISHU,
      "https://docs.acme.dev/design",
      "https://docs.acme.dev/other",
    ]);
    expect(resources.docs[0]?.kind).toBe("feishu");
  });

  it("limits to a requirement with its sub-requirements, their tasks and messages", () => {
    const resources = contentResources(snapshot(), { kind: "resources", requirementId: REQ });
    expect(keysOf(resources.pullRequests)).toEqual([PR]);
    expect(keysOf(resources.docs)).toEqual([FEISHU, "https://docs.acme.dev/design"]);
    expect(resources.files.flatMap((group) => group.attachments.map((a) => a.id))).toEqual([
      "brief",
      "shot",
    ]);
  });

  it("limits to a task, with the documents it inherits", () => {
    const resources = contentResources(snapshot(), { kind: "resources", taskId: "task-sub" });
    expect(keysOf(resources.docs)).toEqual([FEISHU, "https://docs.acme.dev/design"]);
    expect(resources.docs.every((link) => link.source.taskId === "task-sub")).toBe(true);
  });

  it("shows pinned messages first and leaves their files and links out of the other lists", () => {
    const pinned = snapshot().messages.find((entry) => entry.id === "m-chat")!;
    const resources = contentResources(
      { ...snapshot(), pinnedMessages: [pinned, pinned] },
      { kind: "resources" },
    );
    expect(resources.pinned.map((entry) => entry.message.id)).toEqual(["m-chat"]);
    expect(resources.pinned[0]?.attachments.map((a) => a.id)).toEqual(["notes"]);
    expect(keysOf(resources.pinned[0]?.links ?? [])).toEqual([PR]);
    expect(keysOf(resources.pullRequests)).toEqual(["https://github.com/acme/app/pull/7"]);
    expect(resources.files.some((group) => group.key === "message:m-chat")).toBe(false);
  });

  it("keeps pinned messages outside a scoped view out of it", () => {
    const pinned = snapshot().messages.find((entry) => entry.id === "m-chat")!;
    const resources = contentResources(
      { ...snapshot(), pinnedMessages: [pinned] },
      { kind: "resources", messageIds: ["m-ask"] },
    );
    expect(resources.pinned).toEqual([]);
    expect(keysOf(resources.docs)).toEqual([`${FEISHU}/`]);
  });
});

describe("messageLinks", () => {
  it("finds Feishu documents and GitHub pull requests only, without trailing punctuation", () => {
    expect(
      messageLinks(
        `见 ${FEISHU}。还有 https://github.com/acme/app/pull/43, https://github.com/acme/app/issues/2 ` +
          "和 https://x.larksuite.com/wiki/abc） 以及 javascript:alert(1)",
      ),
    ).toEqual([
      { url: FEISHU, kind: "feishu" },
      { url: PR, kind: "pull-request" },
      { url: "https://x.larksuite.com/wiki/abc", kind: "feishu" },
    ]);
  });
});

describe("contentTable", () => {
  it("cuts or pads each row to the columns, and is null with no columns or rows", () => {
    const table = contentTable({
      kind: "table",
      columns: ["a", "b"],
      rows: [["1"], ["1", "2", "3"]],
    });
    expect(table?.columns.map((column) => column.text)).toEqual(["a", "b"]);
    expect(table?.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ["1", ""],
      ["1", "2"],
    ]);
    expect(contentTable({ kind: "table", columns: [], rows: [["1"]] })).toBeNull();
    expect(contentTable({ kind: "table", columns: ["a"], rows: [] })).toBeNull();
  });
});
