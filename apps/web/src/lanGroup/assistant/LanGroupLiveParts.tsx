import {
  type LanGroupId,
  lanGroupReviewOpen,
  lanGroupReviewUnit,
  type LanGroupRollup,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { TaskStateMark } from "../../components/board/BoardCardItem";
import { ProgressBar } from "../../components/board/boardMarks";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatDayAwareTimestamp, weekStartsOn } from "../../timestampFormat";
import { rollupProgress, statusMark, type TaskById } from "../board/lanGroupBoard.logic";
import { NEEDS_TONE_CLASS, useTaskNote } from "../board/LanGroupNeedsMarks";
import { AssigneeTag } from "../board/LanGroupTaskMarks";
import type { LanGroupBoardSelection } from "../slots";
import { periodWindow } from "./liveView.logic";

export interface LiveViewProps {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly onOpenBoard: (selection: LanGroupBoardSelection) => void;
  readonly expanded: boolean;
}

/** How many rows a list shows until the view is opened large. */
export const COMPACT_ROWS = 4;

export const shown = <T,>(items: ReadonlyArray<T>, expanded: boolean, limit = COMPACT_ROWS) =>
  expanded ? items : items.slice(0, limit);

/** The view's period as a window in local time, on a clock that moves each minute. */
export function useLiveWindow(period: string | undefined) {
  const minute = useNowMinute();
  const now = Date.parse(`${minute}:00Z`);
  return { now, window: periodWindow(period, now, weekStartsOn ?? 1) };
}

/** A finish time as the chat shows times: "14:05", "yesterday at 14:05", "12/9 14:05". */
export function useFinishTime(now: number) {
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (iso: string) => formatDayAwareTimestamp(iso, timestampFormat, now, undefined, resolve);
}

export function PeriodChip({ period }: { readonly period: string | undefined }) {
  const gt = useGT();
  const label =
    period === "today"
      ? gt("Today", { $context: "report period" })
      : period === "yesterday"
        ? gt("Yesterday", { $context: "report period" })
        : period === "week"
          ? gt("This week", { $context: "report period" })
          : gt("All time", { $context: "report period" });
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-secondary px-1.5 text-2xs leading-4.5 whitespace-nowrap text-muted-foreground">
      {label}
    </span>
  );
}

export function LiveNotice({ children }: { readonly children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

export function GoneNotice() {
  const gt = useGT();
  return <LiveNotice>{gt("This is no longer on the board.")}</LiveNotice>;
}

/** "3 more" under a list cut short; the view opened large shows them. */
export function MoreNotice({ hidden }: { readonly hidden: number }) {
  const gt = useGT();
  if (hidden <= 0) return null;
  return <LiveNotice>{gt("{count} more", { count: hidden })}</LiveNotice>;
}

export function SectionTitle({
  children,
  count,
}: {
  readonly children: ReactNode;
  readonly count?: number;
}) {
  return (
    <h4 className="flex items-center gap-1.5 text-xs font-medium">
      {children}
      {count === undefined ? null : (
        <span className="rounded-full bg-secondary px-1.5 text-2xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
    </h4>
  );
}

export interface Stat {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly tone?: "risk" | "pending" | "ok";
}

const STAT_TONE = {
  risk: "text-destructive-foreground",
  pending: "text-warning-foreground",
  ok: "text-success-foreground",
} as const;

/** A row of counts, wrapping on narrow screens. */
export function StatTiles({ stats }: { readonly stats: ReadonlyArray<Stat> }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-1.5">
      {stats.map((stat) => (
        <div key={stat.key} className="flex min-w-0 flex-col rounded-lg bg-muted/50 px-2 py-1.5">
          <dt className="truncate text-2xs text-muted-foreground">{stat.label}</dt>
          <dd
            className={cn(
              "text-base font-medium tabular-nums",
              stat.value > 0 && stat.tone !== undefined && STAT_TONE[stat.tone],
            )}
          >
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Where the tasks stand now: one count per state, and the bar the board draws. */
export function StatusSummary({
  rollup,
  done,
}: {
  readonly rollup: LanGroupRollup;
  /** Done in the view's period, when it has one. */
  readonly done: number;
}) {
  const gt = useGT();
  if (rollup.total === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <StatTiles
        stats={[
          {
            key: "accept",
            label: gt("To start", { $context: "group tasks no one has started" }),
            value: rollup.waitingAccept,
          },
          {
            key: "doing",
            label: gt("In progress", { $context: "a task's state" }),
            value: rollup.doing,
          },
          {
            key: "blocked",
            label: gt("Blocked", { $context: "group tasks that cannot go ahead now" }),
            value: rollup.blocked,
            tone: "risk",
          },
          {
            key: "review",
            label: gt("To review", { $context: "group board column awaiting acceptance" }),
            value: rollup.awaitingReview,
            tone: "pending",
          },
          {
            key: "done",
            label: gt("Done", { $context: "a task's state" }),
            value: done,
            tone: "ok",
          },
        ]}
      />
      <div className="flex min-w-0">
        <ProgressBar progress={rollupProgress(rollup)} />
      </div>
    </div>
  );
}

/** Where clicking delivered work goes: its review when it is ready for one, else the task. */
function taskSelection(task: LanGroupTask, byId: TaskById): LanGroupBoardSelection {
  const unit = lanGroupReviewUnit(task, byId);
  if (task.column === "review" && unit.type === "requirement" && lanGroupReviewOpen(unit, byId)) {
    return { type: "review", requirementId: unit.requirementId };
  }
  return { type: "task", taskId: task.id };
}

/** One task: its mark, title and where it stands; opens it on the board. */
export function LiveTaskRow({
  task,
  byId,
  snapshot,
  onOpenBoard,
  aside,
  indent = false,
}: {
  readonly task: LanGroupTask;
  readonly byId: TaskById;
  readonly snapshot: LanGroupSnapshot;
  readonly onOpenBoard: (selection: LanGroupBoardSelection) => void;
  readonly aside?: ReactNode;
  readonly indent?: boolean;
}) {
  const note = useTaskNote(snapshot.members, snapshot.me, byId)(task);
  const state = statusMark(lanGroupTaskStatus(task, byId));
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs",
        indent && "ps-3",
      )}
    >
      <button
        type="button"
        onClick={() => onOpenBoard(taskSelection(task, byId))}
        className="flex min-w-0 flex-1 basis-56 cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 py-1 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-1 basis-32 items-center gap-1.5">
          <TaskStateMark state={state} />
          <span
            className={cn(
              "min-w-0 truncate text-sm",
              state === "done" && "text-muted-foreground line-through",
            )}
          >
            {task.title}
          </span>
        </span>
        <span className="flex max-w-full min-w-0 items-center gap-2">
          {note.text ? (
            <span className={cn("truncate", NEEDS_TONE_CLASS[note.tone])}>{note.text}</span>
          ) : null}
          <AssigneeTag
            assignee={task.assignee}
            members={snapshot.members}
            me={snapshot.me}
            className="max-w-32 text-muted-foreground"
          />
        </span>
      </button>
      {aside ? <span className="flex min-w-0 items-center gap-2 px-1">{aside}</span> : null}
    </div>
  );
}
