import type {
  LanGroupAiAction,
  LanGroupAttachmentId,
  LanGroupId,
  LanGroupMemberId,
  LanGroupSnapshot,
  LanGroupTask,
  LanGroupTaskProgress,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { indexTasks } from "../board/lanGroupBoard.logic";
import { createFakeLanGroupClient } from "../client/fakeClient";
import {
  actionLines,
  canDecideDraft,
  canPickDraftModel,
  chatRows,
  draftCardRows,
  draftUnpicked,
  memberEventLine,
  progressCardView,
  withDraftTask,
} from "./cards.logic";

/** The prototype group, as the fake client serves it to 张三, its owner. */
function fakeSnapshot(): LanGroupSnapshot {
  let snapshot: LanGroupSnapshot | null = null;
  createFakeLanGroupClient().subscribeGroup("group-export" as LanGroupId, (item) => {
    if (item.type === "snapshot") snapshot = item.snapshot;
  })();
  if (snapshot === null) throw new Error("The fake client sent no snapshot.");
  return snapshot;
}

const taskOf = (snapshot: LanGroupSnapshot, id: string) => {
  const found = snapshot.tasks.find((task) => task.id === id);
  if (found === undefined) throw new Error(`No task ${id}`);
  return found;
};

const progress = (fields: Partial<LanGroupTaskProgress>): LanGroupTaskProgress => ({
  round: 0,
  stage: "started",
  prUrl: null,
  prTitle: null,
  checks: "none",
  branch: null,
  summary: null,
  screenshots: [],
  updatedAt: "2026-12-04T01:00:00.000Z",
  ...fields,
});

describe("chatRows", () => {
  it("anchors a requirement at its last update without consuming intervening chat or attachments", () => {
    const snapshot = fakeSnapshot();
    const first = snapshot.messages[4]!;
    const chat = { ...snapshot.messages[1]!, seq: 6 };
    const last = { ...snapshot.messages[5]!, seq: 7 };
    const file = {
      ...last,
      seq: 8,
      attachments: [
        {
          id: "file" as LanGroupAttachmentId,
          name: "notes.txt",
          mimeType: "text/plain",
          bytes: 12,
        },
      ],
    };
    const tasks = snapshot.tasks.map((task) =>
      task.id === "task-tests"
        ? { ...task, requirementId: taskOf(snapshot, "task-release").requirementId }
        : task,
    );
    const rows = chatRows([first, chat, last, file], indexTasks({ ...snapshot, tasks }), null);
    expect(rows.map((row) => row.message.seq)).toEqual([6, 7, 8]);
    expect(rows[1]?.summary?.requirement.id).toBe("req-excel");
    expect(rows[1]?.summary?.messages).toEqual([first, last]);
    expect(rows[2]?.summary).toBeNull();
  });

  it("keeps focused, failed, approval and individual review cards directly actionable", () => {
    const snapshot = fakeSnapshot();
    const message = snapshot.messages[5]!;
    const task = taskOf(snapshot, "task-tests");
    const rows = (patch: Partial<LanGroupTask>, focus = false) =>
      chatRows(
        [message],
        indexTasks({ ...snapshot, tasks: [{ ...task, ...patch }] }),
        focus ? message.id : null,
      );
    expect(rows({}, true)[0]?.summary).toBeNull();
    for (const stage of ["waiting-approval", "failed", "declined"] as const) {
      expect(rows({ progress: progress({ stage }) })[0]?.summary).toBeNull();
    }
    expect(rows({ progress: progress({ checks: "failing" }) })[0]?.summary).toBeNull();
    expect(
      rows({
        column: "review",
        review: { mode: "reviewer", reviewer: { type: "member", memberId: snapshot.me } },
      })[0]?.summary,
    ).toBeNull();
    expect(rows({ requirementId: null })[0]?.summary).toBeNull();
  });
});

describe("progressCardView", () => {
  it("follows the task's current round from start to review", () => {
    const snapshot = fakeSnapshot();
    expect(progressCardView(taskOf(snapshot, "task-tests"))).toMatchObject({
      status: "pr-opened",
      prUrl: "https://example.invalid/pull/43",
      checks: "pending",
    });
    const done = progressCardView(taskOf(snapshot, "task-export"));
    expect(done).toMatchObject({ status: "done", checks: "passing" });
    expect(done.summary).toContain("Excel");

    const base: LanGroupTask = taskOf(snapshot, "task-tests");
    const at = (fields: Partial<LanGroupTask>) => progressCardView({ ...base, ...fields });
    expect(at({ progress: null, column: "todo" })).toMatchObject({
      status: "waiting",
    });
    for (const stage of ["waiting-approval", "declined", "failed"] as const) {
      expect(at({ progress: progress({ stage }) }).status).toBe(stage);
    }
    expect(
      at({ progress: progress({ stage: "awaiting-review", summary: "Ready" }) }),
    ).toMatchObject({ status: "awaiting-review", summary: "Ready" });
  });

  it("shows a returned task as sent back until its next round reports, keeping its pull request", () => {
    const base = taskOf(fakeSnapshot(), "task-tests");
    const returned = {
      ...base,
      round: 1,
      returnReason: "金额要两位小数",
      column: "doing" as const,
    };
    expect(progressCardView(returned)).toMatchObject({
      status: "returned",
      round: 1,
      returnReason: "金额要两位小数",
      prUrl: "https://example.invalid/pull/43",
      summary: null,
    });
    expect(
      progressCardView({ ...returned, progress: progress({ round: 1, stage: "started" }) }).status,
    ).toBe("started");
  });
});

describe("draft cards", () => {
  it("groups tasks under their sub-requirement, numbered as the draft counts them", () => {
    const snapshot = fakeSnapshot();
    const draft = snapshot.drafts.find((entry) => entry.id === "draft-csv-samples")!;
    expect(
      draftCardRows(draft).map((row) =>
        row.kind === "sub"
          ? ["sub", row.sub.title, row.count]
          : ["task", row.number, row.task.title, row.after],
      ),
    ).toEqual([
      ["sub", "样本整理", 2],
      ["task", 1, "收集近三个月的导出样本", []],
      ["task", 2, "对比新旧格式差异", [1]],
      ["task", 3, "写一份差异说明", [2]],
    ]);
    // Who does the last task was not said: it must be picked before confirming.
    expect(draftUnpicked(draft)).toBe(1);
    const picked = withDraftTask(draft, "notes", {
      assignee: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
    });
    expect(draftUnpicked({ ...draft, ...picked })).toBe(0);
  });

  it("says which tasks start at once, who passes each, and who may pick an AI's model", () => {
    const snapshot = fakeSnapshot();
    const draft = snapshot.drafts.find((entry) => entry.id === "draft-csv-samples")!;
    const lisi = { type: "member", memberId: "member-lisi" as LanGroupMemberId } as const;
    const tasks = (target: typeof draft) =>
      draftCardRows(target).flatMap((row) =>
        row.kind === "task" ? [[row.number, row.startsNow, row.reviewer, row.selfReviewed]] : [],
      );
    // In 样本整理, 李四 reviews as a whole; the last task has its own reviewer.
    expect(tasks(draft)).toEqual([
      [1, true, lisi, false],
      [2, false, lisi, false],
      [3, false, lisi, false],
    ]);
    // 李四 doing the work they would review is flagged; with nothing to wait on, both start now.
    const parallel = {
      ...draft,
      ...withDraftTask(draft, "notes", { assignee: lisi }),
    };
    const unchained = {
      ...parallel,
      tasks: parallel.tasks.map((task) => ({ ...task, waitsOn: [] })),
    };
    expect(tasks(unchained).map((row) => [row[0], row[1], row[3]])).toEqual([
      [1, true, false],
      [2, true, false],
      [3, true, true],
    ]);

    // 张三, the owner, picks for the group AI and their own AI, never for 李四's AI.
    const lisiAi = { type: "member-ai", memberId: "member-lisi" as LanGroupMemberId } as const;
    expect(canPickDraftModel(snapshot, { type: "group-ai" })).toBe(true);
    expect(canPickDraftModel(snapshot, { type: "member-ai", memberId: snapshot.me })).toBe(true);
    expect(canPickDraftModel(snapshot, lisiAi)).toBe(false);
    expect(canPickDraftModel(snapshot, { type: "member", memberId: snapshot.me })).toBe(false);
    const asLisi = { ...snapshot, me: "member-lisi" as LanGroupMemberId };
    expect(canPickDraftModel(asLisi, lisiAi)).toBe(true);
    expect(canPickDraftModel(asLisi, { type: "group-ai" })).toBe(false);
  });

  it("lets its requester and the owner decide, and only while it is pending", () => {
    const snapshot = fakeSnapshot();
    const pending = snapshot.drafts.find((entry) => entry.status === "pending")!;
    const confirmed = snapshot.drafts.find((entry) => entry.status === "confirmed")!;
    expect(canDecideDraft(snapshot, pending)).toBe(true);
    expect(canDecideDraft(snapshot, confirmed)).toBe(false);
    // 李四 asked for it; 小王 did not.
    expect(canDecideDraft({ ...snapshot, me: "member-lisi" as LanGroupMemberId }, pending)).toBe(
      true,
    );
    expect(
      canDecideDraft({ ...snapshot, me: "member-xiaowang" as LanGroupMemberId }, pending),
    ).toBe(false);
  });
});

it("says what each operation of a group AI card changes, by the names the card saw", () => {
  const snapshot = fakeSnapshot();
  const tests = taskOf(snapshot, "task-tests");
  const action = {
    id: "ai-action:m1",
    kind: "applied",
    requestedBy: snapshot.me,
    sourceMessageId: "m1",
    options: [
      {
        choice: "do",
        operations: [
          {
            type: "task.update",
            taskId: tests.id,
            title: "补导出测试和导入测试",
            assignee: { type: "group-ai" },
          },
          { type: "task.setWaitsOn", taskId: tests.id, waitsOn: ["task-export"] },
          { type: "task.delete", taskId: tests.id },
        ],
      },
    ],
    items: [
      {
        target: { type: "task", taskId: tests.id },
        title: "补导出测试",
        updatedAt: tests.updatedAt,
      },
    ],
    deciders: [],
    status: "applied",
    applied: null,
    problem: null,
    createdAt: tests.updatedAt,
    updatedAt: tests.updatedAt,
  } as unknown as LanGroupAiAction;
  const partial = {
    ...action,
    applied: { option: 0, by: snapshot.me, at: tests.updatedAt, ran: 1, undo: null },
  };
  expect(actionLines(partial, 0, snapshot).map((line) => line.kind)).toEqual([
    "rename",
    "assignee",
  ]);
  expect(actionLines(partial, 0, snapshot, "remaining").map((line) => line.kind)).toEqual([
    "waits",
    "archive",
  ]);
  expect(actionLines(action, 0, snapshot)).toEqual([
    { kind: "rename", title: "补导出测试", to: "补导出测试和导入测试" },
    { kind: "assignee", title: "补导出测试", who: { type: "group-ai" } },
    { kind: "waits", title: "补导出测试", on: [taskOf(snapshot, "task-export").title] },
    { kind: "archive", title: "补导出测试" },
  ]);
});

it("names who joined or left, from the host's line once they are gone", () => {
  const snapshot = fakeSnapshot();
  const xiaowang = "member-xiaowang" as LanGroupMemberId;
  const joined = { type: "member-event", event: "joined", memberId: xiaowang } as const;
  expect(memberEventLine(snapshot, joined)).toEqual({ name: "小王" });

  const left = { ...joined, event: "left" } as const;
  const gone = { ...snapshot, members: snapshot.members.filter((m) => m.id !== xiaowang) };
  expect(memberEventLine(gone, left)).toBeNull();
  const withLine = {
    ...gone,
    messages: [{ ...gone.messages[0]!, text: "小王离开了群", card: left }],
  };
  expect(memberEventLine(withLine, left)).toEqual({ text: "小王离开了群" });
});
