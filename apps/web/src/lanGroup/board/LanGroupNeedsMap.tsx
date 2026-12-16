import {
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupRequirement,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import { useGT } from "gt-react";

import { TaskStateMark } from "../../components/board/BoardCardItem";
import { SubRequirementTag } from "../../components/board/BoardCardTasks";
import { ProgressBar } from "../../components/board/boardMarks";
import type { GraphEdge } from "../../components/board/boardTaskGraph.logic";
import { cn } from "../../lib/utils";
import type { LanGroupBoardSelection } from "../slots";
import { rollupProgress, statusMark, type TaskById } from "./lanGroupBoard.logic";
import { needsGraph, subRollup } from "./lanGroupNeeds.logic";
import { NEEDS_TONE_CLASS, useSubNote, useTaskNote } from "./LanGroupNeedsMarks";
import { AssigneeTag } from "./LanGroupTaskMarks";

/**
 * A requirement's sub-requirements (and the tasks right under it) as a flow, top to bottom, laid
 * out like the personal board's task graph. Picking one opens it beside the flow.
 */
export function LanGroupNeedsMap({
  requirement,
  byId,
  members,
  me,
  pickedId,
  onSelect,
}: {
  readonly requirement: LanGroupRequirement;
  readonly byId: TaskById;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
  /** The sub-requirement or task open beside the flow, or the one the open task sits in. */
  readonly pickedId: string | null;
  readonly onSelect: (selection: LanGroupBoardSelection) => void;
}) {
  const gt = useGT();
  const subNote = useSubNote(members, me, byId);
  const taskNote = useTaskNote(members, me, byId);
  const graph = needsGraph(requirement, byId);
  const touches = (edge: GraphEdge) => edge.from === pickedId || edge.to === pickedId;
  // The picked one's arrows are drawn last, so the others never cross over them.
  const edges = graph.edges.toSorted((a, b) => Number(touches(a)) - Number(touches(b)));

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-2xs text-muted-foreground">
        {gt(
          "Each one waits for those above it that point to it. Side by side ones can run at the same time.",
        )}
      </p>
      {/* The dots scroll with the cards, so a wide flow still reads as one sheet. */}
      <div
        role="group"
        aria-label={gt("Flow", { $context: "show a requirement's sub-requirements as a flow" })}
        className="min-w-0 overflow-x-auto rounded-lg border border-border bg-local"
        style={{
          backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1.5px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div className="relative mx-auto" style={{ width: graph.width, height: graph.height }}>
          <svg
            aria-hidden
            width={graph.width}
            height={graph.height}
            className="pointer-events-none absolute inset-0"
          >
            {edges.map((edge) => {
              const strong = pickedId !== null && touches(edge);
              const tone =
                pickedId === null
                  ? "stroke-muted-foreground/50 fill-muted-foreground/50"
                  : strong
                    ? "stroke-foreground fill-foreground"
                    : "stroke-muted-foreground/25 fill-muted-foreground/25";
              const { x, y } = edge.tip;
              return (
                <g key={`${edge.from}>${edge.to}`} className={tone}>
                  <path d={edge.path} fill="none" strokeWidth={strong ? 2 : 1.5} />
                  <path d={`M ${x - 4} ${y - 6} L ${x + 4} ${y - 6} L ${x} ${y} Z`} stroke="none" />
                </g>
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            if (node.kind !== "task") return null;
            const place = { left: node.x, top: node.y, width: node.width, height: node.height };
            const { entry } = node.task;
            const picked = node.task.id === pickedId;
            const frame = cn(
              "absolute flex cursor-pointer flex-col justify-center gap-0.5 rounded-lg bg-card px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              picked && "ring-1 ring-primary ring-offset-1 ring-offset-background",
            );
            if (entry.kind === "sub") {
              const sub = entry.requirement;
              const rollup = subRollup(sub, byId);
              const note = subNote(sub, rollup);
              const done = rollup.total > 0 && rollup.done === rollup.total;
              return (
                <button
                  key={sub.id}
                  type="button"
                  aria-pressed={picked}
                  aria-label={`${sub.title} · ${note.text}`}
                  onClick={() => onSelect({ type: "requirement", requirementId: sub.id })}
                  style={place}
                  className={cn(
                    frame,
                    "border-2",
                    picked ? "border-primary" : "border-primary/50 hover:border-primary",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-2xs">
                    <SubRequirementTag />
                    <span className={cn("ml-auto truncate", NEEDS_TONE_CLASS[note.tone])}>
                      {note.text}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "truncate text-sm font-medium",
                      done && "font-normal text-muted-foreground line-through",
                    )}
                  >
                    {sub.title}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                    {rollup.total > 0 ? (
                      <>
                        <ProgressBar progress={rollupProgress(rollup)} />
                        <span className="shrink-0 tabular-nums">
                          {gt("{delivered}/{total} delivered", {
                            delivered: rollup.done + rollup.awaitingReview,
                            total: rollup.total,
                          })}
                        </span>
                      </>
                    ) : null}
                  </span>
                </button>
              );
            }
            const { task } = entry;
            const state = statusMark(lanGroupTaskStatus(task, byId));
            const note = taskNote(task);
            return (
              <button
                key={task.id}
                type="button"
                aria-pressed={picked}
                aria-label={`${task.title} · ${note.text}`}
                onClick={() => onSelect({ type: "task", taskId: task.id })}
                style={place}
                className={cn(
                  frame,
                  "border",
                  picked ? "border-primary" : "border-border hover:border-muted-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                  <AssigneeTag assignee={task.assignee} members={members} me={me} />
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-sm">
                  <TaskStateMark state={state} />
                  <span
                    className={cn(
                      "truncate",
                      state === "done" && "text-muted-foreground line-through",
                    )}
                  >
                    {task.title}
                  </span>
                </span>
                <span className={cn("truncate text-2xs", NEEDS_TONE_CLASS[note.tone])}>
                  {note.text}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
