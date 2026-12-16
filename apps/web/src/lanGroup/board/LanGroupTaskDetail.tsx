import {
  type LanGroupId,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupMessage,
  lanGroupRequirementPath,
  lanGroupTaskArchived,
  lanGroupTaskWaits,
  lanGroupReviewUnit,
  type LanGroupSnapshot,
  type LanGroupTask,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronRightIcon,
  ClipboardCheckIcon,
  ListTodoIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { BOARD_COLUMN_DOT } from "../../components/board/useBoardColumnLabels";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { LanGroupBoardSelection } from "../slots";
import {
  assigneeView,
  canEditTask,
  isAiWork,
  myTaskAction,
  nextStep,
  type TaskById,
} from "./lanGroupBoard.logic";
import { LanGroupDelivery } from "./LanGroupDelivery";
import { LanGroupDocLinks } from "./LanGroupDocLinks";
import { LanGroupTaskActions } from "./LanGroupTaskActions";
import { AssigneeLabel, NextStepNote, OriginNote, useGroupColumnLabels } from "./LanGroupTaskMarks";

interface DetailContext {
  readonly byId: TaskById;
  readonly numbers: ReadonlyMap<string, number>;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
}

/**
 * A group task's detail beside the board: what it is, who acts next, what it waits on, the AI's
 * work (summary, pull request, checks, screenshots), its acceptance criteria, and what I can do
 * on it (see LanGroupTaskActions).
 */
export function LanGroupTaskDetail({
  groupId,
  task,
  context,
  snapshot,
  onSelect,
}: {
  readonly groupId: LanGroupId;
  readonly task: LanGroupTask;
  readonly context: DetailContext;
  readonly snapshot: LanGroupSnapshot;
  readonly onSelect: (selection: LanGroupBoardSelection | null) => void;
}) {
  const gt = useGT();
  const columnLabels = useGroupColumnLabels();
  const { byId, numbers, members, me } = context;
  const number = numbers.get(task.id) ?? 0;
  const waits =
    task.column === "done"
      ? []
      : lanGroupTaskWaits(task, byId).flatMap((wait) =>
          wait.type === "task" ? (byId.tasks.get(wait.taskId) ?? []) : [],
        );
  const requirement = lanGroupRequirementPath(task.requirementId, byId);
  const source =
    task.sourceMessageId === null
      ? null
      : (snapshot.messages.find((message) => message.id === task.sourceMessageId) ?? null);
  const step = nextStep(task, byId, snapshot.group.ownerMemberId);
  const unit = lanGroupReviewUnit(task, byId);
  const wholeReviewId =
    unit.type === "requirement" && task.column === "review" && !lanGroupTaskArchived(task, byId)
      ? unit.requirementId
      : null;
  const editable =
    !lanGroupTaskArchived(task, byId) && canEditTask(task, me, snapshot.group.ownerMemberId, byId);
  const columnLabel =
    myTaskAction(task, me, byId) === "review"
      ? gt("Waiting for your check", { $context: "a review task ready for its reviewer" })
      : columnLabels[task.column];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <ListTodoIcon aria-hidden className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">
          {gt("Task details")}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Close the task")}
          onClick={() => onSelect(null)}
        >
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
          {requirement !== null && task.requirementId !== null ? (
            <>
              <button
                type="button"
                onClick={() =>
                  task.requirementId !== null &&
                  onSelect({ type: "requirement", requirementId: task.requirementId })
                }
                className="min-w-0 cursor-pointer truncate outline-none hover:underline focus-visible:underline"
              >
                {requirement}
              </button>
              <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
            </>
          ) : null}
          <span className="shrink-0 tabular-nums">
            {gt("Task {number}", { number, $context: "a group board task's number" })}
          </span>
        </p>
        <h2 className="mt-1 text-base leading-6 font-semibold break-words text-foreground">
          {task.title}
        </h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="flex items-center gap-1.5 rounded-full bg-secondary px-2 py-0.5 text-muted-foreground">
            <span
              aria-hidden
              className={cn("size-2 rounded-full", BOARD_COLUMN_DOT[task.column])}
            />
            {columnLabel}
          </span>
          <AssigneeLabel task={task} members={members} me={me} className="text-muted-foreground" />
          {task.round > 0 ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-muted-foreground tabular-nums">
              {gt("Round {round}", { round: task.round + 1 })}
            </span>
          ) : null}
        </div>

        <NextStepNote step={step} members={members} me={me} className="mt-2" />
        <OriginNote task={task} members={members} className="mt-1" />
        {wholeReviewId !== null ? (
          <Button
            size="xs"
            variant="outline"
            className="mt-2"
            onClick={() => onSelect({ type: "review", requirementId: wholeReviewId })}
          >
            <ClipboardCheckIcon />
            {gt("Open the whole review")}
          </Button>
        ) : null}

        {task.returnReason !== null && task.round > 0 ? (
          <Section title={gt("Why it was sent back")}>
            <p className="rounded-md border border-warning/30 bg-warning/8 px-2.5 py-1.5 text-sm whitespace-pre-wrap">
              {task.returnReason}
            </p>
          </Section>
        ) : null}

        {task.details.trim().length > 0 ? (
          <Section title={gt("Details")}>
            <p className="text-sm leading-6 whitespace-pre-wrap">{task.details}</p>
          </Section>
        ) : null}

        {source !== null ? (
          <Section title={gt("Asked in the chat")}>
            <SourceMessage message={source} members={members} me={me} />
          </Section>
        ) : null}

        {waits.length > 0 ? (
          <Section title={gt("Waits for")}>
            <ul className="flex flex-col gap-0.5">
              {waits.map((other) => (
                <li key={other.id}>
                  <button
                    type="button"
                    onClick={() => onSelect({ type: "task", taskId: other.id })}
                    className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm py-0.5 text-left text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span
                      aria-hidden
                      className={cn("size-2 shrink-0 rounded-full", BOARD_COLUMN_DOT[other.column])}
                    />
                    <span className="min-w-0 flex-1 truncate">{other.title}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {columnLabels[other.column]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {isAiWork(task) || task.column === "review" ? (
          <LanGroupDelivery groupId={groupId} task={task} />
        ) : null}

        {task.column !== "review" && task.acceptanceCriteria.length > 0 ? (
          <Section title={gt("Done when")}>
            <ul className="list-disc pl-5 text-sm leading-6">
              {task.acceptanceCriteria.map((criterion) => (
                <li key={criterion}>{criterion}</li>
              ))}
            </ul>
          </Section>
        ) : null}

        <LanGroupDocLinks
          groupId={groupId}
          target={{ type: "task", taskId: task.id }}
          byId={byId}
          members={members}
          editable={editable}
        />
      </div>

      <LanGroupTaskActions
        boardIndex={byId}
        groupId={groupId}
        task={task}
        snapshot={snapshot}
        onSelectTask={(taskId) => onSelect({ type: "task", taskId })}
        className="border-t border-border px-3 py-2.5"
      />
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function SourceMessage({
  message,
  members,
  me,
}: {
  readonly message: LanGroupMessage;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
}) {
  const gt = useGT();
  const author = message.author;
  const view = author.type === "system" ? null : assigneeView(author, members, me);
  const someone = gt("someone who left", { $context: "a group member no longer in the group" });
  const name =
    view === null
      ? gt("System", { $context: "author of an automatic group chat message" })
      : view.kind === "group-ai"
        ? gt("Group AI", { $context: "the AI that belongs to a LAN group" })
        : view.kind === "member-ai"
          ? gt("{name}'s AI", { name: view.name ?? someone, $context: "a group member's own AI" })
          : (view.name ?? someone);
  return (
    <blockquote className="flex gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
      <MessageSquareIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{name}</span>
        <span className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">
          {message.text}
        </span>
      </span>
    </blockquote>
  );
}
