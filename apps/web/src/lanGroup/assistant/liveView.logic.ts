import {
  type BoardColumn,
  type LanGroupAssignee,
  type LanGroupAssistantView,
  type LanGroupMember,
  type LanGroupRequirement,
  lanGroupRequirementArchived,
  lanGroupReviewUnit,
  lanGroupReviewUnitKey,
  type LanGroupTask,
  lanGroupTaskArchived,
  lanGroupTaskStatus,
} from "@t3tools/contracts";

import {
  assigneeKey,
  type BoardCard,
  boardCards,
  requirementTasks,
  type TaskById,
} from "../board/lanGroupBoard.logic";

/** What a live view is narrowed to; a personal AI's shared public view carries the same. */
export type LiveViewRequest = Pick<
  LanGroupAssistantView,
  "kind" | "requirementId" | "taskId" | "memberId" | "period"
>;

/** A stretch of local time, start inclusive, end exclusive; null is all time. */
export type PeriodWindow = { readonly start: number; readonly end: number } | null;

const dayStart = (ms: number, addDays = 0) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + addDays);
  return date.getTime();
};

/**
 * today, yesterday, or the week so far (from `weekStartsOn`, 0 is Sunday) in local time. Any other
 * value, a missing one included, means all time.
 */
export function periodWindow(
  period: string | undefined,
  nowMs: number,
  weekStartsOn = 1,
): PeriodWindow {
  const today = dayStart(nowMs);
  const tomorrow = dayStart(nowMs, 1);
  switch (period) {
    case "today":
      return { start: today, end: tomorrow };
    case "yesterday":
      return { start: dayStart(nowMs, -1), end: today };
    case "week": {
      const back = (new Date(today).getDay() - weekStartsOn + 7) % 7;
      return { start: dayStart(nowMs, -back), end: tomorrow };
    }
    default:
      return null;
  }
}

/** Whether a time falls in the window. A missing time is only in all time. */
export function inWindow(iso: string | null | undefined, window: PeriodWindow): boolean {
  if (window === null) return true;
  if (iso == null) return false;
  const ms = Date.parse(iso);
  return ms >= window.start && ms < window.end;
}

const liveTasks = (byId: TaskById) => [...byId.directTasks.values()].flat();

const doesTask = (task: LanGroupTask, memberId: string) =>
  task.assignee.type !== "group-ai" && task.assignee.memberId === memberId;

/** What a view covers: its requirement's or task's tasks still on the board, or the whole board. */
export type LiveScope =
  | {
      readonly kind: "ok";
      readonly requirement: LanGroupRequirement | null;
      readonly tasks: ReadonlyArray<LanGroupTask>;
    }
  /** The requirement or task it names is archived or gone. */
  | { readonly kind: "gone" };

export function liveScope(
  view: LiveViewRequest,
  byId: TaskById,
  { byMember = true }: { readonly byMember?: boolean } = {},
): LiveScope {
  let requirement: LanGroupRequirement | null = null;
  let tasks = liveTasks(byId);
  if (view.requirementId !== undefined) {
    const found = byId.requirements.get(view.requirementId);
    if (found === undefined || lanGroupRequirementArchived(found.id, byId)) return { kind: "gone" };
    requirement = found;
    tasks = requirementTasks(found.id, byId);
  }
  if (view.taskId !== undefined) {
    const found = byId.tasks.get(view.taskId);
    if (found === undefined || lanGroupTaskArchived(found, byId)) return { kind: "gone" };
    tasks = tasks.filter((task) => task.id === found.id);
  }
  const memberId = view.memberId;
  if (byMember && memberId !== undefined) tasks = tasks.filter((task) => doesTask(task, memberId));
  return { kind: "ok", requirement, tasks };
}

const isDone = (task: LanGroupTask, byId: TaskById) =>
  lanGroupTaskStatus(task, byId).type === "done";

const newestDoneFirst = (a: LanGroupTask, b: LanGroupTask) =>
  (b.completedAt ?? "").localeCompare(a.completedAt ?? "");

/**
 * Tasks finished in the window, newest first. `completedAt` is the only finish time the board
 * keeps; a done task without one counts only toward all time.
 */
export const finishedIn = (
  tasks: ReadonlyArray<LanGroupTask>,
  byId: TaskById,
  window: PeriodWindow,
) =>
  tasks
    .filter((task) => isDone(task, byId) && inWindow(task.completedAt, window))
    .toSorted(newestDoneFirst);

/** Whether a board view lists a task: anything open, done work only if it finished in the window. */
export const shownOnBoard = (task: LanGroupTask, byId: TaskById, window: PeriodWindow) =>
  !isDone(task, byId) || inWindow(task.completedAt, window);

/** Delivered work that waits for acceptance now. The board keeps no time it was delivered. */
export const awaitingAcceptance = (tasks: ReadonlyArray<LanGroupTask>, byId: TaskById) =>
  tasks.filter((task) => lanGroupTaskStatus(task, byId).type === "awaiting-review");

/** Tasks stuck on something other than waiting for other tasks: failed, declined, can't start. */
export const stuckTasks = (tasks: ReadonlyArray<LanGroupTask>, byId: TaskById) =>
  tasks.filter((task) => {
    const status = lanGroupTaskStatus(task, byId);
    return status.type === "blocked" && status.reason.type !== "waits";
  });

export interface CompletionBar {
  readonly start: number;
  readonly count: number;
}

/**
 * Finished tasks per day across the window, as at most `maxBars` bars of whole days; all time runs
 * from the first finish. Empty when the window is one day or nothing has a finish time.
 */
export function completionBars(
  finished: ReadonlyArray<LanGroupTask>,
  window: PeriodWindow,
  nowMs: number,
  maxBars = 12,
): Array<CompletionBar> {
  const times = finished.flatMap((task) =>
    task.completedAt === null ? [] : [Date.parse(task.completedAt)],
  );
  if (times.length === 0) return [];
  const start = window?.start ?? dayStart(Math.min(...times));
  const end = window?.end ?? dayStart(nowMs, 1);
  const days: Array<number> = [];
  for (let day = start; day < end; day = dayStart(day, 1)) days.push(day);
  if (days.length <= 1) return [];
  const size = Math.ceil(days.length / maxBars);
  const bars: Array<CompletionBar> = [];
  for (let at = 0; at < days.length; at += size) {
    const from = days[at]!;
    const to = days[at + size] ?? end;
    bars.push({ start: from, count: times.filter((ms) => ms >= from && ms < to).length });
  }
  return bars;
}

export interface WorkloadRow {
  readonly key: string;
  readonly assignee: LanGroupAssignee;
  readonly waiting: number;
  readonly doing: number;
  readonly blocked: number;
  /** Their delivered work that waits for acceptance. */
  readonly delivered: number;
  /** Reviews ready for their verdict, one per task or whole review. */
  readonly reviews: number;
  readonly done: number;
}

export const openLoad = (row: WorkloadRow) => row.waiting + row.doing + row.blocked + row.reviews;

/**
 * Who has how much: each task counts once, for its assignee, in its one state; each open review
 * once for its reviewer; done only when it finished in the window. Every member gets a row, so an
 * idle one shows; an AI only once it has something.
 */
export function workloadRows(
  tasks: ReadonlyArray<LanGroupTask>,
  byId: TaskById,
  members: ReadonlyArray<LanGroupMember>,
  window: PeriodWindow,
  memberId?: string,
): Array<WorkloadRow> {
  type Counts = { -readonly [K in keyof WorkloadRow]: WorkloadRow[K] };
  const rows = new Map<string, Counts>();
  const row = (assignee: LanGroupAssignee) => {
    const key = assigneeKey(assignee);
    let entry = rows.get(key);
    if (entry === undefined) {
      entry = {
        key,
        assignee,
        waiting: 0,
        doing: 0,
        blocked: 0,
        delivered: 0,
        reviews: 0,
        done: 0,
      };
      rows.set(key, entry);
    }
    return entry;
  };
  for (const member of members) row({ type: "member", memberId: member.id });
  const reviewed = new Set<string>();
  for (const task of tasks) {
    const status = lanGroupTaskStatus(task, byId);
    switch (status.type) {
      case "waiting-accept":
        row(task.assignee).waiting++;
        break;
      case "doing":
        row(task.assignee).doing++;
        break;
      case "blocked":
        row(task.assignee).blocked++;
        break;
      case "awaiting-review": {
        row(task.assignee).delivered++;
        const key = lanGroupReviewUnitKey(lanGroupReviewUnit(task, byId));
        if (status.open && !reviewed.has(key)) {
          reviewed.add(key);
          row(status.by).reviews++;
        }
        break;
      }
      case "done":
        if (inWindow(task.completedAt, window)) row(task.assignee).done++;
        break;
      case "archived":
        break;
    }
  }
  return [...rows.values()]
    .filter(
      (entry) =>
        (memberId === undefined ||
          (entry.assignee.type !== "group-ai" && entry.assignee.memberId === memberId)) &&
        (entry.assignee.type === "member" || openLoad(entry) + entry.delivered + entry.done > 0),
    )
    .toSorted((a, b) => openLoad(b) - openLoad(a));
}

const cardTasks = (card: BoardCard) => (card.type === "task" ? [card.task] : card.tasks);

export const BOARD_COLUMN_ORDER: ReadonlyArray<BoardColumn> = ["todo", "doing", "review", "done"];

/**
 * The board's cards by column. With a member, only cards where they or their AI do a task. A done
 * card stays only when its last task finished in the window.
 */
export function boardColumns(
  byId: TaskById,
  window: PeriodWindow,
  memberId?: string,
): Record<BoardColumn, Array<BoardCard>> {
  const columns: Record<BoardColumn, Array<BoardCard>> = {
    todo: [],
    doing: [],
    review: [],
    done: [],
  };
  for (const card of boardCards(byId)) {
    const tasks = cardTasks(card);
    if (memberId !== undefined && !tasks.some((task) => doesTask(task, memberId))) continue;
    const column = card.rollup.column;
    if (column === "done" && window !== null) {
      const finished = tasks.map((task) => task.completedAt);
      if (finished.some((at) => at === null)) continue;
      const last = finished.toSorted().at(-1);
      if (!inWindow(last, window)) continue;
    }
    columns[column].push(card);
  }
  return columns;
}
