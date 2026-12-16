import type {
  LanGroupId,
  LanGroupMessageCard,
  LanGroupSnapshot,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { UserMinusIcon, UserPlusIcon } from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { indexTasks, nextStep } from "../board/lanGroupBoard.logic";
import { LanGroupTaskActions } from "../board/LanGroupTaskActions";
import {
  AssigneeLabel,
  ChecksMark,
  NextStepNote,
  OriginNote,
  PullRequestLink,
} from "../board/LanGroupTaskMarks";
import type { LanGroupBoardSelection, LanGroupMessageCardViewProps } from "../slots";
import { memberEventLine, progressCardView, type ProgressCardStatus } from "./cards.logic";
import { LanGroupAiActionCard } from "./LanGroupAiActionCard";
import { LanGroupDraftCard } from "./LanGroupDraftCard";
import { LanGroupJobRequestCard } from "./LanGroupJobRequestCard";
import { LanGroupTaskChangeCard } from "./LanGroupTaskChangeCard";

/**
 * A card message in the chat: the group AI's task draft and board changes, the AI progress card
 * that updates in place, and member join/leave lines.
 */
export function LanGroupMessageCardView({
  groupId,
  card,
  view,
  onOpenTask,
  onOpenBoard,
}: LanGroupMessageCardViewProps & {
  readonly onOpenBoard?: ((selection: LanGroupBoardSelection) => void) | undefined;
}) {
  const snapshot = view.snapshot;
  if (snapshot === null) return null;
  switch (card.type) {
    case "task-draft": {
      const draft = snapshot.drafts.find((entry) => entry.id === card.draftId);
      return draft === undefined ? (
        <MissingCard />
      ) : (
        <LanGroupDraftCard
          groupId={groupId}
          draft={draft}
          onOpenBoard={onOpenBoard}
          snapshot={snapshot}
          onOpenTask={onOpenTask}
        />
      );
    }
    case "task-progress": {
      const task = snapshot.tasks.find((entry) => entry.id === card.taskId);
      return task === undefined ? (
        <MissingCard />
      ) : (
        <ProgressCard groupId={groupId} task={task} snapshot={snapshot} onOpenTask={onOpenTask} />
      );
    }
    case "ai-action":
      return (
        <LanGroupAiActionCard groupId={groupId} actionId={card.actionId} snapshot={snapshot} />
      );
    case "member-event":
      return <MemberEventLine card={card} snapshot={snapshot} />;
    case "job-request":
      return <LanGroupJobRequestCard groupId={groupId} card={card} snapshot={snapshot} />;
    case "task-change":
      return (
        <LanGroupTaskChangeCard
          groupId={groupId}
          proposalId={card.proposalId}
          snapshot={snapshot}
          onOpenTask={onOpenTask}
        />
      );
  }
}

function MissingCard() {
  return (
    <p className="text-xs text-muted-foreground">
      <T>This card is no longer available.</T>
    </p>
  );
}

const STATUS_BADGE: Record<
  ProgressCardStatus,
  "secondary" | "info" | "warning" | "success" | "error"
> = {
  waiting: "secondary",
  "waiting-approval": "warning",
  returned: "warning",
  started: "info",
  "pr-opened": "info",
  "awaiting-review": "warning",
  declined: "error",
  failed: "error",
  done: "success",
};

function ProgressCard({
  groupId,
  task,
  snapshot,
  onOpenTask,
}: {
  readonly groupId: LanGroupId;
  readonly task: LanGroupTask;
  readonly snapshot: LanGroupSnapshot;
  readonly onOpenTask: (taskId: LanGroupTaskId) => void;
}) {
  const gt = useGT();
  const members = snapshot.members;
  const card = progressCardView(task);
  const byId = indexTasks(snapshot);
  const step = nextStep(task, byId, snapshot.group.ownerMemberId);
  const statusLabel: Record<ProgressCardStatus, string> = {
    waiting: gt("Waiting to start"),
    "waiting-approval": gt("Waiting for approval"),
    returned: gt("Sent back"),
    started: gt("Started", { $context: "AI task progress" }),
    "pr-opened": gt("Pull request opened"),
    "awaiting-review": gt("Waiting for review"),
    declined: gt("Declined", { $context: "AI task progress" }),
    failed: gt("Failed", { $context: "AI task progress" }),
    done: gt("Done", { $context: "AI task progress" }),
  };
  const note = card.status === "failed" || card.status === "declined" ? card.summary : null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{task.title}</h3>
        <Badge variant={STATUS_BADGE[card.status]}>{statusLabel[card.status]}</Badge>
        <Button size="xs" variant="ghost" onClick={() => onOpenTask(task.id)}>
          <T>View</T>
        </Button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <AssigneeLabel task={task} members={members} me={snapshot.me} />
        <NextStepNote step={step} members={members} me={snapshot.me} />
        <OriginNote task={task} members={members} />
      </div>
      {card.returnReason !== null && card.status !== "done" ? (
        <p className="rounded-md bg-warning/8 px-2.5 py-1.5 text-xs text-warning-foreground">
          <T>
            Round <Var>{card.round + 1}</Var>, sent back: <Var>{card.returnReason}</Var>
          </T>
        </p>
      ) : null}
      {card.prUrl !== null || card.checks === "failing" ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          {card.prUrl && <PullRequestLink url={card.prUrl} title={card.prTitle} />}
          <ChecksMark checks={card.checks} withLabel />
        </div>
      ) : null}
      {note ? (
        <p className="text-sm whitespace-pre-wrap text-destructive-foreground">{note}</p>
      ) : null}
      <LanGroupTaskActions groupId={groupId} task={task} snapshot={snapshot} boardIndex={byId} />
    </div>
  );
}

function MemberEventLine({
  card,
  snapshot,
}: {
  readonly card: Extract<LanGroupMessageCard, { readonly type: "member-event" }>;
  readonly snapshot: LanGroupSnapshot;
}) {
  const gt = useGT();
  const line = memberEventLine(snapshot, card);
  const name = line !== null && "name" in line ? line.name : null;
  const text =
    line !== null && "text" in line
      ? line.text
      : card.event === "joined"
        ? name === null
          ? gt("Someone joined the group")
          : gt("{name} joined the group", { name })
        : card.event === "left"
          ? name === null
            ? gt("Someone left the group")
            : gt("{name} left the group", { name })
          : name === null
            ? gt("Someone was removed from the group")
            : gt("{name} was removed from the group", { name });
  return (
    <p className="flex items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground">
      {card.event === "joined" ? (
        <UserPlusIcon className="size-3.5" aria-hidden />
      ) : (
        <UserMinusIcon className="size-3.5" aria-hidden />
      )}
      {text}
    </p>
  );
}
