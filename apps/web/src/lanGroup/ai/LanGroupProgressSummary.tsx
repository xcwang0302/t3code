import {
  lanGroupRollup,
  type LanGroupRequirement,
  type LanGroupSnapshot,
  type LanGroupTaskId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, LayersIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import {
  canSettleWholeReview,
  nextStep,
  requirementTasks,
  type TaskById,
  wholeReview,
} from "../board/lanGroupBoard.logic";
import { NextStepNote, useAssigneeName, useStuckText } from "../board/LanGroupTaskMarks";
import type { LanGroupBoardSelection } from "../slots";

export function LanGroupProgressSummary({
  requirement,
  byId,
  snapshot,
  onOpenBoard,
  onOpenTask,
  children,
}: {
  readonly requirement: LanGroupRequirement;
  readonly byId: TaskById;
  readonly snapshot: LanGroupSnapshot;
  readonly onOpenBoard: ((selection: LanGroupBoardSelection) => void) | undefined;
  readonly onOpenTask: (id: LanGroupTaskId) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const stuckText = useStuckText(snapshot.members, byId);
  const nameOf = useAssigneeName(snapshot.members);
  const tasks = requirementTasks(requirement.id, byId);
  const rollup = lanGroupRollup(tasks, byId);
  const waiting = rollup.waitingOn;
  const next = waiting
    ? byId.tasks.get(waiting.taskId)
    : tasks.find((task) => task.column === "review");
  const groups = byId.children.get(requirement.id) ?? [];
  const direct = byId.directTasks.get(requirement.id) ?? [];
  const reviewFor = (entry: LanGroupRequirement) => {
    const { open, items } = wholeReview(entry, byId);
    if (!open) return null;
    return canSettleWholeReview(
      entry,
      snapshot.me,
      snapshot.group.ownerMemberId,
      snapshot.members,
      items,
    )
      ? "mine"
      : "other";
  };
  const review = reviewFor(requirement) === "mine";
  const reviewInList =
    waiting?.type === "review" &&
    groups.some((group) => group.id === next?.requirementId && wholeReview(group, byId).open);
  const Toggle = expanded ? ChevronUpIcon : ChevronDownIcon;
  return (
    <section
      aria-label={requirement.title}
      className="flex w-full max-w-xl min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">{requirement.title}</h3>
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {gt("{delivered}/{total} delivered", {
            delivered: rollup.done + rollup.awaitingReview,
            total: rollup.total,
          })}
        </span>
        {onOpenBoard && (
          <Button
            size="xs"
            variant={review ? "default" : "outline"}
            onClick={() =>
              onOpenBoard({
                type: review ? "review" : "requirement",
                requirementId: requirement.id,
              })
            }
          >
            {review
              ? gt("Review", { $context: "open a whole requirement review" })
              : gt("View requirement")}
          </Button>
        )}
      </div>
      {waiting?.type === "blocked" ? (
        <p className="text-xs text-destructive-foreground">{stuckText(waiting)}</p>
      ) : reviewInList ? null : next ? (
        <NextStepNote
          step={nextStep(next, byId, snapshot.group.ownerMemberId)}
          members={snapshot.members}
          me={snapshot.me}
        />
      ) : rollup.column === "done" ? (
        <p className="text-xs text-success-foreground">
          {gt("Done", { $context: "AI task progress" })}
        </p>
      ) : null}
      {onOpenBoard && groups.length > 0 && (
        <div className="flex min-w-0 flex-col border-y border-border/50 py-1">
          {groups.map((group) => {
            const state = reviewFor(group);
            const count = byId.directTasks.get(group.id)?.length ?? 0;
            return (
              <button
                type="button"
                key={group.id}
                className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-start text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() =>
                  onOpenBoard({ type: state ? "review" : "requirement", requirementId: group.id })
                }
              >
                <span className="min-w-0 flex-1 truncate">{group.title}</span>
                <span
                  className={cn(
                    "max-w-[50%] truncate",
                    state === "mine" ? "font-medium text-primary" : "text-muted-foreground",
                  )}
                >
                  {state === "mine"
                    ? gt("Waits for your review")
                    : state === "other"
                      ? gt("Waits for {name}'s review", { name: nameOf(group.reviewer) })
                      : gt("{count, plural, one {{count} task} other {{count} tasks}}", { count })}
                </span>
                <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {(expanded || direct.length <= 2) &&
          direct.map((task) => (
            <Button key={task.id} size="xs" variant="outline" onClick={() => onOpenTask(task.id)}>
              <span className="max-w-48 truncate">{task.title}</span>
            </Button>
          ))}
        <Button
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt("Hide task updates") : gt("Show task updates")}
          <Toggle />
        </Button>
      </div>
      {expanded && (
        <div className="flex flex-col gap-2 border-t border-border/60 pt-2">{children}</div>
      )}
    </section>
  );
}
