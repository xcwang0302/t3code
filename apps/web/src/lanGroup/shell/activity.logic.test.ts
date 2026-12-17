import type {
  LanGroupMemberId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupRequirement,
  LanGroupRequirementId,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  GROUP,
  LISI,
  XIAOWANG,
  ZHANGSAN,
  groupSnapshot,
  groupTask,
} from "../ai/jobRequests.testkit";
import { todoItems } from "../board/lanGroupBoard.logic";
import { type AttentionItem, groupActivity, myRiskAlerts } from "./activity.logic";

const at = (minute: number) => `2026-12-04T01:${String(minute).padStart(2, "0")}:00.000Z`;

const failed = (id: string, minute: number): LanGroupTask =>
  groupTask({
    id: id as LanGroupTaskId,
    title: id,
    progress: {
      round: 0,
      stage: "failed",
      prUrl: null,
      prTitle: null,
      checks: "none",
      branch: null,
      summary: `${id} broke`,
      screenshots: [],
      updatedAt: at(minute),
    },
  });

const message = (
  id: string,
  minute: number,
  fields: Partial<LanGroupMessage>,
): LanGroupMessage => ({
  id: id as LanGroupMessageId,
  seq: minute,
  author: { type: "member", memberId: LISI },
  text: id,
  mentions: [],
  replyTo: null,
  card: null,
  createdAt: at(minute),
  updatedAt: at(minute),
  ...fields,
});

const requirement: LanGroupRequirement = {
  id: "req-export" as LanGroupRequirementId,
  groupId: GROUP,
  parentId: null,
  title: "导出",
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
  createdAt: at(1),
  updatedAt: at(1),
};

describe("groupActivity", () => {
  it("flags failing checks and stuck work with what it holds up, and alerts only who can act", () => {
    const first = {
      ...requirement,
      id: "sub-first" as LanGroupRequirementId,
      parentId: requirement.id,
    };
    const second = { ...first, id: "sub-second" as LanGroupRequirementId, waitsOn: [first.id] };
    const checksFailing = (id: string, review: LanGroupTask["review"]) =>
      groupTask({
        id: id as LanGroupTaskId,
        title: id,
        column: "review",
        review,
        progress: { ...failed(id, 6).progress!, stage: "awaiting-review", checks: "failing" },
      });
    const snapshot = groupSnapshot({
      requirements: [requirement, first, second],
      tasks: [
        { ...failed("task-stuck", 3), requirementId: first.id },
        groupTask({
          id: "task-next" as LanGroupTaskId,
          column: "todo",
          waitsOn: ["task-stuck" as LanGroupTaskId],
        }),
        groupTask({
          id: "task-after" as LanGroupTaskId,
          column: "todo",
          waitsOn: ["task-next" as LanGroupTaskId],
        }),
        groupTask({ id: "task-later" as LanGroupTaskId, column: "todo", requirementId: second.id }),
        failed("task-alone", 8),
        checksFailing("task-red", {
          mode: "reviewer",
          reviewer: { type: "member", memberId: ZHANGSAN },
        }),
        // Delivered is done: nobody reviews it, so its checks are not anyone's to act on.
        checksFailing("task-unreviewed", { mode: "none" }),
        groupTask({
          id: "task-orphan" as LanGroupTaskId,
          column: "todo",
          assignee: { type: "member-ai", memberId: "member-gone" as LanGroupMemberId },
        }),
      ],
      jobRequests: [],
      drafts: [],
    });
    const risks = (items: ReadonlyArray<AttentionItem>) =>
      items.map(({ kind, task, holds }) => [kind, task.id, holds.map((held) => held.id)]);

    // 小王 can neither retry nor review any of it, so it all shows under attention.
    const watching = { ...snapshot, me: XIAOWANG };
    const seen = groupActivity(watching, todoItems(watching, []));
    expect(risks(seen.attention)).toEqual([
      ["failed", "task-stuck", ["task-next", "task-later", "task-after"]],
      ["failed", "task-alone", []],
      ["checks", "task-red", []],
      ["cannot-start", "task-orphan", []],
    ]);
    expect(seen.warnings).toEqual([]);
    expect(seen.recent.some((item) => "task" in item && item.task.id === "task-red")).toBe(false);
    expect(myRiskAlerts(watching)).toEqual([]);

    // 张三 retries and reviews, so it waits for them and only what the to-do row omits is added.
    const owning = groupActivity(snapshot, todoItems(snapshot, []));
    expect(risks(owning.attention)).toEqual([["cannot-start", "task-orphan", []]]);
    expect(risks(owning.warnings)).toEqual([
      ["failed", "task-stuck", ["task-next", "task-later", "task-after"]],
      ["checks", "task-red", []],
    ]);
    expect(myRiskAlerts(snapshot).map(({ key, selection }) => [key, selection])).toEqual([
      ["failed:task-stuck:0", { type: "task", taskId: "task-stuck" }],
      ["checks:task-red:0", { type: "task", taskId: "task-red" }],
    ]);
    // 李四's AI failed it, so they can retry it, but the review is not theirs.
    expect(myRiskAlerts({ ...snapshot, me: LISI }).map(({ key }) => key)).toEqual([
      "failed:task-stuck:0",
    ]);
  });

  it("only suggests a parallel review while another dependency is still open", () => {
    const ready = {
      ...requirement,
      id: "display" as LanGroupRequirementId,
      parentId: requirement.id,
    };
    const other = { ...ready, id: "sync" as LanGroupRequirementId };
    const next = { ...ready, id: "joint" as LanGroupRequirementId, waitsOn: [ready.id, other.id] };
    const snapshot = groupSnapshot({
      requirements: [requirement, ready, other, next],
      tasks: [
        groupTask({ id: "review" as LanGroupTaskId, requirementId: ready.id, column: "review" }),
        groupTask({ id: "work" as LanGroupTaskId, requirementId: other.id, column: "todo" }),
      ],
    });
    const review = { kind: "whole-review" as const, title: ready.title, requirementId: ready.id };
    expect(groupActivity(snapshot, []).parallel).toBeNull();
    expect(groupActivity(snapshot, [review]).parallel).toEqual({ ready, next, other });
    expect(
      groupActivity({ ...snapshot, tasks: snapshot.tasks.slice(0, 1) }, [review]).parallel,
    ).toBeNull();
  });

  it("keeps what waits for me out of the other sections and lists the rest newest first", () => {
    const snapshot = groupSnapshot({
      // 小王 can't retry 李四's AI work, so the failures only need attention.
      me: XIAOWANG,
      requirements: [requirement],
      tasks: [
        failed("task-old-failure", 2),
        failed("task-new-failure", 9),
        groupTask({
          id: "task-reworked" as LanGroupTaskId,
          title: "返工",
          roundKind: "returned",
          returnReason: "表头还是乱码",
          updatedAt: at(5),
        }),
        groupTask({
          id: "task-mine" as LanGroupTaskId,
          title: "我的任务",
          assignee: { type: "member", memberId: XIAOWANG },
          column: "todo",
          roundKind: "returned",
          returnReason: "再改一次",
          createdAt: at(3),
        }),
        groupTask({
          id: "task-new" as LanGroupTaskId,
          title: "新任务",
          column: "todo",
          createdAt: at(12),
        }),
        groupTask({
          id: "task-done" as LanGroupTaskId,
          title: "完成",
          requirementId: requirement.id,
          column: "done",
          completedAt: at(7),
        }),
        groupTask({
          id: "task-for-my-review" as LanGroupTaskId,
          title: "待我验收",
          requirementId: requirement.id,
          column: "review",
          review: { mode: "reviewer", reviewer: { type: "member", memberId: XIAOWANG } },
          updatedAt: at(8),
        }),
      ],
      jobRequests: [],
      messages: [
        message("msg-mention", 4, { mentions: [{ type: "member", memberId: XIAOWANG }] }),
        message("msg-files", 6, {
          attachments: [{ id: "file" as never, name: "样本.csv", mimeType: "text/csv", bytes: 1 }],
        }),
        message("msg-plain", 10, {}),
        message("msg-share", 13, {
          share: { kind: "summary", title: "离线同步排查" },
          attachments: [
            { id: "log" as never, name: "重连记录.md", mimeType: "text/markdown", bytes: 1 },
          ],
        }),
        message("msg-mine", 11, {
          author: { type: "member", memberId: XIAOWANG },
          attachments: [{ id: "mine" as never, name: "a.csv", mimeType: "text/csv", bytes: 1 }],
        }),
      ],
    });
    const todos = todoItems(snapshot, []);
    expect(todos.map((item) => item.kind)).toEqual(["review", "task"]);

    const { attention, recent } = groupActivity(snapshot, todos);
    expect(attention.map(({ kind, task }) => [kind, task.id])).toEqual([
      ["failed", "task-new-failure"],
      ["returned", "task-reworked"],
      ["failed", "task-old-failure"],
    ]);
    expect(
      recent.map((item) =>
        "message" in item
          ? item.message.id
          : "requirement" in item
            ? item.requirement.id
            : `${item.kind}:${item.task.id}`,
      ),
    ).toEqual([
      "msg-share",
      "task:task-new",
      "done:task-done",
      "msg-files",
      "msg-mention",
      "req-export",
    ]);
  });
});
