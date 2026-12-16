import {
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupRequirement,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupRollup,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  CornerDownRightIcon,
  ListIcon,
  PanelRightIcon,
  WorkflowIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { TaskStateMark } from "../../components/board/BoardCardItem";
import { ProgressBar } from "../../components/board/boardMarks";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { LanGroupBoardSelection } from "../slots";
import { LanGroupCardNext } from "./LanGroupBoardCard";
import {
  type BoardCard,
  canSettleWholeReview,
  type OpenReview,
  pendingRequirements,
  rollupMark,
  rollupProgress,
  statusMark,
  type TaskById,
  waitedOnBy,
  wholeReview,
} from "./lanGroupBoard.logic";
import { planSections, selectionSubId, subRollup, type TaskPlanRow } from "./lanGroupNeeds.logic";
import { LanGroupNeedsMap } from "./LanGroupNeedsMap";
import { NEEDS_TONE_CLASS, useSubNote, useTaskNote } from "./LanGroupNeedsMarks";
import { AssigneeTag, RequirementProgress, useAssigneeName } from "./LanGroupTaskMarks";

/**
 * The open requirement on the needs page: its progress and what it waits on, then its work. A
 * requirement without sub-requirements is a task list; one with them is a tree of sub-requirements
 * to fold open, or a flow of what waits on what. Standalone tasks get a list of their own.
 */
export function LanGroupNeedsView({
  card,
  standalone,
  picker,
  snapshot,
  byId,
  reviews,
  showReviews,
  selected,
  onSelect,
}: {
  /** The open requirement, or a standalone task when the standalone list is open. */
  readonly card: BoardCard;
  /** The standalone tasks the filter lets through. */
  readonly standalone: ReadonlyArray<LanGroupTask>;
  /** The title, which opens the list of requirements to switch to. */
  readonly picker: ReactNode;
  readonly snapshot: LanGroupSnapshot;
  readonly byId: TaskById;
  readonly reviews: ReadonlyArray<OpenReview>;
  readonly showReviews: boolean;
  readonly selected: LanGroupBoardSelection | null;
  readonly onSelect: (selection: LanGroupBoardSelection | null) => void;
}) {
  const gt = useGT();
  const { members, me } = snapshot;
  const ownerId = snapshot.group.ownerMemberId;
  const [view, setView] = useState<"list" | "map">("map");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [shownSub, setShownSub] = useState<string | null>(null);
  // Opening a task or sub-requirement from elsewhere folds its sub-requirement open.
  const selectedSub = selectionSubId(selected, byId);
  if (selectedSub !== shownSub) {
    setShownSub(selectedSub);
    if (selectedSub !== null && !expanded.has(selectedSub)) {
      setExpanded(new Set([...expanded, selectedSub]));
    }
  }
  const selectedId =
    selected === null ? null : selected.type === "task" ? selected.taskId : selected.requirementId;
  const openReview = (unit: OpenReview) =>
    onSelect(
      unit.type === "task"
        ? { type: "task", taskId: unit.taskId }
        : { type: "review", requirementId: unit.requirementId },
    );
  const rowProps = { byId, members, me, selectedId, onSelect };

  if (card.type === "task") {
    const ordered = [
      ...standalone.filter((task) => task.column !== "done"),
      ...standalone.filter((task) => task.column === "done"),
    ];
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <header className="flex flex-col gap-1">
          <h2 className="min-w-0 text-base leading-6 font-semibold">{picker}</h2>
          <p className="text-xs text-muted-foreground">{gt("Tasks outside any requirement.")}</p>
          <RequirementProgress rollup={lanGroupRollup(standalone, byId)} />
        </header>
        <TaskRows
          rows={ordered.map((task) => ({ task, depth: 0, delegated: false }))}
          {...rowProps}
        />
      </div>
    );
  }

  const { requirement } = card;
  const { subs, own } = planSections(requirement, byId);
  const complex = subs.length > 0;
  const showMap = complex && view === "map";
  const allOpen = subs.every((section) => expanded.has(section.requirement.id));
  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="min-w-0 text-base leading-6 font-semibold">{picker}</h2>
          <span className="flex-1" />
          {complex ? (
            <div
              role="group"
              aria-label={gt("Show the requirement as")}
              className="flex shrink-0 rounded-md border border-border p-px"
            >
              {[
                {
                  value: "list" as const,
                  icon: ListIcon,
                  label: gt("List", { $context: "show a requirement's work as a list" }),
                },
                {
                  value: "map" as const,
                  icon: WorkflowIcon,
                  label: gt("Flow", {
                    $context: "show a requirement's sub-requirements as a flow",
                  }),
                },
              ].map((option) => {
                const on = option.value === view;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setView(option.value)}
                    className={cn(
                      "flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      on
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <option.icon aria-hidden className="size-3" />
                    {option.label}
                  </button>
                );
              })}
            </div>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={selectedId === requirement.id}
            onClick={() => onSelect({ type: "requirement", requirementId: requirement.id })}
          >
            <PanelRightIcon />
            {gt("Details", { $context: "opens a group requirement's details on the right" })}
          </Button>
        </div>
        <RequirementProgress rollup={card.rollup} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <LanGroupCardNext
            card={card}
            byId={byId}
            members={members}
            me={me}
            ownerId={ownerId}
            reviews={reviews}
            showReviews={showReviews}
            onReview={openReview}
            onOpen={() => onSelect({ type: "requirement", requirementId: requirement.id })}
          />
        </div>
      </header>

      {card.rollup.total === 0 && subs.length === 0 ? (
        <p className="text-xs text-muted-foreground">{gt("No tasks yet.")}</p>
      ) : null}

      {showMap ? (
        <LanGroupNeedsMap
          requirement={requirement}
          byId={byId}
          members={members}
          me={me}
          pickedId={selectedSub ?? selectedId}
          onSelect={onSelect}
        />
      ) : complex ? (
        <section className="flex flex-col gap-1">
          <div className="flex justify-end">
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                setExpanded(
                  allOpen ? new Set() : new Set(subs.map((section) => section.requirement.id)),
                )
              }
            >
              {allOpen ? gt("Collapse all") : gt("Expand all")}
            </Button>
          </div>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {subs.map((section) => (
              <SubSection
                key={section.requirement.id}
                sub={section.requirement}
                rows={section.rows}
                open={expanded.has(section.requirement.id)}
                onToggle={() => toggle(section.requirement.id)}
                ownerId={ownerId}
                {...rowProps}
              />
            ))}
          </div>
        </section>
      ) : null}

      {own.length > 0 && !showMap ? (
        <section className="flex flex-col gap-1">
          {complex ? (
            <h3 className="text-xs font-medium text-muted-foreground">
              {gt("Tasks right under the requirement")}
            </h3>
          ) : null}
          <TaskRows rows={own} {...rowProps} />
        </section>
      ) : null}
    </div>
  );
}

interface RowProps {
  readonly byId: TaskById;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
  readonly selectedId: string | null;
  readonly onSelect: (selection: LanGroupBoardSelection | null) => void;
}

type RowEntry = Pick<TaskPlanRow, "task" | "depth" | "delegated">;

function TaskRows({
  rows,
  base = 0,
  ...props
}: RowProps & {
  readonly rows: ReadonlyArray<RowEntry>;
  readonly base?: number;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      {rows.map((row) => (
        <TaskRow key={row.task.id} row={row} indent={row.depth - base} {...props} />
      ))}
    </div>
  );
}

/** One task: its mark and title, who does it, and where it stands. Opens its detail. */
function TaskRow({
  row,
  indent,
  byId,
  members,
  me,
  selectedId,
  onSelect,
}: RowProps & { readonly row: RowEntry; readonly indent: number }) {
  const gt = useGT();
  const taskNote = useTaskNote(members, me, byId);
  const { task } = row;
  const state = statusMark(lanGroupTaskStatus(task, byId));
  const note = taskNote(task);
  const picked = selectedId === task.id;
  return (
    <button
      type="button"
      aria-current={picked ? "true" : undefined}
      onClick={() => onSelect({ type: "task", taskId: task.id })}
      style={{ paddingInlineStart: `${0.625 + indent * 1.25}rem` }}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-start gap-2 border-t border-border py-1.5 pe-2.5 text-left outline-none first:border-t-0 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        picked && "bg-accent",
      )}
    >
      <span className="flex h-5 shrink-0 items-center">
        <TaskStateMark state={state} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1 text-sm">
          {row.delegated ? (
            <CornerDownRightIcon
              role="img"
              aria-label={gt("Handed out by an AI")}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          ) : null}
          <span
            className={cn(
              "min-w-0 wrap-anywhere",
              state === "done" && "text-muted-foreground line-through",
            )}
          >
            {task.title}
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
          <AssigneeTag assignee={task.assignee} members={members} me={me} />
          <span className={NEEDS_TONE_CLASS[note.tone]}>{note.text}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * A sub-requirement in the requirement's tree: one summary line that folds its tasks open, with
 * who reviews it, what it waits for and what waits for it.
 */
function SubSection({
  sub,
  rows,
  open,
  onToggle,
  ownerId,
  ...props
}: RowProps & {
  readonly sub: LanGroupRequirement;
  readonly rows: ReadonlyArray<TaskPlanRow>;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly ownerId: LanGroupMemberId;
}) {
  const gt = useGT();
  const { byId, members, me, onSelect } = props;
  const nameOf = useAssigneeName(members);
  const subNote = useSubNote(members, me, byId);
  const rollup = subRollup(sub, byId);
  const note = subNote(sub, rollup);
  const done = rollup.total > 0 && rollup.done === rollup.total;
  const review = wholeReview(sub, byId);
  const before = pendingRequirements(sub, byId);
  const after = waitedOnBy(sub, byId);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  const link = (entry: LanGroupRequirement) => (
    <button
      key={entry.id}
      type="button"
      onClick={() => onSelect({ type: "requirement", requirementId: entry.id })}
      className="cursor-pointer font-medium text-primary outline-none hover:underline focus-visible:underline"
    >
      {entry.title}
    </button>
  );
  return (
    <div className="border-t border-border first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-2 px-2.5 py-2 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          open && "bg-secondary",
        )}
      >
        <Chevron aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <TaskStateMark state={rollupMark(rollup)} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-medium",
            done && "font-normal text-muted-foreground line-through",
          )}
        >
          {sub.title}
        </span>
        <span className={cn("shrink-0 text-2xs", NEEDS_TONE_CLASS[note.tone])}>{note.text}</span>
        {rollup.total > 0 ? (
          <>
            <ProgressBar progress={rollupProgress(rollup)} className="hidden max-w-20 @md:flex" />
            <span className="w-8 shrink-0 text-end text-2xs text-muted-foreground tabular-nums">
              {rollup.done + rollup.awaitingReview}/{rollup.total}
            </span>
          </>
        ) : null}
      </button>
      {open ? (
        <div className="flex flex-col gap-2 border-t border-border bg-muted/40 px-2.5 py-2">
          {rows.length > 0 ? (
            <TaskRows rows={rows} base={1} {...props} />
          ) : (
            <p className="text-xs text-muted-foreground">{gt("No tasks yet.")}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
            <span>
              {gt("Reviewed by {name}", {
                name: nameOf(sub.reviewer),
                $context: "who gives a sub-requirement's whole review",
              })}
            </span>
            {before.length > 0 ? (
              <span className="flex flex-wrap items-center gap-x-1.5">
                {gt("Waits for")}
                {before.map(link)}
              </span>
            ) : null}
            {after.length > 0 ? (
              <span className="flex flex-wrap items-center gap-x-1.5">
                {gt("Waited for by")}
                {after.map(link)}
              </span>
            ) : null}
            <span className="flex-1" />
            {review.open ? (
              <Button
                size="xs"
                variant={
                  canSettleWholeReview(sub, me, ownerId, members, review.items)
                    ? "default"
                    : "outline"
                }
                onClick={() => onSelect({ type: "review", requirementId: sub.id })}
              >
                <ClipboardCheckIcon />
                {gt("Open the whole review ({count})", { count: review.items.length })}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => onSelect({ type: "requirement", requirementId: sub.id })}
            >
              <PanelRightIcon />
              {gt("Details", { $context: "opens a group requirement's details on the right" })}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
