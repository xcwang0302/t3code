import type {
  LanGroupAiRequest,
  LanGroupDraftId,
  LanGroupId,
  LanGroupJobRequest,
  LanGroupJobStage,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupRequirement,
  LanGroupRequirementId,
  LanGroupSnapshot,
  LanGroupTask,
  LanGroupTaskChangeProposal,
  LanGroupTaskId,
  LanGroupTaskProgress,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupSnapshot } from "../ai/jobRequests.testkit";
import {
  archivedEntries,
  assigneeChoices,
  assigneeView,
  aiChoices,
  boardCards,
  canSettleWholeReview,
  cardIsMine,
  cardRows,
  canHandToAi,
  canRemove,
  canRetry,
  canTakeBack,
  defaultTaskReview,
  firstLine,
  indexTasks as indexSnapshot,
  myReviews,
  myTaskAction,
  nextStep,
  pendingWaitTitles,
  planRows,
  pullRequestNumber,
  myTurns,
  settlesReviewInStead,
  taskNumbers,
  taskChangeAccess,
  todoItems,
  waitingTitles,
  wholeReview,
} from "./lanGroupBoard.logic";

const ZHANGSAN = "member-zhangsan" as LanGroupMemberId;
const LISI = "member-lisi" as LanGroupMemberId;
const XIAOWANG = "member-xiaowang" as LanGroupMemberId;

const members: Array<LanGroupMember> = [
  [ZHANGSAN, "张三"],
  [LISI, "李四"],
  [XIAOWANG, "小王"],
].map(([id, name]) => ({
  id: id as LanGroupMemberId,
  name: name as string,
  role: id === ZHANGSAN ? "owner" : "member",
  client: "desktop",
  online: true,
  joinedAt: "2026-12-04T01:00:00.000Z",
  ai: null,
}));

const REQ = "req-excel" as LanGroupRequirementId;
const requirement = (
  partial: Pick<LanGroupRequirement, "id" | "title"> & Partial<LanGroupRequirement>,
): LanGroupRequirement => ({
  groupId: "group-export" as LanGroupId,
  parentId: null,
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
  createdAt: "2026-12-04T01:10:00.000Z",
  updatedAt: "2026-12-04T01:40:00.000Z",
  ...partial,
});
const requirements = [requirement({ id: REQ, title: "导出支持 Excel" })];

/** The board as a client indexes it, with the one requirement every task here is under. */
const indexTasks = (
  tasks: ReadonlyArray<LanGroupTask>,
  extra: ReadonlyArray<LanGroupRequirement> = [],
) => indexSnapshot({ tasks, requirements: [...requirements, ...extra], members });

const task = (
  partial: Pick<LanGroupTask, "id" | "title" | "assignee" | "column"> & Partial<LanGroupTask>,
): LanGroupTask => ({
  groupId: "group-export" as LanGroupId,
  requirementId: REQ,
  details: "",
  acceptanceCriteria: [],
  review: { mode: "none" },
  waitsOn: [],
  requestedBy: ZHANGSAN,
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  order: 0,
  docLinks: [],
  sourceMessageId: null,
  createdAt: "2026-12-04T01:10:00.000Z",
  updatedAt: "2026-12-04T01:40:00.000Z",
  completedAt: null,
  ...partial,
});

const T1 = "task-fields" as LanGroupTaskId;
const T2 = "task-export" as LanGroupTaskId;
const T3 = "task-tests" as LanGroupTaskId;
const T4 = "task-release" as LanGroupTaskId;
const LISI_REVIEWS = { mode: "reviewer", reviewer: { type: "member", memberId: LISI } } as const;

/** Prototype 02: fields and export done, tests under way (小王 reviews them), release waiting. */
const board02: Array<LanGroupTask> = [
  task({
    id: T1,
    title: "确认导出字段",
    details: "\n订单号、金额、下单时间\n按这个顺序",
    assignee: { type: "member", memberId: XIAOWANG },
    column: "done",
  }),
  task({
    id: T2,
    title: "改导出代码",
    assignee: { type: "group-ai" },
    waitsOn: [T1],
    column: "done",
  }),
  task({
    id: T3,
    title: "补导出测试",
    assignee: { type: "member-ai", memberId: LISI },
    review: { mode: "reviewer", reviewer: { type: "member", memberId: XIAOWANG } },
    waitsOn: [T2],
    column: "doing",
  }),
  task({
    id: T4,
    title: "上线 Excel 导出",
    assignee: { type: "member", memberId: XIAOWANG },
    review: LISI_REVIEWS,
    waitsOn: [T3],
    column: "todo",
  }),
];

/**
 * Delivered, waiting for its reviewer. The release was let go early here (it no longer waits on
 * the tests), since work still waiting on something is not reviewed.
 */
const delivered = (entry: LanGroupTask): LanGroupTask => ({
  ...entry,
  column: "review",
  waitsOn: entry.id === T4 ? [] : entry.waitsOn,
});

/** Prototype 03: the tests and the release are delivered and wait for their reviewers. */
const board03 = board02.map((entry) =>
  entry.id === T3 || entry.id === T4 ? delivered(entry) : entry,
);

describe("group board view", () => {
  it("puts one card per requirement in its rollup's column, and each standalone task on its own", () => {
    const standalone = task({
      id: "task-alone" as LanGroupTaskId,
      title: "修复 CSV 表头乱码",
      requirementId: null,
      assignee: { type: "group-ai" },
      column: "done",
    });
    const old = requirement({
      id: "req-old" as LanGroupRequirementId,
      title: "旧需求",
      archivedAt: "2026-12-04T02:00:00.000Z",
    });
    const byId = indexTasks([...board02, standalone], [old]);
    const cards = boardCards(byId);
    expect(cards.map((card) => [card.type, card.rollup.column])).toEqual([
      ["requirement", "doing"],
      ["task", "done"],
    ]);
    const excel = cards[0]!;
    expect(excel.rollup).toMatchObject({ total: 4, done: 2 });
    // What is under way first, then what waits; finished tasks are only in the count.
    expect(cardRows(excel, byId).map((row) => row.kind === "task" && row.task.id)).toEqual([
      T3,
      T4,
    ]);
    // 李四's AI writes the tests.
    expect(cardIsMine(excel, LISI)).toBe(true);
    expect(cardIsMine(cards[1]!, LISI)).toBe(false);
    expect(taskNumbers(board02).get(T4)).toBe(4);
  });

  it("names what is stuck once on the card and lists a sub-requirement as one row", () => {
    const SUB = "req-launch" as LanGroupRequirementId;
    const sub = requirement({
      id: SUB,
      parentId: REQ,
      title: "上线",
      reviewer: { type: "member", memberId: LISI },
    });
    // 小王 offers no AI, so this one cannot start.
    const deploy = task({
      id: "task-deploy" as LanGroupTaskId,
      title: "部署",
      assignee: { type: "member-ai", memberId: XIAOWANG },
      column: "todo",
    });
    const notes = task({
      id: "task-notes" as LanGroupTaskId,
      title: "写上线说明",
      requirementId: SUB,
      assignee: { type: "member", memberId: XIAOWANG },
      review: { mode: "with-parent" },
      column: "review",
    });
    const byId = indexTasks([deploy, notes], [sub]);
    const card = boardCards(byId)[0]!;
    expect(card.rollup.waitingOn).toMatchObject({ type: "blocked", taskId: deploy.id });
    const rows = cardRows(card, byId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "sub",
      requirement: { id: SUB },
      rollup: { waitingOn: { type: "review", by: { type: "member", memberId: LISI } } },
    });
  });

  it("lays out a requirement's plan and where each task can move", () => {
    const SUB = "req-export" as LanGroupRequirementId;
    const sub = requirement({ id: SUB, parentId: REQ, title: "导出功能" });
    const id = (value: string) => value as LanGroupTaskId;
    const plan = [
      task({
        id: id("a"),
        title: "A",
        requirementId: SUB,
        assignee: { type: "group-ai" },
        column: "todo",
      }),
      task({
        id: id("handed"),
        title: "Handed out",
        requirementId: SUB,
        order: 2,
        assignee: { type: "group-ai" },
        column: "todo",
        origin: {
          dispatchedBy: { type: "group-ai" },
          parentTaskId: id("a"),
          rootTaskId: id("a"),
          depth: 1,
        },
      }),
      task({
        id: id("b"),
        title: "B",
        requirementId: SUB,
        order: 1,
        assignee: { type: "group-ai" },
        column: "todo",
      }),
      task({ id: id("direct"), title: "Direct", assignee: { type: "group-ai" }, column: "todo" }),
      task({
        id: id("gone"),
        title: "Archived",
        assignee: { type: "group-ai" },
        column: "todo",
        archivedAt: "2026-12-04T02:00:00.000Z",
      }),
    ];
    const rows = planRows(requirements[0]!, indexTasks(plan, [sub]));
    expect(
      rows.map((row) =>
        row.kind === "sub"
          ? ["sub", row.requirement.id]
          : [row.task.id, row.depth, row.upAfter, row.downAfter],
      ),
    ).toEqual([
      ["sub", SUB],
      ["a", 1, undefined, "b"],
      ["handed", 2, undefined, undefined],
      ["b", 1, null, undefined],
      ["direct", 0, undefined, undefined],
    ]);
  });

  it("reviews a new task with its sub-requirement, else by its requester, never by its doer", () => {
    const sub = requirement({
      id: "req-sub" as LanGroupRequirementId,
      parentId: REQ,
      title: "Sub",
    });
    const me = { type: "member", memberId: LISI } as const;
    expect(defaultTaskReview(sub, { type: "group-ai" }, LISI, ZHANGSAN)).toEqual({
      mode: "with-parent",
    });
    expect(defaultTaskReview(null, { type: "group-ai" }, LISI, ZHANGSAN)).toEqual({ mode: "none" });
    expect(defaultTaskReview(requirements[0]!, me, LISI, ZHANGSAN)).toEqual({
      mode: "reviewer",
      reviewer: { type: "member", memberId: ZHANGSAN },
    });
    expect(defaultTaskReview(null, me, LISI, ZHANGSAN)).toEqual({ mode: "none" });
  });

  it("lists archived requirements, and archived tasks whose requirement is still on the board", () => {
    const OLD = "req-old" as LanGroupRequirementId;
    const archivedAt = "2026-12-04T02:00:00.000Z";
    const old = requirement({ id: OLD, title: "旧需求", archivedAt });
    const underOld = task({
      id: "task-under-old" as LanGroupTaskId,
      title: "Under the old one",
      requirementId: OLD,
      assignee: { type: "group-ai" },
      column: "todo",
      archivedAt,
    });
    const alone = { ...underOld, id: "task-alone" as LanGroupTaskId, requirementId: null };
    const { requirements: gone, tasks } = archivedEntries(indexTasks([underOld, alone], [old]));
    expect(gone.map((entry) => entry.id)).toEqual([OLD]);
    expect(tasks.map((entry) => entry.id)).toEqual(["task-alone"]);
  });

  it("names who a task is for, and what it waits on", () => {
    const byId = indexTasks(board02);
    expect(assigneeView(board02[2]!.assignee, members, ZHANGSAN)).toEqual({
      kind: "member-ai",
      name: "李四",
      isMe: false,
    });
    expect(assigneeView({ type: "group-ai" }, members, ZHANGSAN)).toEqual({ kind: "group-ai" });
    expect(
      assigneeView({ type: "member", memberId: "member-gone" as LanGroupMemberId }, members, LISI),
    ).toEqual({ kind: "person", name: null, isMe: false });
    expect(pendingWaitTitles(board02[3]!, byId)).toEqual(["补导出测试"]);
    expect(pendingWaitTitles(board02[0]!, byId)).toEqual([]);
    expect(firstLine(board02[0]!.details)).toBe("订单号、金额、下单时间");
    expect(firstLine("  \n ")).toBeNull();
  });

  it("offers the reviewer pass and return only once the work waits for review", () => {
    expect(myTaskAction(board02[3]!, LISI, indexTasks(board02))).toBeNull();
    expect(pendingWaitTitles(board02[3]!, indexTasks(board02))).toEqual(["补导出测试"]);
    const byId = indexTasks(board03);
    expect(myTaskAction(board03[3]!, LISI, byId)).toBe("review");
    expect(myTaskAction(board03[3]!, ZHANGSAN, byId)).toBeNull();
    // Delivered, it is the reviewer's turn, not the doer's.
    expect(myTaskAction(board03[3]!, XIAOWANG, byId)).toBeNull();
    expect(myTaskAction(board03[2]!, XIAOWANG, byId)).toBe("review");
  });

  it("opens a sub-requirement's whole review once all its tasks are delivered", () => {
    const SUB = "req-excel-export" as LanGroupRequirementId;
    const sub = requirement({
      id: SUB,
      parentId: REQ,
      title: "导出功能",
      reviewer: { type: "member", memberId: LISI },
    });
    const code = task({
      id: "task-code" as LanGroupTaskId,
      title: "Code",
      requirementId: SUB,
      assignee: { type: "group-ai" },
      review: { mode: "with-parent" },
      column: "review",
    });
    const notes = task({
      id: "task-notes" as LanGroupTaskId,
      title: "Notes",
      requirementId: SUB,
      assignee: { type: "member", memberId: XIAOWANG },
      review: { mode: "with-parent" },
      column: "todo",
    });
    let byId = indexTasks([code, notes], [sub]);
    expect(myTaskAction(code, LISI, byId)).toBeNull();
    expect(nextStep(code, byId, ZHANGSAN)).toEqual({ kind: "delivery", assignee: notes.assignee });
    expect(wholeReview(sub, byId).open).toBe(false);
    expect(myReviews(byId, LISI)).toEqual([]);
    const delivered = { ...notes, column: "review" as const };
    byId = indexTasks([code, delivered], [sub]);
    expect(myTaskAction(code, LISI, byId)).toBe("review");
    expect(myTaskAction(delivered, LISI, byId)).toBe("review");
    // One review for both, on the whole review's page.
    expect(myReviews(byId, LISI)).toEqual([
      { type: "requirement", requirementId: SUB, reviewer: sub.reviewer },
    ]);
    expect(wholeReview(sub, byId).items.map((entry) => entry.id)).toEqual([code.id, notes.id]);
    expect(canSettleWholeReview(sub, LISI, ZHANGSAN, members)).toBe(true);
    expect(canSettleWholeReview(sub, ZHANGSAN, ZHANGSAN, members)).toBe(false);
    // The reviewer left: the requirement's requester or the owner stands in.
    const withoutLisi = members.filter((member) => member.id !== LISI);
    expect(canSettleWholeReview(sub, ZHANGSAN, ZHANGSAN, withoutLisi)).toBe(true);
    expect(canSettleWholeReview(sub, XIAOWANG, ZHANGSAN, withoutLisi)).toBe(false);
    const snapshot = {
      group: {
        id: "group-export" as LanGroupId,
        name: "导出改造小组",
        ownerMemberId: ZHANGSAN,
        createdAt: "2026-12-04T01:00:00.000Z",
        groupAi: { projectLabel: null, directCommanders: [] },
      },
      me: LISI,
      members,
      messages: [],
      requirements: [...requirements, sub],
      tasks: [code, delivered],
      drafts: [],
      lastSeq: 1,
      readSeq: 1,
      inviteUrl: null,
    } satisfies LanGroupSnapshot;
    expect(todoItems(snapshot, [])).toEqual([
      { kind: "whole-review", requirementId: SUB, title: "导出支持 Excel · 导出功能" },
    ]);
    expect(myTurns({ ...snapshot, tasks: [code, notes] })).toEqual([]);
    const turns = myTurns(snapshot);
    expect(turns).toMatchObject([
      { kind: "review", title: sub.title, selection: { type: "review", requirementId: SUB } },
    ]);
    expect(myTurns({ ...snapshot, tasks: [delivered, { ...code, updatedAt: "later" }] })).toEqual(
      turns,
    );
    const nextRound = { ...sub, reviewRound: sub.reviewRound + 1 };
    expect(myTurns({ ...snapshot, requirements: [...requirements, nextRound] })[0]?.key).not.toBe(
      turns[0]!.key,
    );
  });

  it("lets a review's requester or the owner settle it for its AI or a reviewer who left", () => {
    const aiReview: LanGroupTask = {
      ...board03[3]!,
      review: { mode: "reviewer", reviewer: { type: "group-ai" } },
      requestedBy: XIAOWANG,
    };
    const board = board03.map((entry) => (entry.id === T4 ? aiReview : entry));
    const byId = indexTasks(board);
    expect(settlesReviewInStead(aiReview, XIAOWANG, ZHANGSAN, byId, members)).toBe(false);
    expect(settlesReviewInStead(aiReview, ZHANGSAN, ZHANGSAN, byId, members)).toBe(true);
    expect(settlesReviewInStead(aiReview, LISI, ZHANGSAN, byId, members)).toBe(false);
    const lisiReview = board03[3]!;
    expect(settlesReviewInStead(lisiReview, ZHANGSAN, ZHANGSAN, indexTasks(board03), members)).toBe(
      false,
    );
    const withoutLisi = members.filter((member) => member.id !== LISI);
    expect(
      settlesReviewInStead(lisiReview, ZHANGSAN, ZHANGSAN, indexTasks(board03), withoutLisi),
    ).toBe(true);
    expect(nextStep(aiReview, byId, ZHANGSAN)).toEqual({ kind: "ai-review" });
    expect(nextStep(board[2]!, byId, ZHANGSAN)).toEqual({ kind: "review", reviewer: XIAOWANG });
    // Its AI ended the round without a verdict: its requester settles it.
    const undecided = {
      ...aiReview,
      reviewProgress: { ...failedRound(0), stage: "awaiting-review" as const },
    };
    const undecidedBoard = board03.map((entry) => (entry.id === T4 ? undecided : entry));
    expect(nextStep(undecided, indexTasks(undecidedBoard), ZHANGSAN)).toEqual({
      kind: "review",
      reviewer: XIAOWANG,
    });
    const failedReview = { ...aiReview, reviewProgress: failedRound(0) };
    const failedBoard = board03.map((entry) => (entry.id === T4 ? failedReview : entry));
    expect(nextStep(failedReview, indexTasks(failedBoard), ZHANGSAN)).toEqual({ kind: "failed" });
  });

  it("waits for its review once a person delivered work someone accepts", () => {
    const delivered = task({
      id: "task-notes" as LanGroupTaskId,
      title: "写发布说明",
      assignee: { type: "member", memberId: XIAOWANG },
      review: LISI_REVIEWS,
      column: "review",
    });
    const byId = indexTasks([delivered]);
    expect(myTaskAction(delivered, XIAOWANG, byId)).toBeNull();
    expect(myTaskAction(delivered, LISI, byId)).toBe("review");
    expect(nextStep(delivered, byId, ZHANGSAN)).toEqual({ kind: "review", reviewer: LISI });
  });

  it("lets a person complete their own task once its waits are done", () => {
    const own = task({
      id: "task-own" as LanGroupTaskId,
      title: "核对样本",
      assignee: { type: "member", memberId: XIAOWANG },
      waitsOn: [T3],
      column: "todo",
    });
    expect(myTaskAction(own, XIAOWANG, indexTasks([...board02, own]))).toBeNull();
    const after = board02.map((entry) =>
      entry.id === T3 ? { ...entry, column: "done" as const } : entry,
    );
    expect(myTaskAction(own, XIAOWANG, indexTasks([...after, own]))).toBe("complete");
    expect(myTaskAction(own, LISI, indexTasks([...after, own]))).toBeNull();
    expect(myTaskAction(board02[2]!, LISI, indexTasks(board02))).toBeNull();
    expect(myTaskAction(board02[0]!, XIAOWANG, indexTasks(board02))).toBeNull();
  });

  it("reads a pull request's number from its link", () => {
    expect(pullRequestNumber("https://github.com/acme/app/pull/42")).toBe("#42");
    expect(pullRequestNumber("https://gitlab.example/acme/app/-/merge_requests/7")).toBe("#7");
    expect(pullRequestNumber("https://example.invalid/branches")).toBeNull();
  });

  const failedRound = (round: number): LanGroupTaskProgress => ({
    round,
    stage: "failed",
    prUrl: null,
    prTitle: null,
    checks: "none",
    branch: null,
    summary: "The tests would not compile.",
    screenshots: [],
    updatedAt: "2026-12-04T02:00:00.000Z",
  });

  it("says who acts next on each task", () => {
    const byId = indexTasks(board02);
    expect(nextStep(board02[0]!, byId, ZHANGSAN)).toEqual({ kind: "done" });
    expect(nextStep(board02[2]!, byId, ZHANGSAN)).toEqual({ kind: "ai" });
    expect(nextStep(board02[3]!, byId, ZHANGSAN)).toEqual({
      kind: "waits",
      titles: ["补导出测试"],
    });
    const waitingApproval = {
      ...board02[2]!,
      progress: { ...failedRound(0), stage: "waiting-approval" as const },
    };
    expect(nextStep(waitingApproval, byId, ZHANGSAN)).toEqual({
      kind: "approve",
      approver: LISI,
    });
    const groupAiApproval = { ...waitingApproval, assignee: { type: "group-ai" as const } };
    expect(nextStep(groupAiApproval, byId, ZHANGSAN)).toEqual({
      kind: "approve",
      approver: ZHANGSAN,
    });
    const atReview = board02.map((entry) =>
      entry.id === T3 || entry.id === T4 ? delivered(entry) : entry,
    );
    expect(nextStep(atReview[2]!, indexTasks(atReview), ZHANGSAN)).toEqual({
      kind: "review",
      reviewer: XIAOWANG,
    });
    expect(nextStep(atReview[3]!, indexTasks(atReview), ZHANGSAN)).toEqual({
      kind: "review",
      reviewer: LISI,
    });
    const failed = { ...board02[2]!, column: "todo" as const, progress: failedRound(0) };
    expect(nextStep(failed, byId, ZHANGSAN)).toEqual({ kind: "failed" });
    // A report of an earlier round says nothing about this one.
    expect(nextStep({ ...failed, round: 1 }, byId, ZHANGSAN)).toEqual({ kind: "ai" });
    const mine = task({
      id: "task-mine" as LanGroupTaskId,
      title: "Mine",
      assignee: { type: "member", memberId: XIAOWANG },
      column: "todo",
    });
    expect(nextStep(mine, byId, ZHANGSAN)).toEqual({ kind: "person", memberId: XIAOWANG });
    expect(nextStep({ ...failed, archivedAt: "2026-12-04T03:00:00.000Z" }, byId, ZHANGSAN)).toEqual(
      { kind: "removed" },
    );
  });

  it("offers retry and remove only to whoever may, on a failed round", () => {
    const failed = { ...board02[2]!, column: "todo" as const, progress: failedRound(0) };
    const byId = indexTasks(board02.map((entry) => (entry.id === T3 ? failed : entry)));
    // 李四 runs the AI, 张三 asked for it and owns the group; 小王 neither.
    expect(canRetry(failed, LISI, ZHANGSAN)).toBe(true);
    expect(canRetry(failed, ZHANGSAN, ZHANGSAN)).toBe(true);
    expect(canRetry(failed, XIAOWANG, ZHANGSAN)).toBe(false);
    expect(canRetry(board02[2]!, LISI, ZHANGSAN)).toBe(false);
    // The release waits on it, so it stays.
    expect(canRemove(failed, ZHANGSAN, ZHANGSAN, byId)).toBe(false);
    const alone = indexTasks([failed]);
    expect(canRemove(failed, ZHANGSAN, ZHANGSAN, alone)).toBe(true);
    expect(canRemove(failed, LISI, ZHANGSAN, alone)).toBe(false);
    // A declined round too, for the same people.
    const declined = { ...failed, progress: { ...failedRound(0), stage: "declined" as const } };
    expect(canRetry(declined, LISI, ZHANGSAN)).toBe(true);
    expect(canRetry(declined, XIAOWANG, ZHANGSAN)).toBe(false);
    expect(canRemove(declined, ZHANGSAN, ZHANGSAN, indexTasks([declined]))).toBe(true);
    expect(canRemove(declined, LISI, ZHANGSAN, indexTasks([declined]))).toBe(false);
  });

  it("lets the requester or the owner change a task until it starts, and says what waits on it", () => {
    const failed = { ...board02[2]!, column: "todo" as const, progress: failedRound(0) };
    const review = board02.find((entry) => entry.id === T4)!;
    // 张三 asked for it; it is not a review task any more, just the release.
    // 张三 asked for these tasks and owns the group; 小王 neither.
    expect(taskChangeAccess(review, ZHANGSAN, ZHANGSAN)).toBe("any");
    expect(taskChangeAccess({ ...review, requestedBy: XIAOWANG }, XIAOWANG, ZHANGSAN)).toBe("any");
    expect(taskChangeAccess(review, XIAOWANG, ZHANGSAN)).toBeNull();
    // At work, or off the board: no more changes. Failed: all but who it is for.
    expect(taskChangeAccess(board02[2]!, ZHANGSAN, ZHANGSAN)).toBeNull();
    expect(taskChangeAccess(failed, ZHANGSAN, ZHANGSAN)).toBe("content");
    // Its AI took the round but has not started (no project yet, say): no more changes either.
    const offered = { ...failedRound(0), stage: "offered" as const, summary: null };
    const taken = { ...failed, progress: { ...offered, accepted: true } };
    expect(taskChangeAccess(taken, ZHANGSAN, ZHANGSAN)).toBeNull();
    expect(taskChangeAccess({ ...taken, round: 1 }, ZHANGSAN, ZHANGSAN)).toBe("any");
    expect(
      taskChangeAccess(
        { ...failed, progress: { ...offered, accepted: false } },
        ZHANGSAN,
        ZHANGSAN,
      ),
    ).toBe("any");
    expect(
      taskChangeAccess({ ...review, archivedAt: "2026-12-04T03:00:00.000Z" }, ZHANGSAN, ZHANGSAN),
    ).toBeNull();
    const byId = indexTasks(board02);
    expect(waitingTitles(failed, byId)).toEqual([review.title]);
    expect(waitingTitles(review, byId)).toEqual([]);
  });

  it("lists who a task can go to, and which AIs my own task can go to", () => {
    const withAi = members.map((member) =>
      member.id === LISI ? { ...member, ai: { status: "idle" as const } } : member,
    );
    expect(assigneeChoices(withAi)).toEqual([
      { type: "group-ai" },
      { type: "member-ai", memberId: LISI },
      { type: "member", memberId: ZHANGSAN },
      { type: "member", memberId: LISI },
      { type: "member", memberId: XIAOWANG },
    ]);
    const forLisi = task({
      id: "task-lisi" as LanGroupTaskId,
      title: "Check the totals",
      assignee: { type: "member", memberId: LISI },
      column: "todo",
    });
    expect(canHandToAi(forLisi, LISI)).toBe(true);
    expect(canHandToAi(forLisi, XIAOWANG)).toBe(false);
    expect(canHandToAi({ ...forLisi, column: "done" }, LISI)).toBe(false);
    expect(canHandToAi({ ...forLisi, archivedAt: "2026-12-04T03:00:00.000Z" }, LISI)).toBe(false);
    const allAi = withAi.map((member) =>
      member.id === XIAOWANG ? { ...member, ai: { status: "idle" as const } } : member,
    );
    expect(aiChoices(allAi, XIAOWANG)).toEqual([
      { type: "member-ai", memberId: XIAOWANG },
      { type: "group-ai" },
      { type: "member-ai", memberId: LISI },
    ]);
    // Without an AI of my own, the group AI and the others' AIs are left.
    expect(aiChoices(withAi, XIAOWANG)).toEqual([
      { type: "group-ai" },
      { type: "member-ai", memberId: LISI },
    ]);

    const handed: LanGroupTask = {
      ...forLisi,
      assignee: { type: "member-ai", memberId: XIAOWANG },
      handedOnBy: LISI,
    };
    const progress = (stage: LanGroupJobStage, accepted: boolean) => ({
      round: 0,
      stage,
      prUrl: null,
      prTitle: null,
      checks: "none" as const,
      branch: null,
      summary: null,
      screenshots: [],
      accepted,
      updatedAt: "2026-12-04T02:00:00.000Z",
    });
    expect(canTakeBack(handed, LISI)).toBe(true);
    expect(canTakeBack(handed, XIAOWANG)).toBe(false);
    expect(canTakeBack({ ...handed, progress: progress("offered", false) }, LISI)).toBe(true);
    expect(canTakeBack({ ...handed, progress: progress("declined", false) }, LISI)).toBe(true);
    // Once the AI took the round it is its work; a failed round is retried or removed.
    expect(canTakeBack({ ...handed, progress: progress("offered", true) }, LISI)).toBe(false);
    expect(canTakeBack({ ...handed, progress: progress("failed", true) }, LISI)).toBe(false);
    expect(canTakeBack({ ...handed, column: "doing" }, LISI)).toBe(false);
  });

  it("collects what waits for me and the newest tasks", () => {
    const atReview = board02.map((entry) =>
      entry.id === T3 || entry.id === T4 ? delivered(entry) : entry,
    );
    const mine = task({
      id: "task-mine" as LanGroupTaskId,
      title: "Sign off the format",
      assignee: { type: "member", memberId: LISI },
      column: "todo",
      updatedAt: "2026-12-04T03:00:00.000Z",
    });
    const snapshot = {
      group: {
        id: "group-export" as LanGroupId,
        name: "导出改造小组",
        ownerMemberId: ZHANGSAN,
        createdAt: "2026-12-04T01:00:00.000Z",
        groupAi: { projectLabel: null, directCommanders: [] },
      },
      me: LISI,
      members,
      messages: [],
      requirements,
      tasks: [...atReview, mine],
      drafts: [
        {
          id: "draft-1" as LanGroupDraftId,
          title: "CSV samples",
          requestedBy: LISI,
          sourceMessageId: null,
          source: { discussion: null, docs: [] },
          subRequirements: [],
          tasks: [],
          status: "pending",
          confirmedBy: null,
          confirmedAt: null,
          createdAt: "2026-12-04T01:00:00.000Z",
        },
      ],
      lastSeq: 1,
      readSeq: 1,
      inviteUrl: null,
    } satisfies LanGroupSnapshot;
    const request = {
      job: { id: "task-tests#0", groupId: "group-export", taskId: T3, round: 0 },
      status: "pending",
      threadId: null,
      decidedAt: null,
    } as unknown as LanGroupAiRequest;
    const elsewhere = {
      ...request,
      job: { ...request.job, groupId: "group-other" },
    } as unknown as LanGroupAiRequest;
    expect(todoItems(snapshot, [request, elsewhere])).toEqual([
      { kind: "approve", taskId: T3, title: "补导出测试" },
      { kind: "review", taskId: T4, title: "上线 Excel 导出" },
      { kind: "draft", draftId: "draft-1", title: "CSV samples" },
      { kind: "task", taskId: mine.id, title: "Sign off the format" },
    ]);
    for (const kind of ["proposal", "confirm"] as const) {
      const action = {
        id: "action-1",
        kind,
        status: "pending",
        deciders: [LISI],
        items: [{ title: "Export" }],
      } as unknown as NonNullable<LanGroupSnapshot["aiActions"]>[number];
      expect(todoItems({ ...snapshot, aiActions: [action] }, [])).toContainEqual({
        kind: "action",
        actionId: "action-1",
        title: "Export",
      });
      expect(
        todoItems({ ...snapshot, me: ZHANGSAN, aiActions: [action] }, []).some(
          (item) => item.kind === "action",
        ),
      ).toBe(false);
    }
    // The owner can also confirm the requester’s draft.
    expect(todoItems({ ...snapshot, me: ZHANGSAN }, [])).toEqual([
      { kind: "draft", draftId: "draft-1", title: "CSV samples" },
    ]);
  });

  it("resolves a review job to the requirement and uses its review round and AI", () => {
    const req = requirement({
      id: REQ,
      title: "Release",
      reviewRound: 4,
      reviewer: { type: "member-ai", memberId: LISI },
    });
    const entry = {
      ...board03[0]!,
      column: "review" as const,
      review: { mode: "with-parent" as const },
    };
    const snapshot = {
      group: { id: "group-export", ownerMemberId: ZHANGSAN },
      me: LISI,
      members,
      tasks: [entry],
      requirements: [req],
      drafts: [],
    } as unknown as LanGroupSnapshot;
    const request = {
      job: { groupId: "group-export", taskId: "review:req-excel", round: 4 },
    } as unknown as LanGroupAiRequest;
    expect(todoItems(snapshot, [request])).toContainEqual({
      kind: "approve",
      taskId: "review:req-excel",
      title: "Release",
      selection: { type: "review", requirementId: REQ },
    });
    expect(myReviews(indexSnapshot(snapshot), LISI, ZHANGSAN, [request])).toMatchObject([
      { type: "requirement", requirementId: REQ },
    ]);
  });

  it("blocks a substitute reviewer from settling their own delivery", () => {
    const req = requirement({ id: REQ, title: "Release", reviewer: { type: "group-ai" } });
    const own = { ...board03[0]!, assignee: { type: "member" as const, memberId: ZHANGSAN } };
    expect(canSettleWholeReview(req, ZHANGSAN, ZHANGSAN, members, [own])).toBe(false);
  });

  it("groups requirement tasks once when building cards and their plan", () => {
    const index = indexTasks(board02.map((task) => ({ ...task, waitsOn: [], column: "done" })));
    let scans = 0;
    const values = index.tasks.values.bind(index.tasks);
    Object.defineProperty(index.tasks, "values", {
      value: () => {
        scans++;
        return values();
      },
    });
    const cards = boardCards(index);
    cardRows(cards[0]!, index);
    planRows(requirements[0]!, index);
    expect(scans).toBe(0);
  });

  it("lists AI requests and task changes I am asked to settle", () => {
    const pendingRequest = (requestId: string, deciders: ReadonlyArray<LanGroupMemberId>) =>
      ({
        jobId: "task-export#0",
        taskId: T2,
        requestId,
        kind: "approval",
        title: "Run a command",
        status: "pending",
        deciders,
      }) as unknown as LanGroupJobRequest;
    const proposal = (id: string, status: string) =>
      ({
        id,
        taskId: T3,
        status,
        deciders: [ZHANGSAN],
        before: { title: "补导出测试" },
      }) as unknown as LanGroupTaskChangeProposal;
    const snapshot = {
      group: {
        id: "group-export" as LanGroupId,
        name: "导出改造小组",
        ownerMemberId: ZHANGSAN,
        createdAt: "2026-12-04T01:00:00.000Z",
        groupAi: { projectLabel: null, directCommanders: [] },
      },
      me: ZHANGSAN,
      members,
      messages: [],
      requirements,
      tasks: board02,
      drafts: [],
      jobRequests: [
        pendingRequest("req-1", [ZHANGSAN, LISI]),
        pendingRequest("req-2", [LISI]),
        { ...pendingRequest("req-3", [ZHANGSAN]), status: "approved" },
      ],
      taskChanges: [proposal("change-1", "pending"), proposal("change-2", "declined")],
      lastSeq: 1,
      readSeq: 1,
      inviteUrl: null,
    } satisfies LanGroupSnapshot;
    expect(todoItems(snapshot, [])).toEqual([
      {
        kind: "request",
        taskId: T2,
        jobId: "task-export#0",
        requestId: "req-1",
        title: board02[1]!.title,
      },
      { kind: "change", taskId: T3, proposalId: "change-1", title: "补导出测试" },
    ]);
  });

  it("says where a task waits for me, once per round", () => {
    const waiting = {
      ...board02[2]!,
      column: "todo" as const,
      progress: { ...failedRound(0), stage: "waiting-approval" as const, summary: null },
    };
    const atReview = delivered(board02[3]!);
    const snapshot = {
      group: {
        id: "group-export" as LanGroupId,
        name: "导出改造小组",
        ownerMemberId: ZHANGSAN,
        createdAt: "2026-12-04T01:00:00.000Z",
        groupAi: { projectLabel: null, directCommanders: [] },
      },
      me: LISI,
      members,
      messages: [],
      requirements,
      tasks: [board02[0]!, board02[1]!, waiting, atReview],
      drafts: [],
      lastSeq: 1,
      readSeq: 1,
      inviteUrl: null,
    } satisfies LanGroupSnapshot;
    // 李四 runs the AI that waits, and reviews the release.
    expect(myTurns(snapshot)).toMatchObject([
      { kind: "approve", selection: { type: "task", taskId: T3 } },
      { kind: "review", selection: { type: "task", taskId: T4 } },
    ]);
    const review = myTurns(snapshot)[1]!;
    const updated = { ...atReview, updatedAt: "later" };
    expect(myTurns({ ...snapshot, tasks: [updated] })).toEqual([review]);
    expect(myTurns({ ...snapshot, tasks: [{ ...updated, reviewRound: 1 }] })[0]?.key).not.toBe(
      review.key,
    );
    expect(myTurns({ ...snapshot, me: XIAOWANG })).toEqual([]);
    // Taken already and only waiting for a project: nothing for me to accept.
    const taken = { ...waiting, progress: { ...waiting.progress, accepted: true } };
    expect(myTurns({ ...snapshot, tasks: [taken] })).toEqual([]);
    const next = myTurns({
      ...snapshot,
      tasks: [{ ...waiting, round: 1, progress: { ...waiting.progress, round: 1 } }],
    });
    expect(next[0]?.key).not.toBe(myTurns(snapshot)[0]?.key);
  });

  it("only gives a failed round to people who can act on it, until retried or archived", () => {
    const failed = { ...board02[2]!, column: "todo" as const, progress: failedRound(0) };
    const snapshot = groupSnapshot({ me: LISI, tasks: [failed], requirements, jobRequests: [] });
    for (const me of [LISI, ZHANGSAN]) {
      expect(myTurns({ ...snapshot, me })).toMatchObject([
        { kind: "failed", title: failed.title, selection: { type: "task", taskId: T3 } },
      ]);
      expect(todoItems({ ...snapshot, me }, [])).toEqual([
        { kind: "task", taskId: T3, title: failed.title, failed: true },
      ]);
    }
    for (const quiet of [
      { ...snapshot, me: XIAOWANG },
      { ...snapshot, tasks: [{ ...failed, round: 1 }] },
      { ...snapshot, requirements: [{ ...requirements[0]!, archivedAt: failed.updatedAt }] },
      {
        ...snapshot,
        tasks: [{ ...failed, progress: { ...failed.progress, stage: "declined" as const } }],
      },
    ]) {
      expect(myTurns(quiet)).toEqual([]);
      expect(todoItems(quiet, [])).toEqual([]);
    }
  });
});
