import { type LanGroupRequirement, lanGroupRollup } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { BoardColumnHeader } from "../../components/board/boardMarks";
import { cn } from "../../lib/utils";
import { LanGroupBoardCard } from "../board/LanGroupBoardCard";
import { LanGroupDelivery } from "../board/LanGroupDelivery";
import {
  type BoardCard,
  indexTasks,
  myReviews,
  reviewSelection,
  reviewsByCard,
  type TaskById,
  wholeReview,
} from "../board/lanGroupBoard.logic";
import { planSections, subRollup } from "../board/lanGroupNeeds.logic";
import { NEEDS_TONE_CLASS, useSubNote } from "../board/LanGroupNeedsMarks";
import { LanGroupNeedsMap } from "../board/LanGroupNeedsMap";
import { RequirementProgress, useGroupColumnLabels } from "../board/LanGroupTaskMarks";
import {
  LanGroupDeliveryView,
  LanGroupReportView,
  LanGroupWorkloadView,
} from "./LanGroupLiveReport";
import {
  COMPACT_ROWS,
  GoneNotice,
  LiveNotice,
  LiveTaskRow,
  type LiveViewProps,
  MoreNotice,
  PeriodChip,
  shown,
  StatusSummary,
  useLiveWindow,
} from "./LanGroupLiveParts";
import {
  BOARD_COLUMN_ORDER,
  boardColumns,
  finishedIn,
  liveScope,
  type LiveViewRequest,
  shownOnBoard,
} from "./liveView.logic";

/**
 * A live view the group's assistant put in the discussion, drawn from the shared board as it is
 * now: the board, a requirement's flow, a progress report, who has how much, or what was delivered.
 * The other kinds are drawn elsewhere.
 */
export function LanGroupLiveView({
  view,
  ...props
}: LiveViewProps & { readonly view: LiveViewRequest }) {
  switch (view.kind) {
    case "board":
      return <LiveBoard view={view} {...props} />;
    case "flow":
      return <LiveFlow view={view} {...props} />;
    case "report":
      return <LanGroupReportView view={view} {...props} />;
    case "workload":
      return <LanGroupWorkloadView view={view} {...props} />;
    case "delivery":
      return <LanGroupDeliveryView view={view} {...props} />;
    default:
      return null;
  }
}

type ViewProps = LiveViewProps & { readonly view: LiveViewRequest };

function LiveBoard({ groupId, snapshot, view, onOpenBoard, expanded }: ViewProps) {
  const gt = useGT();
  const { window } = useLiveWindow(view.period);
  const byId = indexTasks(snapshot);
  const scope = liveScope(view, byId);
  if (scope.kind === "gone") return <GoneNotice />;
  const rollup = lanGroupRollup(scope.tasks, byId);
  const done = window === null ? rollup.done : finishedIn(scope.tasks, byId, window).length;
  const single = view.taskId === undefined ? undefined : scope.tasks[0];
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {window !== null ? (
        <div>
          <PeriodChip period={view.period} />
        </div>
      ) : null}
      {single === undefined ? <StatusSummary rollup={rollup} done={done} /> : null}
      {single !== undefined ? (
        <div className="flex min-w-0 flex-col">
          <LiveTaskRow task={single} byId={byId} snapshot={snapshot} onOpenBoard={onOpenBoard} />
          <LanGroupDelivery groupId={groupId} task={single} inReview />
        </div>
      ) : scope.requirement !== null ? (
        <RequirementRows
          requirement={scope.requirement}
          byId={byId}
          view={view}
          window={window}
          snapshot={snapshot}
          onOpenBoard={onOpenBoard}
          expanded={expanded}
        />
      ) : rollup.total === 0 ? (
        <LiveNotice>
          {view.memberId === undefined && view.taskId === undefined
            ? gt("Nothing on the board yet.")
            : gt("No tasks match.")}
        </LiveNotice>
      ) : (
        <BoardColumns
          byId={byId}
          view={view}
          window={window}
          snapshot={snapshot}
          onOpenBoard={onOpenBoard}
          expanded={expanded}
        />
      )}
    </div>
  );
}

interface ListProps extends Pick<ViewProps, "snapshot" | "onOpenBoard" | "expanded" | "view"> {
  readonly byId: TaskById;
  readonly window: ReturnType<typeof useLiveWindow>["window"];
}

/**
 * A requirement's tasks in plan order. Small, its sub-requirements as one line each and the open
 * tasks right under it; large, each sub-requirement with its tasks.
 */
function RequirementRows({
  requirement,
  byId,
  view,
  window,
  snapshot,
  onOpenBoard,
  expanded,
}: ListProps & { readonly requirement: LanGroupRequirement }) {
  const gt = useGT();
  const subNote = useSubNote(snapshot.members, snapshot.me, byId);
  const memberId = view.memberId;
  const keep = (rows: ReturnType<typeof planSections>["own"]) =>
    rows.filter(
      (row) =>
        shownOnBoard(row.task, byId, window) &&
        (memberId === undefined ||
          (row.task.assignee.type !== "group-ai" && row.task.assignee.memberId === memberId)),
    );
  const { subs, own } = planSections(requirement, byId);
  const ownRows = keep(own);
  const sections = subs
    .map((section) => ({ ...section, rows: keep(section.rows) }))
    .filter((section) => memberId === undefined || section.rows.length > 0);
  const visibleSections = shown(sections, expanded);
  const visibleOwn = shown(ownRows, expanded);
  if (sections.length === 0 && ownRows.length === 0) {
    return <LiveNotice>{gt("No tasks match.")}</LiveNotice>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {visibleSections.map(({ requirement: sub, rows }) => {
        const rollup = subRollup(sub, byId);
        const note = subNote(sub, rollup);
        const review = wholeReview(sub, byId).open;
        return (
          <div key={sub.id} className="flex min-w-0 flex-col">
            <button
              type="button"
              onClick={() =>
                onOpenBoard({ type: review ? "review" : "requirement", requirementId: sub.id })
              }
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-start text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{sub.title}</span>
              <span className={cn("max-w-[50%] truncate text-2xs", NEEDS_TONE_CLASS[note.tone])}>
                {note.text}
              </span>
              <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
            {expanded
              ? rows.map((row) => (
                  <LiveTaskRow
                    key={row.task.id}
                    task={row.task}
                    byId={byId}
                    snapshot={snapshot}
                    onOpenBoard={onOpenBoard}
                    indent
                  />
                ))
              : null}
          </div>
        );
      })}
      {visibleOwn.map((row) => (
        <LiveTaskRow
          key={row.task.id}
          task={row.task}
          byId={byId}
          snapshot={snapshot}
          onOpenBoard={onOpenBoard}
        />
      ))}
      <MoreNotice
        hidden={sections.length - visibleSections.length + ownRows.length - visibleOwn.length}
      />
    </div>
  );
}

/** Small, the cards that need someone most; large, every card in its column. */
function BoardColumns({ byId, view, window, snapshot, onOpenBoard, expanded }: ListProps) {
  const labels = useGroupColumnLabels();
  const columns = boardColumns(byId, window, view.memberId);
  const reviews = reviewsByCard(myReviews(byId, snapshot.me), byId);
  const card = (entry: BoardCard) => {
    const id = entry.type === "task" ? entry.task.id : entry.requirement.id;
    return (
      <LanGroupBoardCard
        key={id}
        card={entry}
        byId={byId}
        members={snapshot.members}
        me={snapshot.me}
        ownerId={snapshot.group.ownerMemberId}
        reviews={reviews.get(id) ?? []}
        showReviews={false}
        onReview={(unit) => onOpenBoard(reviewSelection(unit))}
        onOpen={() =>
          onOpenBoard(
            entry.type === "task"
              ? { type: "task", taskId: entry.task.id }
              : { type: "requirement", requirementId: entry.requirement.id },
          )
        }
        selected={false}
      />
    );
  };
  if (!expanded) {
    // What needs someone soonest first: reviews, work under way, then what has not started.
    const urgent = [...columns.review, ...columns.doing, ...columns.todo, ...columns.done];
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        {shown(urgent, false).map(card)}
        <MoreNotice hidden={urgent.length - COMPACT_ROWS} />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {BOARD_COLUMN_ORDER.map((column) => (
        <section key={column} className="flex min-w-0 flex-col gap-1.5">
          <BoardColumnHeader
            column={column}
            label={labels[column]}
            count={columns[column].length}
          />
          {columns[column].map(card)}
        </section>
      ))}
    </div>
  );
}

/**
 * The flow of what waits on what. Small, the requirement asked for or the first one still open;
 * large, every requirement on the board.
 */
function LiveFlow({ snapshot, view, onOpenBoard, expanded }: ViewProps) {
  const gt = useGT();
  const byId = indexTasks(snapshot);
  const scope = liveScope(view, byId);
  if (scope.kind === "gone") return <GoneNotice />;
  const task = view.taskId === undefined ? undefined : byId.tasks.get(view.taskId);
  const named =
    scope.requirement ??
    (task?.requirementId == null ? null : (byId.requirements.get(task.requirementId) ?? null));
  if (task !== undefined && named === null) {
    return <LiveNotice>{gt("This task is not part of a requirement.")}</LiveNotice>;
  }
  // A sub-requirement's flow sits in its requirement's, with the sub-requirement picked.
  const top =
    named?.parentId != null ? (byId.requirements.get(named.parentId) ?? named) : (named ?? null);
  const all = byId.children.get(null) ?? [];
  const firstOpen = all.find((entry) => subRollup(entry, byId).column !== "done") ?? all[0];
  const requirements =
    top !== null ? [top] : expanded ? all : firstOpen === undefined ? [] : [firstOpen];
  if (requirements.length === 0) {
    return <LiveNotice>{gt("No requirements on the board yet.")}</LiveNotice>;
  }
  // The flow draws sub-requirements and the tasks right under the requirement.
  const pickedId =
    task !== undefined
      ? task.requirementId === top?.id
        ? task.id
        : task.requirementId
      : named?.parentId != null
        ? named.id
        : null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {requirements.map((requirement) => (
        <section key={requirement.id} className="flex min-w-0 flex-col gap-1.5">
          <button
            type="button"
            onClick={() => onOpenBoard({ type: "requirement", requirementId: requirement.id })}
            className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-start text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <span className="min-w-0 flex-1 truncate">{requirement.title}</span>
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
          <RequirementProgress rollup={subRollup(requirement, byId)} />
          {(byId.children.get(requirement.id)?.length ?? 0) +
            (byId.directTasks.get(requirement.id)?.length ?? 0) ===
          0 ? (
            <LiveNotice>{gt("No tasks yet.")}</LiveNotice>
          ) : (
            <LanGroupNeedsMap
              requirement={requirement}
              byId={byId}
              members={snapshot.members}
              me={snapshot.me}
              pickedId={pickedId}
              onSelect={onOpenBoard}
            />
          )}
        </section>
      ))}
      {!expanded && top === null && all.length > 1 ? (
        <LiveNotice>
          {gt("{count, plural, one {{count} more requirement} other {{count} more requirements}}", {
            count: all.length - requirements.length,
          })}
        </LiveNotice>
      ) : null}
    </div>
  );
}
