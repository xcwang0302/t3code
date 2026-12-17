import {
  type LanGroupAssignee,
  lanGroupAssigneeKey,
  type LanGroupDraft,
  type LanGroupDraftContent,
  type LanGroupDraftTask,
  type LanGroupId,
  type LanGroupSnapshot,
  type LanGroupTaskId,
  type ModelSelection,
} from "@t3tools/contracts";
import { T, useGT, useLocale, Var } from "gt-react";
import { CheckIcon, LayersIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatShortTimestamp } from "../../timestampFormat";
import { isLanGroupBrowserPage } from "../browserPage";
import { sendLanGroupCommand } from "../client/hooks";
import type { LanGroupBoardSelection } from "../slots";
import { AiModelChoice } from "./AiModelChoice";
import {
  assigneeChoices,
  assigneeName,
  canDecideDraft,
  canPickDraftModel,
  confirmedDraft,
  draftCardRows,
  draftUnpicked,
  memberName,
  withDraftReviewer,
  withDraftTask,
} from "./cards.logic";

const WITH_PARENT = "with-parent";

/**
 * The group AI's draft (prototype screen ①): where it came from, its tasks under their
 * sub-requirements, and who does and who reviews each, which its requester or the owner can
 * change in place. Confirmed, it shrinks to one line.
 */
export function LanGroupDraftCard({
  groupId,
  draft,
  snapshot,
  onOpenTask,
  onOpenBoard,
}: {
  readonly onOpenBoard?: ((selection: LanGroupBoardSelection) => void) | undefined;
  readonly groupId: LanGroupId;
  readonly draft: LanGroupDraft;
  readonly snapshot: LanGroupSnapshot;
  readonly onOpenTask: (taskId: LanGroupTaskId) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const clock = (iso: string) => formatShortTimestamp(iso, timestampFormat, locale);
  const [sending, setSending] = useState(false);
  const canDecide = canDecideDraft(snapshot, draft);
  const [shown, setShown] = useState<boolean | null>(null);
  const detailsShown = shown ?? canDecide;
  const nameOf = (memberId: LanGroupDraft["requestedBy"] | null) =>
    (memberId === null ? null : memberName(snapshot.members, memberId)) ?? gt("A former member");
  const whoLabel = (who: LanGroupAssignee) => {
    const named = assigneeName(who, snapshot.members);
    if (named.kind === "group-ai") return gt("Group AI");
    const name = named.name ?? gt("A former member");
    return named.kind === "member-ai" ? gt("{name}'s AI", { name }) : name;
  };
  const run = async (
    command:
      | { readonly type: "draft.confirm" | "draft.discard" }
      | ({ readonly type: "draft.update" } & LanGroupDraftContent),
    failed: string,
  ) => {
    setSending(true);
    try {
      await sendLanGroupCommand(groupId, {
        ...command,
        draftId: draft.id,
        ...(command.type === "draft.discard" ? {} : { expectedVersion: draft.version ?? 0 }),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: failed,
        description: error instanceof Error ? error.message : undefined,
      });
    }
    setSending(false);
  };
  const update = (content: LanGroupDraftContent) =>
    void run({ type: "draft.update", ...content }, gt("Could not change the draft"));

  if (draft.status === "confirmed") {
    const { count, openTaskId, requirementId } = confirmedDraft(snapshot, draft);
    const open =
      requirementId && onOpenBoard
        ? () => onOpenBoard({ type: "requirement", requirementId })
        : openTaskId
          ? () => onOpenTask(openTaskId)
          : null;
    return (
      <div
        role="group"
        aria-label={draft.title}
        className="flex w-full max-w-xl min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-card px-3.5 py-2 text-sm"
      >
        <CheckIcon className="size-4 shrink-0 text-success" aria-hidden />
        <span className="min-w-0 truncate font-medium text-foreground">{draft.title}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {draft.confirmedAt === null
            ? gt("{count, plural, one {Sent out {count} task} other {Sent out {count} tasks}}", {
                count,
              })
            : gt(
                "{count, plural, one {Sent out {count} task} other {Sent out {count} tasks}} · confirmed by {name} at {time}",
                { count, name: nameOf(draft.confirmedBy), time: clock(draft.confirmedAt) },
              )}
        </span>
        {open === null ? null : (
          <Button size="xs" variant="ghost" onClick={open}>
            <T>View</T>
          </Button>
        )}
      </div>
    );
  }
  if (draft.status === "discarded") {
    return (
      <p className="flex w-full max-w-xl min-w-0 items-center gap-2 rounded-xl border border-border/60 px-3.5 py-2 text-sm text-muted-foreground">
        <span className="min-w-0 truncate line-through">{draft.title}</span>
        <span className="shrink-0 text-xs">{gt("Dropped", { $context: "task draft status" })}</span>
      </p>
    );
  }

  const rows = draftCardRows(draft);
  const taskRows = rows.flatMap((row) => (row.kind === "task" ? [row] : []));
  const startNow = taskRows.filter((row) => row.startsNow).map((row) => row.number);
  const selfReviewed = taskRows.filter((row) => row.selfReviewed).length;
  const unpicked = draftUnpicked(draft);
  // Only this computer's models can be picked; a browser page has none.
  const localModels = !isLanGroupBrowserPage();
  const doerOf = (number: number) => {
    const who = draft.tasks[number - 1]?.assignee ?? null;
    return who === null
      ? gt("not picked yet", { $context: "who does a draft task" })
      : whoLabel(who);
  };
  const choices = assigneeChoices(snapshot.members);
  const { discussion, docs } = draft.source;
  const picker = (input: {
    readonly label: string;
    readonly value: LanGroupAssignee | null;
    readonly withParent?: string;
    readonly isWithParent?: boolean;
    readonly onPick: (key: string) => void;
  }) => {
    const current = input.isWithParent
      ? (input.withParent ?? "")
      : input.value === null
        ? gt("Pick someone")
        : whoLabel(input.value);
    const missing = !input.isWithParent && input.value === null;
    if (!canDecide) {
      return (
        <span className={cn("truncate text-sm", missing && "text-warning-foreground")}>
          {current}
        </span>
      );
    }
    return (
      <Select
        value={
          input.isWithParent
            ? WITH_PARENT
            : input.value === null
              ? null
              : lanGroupAssigneeKey(input.value)
        }
        disabled={sending}
        onValueChange={(key) => {
          if (typeof key === "string") input.onPick(key);
        }}
      >
        <SelectTrigger
          size="xs"
          variant="ghost"
          aria-label={input.label}
          className="w-full min-w-0"
        >
          <SelectValue>
            <span className={cn(missing && "text-warning-foreground")}>{current}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {input.withParent === undefined ? null : (
            <SelectItem value={WITH_PARENT}>{input.withParent}</SelectItem>
          )}
          {choices.map((choice) => (
            <SelectItem key={lanGroupAssigneeKey(choice)} value={lanGroupAssigneeKey(choice)}>
              {whoLabel(choice)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  };
  const withParentLabel = (row: (typeof taskRows)[number]) => {
    const parent =
      row.task.subRequirement === null
        ? gt("With the requirement")
        : gt("With its sub-requirement");
    return row.reviewer === null
      ? parent
      : gt("{parent} · {who}", { parent, who: whoLabel(row.reviewer) });
  };
  const chosen = (key: string) => choices.find((choice) => lanGroupAssigneeKey(choice) === key);
  const pickTask = (task: LanGroupDraftTask, field: "assignee" | "review") => (key: string) => {
    if (field === "review" && key === WITH_PARENT) {
      update(withDraftTask(draft, task.ref, { review: { mode: "with-parent" } }));
      return;
    }
    const who = chosen(key);
    if (who === undefined) return;
    update(
      withDraftTask(
        draft,
        task.ref,
        field === "assignee"
          ? { assignee: who, aiModel: null }
          : { review: { mode: "reviewer", reviewer: who } },
      ),
    );
  };

  return (
    <div className="@container/draft flex w-full max-w-2xl min-w-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card">
      <div className="flex min-w-0 flex-col gap-0.5 px-3.5 pt-3 pb-2">
        <div className="flex min-w-0 items-start gap-2">
          <h3 className="min-w-0 flex-1 text-base font-semibold text-foreground">{draft.title}</h3>
          <Badge variant="warning">
            {gt("Waiting for {name} to confirm", { name: nameOf(draft.requestedBy) })}
          </Badge>
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
          {discussion === null ? (
            <T>From the request</T>
          ) : (
            <T>
              From the discussion at <Var>{clock(discussion.from)}</Var>–
              <Var>{clock(discussion.to)}</Var>
            </T>
          )}
          {docs.map((doc) => (
            <a
              key={doc.url}
              href={doc.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-border underline-offset-4 hover:text-foreground"
            >
              {doc.title}
            </a>
          ))}
        </p>
        {startNow.length > 1 ? (
          <p className="text-xs text-muted-foreground">
            {startNow.length === draft.tasks.length
              ? gt("All {count} tasks can start at once", { count: startNow.length })
              : gt("Tasks {numbers} can start at once; the others wait their turn", {
                  numbers: startNow.join(", "),
                })}
          </p>
        ) : null}
      </div>
      <div
        role="table"
        aria-label={gt("Tasks in the draft")}
        className="grid grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center border-t border-border/60 text-sm @lg/draft:grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,9rem)_minmax(0,9rem)]"
      >
        <div role="row" className="contents text-xs text-muted-foreground">
          <span role="columnheader" />
          <span role="columnheader" className="hidden py-1.5 @lg/draft:block">
            {gt("Task", { $context: "draft table column" })}
          </span>
          <span role="columnheader" className="px-2 py-1.5">
            {gt("Who does it", { $context: "draft table column" })}
          </span>
          <span role="columnheader" className="px-2 py-1.5">
            {gt("Who reviews it", { $context: "draft table column" })}
          </span>
        </div>
        {rows.map((row) =>
          row.kind === "sub" ? (
            <div
              role="row"
              key={`sub-${row.sub.ref}`}
              className="col-span-full grid grid-cols-subgrid items-center border-t border-border/60 bg-muted/30"
            >
              <span className="flex justify-center text-muted-foreground" aria-hidden>
                <LayersIcon className="size-3.5" />
              </span>
              <span className="col-span-2 flex min-w-0 flex-wrap items-baseline gap-x-2 py-1.5 pe-2 wrap-anywhere @lg/draft:col-span-1">
                <span className="font-medium text-foreground">{row.sub.title}</span>
                <span className="text-xs text-muted-foreground">
                  {row.after.length === 0
                    ? gt(
                        "Sub-requirement · reviewed as a whole once {count, plural, one {its task is} other {its {count} tasks are}} delivered",
                        { count: row.count },
                      )
                    : gt("Sub-requirement · waits for {names} to pass", {
                        names: row.after.map((title) => `「${title}」`).join(""),
                      })}
                </span>
              </span>
              <span className="col-start-3 px-1 @lg/draft:col-start-4">
                {picker({
                  label: gt("Who reviews {title}", { title: row.sub.title }),
                  value: row.sub.reviewer,
                  onPick: (key) => {
                    const who = chosen(key);
                    if (who !== undefined) update(withDraftReviewer(draft, row.sub.ref, who));
                  },
                })}
              </span>
            </div>
          ) : (
            <div
              role="row"
              key={`task-${row.task.ref}`}
              className="col-span-full grid grid-cols-subgrid items-center border-t border-border/60"
            >
              <span className="text-center text-xs text-muted-foreground tabular-nums">
                {row.number}
              </span>
              <span className="col-span-2 flex min-w-0 flex-col py-1.5 pe-2 wrap-anywhere @lg/draft:col-span-1">
                <span className="text-foreground">{row.task.title}</span>
                {row.after.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {gt("Waits for {steps} to be done", {
                      steps: row.after
                        .map((number) => gt("{number} ({who})", { number, who: doerOf(number) }))
                        .join(", "),
                    })}
                  </span>
                ) : null}
                {row.selfReviewed ? (
                  <span className="text-xs text-warning-foreground">
                    {gt("The one who does it would review it. Pick another reviewer.")}
                  </span>
                ) : null}
                {row.task.assignee === null || row.task.assignee.type === "member" ? null : (
                  <DraftTaskModel
                    task={row.task}
                    canPick={
                      canDecide && localModels && canPickDraftModel(snapshot, row.task.assignee)
                    }
                    onChange={(next) =>
                      update(withDraftTask(draft, row.task.ref, { aiModel: next }))
                    }
                  />
                )}
                {detailsShown ? <DraftTaskDetails task={row.task} /> : null}
              </span>
              <span className="col-start-2 px-1 @lg/draft:col-start-3">
                {picker({
                  label: gt("Who does {title}", { title: row.task.title }),
                  value: row.task.assignee,
                  onPick: pickTask(row.task, "assignee"),
                })}
              </span>
              <span className="px-1">
                {picker({
                  label: gt("Who reviews {title}", { title: row.task.title }),
                  value: row.task.review.mode === "reviewer" ? row.task.review.reviewer : null,
                  withParent: withParentLabel(row),
                  isWithParent: row.task.review.mode === "with-parent",
                  onPick: pickTask(row.task, "review"),
                })}
              </span>
            </div>
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3.5 py-2.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {unpicked > 0 ? (
            <span className="text-warning-foreground">
              {gt(
                "{count, plural, one {Pick {count} more person before confirming} other {Pick {count} more people before confirming}}",
                { count: unpicked },
              )}
            </span>
          ) : selfReviewed > 0 ? (
            <span className="text-warning-foreground">
              {gt(
                "{count, plural, one {Pick another reviewer for {count} task before confirming} other {Pick other reviewers for {count} tasks before confirming}}",
                { count: selfReviewed },
              )}
            </span>
          ) : canDecide ? (
            <T>Change a name by clicking it, or reply like “give task 1 to Dongfeng”.</T>
          ) : null}
          <Button size="xs" variant="ghost-muted" onClick={() => setShown(!detailsShown)}>
            {detailsShown ? <T>Hide details</T> : <T>Show details</T>}
          </Button>
        </span>
        {canDecide ? (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={sending}
              onClick={() => void run({ type: "draft.discard" }, gt("Could not drop the draft"))}
            >
              <T>Not needed</T>
            </Button>
            <Button
              size="sm"
              disabled={sending || unpicked > 0 || selfReviewed > 0}
              onClick={() =>
                void run(
                  { type: "draft.confirm" },
                  gt("Could not put the draft on the group board"),
                )
              }
            >
              <CheckIcon aria-hidden />
              {gt(
                "{count, plural, one {Confirm and send out {count} task} other {Confirm and send out {count} tasks}}",
                { count: draft.tasks.length },
              )}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The model an AI works on a draft task with. Only whoever runs that AI picks it, from their own
 * computer's models; everyone else sees what was picked.
 */
function DraftTaskModel({
  task,
  canPick,
  onChange,
}: {
  readonly task: LanGroupDraftTask;
  readonly canPick: boolean;
  readonly onChange: (next: ModelSelection | null) => void;
}) {
  const gt = useGT();
  if (!canPick) {
    return task.aiModel == null ? null : (
      <span className="text-xs text-muted-foreground">
        {gt("Model: {model}", { model: task.aiModel.model })}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1 text-xs text-muted-foreground">
      {gt("Model", { $context: "the model an AI uses for a draft task" })}
      <AiModelChoice
        projectId={null}
        value={task.aiModel ?? null}
        defaultLabel={gt("Its usual model", { $context: "model choice" })}
        ariaLabel={gt("Model for {title}", { title: task.title })}
        resetLabel={gt("Use the AI's usual model")}
        onChange={onChange}
      />
    </span>
  );
}

/** The details and acceptance criteria a task's assignee gets. */
function DraftTaskDetails({ task }: { readonly task: LanGroupDraftTask }) {
  const details = task.details.trim();
  if (details === "" && task.acceptanceCriteria.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1 pt-1 text-xs text-muted-foreground">
      {details === "" ? null : <p className="whitespace-pre-wrap text-foreground/80">{details}</p>}
      {task.acceptanceCriteria.length === 0 ? null : (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">
            <T>Done when</T>
          </span>
          <ul className="list-disc ps-4">
            {task.acceptanceCriteria.map((criterion) => (
              <li key={criterion}>{criterion}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
