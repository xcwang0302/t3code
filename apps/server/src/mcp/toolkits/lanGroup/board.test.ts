import { describe, expect, it } from "@effect/vitest";
import type {
  LanGroupRequirementId,
  LanGroupSnapshot,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";

import { readBoard } from "./board.ts";

const AT = "2026-12-10T01:00:00.000Z";
const ZHANG = "member-zhangsan";
const LISI = "member-lisi";
const WANG = "member-xiaowang";

const task = (id: string, fields: Partial<Record<keyof LanGroupTask, unknown>> = {}) => ({
  id,
  groupId: "group-export",
  requirementId: null,
  title: id,
  details: "",
  acceptanceCriteria: [],
  assignee: { type: "member", memberId: WANG },
  review: { mode: "reviewer", reviewer: { type: "member", memberId: ZHANG } },
  waitsOn: [],
  column: "todo",
  requestedBy: ZHANG,
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  order: 0,
  docLinks: [],
  sourceMessageId: null,
  createdAt: AT,
  updatedAt: AT,
  completedAt: null,
  ...fields,
});

const requirement = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  groupId: "group-export",
  parentId: null,
  title: id,
  details: "",
  requestedBy: ZHANG,
  ownerId: ZHANG,
  defaultAssignee: null,
  reviewer: { type: "member", memberId: ZHANG },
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

const progress = (fields: Record<string, unknown>) => ({
  round: 0,
  stage: "started",
  prUrl: null,
  prTitle: null,
  checks: "none",
  branch: null,
  summary: null,
  screenshots: [],
  updatedAt: AT,
  ...fields,
});

const message = (seq: number, fields: Record<string, unknown> = {}) => ({
  id: `message-${seq}`,
  seq,
  author: { type: "member", memberId: LISI },
  text: "",
  mentions: [],
  replyTo: null,
  card: null,
  createdAt: `2026-12-10T01:0${seq}:00.000Z`,
  updatedAt: `2026-12-10T01:0${seq}:00.000Z`,
  ...fields,
});

const snapshotWith = (fields: Record<string, unknown> = {}) =>
  ({
    group: { id: "group-export", name: "导出改造小组" },
    me: ZHANG,
    members: [
      { id: ZHANG, name: "张三", ai: null },
      { id: LISI, name: "李四", ai: { status: "idle" } },
      { id: WANG, name: "小王", ai: null },
    ],
    messages: [
      message(1, { text: "导出要支持 CSV" }),
      message(2, {
        attachments: [{ id: "file-1", name: "接口.md", mimeType: "text/markdown", bytes: 10 }],
        share: { kind: "files", title: "接口说明", requirementId: "req-api" },
      }),
      message(3, { share: { kind: "summary", title: "排期结论" } }),
      message(4, {
        attachments: [{ id: "file-2", name: "接口.md", mimeType: "text/markdown", bytes: 10 }],
        share: { kind: "files", title: "接口说明", requirementId: "req-api" },
      }),
    ],
    requirements: [
      requirement("req-export", {
        title: "导出改造",
        docLinks: [
          {
            id: "doc-1",
            title: "导出设计",
            url: "https://docs.example.com/export",
            maintainerId: ZHANG,
          },
        ],
        sourceMessageId: "message-1",
      }),
      requirement("req-api", { parentId: "req-export", title: "导出接口" }),
      requirement("req-old", { title: "旧需求", archivedAt: AT }),
    ],
    tasks: [
      task("task-ui", {
        requirementId: "req-export",
        title: "导出按钮",
        details: "在订单页加导出按钮",
        acceptanceCriteria: ["点了能下载 CSV"],
        waitsOn: ["task-api"],
      }),
      task("task-api", {
        requirementId: "req-api",
        title: "导出接口",
        assignee: { type: "member-ai", memberId: LISI },
        review: { mode: "with-parent" },
        column: "review",
        progress: progress({
          stage: "awaiting-review",
          prUrl: "https://github.com/acme/app/pull/7",
          prTitle: "Add export API",
          checks: "failing",
          branch: "t3/export-api",
          summary: "接口已完成",
        }),
      }),
      task("task-build", {
        title: "修构建",
        assignee: { type: "member-ai", memberId: LISI },
        progress: progress({ stage: "failed", summary: "构建失败：缺依赖" }),
      }),
      task("task-copy", { title: "改文案", review: { mode: "none" }, column: "done" }),
      task("task-gone", { title: "删掉的", archivedAt: AT }),
      task("task-old", { requirementId: "req-old", title: "旧任务" }),
    ],
    drafts: [{ id: "draft-1", title: "导入改造", requestedBy: LISI, status: "pending" }],
    jobRequests: [
      {
        jobId: "task-api#0",
        taskId: "task-api",
        requestId: "r1",
        kind: "approval",
        title: "rm -rf dist && pnpm build",
        detail: "",
        questions: [],
        deciders: [LISI],
        status: "pending",
      },
    ],
    taskChanges: [
      {
        id: "change-1",
        taskId: "task-ui",
        before: { title: "导出按钮" },
        deciders: [ZHANG],
        status: "pending",
      },
    ],
    ...fields,
  }) as unknown as LanGroupSnapshot;

describe("readBoard", () => {
  it("keeps older pinned sources in the index without also listing them as ordinary shares", () => {
    const existing = message(7, { text: "验收共识" });
    const old = message(5, { text: "交付清单" });
    const view = readBoard(
      snapshotWith({ messages: [existing], pinnedMessages: [existing, old] }),
      { type: "board" },
    );
    expect(view.resources).toMatchObject([
      { title: "验收共识", pinned: true },
      { title: "交付清单", pinned: true },
    ]);
  });
  it("shows the live board: progress, who waits on whom, risks and shared files", () => {
    const view = readBoard(snapshotWith(), { type: "board" });
    expect(view.group).toEqual({ id: "group-export", name: "导出改造小组" });
    expect(view.totals).toEqual({
      total: 4,
      done: 1,
      awaitingReview: 1,
      doing: 0,
      waitingAccept: 0,
      blocked: 2,
    });
    // Archived requirements and tasks are off the board.
    expect(view.requirements.map((entry) => entry.id)).toEqual(["req-export", "req-api"]);
    expect(view.tasks.map((entry) => entry.id)).toEqual([
      "task-ui",
      "task-api",
      "task-build",
      "task-copy",
    ]);
    expect(view.requirements[0]).toEqual({
      id: "req-export",
      title: "导出改造",
      owner: "张三",
      reviewer: "张三",
      progress: { total: 2, done: 0, awaitingReview: 1, doing: 0, waitingAccept: 0, blocked: 1 },
      waitingOn: '张三 to review "导出接口"',
      docs: [{ title: "导出设计", url: "https://docs.example.com/export" }],
      source: "message-1",
    });
    expect(view.tasks[0]).toEqual({
      id: "task-ui",
      title: "导出按钮",
      requirement: "req-export",
      assignee: "小王",
      status: "blocked",
      note: 'waits on "导出接口"',
      waitsOn: ["task-api"],
      reviewer: "张三",
      round: 0,
      updatedAt: AT,
    });
    expect(view.tasks[1]).toMatchObject({
      status: "awaiting-review",
      note: "waiting for 张三 to review it",
      pr: { url: "https://github.com/acme/app/pull/7", title: "Add export API", checks: "failing" },
    });
    // Details and an AI's report only come with a single task.
    expect(view.tasks[1]).not.toHaveProperty("report");
    expect(view.tasks[2]).toMatchObject({
      status: "blocked",
      note: "its AI's last round failed: 构建失败：缺依赖",
    });
    expect(view.risks).toEqual([
      { taskId: "task-api", title: "导出接口", risk: "checks-failing" },
      { taskId: "task-build", title: "修构建", risk: "failed" },
      { taskId: "task-copy", title: "改文案", risk: "unreviewed" },
    ]);
    // Who must act, but never what an AI asks to run.
    expect(view.waiting).toEqual([
      { who: "张三", for: "review", taskId: "task-api", title: "导出接口" },
      { who: "李四", for: "approve", taskId: "task-api", title: "导出接口" },
      { who: "张三", for: "change", taskId: "task-ui", title: "导出按钮" },
      { who: "李四", for: "draft", title: "导入改造" },
    ]);
    expect(JSON.stringify(view)).not.toContain("rm -rf");
    // The same share posted twice lists once, newest first; plain chat is not a resource.
    expect(view.resources).toEqual([
      {
        messageId: "message-4",
        title: "接口说明",
        kind: "files",
        author: "李四",
        files: ["接口.md"],
        requirement: "req-api",
        createdAt: "2026-12-10T01:04:00.000Z",
      },
      {
        messageId: "message-3",
        title: "排期结论",
        kind: "summary",
        author: "李四",
        createdAt: "2026-12-10T01:03:00.000Z",
      },
    ]);
    expect(view).not.toHaveProperty("omitted");
  });

  it("narrows to a requirement and its sub-requirements, files tied to them included", () => {
    const view = readBoard(snapshotWith(), {
      type: "requirement",
      id: "req-export" as LanGroupRequirementId,
    });
    expect(view.requirements.map((entry) => entry.id)).toEqual(["req-export", "req-api"]);
    expect(view.tasks.map((entry) => entry.id)).toEqual(["task-ui", "task-api"]);
    expect(view.risks.map((entry) => entry.taskId)).toEqual(["task-api"]);
    expect(view.waiting.map((entry) => entry.for)).toEqual(["review", "approve", "change"]);
    expect(view.resources.map((entry) => entry.messageId)).toEqual(["message-4"]);
  });

  it("shows one task in full, with what it waits on and what waits on it", () => {
    const ui = readBoard(snapshotWith(), { type: "task", id: "task-ui" as LanGroupTaskId });
    expect(ui.tasks.map((entry) => entry.id)).toEqual(["task-ui", "task-api"]);
    expect(ui.tasks[0]).toMatchObject({
      requestedBy: "张三",
      details: "在订单页加导出按钮",
      acceptanceCriteria: ["点了能下载 CSV"],
      docs: [{ title: "导出设计", url: "https://docs.example.com/export" }],
    });
    expect(ui.requirements.map((entry) => entry.id)).toEqual(["req-export"]);

    const api = readBoard(snapshotWith(), { type: "task", id: "task-api" as LanGroupTaskId });
    expect(api.tasks.map((entry) => entry.id)).toEqual(["task-api", "task-ui"]);
    expect(api.tasks[0]).toMatchObject({
      branch: "t3/export-api",
      report: "接口已完成",
      waitedOnBy: ["task-ui"],
      docs: [{ title: "导出设计", url: "https://docs.example.com/export" }],
    });
    expect(api.requirements.map((entry) => entry.id)).toEqual(["req-export", "req-api"]);
    expect(api.resources.map((entry) => entry.messageId)).toEqual(["message-4"]);
  });

  it("keeps a long board within budget, open work first, and says what it left out", () => {
    const tasks = Array.from({ length: 70 }, (_, at) =>
      task(`task-${at}`, {
        title: `任务 ${at} ${"很长的标题".repeat(100)}`,
        order: at,
        ...(at < 20 ? { column: "done", review: { mode: "none" } } : {}),
      }),
    );
    const view = readBoard(snapshotWith({ tasks, jobRequests: [], taskChanges: [] }), {
      type: "board",
    });
    expect(view.tasks).toHaveLength(60);
    expect(view.tasks.slice(0, 50).every((entry) => entry.status !== "done")).toBe(true);
    expect(view.tasks[0]!.title.length).toBeLessThanOrEqual(160);
    expect(view.risks).toHaveLength(20);
    expect(view.omitted).toEqual({ tasks: 10 });
  });
});
