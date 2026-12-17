import type {
  LanGroupId,
  LanGroupRequirement,
  LanGroupRequirementId,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupSnapshot, groupTask, LISI, XIAOWANG, ZHANGSAN } from "../ai/jobRequests.testkit";
import { indexTasks } from "../board/lanGroupBoard.logic";
import {
  awaitingAcceptance,
  boardColumns,
  completionBars,
  finishedIn,
  inWindow,
  liveScope,
  periodWindow,
  workloadRows,
} from "./liveView.logic";

const local = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
// Wednesday 2026-12-16, noon local time.
const NOW = local(2026, 12, 16);

const REQ = "req-export" as LanGroupRequirementId;
const OLD = "req-old" as LanGroupRequirementId;
const requirement = (fields: Partial<LanGroupRequirement>): LanGroupRequirement => ({
  id: REQ,
  groupId: "group-export" as LanGroupId,
  parentId: null,
  title: "导出支持 Excel",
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
  createdAt: iso(local(2026, 12, 1)),
  updatedAt: iso(local(2026, 12, 1)),
  ...fields,
});

const task = (id: string, fields: Partial<LanGroupTask>) =>
  groupTask({ id: id as LanGroupTaskId, title: id, requirementId: REQ, ...fields });

const board = (tasks: ReadonlyArray<LanGroupTask>) => {
  const snapshot = groupSnapshot({
    requirements: [requirement({}), requirement({ id: OLD, archivedAt: iso(NOW) })],
    tasks: [...tasks],
  });
  return { snapshot, byId: indexTasks(snapshot) };
};

const lisiReviews = { mode: "reviewer", reviewer: { type: "member", memberId: LISI } } as const;

describe("periodWindow", () => {
  it("covers today, yesterday and the week so far in local time; anything else is all time", () => {
    expect(periodWindow("today", NOW)).toEqual({
      start: local(2026, 12, 16, 0),
      end: local(2026, 12, 17, 0),
    });
    expect(periodWindow("yesterday", NOW)).toEqual({
      start: local(2026, 12, 15, 0),
      end: local(2026, 12, 16, 0),
    });
    expect(periodWindow("week", NOW)?.start).toBe(local(2026, 12, 14, 0));
    expect(periodWindow("week", NOW, 0)?.start).toBe(local(2026, 12, 13, 0));
    expect(periodWindow("all", NOW)).toBeNull();
    expect(periodWindow(undefined, NOW)).toBeNull();
    expect(periodWindow("fortnight", NOW)).toBeNull();
  });

  it("leaves a missing time out of every window but all time", () => {
    const today = periodWindow("today", NOW);
    expect(inWindow(null, today)).toBe(false);
    expect(inWindow(null, null)).toBe(true);
    expect(inWindow(iso(local(2026, 12, 16, 0)), today)).toBe(true);
    expect(inWindow(iso(local(2026, 12, 17, 0)), today)).toBe(false);
  });
});

describe("liveScope", () => {
  it("keeps archived work out, and says when what the view names is gone", () => {
    const { byId } = board([
      task("t-live", {}),
      task("t-archived", { archivedAt: iso(NOW) }),
      task("t-in-old", { requirementId: OLD }),
      task("t-mine", { assignee: { type: "member", memberId: XIAOWANG } }),
    ]);
    const ids = (scope: ReturnType<typeof liveScope>) =>
      scope.kind === "ok" ? scope.tasks.map((entry) => entry.id) : scope.kind;
    expect(ids(liveScope({ kind: "board" }, byId))).toEqual(["t-live", "t-mine"]);
    expect(ids(liveScope({ kind: "board", memberId: XIAOWANG }, byId))).toEqual(["t-mine"]);
    expect(ids(liveScope({ kind: "flow", requirementId: OLD }, byId))).toBe("gone");
    expect(ids(liveScope({ kind: "board", taskId: "t-archived" as LanGroupTaskId }, byId))).toBe(
      "gone",
    );
    expect(ids(liveScope({ kind: "board", taskId: "missing" as LanGroupTaskId }, byId))).toBe(
      "gone",
    );
  });
});

describe("finished and delivered work", () => {
  it("dates work by when it finished, never by when it last changed", () => {
    const { byId } = board([
      task("t-today", {
        column: "done",
        completedAt: iso(local(2026, 12, 16, 9)),
        updatedAt: iso(local(2026, 12, 10)),
      }),
      task("t-last-week", {
        column: "done",
        completedAt: iso(local(2026, 12, 9)),
        updatedAt: iso(local(2026, 12, 16, 10)),
      }),
      task("t-no-time", { column: "review", review: { mode: "none" } }),
      task("t-delivered", { column: "review", review: lisiReviews, updatedAt: iso(NOW) }),
    ]);
    const tasks = [...byId.tasks.values()];
    const ids = (list: ReadonlyArray<LanGroupTask>) => list.map((entry) => entry.id);
    expect(ids(finishedIn(tasks, byId, periodWindow("today", NOW)))).toEqual(["t-today"]);
    expect(ids(finishedIn(tasks, byId, periodWindow("week", NOW)))).toEqual(["t-today"]);
    expect(ids(finishedIn(tasks, byId, null))).toEqual(["t-today", "t-last-week", "t-no-time"]);
    expect(ids(awaitingAcceptance(tasks, byId))).toEqual(["t-delivered"]);
  });

  it("bars finishes per day, and none for a one-day window", () => {
    const done = (day: number) =>
      task(`t-${day}`, { column: "done", completedAt: iso(local(2026, 12, day, 9)) });
    const finished = [done(14), done(16), done(16)];
    expect(completionBars(finished, periodWindow("week", NOW), NOW)).toEqual([
      { start: local(2026, 12, 14, 0), count: 1 },
      { start: local(2026, 12, 15, 0), count: 0 },
      { start: local(2026, 12, 16, 0), count: 2 },
    ]);
    expect(completionBars(finished, periodWindow("today", NOW), NOW)).toEqual([]);
    const allTime = completionBars([done(1), done(16)], null, NOW, 4);
    expect(allTime).toHaveLength(4);
    expect(allTime.reduce((sum, bar) => sum + bar.count, 0)).toBe(2);
  });
});

describe("workloadRows", () => {
  it("counts each task once and each whole review once, and shows idle members", () => {
    const { snapshot, byId } = board([
      task("t-a", { column: "doing", assignee: { type: "member-ai", memberId: LISI } }),
      task("t-b", {
        column: "review",
        assignee: { type: "member", memberId: XIAOWANG },
        review: { mode: "with-parent" },
      }),
      task("t-c", {
        column: "review",
        assignee: { type: "member", memberId: XIAOWANG },
        review: { mode: "with-parent" },
      }),
      task("t-d", {
        column: "done",
        assignee: { type: "member", memberId: XIAOWANG },
        completedAt: iso(local(2026, 12, 1)),
      }),
    ]);
    const rows = workloadRows(
      [...byId.tasks.values()],
      byId,
      snapshot.members,
      periodWindow("week", NOW),
    );
    const view = rows.map((row) => [row.key, row.doing, row.delivered, row.reviews, row.done]);
    expect(view).toEqual([
      [`member:${ZHANGSAN}`, 0, 0, 1, 0],
      [`member-ai:${LISI}`, 1, 0, 0, 0],
      [`member:${LISI}`, 0, 0, 0, 0],
      [`member:${XIAOWANG}`, 0, 2, 0, 0],
    ]);
    expect(
      workloadRows([...byId.tasks.values()], byId, snapshot.members, null, LISI).map(
        (row) => row.key,
      ),
    ).toEqual([`member-ai:${LISI}`, `member:${LISI}`]);
  });
});

describe("boardColumns", () => {
  it("keeps a done card only when its last task finished in the window", () => {
    const { byId } = board([
      task("t-old", { requirementId: null, column: "done", completedAt: iso(local(2026, 12, 1)) }),
      task("t-new", { requirementId: null, column: "done", completedAt: iso(NOW) }),
      task("t-open", { column: "todo", assignee: { type: "member", memberId: XIAOWANG } }),
    ]);
    const titles = (cards: ReturnType<typeof boardColumns>["done"]) =>
      cards.map((card) => (card.type === "task" ? card.task.id : card.requirement.id));
    expect(titles(boardColumns(byId, periodWindow("week", NOW)).done)).toEqual(["t-new"]);
    expect(titles(boardColumns(byId, null).done)).toEqual(["t-old", "t-new"]);
    expect(titles(boardColumns(byId, null, XIAOWANG).todo)).toEqual([REQ]);
    expect(titles(boardColumns(byId, null, XIAOWANG).done)).toEqual([]);
  });
});
