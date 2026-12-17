import {
  type LanGroupMessage,
  type LanGroupRequirement,
  lanGroupRequirementTasks,
  lanGroupReviewUnit,
  lanGroupReviewUnitKey,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupTaskArchived,
  lanGroupTaskStatus,
  lanGroupTaskWaits,
} from "@t3tools/contracts";

import {
  canRetry,
  currentStage,
  indexTasks,
  myReviews,
  pendingRequirements,
  reviewSelection,
  type TaskById,
  type TodoItem,
  waitedOnBy,
} from "../board/lanGroupBoard.logic";
import { mentionsMember } from "../client/reduce";
import type { LanGroupBoardSelection } from "../slots";

/**
 * Why work is at risk, read only from the board's state: a round that failed or was declined, a
 * task whose person or AI is gone, or a delivery whose own round reports failing checks.
 */
export type RiskKind = "failed" | "declined" | "cannot-start" | "checks";

/** Work that stopped, went back, or was delivered with failing checks. */
export interface AttentionItem {
  readonly kind: RiskKind | "returned";
  readonly task: LanGroupTask;
  readonly at: string;
  /** Unfinished tasks that wait on it, directly or further down the chain. */
  readonly holds: ReadonlyArray<LanGroupTask>;
}

type Risk = AttentionItem & { readonly kind: RiskKind };

function riskKind(task: LanGroupTask, byId: TaskById): RiskKind | null {
  if (task.column === "done") return null;
  const stage = currentStage(task);
  if (stage === "failed" || stage === "declined") return stage;
  if (task.column === "review") {
    // Only while a review is still to come: delivered-is-done work has nobody to act on it.
    return task.progress?.round === task.round &&
      task.progress.checks === "failing" &&
      lanGroupReviewUnit(task, byId).type !== "none"
      ? "checks"
      : null;
  }
  const status = lanGroupTaskStatus(task, byId);
  return status.type === "blocked" && status.reason.type === "cannot-start" ? "cannot-start" : null;
}

/** For each task, the unfinished tasks that wait on it or on a requirement it is under. */
function waitersOf(live: ReadonlyArray<LanGroupTask>, byId: TaskById) {
  const waiters = new Map<string, LanGroupTask[]>();
  const underRequirement = new Map<string, ReadonlyArray<string>>();
  for (const task of live) {
    if (task.column === "done") continue;
    for (const wait of lanGroupTaskWaits(task, byId)) {
      let on: ReadonlyArray<string> | undefined;
      if (wait.type === "task") on = [wait.taskId];
      else {
        on = underRequirement.get(wait.requirementId);
        if (on === undefined) {
          on = lanGroupRequirementTasks(wait.requirementId, byId).map((entry) => entry.id);
          underRequirement.set(wait.requirementId, on);
        }
      }
      for (const id of on) {
        const entries = waiters.get(id);
        if (entries) entries.push(task);
        else waiters.set(id, [task]);
      }
    }
  }
  return waiters;
}

function heldUp(stuck: LanGroupTask, waiters: ReadonlyMap<string, ReadonlyArray<LanGroupTask>>) {
  const held = new Map<string, LanGroupTask>();
  const queue: Array<string> = [stuck.id];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const task of waiters.get(id) ?? []) {
      if (task.id === stuck.id || held.has(task.id)) continue;
      held.set(task.id, task);
      queue.push(task.id);
    }
  }
  return [...held.values()];
}

function taskRisks(live: ReadonlyArray<LanGroupTask>, byId: TaskById): Array<Risk> {
  const found = live.flatMap((task) => {
    const kind = riskKind(task, byId);
    return kind === null ? [] : [{ kind, task }];
  });
  if (found.length === 0) return [];
  const waiters = waitersOf(live, byId);
  return found.map(({ kind, task }) => ({
    kind,
    task,
    at: task.progress?.updatedAt ?? task.updatedAt,
    holds: heldUp(task, waiters),
  }));
}

/** A risk worth a notification, once per round, to someone who can act on it now. */
export interface RiskAlert {
  readonly key: string;
  readonly risk: Risk;
  readonly selection: LanGroupBoardSelection;
}

/**
 * Failing checks go to whoever gives the open review; a failed or declined round that holds up
 * other tasks, to those who can retry it. A task nobody can start only shows on the activity page.
 */
export function myRiskAlerts(
  snapshot: Pick<LanGroupSnapshot, "group" | "me" | "members" | "tasks" | "requirements">,
): ReadonlyArray<RiskAlert> {
  const byId = indexTasks(snapshot);
  const live = snapshot.tasks.filter((task) => !lanGroupTaskArchived(task, byId));
  const risks = taskRisks(live, byId);
  if (risks.length === 0) return [];
  const reviews = new Map(
    myReviews(byId, snapshot.me).map((unit) => [lanGroupReviewUnitKey(unit), unit]),
  );
  return risks.flatMap((risk): Array<RiskAlert> => {
    const { kind, task } = risk;
    const key = `${kind}:${task.id}:${task.round}`;
    if (kind === "checks") {
      const unit = reviews.get(lanGroupReviewUnitKey(lanGroupReviewUnit(task, byId)));
      return unit ? [{ key, risk, selection: reviewSelection(unit) }] : [];
    }
    return kind !== "cannot-start" &&
      risk.holds.length > 0 &&
      canRetry(task, snapshot.me, snapshot.group.ownerMemberId)
      ? [{ key, risk, selection: { type: "task", taskId: task.id } }]
      : [];
  });
}

export type FeedItem =
  | {
      readonly kind: "done" | "delivered" | "task";
      readonly task: LanGroupTask;
      readonly at: string;
    }
  | { readonly kind: "requirement"; readonly requirement: LanGroupRequirement; readonly at: string }
  | {
      readonly kind: "share" | "mention" | "files";
      readonly message: LanGroupMessage;
      readonly at: string;
    };

const FEED_SHOWN = 12;

const newestFirst = (a: { readonly at: string }, b: { readonly at: string }) =>
  b.at.localeCompare(a.at);

/** What holds up other work first, then the newest. */
const mostUrgent = (a: AttentionItem, b: AttentionItem) =>
  Number(b.holds.length > 0) - Number(a.holds.length > 0) || newestFirst(a, b);

/**
 * The activity page under "Waiting for you": what stopped, then the latest changes. Anything
 * already waiting for me shows only there, with `warnings` for what its row does not say.
 */
export function groupActivity(
  snapshot: Pick<
    LanGroupSnapshot,
    "me" | "members" | "messages" | "tasks" | "requirements" | "group"
  >,
  todos: ReadonlyArray<TodoItem>,
) {
  const byId = indexTasks(snapshot);
  const todoTasks = new Set(todos.flatMap((item) => ("taskId" in item ? [item.taskId] : [])));
  const todoReviews = new Set(
    todos.flatMap((item) => (item.kind === "whole-review" ? [item.requirementId] : [])),
  );
  const live = snapshot.tasks.filter((task) => !lanGroupTaskArchived(task, byId));
  const waitsForMe = (task: LanGroupTask) => {
    if (todoTasks.has(task.id)) return true;
    const unit = lanGroupReviewUnit(task, byId);
    return unit.type === "requirement" && todoReviews.has(unit.requirementId);
  };

  const risks = taskRisks(live, byId);
  const riskOf = new Map(risks.map((risk) => [risk.task.id, risk]));
  const attention = live
    .flatMap((task): Array<AttentionItem> => {
      if (task.column === "done" || waitsForMe(task)) return [];
      const risk = riskOf.get(task.id);
      if (risk) return [risk];
      return task.roundKind === "returned" && task.returnReason !== null && task.column !== "review"
        ? [{ kind: "returned", task, at: task.updatedAt, holds: [] }]
        : [];
    })
    .toSorted(mostUrgent);
  const warnings = risks
    .filter((risk) => waitsForMe(risk.task) && (risk.kind === "checks" || risk.holds.length > 0))
    .toSorted(mostUrgent);

  const flagged = new Set([...attention, ...warnings].map(({ task }) => task.id));
  const fromOthers = (message: LanGroupMessage) =>
    message.card === null &&
    !(message.author.type === "member" && message.author.memberId === snapshot.me);
  const recent: Array<FeedItem> = [
    ...live.flatMap((task): Array<FeedItem> => {
      const items: Array<FeedItem> = [];
      if (task.completedAt !== null && task.column === "done") {
        items.push({ kind: "done", task, at: task.completedAt });
      }
      if (
        task.column === "review" &&
        !flagged.has(task.id) &&
        !todoTasks.has(task.id) &&
        (task.requirementId === null || !todoReviews.has(task.requirementId))
      ) {
        items.push({ kind: "delivered", task, at: task.progress?.updatedAt ?? task.updatedAt });
      }
      if (task.requirementId === null && !todoTasks.has(task.id) && !flagged.has(task.id)) {
        items.push({ kind: "task", task, at: task.createdAt });
      }
      return items;
    }),
    ...(byId.children.get(null) ?? []).map((requirement): FeedItem => ({
      kind: "requirement",
      requirement,
      at: requirement.createdAt,
    })),
    ...snapshot.messages.flatMap((message): Array<FeedItem> => {
      if (!fromOthers(message)) return [];
      // One row per message: a share names what it shares, whatever else it carries.
      if (message.share !== undefined) return [{ kind: "share", message, at: message.createdAt }];
      if (mentionsMember(message, snapshot.me)) {
        return [{ kind: "mention", message, at: message.createdAt }];
      }
      return (message.attachments?.length ?? 0) > 0
        ? [{ kind: "files", message, at: message.createdAt }]
        : [];
    }),
  ];
  // Only an open review I can settle can be suggested ahead of a parallel dependency.
  const review = todos.find((item) => item.kind === "whole-review");
  const ready = review && byId.requirements.get(review.requirementId);
  const next = ready && waitedOnBy(ready, byId)[0];
  const other = next && pendingRequirements(next, byId).find((item) => item.id !== ready?.id);
  const parallel = ready && next && other ? { ready, next, other } : null;
  return {
    attention,
    warnings,
    recent: recent.toSorted(newestFirst).slice(0, FEED_SHOWN),
    parallel,
  };
}
