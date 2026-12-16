import {
  lanGroupTaskWaits,
  type LanGroupId,
  type LanGroupRequirement,
  type LanGroupSnapshot,
  type LanGroupTask,
  LAN_GROUP_RETURN_REASON_MAX_LENGTH,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, ClipboardCheckIcon, Undo2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { sendLanGroupCommand } from "../client/hooks";
import type { LanGroupBoardSelection } from "../slots";
import {
  canSettleWholeReview,
  type TaskById,
  pendingRequirements,
  requirementTasks,
  waitedOnBy,
  wholeReview,
} from "./lanGroupBoard.logic";
import { LanGroupDelivery } from "./LanGroupDelivery";
import { LanGroupDocLinks } from "./LanGroupDocLinks";
import { useAssigneeName, useWaitLabel } from "./LanGroupTaskMarks";

/**
 * A requirement's or sub-requirement's whole review, once every task reviewing with it is
 * delivered: each item's delivery (pull request and checks, summary, screenshots, documents), a
 * way to send single items back with a reason, and one verdict for the rest. Only its reviewer,
 * or who may stand in for an AI or a reviewer who left, gets the buttons.
 */
export function LanGroupWholeReview({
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
  const nameOf = useAssigneeName(members);
  const waitLabel = useWaitLabel(byId);
  const { open, items, missing } = wholeReview(requirement, byId);
  const allowed = canSettleWholeReview(requirement, me, snapshot.group.ownerMemberId, members);
  const settles =
    open && canSettleWholeReview(requirement, me, snapshot.group.ownerMemberId, members, items);
  const ids = JSON.stringify(items.map((item) => item.id).sort());
  const [scope, setScope] = useState({ round: requirement.reviewRound, ids, changed: false });
  /** The items being sent back, with the reason typed so far. */
  const [returns, setReturns] = useState<ReadonlyMap<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  if (scope.round !== requirement.reviewRound || scope.ids !== ids) {
    setScope({ round: requirement.reviewRound, ids, changed: true });
    setReturns(new Map());
    setFailure(null);
    setOutcome(null);
  }
  const parent =
    requirement.parentId === null ? undefined : byId.requirements.get(requirement.parentId);
  const next = !open
    ? []
    : waitedOnBy(requirement, byId).filter(
        (other) =>
          pendingRequirements(other, byId).length === 1 &&
          requirementTasks(requirement.id, byId).every(
            (task) => task.column === "done" || items.some((item) => item.id === task.id),
          ) &&
          requirementTasks(other.id, byId).some(
            (task) =>
              task.column === "todo" &&
              lanGroupTaskWaits(task, byId).every((wait) =>
                wait.type === "requirement"
                  ? wait.requirementId === requirement.id
                  : items.some((item) => item.id === wait.taskId),
              ),
          ),
      );
  const sentBack = items.filter((task) => returns.has(task.id));
  const passing = items.length - sentBack.length;
  const reasonsMissing = sentBack.some((task) => (returns.get(task.id) ?? "").trim() === "");

  const nextAction = () => {
    if (missing) return gt("Waiting for {name} to deliver", { name: nameOf(missing.assignee) });
    if (!open) {
      const wait = items.flatMap((task) => lanGroupTaskWaits(task, byId))[0];
      return wait ? waitLabel(wait) : gt("Nothing waits for a check");
    }
    return settles
      ? gt("Review each delivery, then pass all or send items back.")
      : gt("Waiting for {name}'s review", { name: nameOf(requirement.reviewer) });
  };

  const setReturn = (task: LanGroupTask, reason: string | null) => {
    const updated = new Map(returns);
    if (reason === null) updated.delete(task.id);
    else updated.set(task.id, reason);
    setReturns(updated);
  };

  const submit = async () => {
    setSaving(true);
    setFailure(null);
    const error = await sendLanGroupCommand(groupId, {
      type: "requirement.review",
      requirementId: requirement.id,
      returns: sentBack.map((task) => ({
        taskId: task.id,
        reason: (returns.get(task.id) ?? "").trim(),
      })),
      expectedRound: scope.round,
    }).then(
      () => null,
      (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
    );
    setSaving(false);
    setFailure(error);
    if (error !== null) return;
    setReturns(new Map());
    setOutcome(
      sentBack.length === 0
        ? gt("Passed. Everything here is done.")
        : gt("Sent. The items sent back go to whoever did them, with your reasons."),
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <ClipboardCheckIcon aria-hidden className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">
          {gt("Whole review")}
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
        <p className="flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
          {parent !== undefined ? (
            <>
              <span className="min-w-0 truncate">{parent.title}</span>
              <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
            </>
          ) : null}
          <button
            type="button"
            onClick={() => onSelect({ type: "requirement", requirementId: requirement.id })}
            className="cursor-pointer outline-none hover:underline focus-visible:underline"
          >
            {parent !== undefined
              ? gt("Sub-requirement")
              : gt("Requirement", { $context: "a group requirement" })}
          </button>
        </p>
        <h2 className="mt-1 text-base leading-6 font-semibold break-words text-foreground">
          {gt("{title} · Whole review", { title: requirement.title })}
        </h2>
        {outcome === null ? (
          <p className="mt-1 text-xs font-medium text-foreground">{nextAction()}</p>
        ) : null}
        {next[0] ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {gt("“{next}” starts once it passes", { next: next[0].title })}
          </p>
        ) : null}
        {scope.changed && outcome === null ? (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            {gt("The review scope changed. Please review it again.")}
          </p>
        ) : null}

        <ol className="mt-3 flex flex-col gap-2">
          {items.map((task, index) => {
            const reason = returns.get(task.id);
            return (
              <li
                key={task.id}
                aria-label={task.title}
                className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2"
              >
                <div className="flex min-w-0 items-start gap-1.5 text-sm leading-6">
                  <span className="shrink-0 text-xs leading-6 text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelect({ type: "task", taskId: task.id })}
                    className="min-w-0 flex-1 cursor-pointer text-left font-medium wrap-anywhere outline-none hover:underline focus-visible:underline"
                  >
                    {task.title}
                  </button>
                  {settles ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving}
                      aria-pressed={reason !== undefined}
                      onClick={() => setReturn(task, reason === undefined ? "" : null)}
                    >
                      {reason === undefined ? (
                        <>
                          <Undo2Icon />
                          {gt("Send this back", { $context: "return one item of a whole review" })}
                        </>
                      ) : (
                        gt("Keep it", { $context: "stop sending an item of a review back" })
                      )}
                    </Button>
                  ) : null}
                </div>
                <LanGroupDelivery groupId={groupId} task={task} inReview />
                {reason !== undefined ? (
                  <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                    {gt("Why it goes back")}
                    <Textarea
                      autoFocus
                      rows={2}
                      maxLength={LAN_GROUP_RETURN_REASON_MAX_LENGTH}
                      value={reason}
                      onChange={(event) => setReturn(task, event.target.value)}
                      placeholder={gt("Say which acceptance criterion it misses")}
                    />
                  </label>
                ) : null}
              </li>
            );
          })}
        </ol>

        <LanGroupDocLinks
          groupId={groupId}
          target={{ type: "requirement", requirementId: requirement.id }}
          byId={byId}
          members={members}
          editable={false}
        />
      </div>

      {settles || outcome !== null || failure !== null ? (
        <div className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5">
          {settles && items.length > 0 ? (
            <Button disabled={saving || reasonsMissing} onClick={() => void submit()}>
              {sentBack.length === 0
                ? gt("Pass {count}", { count: passing, $context: "passes every item of a review" })
                : gt("Submit: {pass} pass, {back} sent back", {
                    pass: passing,
                    back: sentBack.length,
                  })}
            </Button>
          ) : null}
          {outcome !== null ? (
            <p role="status" className="text-xs text-primary">
              {outcome}
            </p>
          ) : null}
          {failure !== null ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {failure}
            </p>
          ) : null}
        </div>
      ) : open && allowed ? (
        <p className="border-t border-border px-3 py-2.5 text-xs text-muted-foreground">
          {gt("You worked on an item in this review. Another reviewer must submit it.")}
        </p>
      ) : null}
    </div>
  );
}
