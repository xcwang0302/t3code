import {
  type LanGroupAssignee,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupRequirement,
  type LanGroupRollup,
  type LanGroupTask,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import { useGT } from "gt-react";

import { pendingRequirements, requirementTasks, type TaskById } from "./lanGroupBoard.logic";
import { useAssigneeName, useStuckText, useWaitLabel } from "./LanGroupTaskMarks";

/** ok: accepted. risk: stuck or sent back. pending: waits for a review. active: under way. */
export type NeedsTone = "ok" | "risk" | "pending" | "active" | "idle";

export const NEEDS_TONE_CLASS: Record<NeedsTone, string> = {
  ok: "text-success-foreground",
  risk: "text-destructive-foreground",
  pending: "text-warning-foreground",
  active: "text-info-foreground",
  idle: "text-muted-foreground",
};

export interface NeedsNote {
  readonly text: string;
  readonly tone: NeedsTone;
}

const isMember = (assignee: LanGroupAssignee, me: LanGroupMemberId) =>
  assignee.type === "member" && assignee.memberId === me;

/** A returned review's next round, until it is delivered again. */
const reworking = (task: LanGroupTask) =>
  task.roundKind === "returned" && (task.column === "todo" || task.column === "doing");

/**
 * Where a task stands, short, keeping delivered apart from accepted: "Delivered · waiting for
 * 李四's review", "Accepted", "Sent back", "Waits for “title”".
 */
export function useTaskNote(
  members: ReadonlyArray<LanGroupMember>,
  me: LanGroupMemberId,
  byId: TaskById,
) {
  const gt = useGT();
  const nameOf = useAssigneeName(members);
  const stuckText = useStuckText(members, byId);
  const waitLabel = useWaitLabel(byId);
  return (task: LanGroupTask): NeedsNote => {
    const status = lanGroupTaskStatus(task, byId);
    if (status.type === "blocked" && status.reason.type !== "waits") {
      return {
        text: stuckText({ type: "blocked", taskId: task.id, reason: status.reason }),
        tone: "risk",
      };
    }
    if (reworking(task) && status.type !== "blocked") {
      return { text: gt("Sent back, being redone"), tone: "risk" };
    }
    switch (status.type) {
      case "archived":
        return { text: gt("Archived", { $context: "a group task off the board" }), tone: "idle" };
      case "done":
        return task.review.mode === "none"
          ? { text: gt("Done", { $context: "a task's state" }), tone: "ok" }
          : { text: gt("Accepted", { $context: "a group task whose review passed" }), tone: "ok" };
      case "awaiting-review":
        if (!status.open) {
          return { text: gt("Delivered · reviewed with the rest"), tone: "idle" };
        }
        return {
          text: isMember(status.by, me)
            ? gt("Delivered · waiting for your review")
            : gt("Delivered · waiting for {name}'s review", { name: nameOf(status.by) }),
          tone: "pending",
        };
      case "doing":
        return { text: gt("In progress", { $context: "a task's state" }), tone: "active" };
      case "waiting-accept":
        if (status.by.type === "member") {
          return {
            text: isMember(status.by, me)
              ? gt("Ready for you")
              : gt("Ready to start", { $context: "a task's state" }),
            tone: "idle",
          };
        }
        return {
          text: gt("Waiting for {name} to accept it", { name: nameOf(status.by) }),
          tone: "idle",
        };
      case "blocked": {
        const first = status.reason.type === "waits" ? status.reason.on[0] : undefined;
        return { text: first === undefined ? "" : waitLabel(first), tone: "idle" };
      }
    }
  };
}

/**
 * Where a sub-requirement stands, as its row and its card in the flow say it: accepted, stuck,
 * sent back, waiting for the ones before it, in review, under way, or ready.
 */
export function useSubNote(
  members: ReadonlyArray<LanGroupMember>,
  me: LanGroupMemberId,
  byId: TaskById,
) {
  const gt = useGT();
  const nameOf = useAssigneeName(members);
  const stuckText = useStuckText(members, byId);
  return (sub: LanGroupRequirement, rollup: LanGroupRollup): NeedsNote => {
    if (rollup.total === 0) return { text: gt("No tasks yet."), tone: "idle" };
    if (rollup.done === rollup.total) {
      return { text: gt("Accepted", { $context: "a group task whose review passed" }), tone: "ok" };
    }
    const waiting = rollup.waitingOn;
    if (waiting?.type === "blocked") return { text: stuckText(waiting), tone: "risk" };
    const returned = requirementTasks(sub.id, byId).filter(reworking).length;
    if (returned > 0) {
      return { text: gt("{count} sent back", { count: returned }), tone: "risk" };
    }
    const before = pendingRequirements(sub, byId);
    if (before.length > 0) {
      return {
        text:
          before.length === 1
            ? gt("Waits for “{title}”", { title: before[0]!.title })
            : gt("Waits for {count} sub-requirements", { count: before.length }),
        tone: "idle",
      };
    }
    if (waiting?.type === "review") {
      return {
        text: isMember(waiting.by, me)
          ? gt("Waiting for your review")
          : gt("Waits for {name}'s review", { name: nameOf(waiting.by) }),
        tone: "pending",
      };
    }
    return rollup.doing + rollup.awaitingReview + rollup.done > 0
      ? { text: gt("In progress", { $context: "a task's state" }), tone: "active" }
      : { text: gt("Ready to start", { $context: "a task's state" }), tone: "active" };
  };
}
