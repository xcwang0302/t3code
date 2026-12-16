import {
  type LanGroupMessage,
  type LanGroupRequirement,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupTaskArchived,
} from "@t3tools/contracts";

import {
  currentStage,
  indexTasks,
  pendingRequirements,
  type TodoItem,
  waitedOnBy,
} from "../board/lanGroupBoard.logic";
import { mentionsMember } from "../client/reduce";

/** Work that stopped or went back, which nobody has asked me to settle. */
export interface AttentionItem {
  readonly kind: "failed" | "declined" | "returned";
  readonly task: LanGroupTask;
  readonly at: string;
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

/**
 * The activity page under "Waiting for you": what stopped, then the latest changes. Anything
 * already waiting for me shows only there.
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

  const attention = live
    .flatMap((task): Array<AttentionItem> => {
      if (task.column === "done" || todoTasks.has(task.id)) return [];
      const stage = currentStage(task);
      const at = task.progress?.updatedAt ?? task.updatedAt;
      if (stage === "failed" || stage === "declined") return [{ kind: stage, task, at }];
      return task.roundKind === "returned" && task.returnReason !== null && task.column !== "review"
        ? [{ kind: "returned", task, at: task.updatedAt }]
        : [];
    })
    .toSorted(newestFirst);

  const stopped = new Set(attention.map(({ task }) => task.id));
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
        !todoTasks.has(task.id) &&
        (task.requirementId === null || !todoReviews.has(task.requirementId))
      ) {
        items.push({ kind: "delivered", task, at: task.progress?.updatedAt ?? task.updatedAt });
      }
      if (task.requirementId === null && !todoTasks.has(task.id) && !stopped.has(task.id)) {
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
  return { attention, recent: recent.toSorted(newestFirst).slice(0, FEED_SHOWN), parallel };
}
