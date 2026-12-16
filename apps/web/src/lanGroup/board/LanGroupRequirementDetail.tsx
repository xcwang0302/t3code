import {
  type LanGroupCommand,
  type LanGroupId,
  type LanGroupRequirement,
  lanGroupRequirementArchived,
  lanGroupRollup,
  type LanGroupSnapshot,
  type LanGroupTaskId,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  CornerDownRightIcon,
  LayersIcon,
  ListChecksIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { TaskStateMark } from "../../components/board/BoardCardItem";
import type { TaskState } from "../../components/board/boardTasks.logic";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { cn } from "../../lib/utils";
import { sendLanGroupCommand } from "../client/hooks";
import type { LanGroupBoardSelection } from "../slots";
import {
  assigneeChoices,
  assigneeKey,
  canEditRequirement,
  canEditTask,
  requirementTasks,
  pendingRequirements,
  canSettleWholeReview,
  type PlanRow,
  planRows,
  statusMark,
  type TaskById,
  waitedOnBy,
  wholeReview,
} from "./lanGroupBoard.logic";
import { LanGroupDocLinks } from "./LanGroupDocLinks";
import { LanGroupNewTaskDialog } from "./LanGroupNewTaskDialog";
import { LanGroupRequirementDialog } from "./LanGroupRequirementDialog";
import {
  AssigneeTag,
  RequirementProgress,
  useAssigneeName,
  useReviewLabel,
} from "./LanGroupTaskMarks";

/**
 * A requirement or sub-requirement beside the board: who asked for it, its task plan in plan
 * order (who does each task and how it is reviewed), and its documents. A sub-requirement also
 * shows its default assignee, its reviewer, and what it waits on and what waits on it.
 */
export function LanGroupRequirementDetail({
  groupId,
  requirement,
  snapshot,
  byId,
  onSelect,
}: {
  readonly groupId: LanGroupId;
  readonly requirement: LanGroupRequirement;
  readonly snapshot: LanGroupSnapshot;
  readonly byId: TaskById;
  readonly onSelect: (selection: LanGroupBoardSelection | null) => void;
}) {
  const gt = useGT();
  const { members, me } = snapshot;
  const ownerId = snapshot.group.ownerMemberId;
  const nameOf = useAssigneeName(members);
  const reviewLabel = useReviewLabel(members, byId);
  const [dialog, setDialog] = useState<"task" | "sub" | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const isSub = requirement.parentId !== null;
  const parent = isSub ? byId.requirements.get(requirement.parentId) : undefined;
  const archived = lanGroupRequirementArchived(requirement.id, byId);
  const editable = !archived && canEditRequirement(requirement, me, ownerId, byId);
  const tasks = requirementTasks(requirement.id, byId);
  const rollup = lanGroupRollup(tasks, byId);
  const review = wholeReview(requirement, byId);
  const rows = planRows(requirement, byId);
  const requester = members.find((member) => member.id === requirement.requestedBy)?.name;
  const someone = gt("someone who left", { $context: "a group member no longer in the group" });
  const waitsOn = pendingRequirements(requirement, byId);
  const waitedBy = waitedOnBy(requirement, byId);
  const choices = assigneeChoices(members);

  const send = async (command: LanGroupCommand) => {
    setSaving(true);
    setFailure(null);
    const error = await sendLanGroupCommand(groupId, command).then(
      () => null,
      (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
    );
    setSaving(false);
    setFailure(error);
  };

  const subTitle = (sub: LanGroupRequirement) => {
    const first = pendingRequirements(sub, byId)[0]?.title;
    return first === undefined
      ? gt("Sub-requirement")
      : gt("Sub-requirement · waits for “{title}”", { title: first });
  };

  const requirementLink = (entry: LanGroupRequirement) => (
    <button
      key={entry.id}
      type="button"
      onClick={() => onSelect({ type: "requirement", requirementId: entry.id })}
      className="cursor-pointer text-left outline-none hover:underline focus-visible:underline"
    >
      {entry.title}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        {isSub ? (
          <LayersIcon aria-hidden className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ListChecksIcon aria-hidden className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">
          {isSub ? gt("Sub-requirement") : gt("Requirement", { $context: "a group requirement" })}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Close")}
          onClick={() => onSelect(null)}
        >
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {parent !== undefined ? (
          <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
            {requirementLink(parent)}
            <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
            <span>{gt("Sub-requirement")}</span>
          </p>
        ) : null}
        <h2 className="mt-1 text-base leading-6 font-semibold break-words text-foreground">
          {requirement.title}
        </h2>
        {!isSub ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {requirement.sourceMessageId !== null
              ? gt("Asked by {name} in the chat", { name: requester ?? someone })
              : gt("Asked by {name}", { name: requester ?? someone })}
          </p>
        ) : null}
        <RequirementProgress rollup={rollup} />
        {archived ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {gt("Archived. Restore it from the board's archive.")}
          </p>
        ) : null}
        {requirement.details.trim().length > 0 ? (
          <p className="mt-2 text-sm leading-6 whitespace-pre-wrap">{requirement.details}</p>
        ) : null}

        {isSub ? (
          <dl className="mt-3 grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 text-xs">
            {requirement.defaultAssignee !== null ? (
              <>
                <dt className="text-muted-foreground">{gt("New tasks go to")}</dt>
                <dd>
                  <AssigneeTag assignee={requirement.defaultAssignee} members={members} me={me} />
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">
              {gt("Reviewed by", { $context: "who gives a sub-requirement's whole review" })}
            </dt>
            <dd>
              {editable ? (
                <Select
                  value={assigneeKey(requirement.reviewer)}
                  disabled={saving}
                  onValueChange={(key) => {
                    const reviewer = choices.find((choice) => assigneeKey(choice) === key);
                    if (reviewer !== undefined) {
                      void send({
                        type: "requirement.update",
                        requirementId: requirement.id,
                        reviewer,
                      });
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt("Who reviews the sub-requirement")}>
                    <SelectValue>{nameOf(requirement.reviewer)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {choices.map((choice) => (
                      <SelectItem key={assigneeKey(choice)} value={assigneeKey(choice)}>
                        {nameOf(choice)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <AssigneeTag assignee={requirement.reviewer} members={members} me={me} />
              )}
            </dd>
            {waitsOn.length > 0 ? (
              <>
                <dt className="text-muted-foreground">{gt("Waits for")}</dt>
                <dd className="flex flex-wrap gap-x-2">{waitsOn.map(requirementLink)}</dd>
              </>
            ) : null}
            {waitedBy.length > 0 ? (
              <>
                <dt className="text-muted-foreground">{gt("Waited for by")}</dt>
                <dd className="flex flex-wrap gap-x-2">{waitedBy.map(requirementLink)}</dd>
              </>
            ) : null}
          </dl>
        ) : null}

        {review.open ? (
          <Button
            size="sm"
            variant={
              canSettleWholeReview(requirement, me, ownerId, members, review.items)
                ? "default"
                : "outline"
            }
            className="mt-3"
            onClick={() => onSelect({ type: "review", requirementId: requirement.id })}
          >
            <ClipboardCheckIcon />
            {gt("Open the whole review ({count})", { count: review.items.length })}
          </Button>
        ) : null}

        {rows.length > 0 ? (
          <section className="mt-4">
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">
              {gt("Tasks", { $context: "a group requirement's task plan" })}
            </h3>
            <div className="@container/plan rounded-lg border border-border bg-card text-xs">
              <div className="hidden grid-cols-[minmax(0,1fr)_6rem_5rem] items-center gap-2 px-2.5 py-1 text-2xs text-muted-foreground @sm/plan:grid">
                <span>{gt("Task", { $context: "plan column" })}</span>
                <span>{gt("Does it", { $context: "plan column" })}</span>
                <span>{gt("Review", { $context: "plan column" })}</span>
              </div>
              {rows.map((row) => (
                <PlanRowView
                  key={row.kind === "sub" ? row.requirement.id : row.task.id}
                  row={row}
                  cells={
                    row.kind === "sub"
                      ? {
                          title: (
                            <>
                              <LayersIcon
                                aria-hidden
                                className="size-3.5 shrink-0 text-muted-foreground"
                              />
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate font-medium">
                                  {row.requirement.title}
                                </span>
                                <span className="text-2xs text-muted-foreground">
                                  {subTitle(row.requirement)}
                                </span>
                              </span>
                            </>
                          ),
                          who:
                            row.requirement.defaultAssignee === null ? null : (
                              <AssigneeTag
                                assignee={row.requirement.defaultAssignee}
                                members={members}
                                me={me}
                              />
                            ),
                          review: nameOf(row.requirement.reviewer),
                          mark: null,
                        }
                      : {
                          title: (
                            <>
                              {row.delegated ? (
                                <CornerDownRightIcon
                                  role="img"
                                  aria-label={gt("Handed out by an AI")}
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                />
                              ) : null}
                              <span className="truncate">{row.task.title}</span>
                            </>
                          ),
                          who: (
                            <AssigneeTag assignee={row.task.assignee} members={members} me={me} />
                          ),
                          review: reviewLabel(row.task),
                          mark: statusMark(lanGroupTaskStatus(row.task, byId)),
                        }
                  }
                  onOpen={() =>
                    onSelect(
                      row.kind === "sub"
                        ? { type: "requirement", requirementId: row.requirement.id }
                        : { type: "task", taskId: row.task.id },
                    )
                  }
                  move={
                    !archived && row.kind === "task" && canEditTask(row.task, me, ownerId, byId)
                      ? (afterId) =>
                          void send({ type: "task.reorder", taskId: row.task.id, afterId })
                      : null
                  }
                  saving={saving}
                />
              ))}
            </div>
          </section>
        ) : null}

        <LanGroupDocLinks
          groupId={groupId}
          target={{ type: "requirement", requirementId: requirement.id }}
          byId={byId}
          members={members}
          editable={editable}
        />
        {failure !== null ? (
          <p role="alert" className="mt-2 text-xs text-destructive-foreground">
            {failure}
          </p>
        ) : null}
      </div>

      {editable ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2.5">
          <Button size="xs" variant="outline" onClick={() => setDialog("task")}>
            <PlusIcon />
            {gt("Add a task…")}
          </Button>
          {isSub ? null : (
            <Button size="xs" variant="outline" onClick={() => setDialog("sub")}>
              <LayersIcon />
              {gt("Add a sub-requirement…")}
            </Button>
          )}
          <span className="flex-1" />
          <Button
            size="xs"
            variant="ghost"
            disabled={saving}
            onClick={() =>
              void send({ type: "requirement.archive", requirementId: requirement.id })
            }
          >
            <ArchiveIcon />
            {gt("Archive", { $context: "takes a requirement off the group board, restorable" })}
          </Button>
        </div>
      ) : null}
      {editable && dialog === "task" ? (
        <LanGroupNewTaskDialog
          groupId={groupId}
          snapshot={snapshot}
          requirementId={requirement.id}
          onClose={() => setDialog(null)}
          onCreated={(taskId) => onSelect({ type: "task", taskId })}
        />
      ) : null}
      {editable && dialog === "sub" ? (
        <LanGroupRequirementDialog
          groupId={groupId}
          snapshot={snapshot}
          parentId={requirement.id}
          onClose={() => setDialog(null)}
          onCreated={(requirementId) => onSelect({ type: "requirement", requirementId })}
        />
      ) : null}
    </div>
  );
}

/** One plan row: mark and title (indented to its depth), who does it, its review, and moves. */
function PlanRowView({
  row,
  cells,
  onOpen,
  move,
  saving,
}: {
  readonly row: PlanRow;
  readonly cells: {
    readonly title: ReactNode;
    readonly who: ReactNode;
    readonly review: string;
    readonly mark: TaskState | null;
  };
  readonly onOpen: () => void;
  readonly move: ((afterId: LanGroupTaskId | null) => void) | null;
  readonly saving: boolean;
}) {
  const gt = useGT();
  const depth = row.kind === "task" ? row.depth : 0;
  return (
    <div
      className={cn(
        "group relative grid grid-cols-2 items-center gap-x-2 gap-y-1 border-t border-border px-2.5 py-2 @sm/plan:grid-cols-[minmax(0,1fr)_6rem_5rem] @sm/plan:py-1",
        row.kind === "sub" && "bg-muted/40",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        style={{ paddingInlineStart: `${depth * 1.25}rem` }}
        className="col-span-full flex min-w-0 cursor-pointer items-center gap-1.5 py-0.5 text-left outline-none hover:underline focus-visible:underline @sm/plan:col-span-1"
      >
        {cells.mark !== null ? <TaskStateMark state={cells.mark} /> : null}
        {cells.title}
      </button>
      <span className="flex min-w-0 items-center gap-1 truncate">
        <span className="shrink-0 text-muted-foreground @sm/plan:hidden">
          {gt("Does it", { $context: "plan column" })}
        </span>
        {cells.who}
      </span>
      <span className="min-w-0 truncate text-muted-foreground">
        <span className="me-1 @sm/plan:hidden">{gt("Review", { $context: "plan column" })}</span>
        <span>{cells.review}</span>
      </span>
      <span className="invisible absolute right-1 flex justify-end rounded bg-card group-hover:visible group-focus-within:visible">
        {move !== null && row.kind === "task" && row.upAfter !== undefined ? (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={saving}
            aria-label={gt("Move “{title}” up", { title: row.task.title })}
            onClick={() => move(row.upAfter ?? null)}
          >
            <ArrowUpIcon />
          </Button>
        ) : null}
        {move !== null && row.kind === "task" && row.downAfter !== undefined ? (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={saving}
            aria-label={gt("Move “{title}” down", { title: row.task.title })}
            onClick={() => move(row.downAfter ?? null)}
          >
            <ArrowDownIcon />
          </Button>
        ) : null}
      </span>
    </div>
  );
}
