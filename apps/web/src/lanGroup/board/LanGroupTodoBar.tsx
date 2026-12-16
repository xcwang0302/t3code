import {
  type LanGroupId,
  type LanGroupSnapshot,
  lanGroupBoardIndex,
  lanGroupRequirementPath,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  BotIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  ListChecksIcon,
  ListTodoIcon,
  PencilIcon,
} from "lucide-react";

import { requestMessageFocus } from "../shell/mentionAlerts";
import type { LanGroupBoardSelection } from "../slots";
import { type TodoItem, todoItems } from "./lanGroupBoard.logic";
import { usePendingAiRequests } from "./localAi";

/** What waits for me in the group, with the AI requests waiting on this machine. */
export function useTodoItems(snapshot: LanGroupSnapshot | null): ReadonlyArray<TodoItem> {
  const pending = usePendingAiRequests();
  return snapshot === null ? [] : todoItems(snapshot, pending);
}

/** A card the chat holds opens there; reviews and tasks open on the board. */
function openTodo(
  groupId: LanGroupId,
  snapshot: LanGroupSnapshot,
  item: TodoItem,
  onOpen: (selection: LanGroupBoardSelection) => void,
) {
  if (item.kind === "whole-review") {
    onOpen({ type: "review", requirementId: item.requirementId });
    return;
  }
  if (item.kind === "review" || item.kind === "task") {
    onOpen({ type: "task", taskId: item.taskId });
    return;
  }
  const card = snapshot.messages.find(({ card }) => {
    switch (item.kind) {
      case "draft":
        return card?.type === "task-draft" && card.draftId === item.draftId;
      case "request":
        return (
          card?.type === "job-request" &&
          card.jobId === item.jobId &&
          card.requestId === item.requestId
        );
      case "action":
        return card?.type === "ai-action" && card.actionId === item.actionId;
      case "change":
        return card?.type === "task-change" && card.proposalId === item.proposalId;
      case "approve":
        return card?.type === "task-progress" && card.taskId === item.taskId;
    }
  });
  if (card !== undefined) requestMessageFocus(groupId, card.id);
  else if (item.kind === "approve" && item.selection) onOpen(item.selection);
  else if (item.kind !== "draft" && item.kind !== "action")
    onOpen({ type: "task", taskId: item.taskId });
}

const todoKey = (item: TodoItem) =>
  item.kind === "draft"
    ? item.draftId
    : item.kind === "action"
      ? item.actionId
      : item.kind === "request"
        ? `request:${item.jobId}:${item.requestId}`
        : item.kind === "change"
          ? item.proposalId
          : item.kind === "whole-review"
            ? `whole-review:${item.requirementId}`
            : `${item.kind}:${item.taskId}`;

/**
 * "Waiting for you" on the activity page: jobs my AI waits for my yes on, AI requests and task
 * changes I settle, reviews for me (a whole review opens on its page), drafts I confirm as the
 * owner, and my own tasks that can start. A click goes to the card in the chat or to the board.
 */
export function LanGroupTodoList({
  groupId,
  snapshot,
  items,
  onOpen,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly items: ReadonlyArray<TodoItem>;
  readonly onOpen: (selection: LanGroupBoardSelection) => void;
}) {
  const gt = useGT();
  const index = lanGroupBoardIndex(snapshot);
  return (
    <ul className="overflow-hidden rounded-lg border border-border bg-card">
      {items.map((item) => {
        const Icon =
          item.kind === "approve" || item.kind === "request"
            ? BotIcon
            : item.kind === "change" || item.kind === "action"
              ? PencilIcon
              : item.kind === "review" || item.kind === "whole-review"
                ? ClipboardCheckIcon
                : item.kind === "draft"
                  ? ListChecksIcon
                  : ListTodoIcon;
        const label =
          item.kind === "approve"
            ? gt("Accept “{title}” for your AI", { title: item.title })
            : item.kind === "request"
              ? gt("Answer the AI working on “{title}”", { title: item.title })
              : item.kind === "change" || item.kind === "action"
                ? gt("Decide on a change to “{title}”", { title: item.title })
                : item.kind === "review"
                  ? gt("Review “{title}”", { title: item.title })
                  : item.kind === "whole-review"
                    ? gt("Review “{title}” as a whole", { title: item.title })
                    : item.kind === "draft"
                      ? gt("Confirm the draft “{title}”", { title: item.title })
                      : item.failed
                        ? gt("Failed: “{title}”", { title: item.title })
                        : gt("Do “{title}”", { title: item.title });
        const taskId = "taskId" in item ? item.taskId : null;
        const where =
          taskId === null
            ? null
            : lanGroupRequirementPath(index.tasks.get(taskId)?.requirementId ?? null, index);
        const failed = item.kind === "task" && item.failed === true;
        return (
          <li key={todoKey(item)} className="border-t border-border first:border-t-0">
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => openTodo(groupId, snapshot, item, onOpen)}
            >
              <span
                className={
                  failed
                    ? "grid size-7 shrink-0 place-items-center rounded-full bg-destructive/12 text-destructive-foreground"
                    : "grid size-7 shrink-0 place-items-center rounded-full bg-warning/16 text-warning-foreground"
                }
              >
                <Icon aria-hidden className="size-3.5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium wrap-anywhere">{label}</span>
                {where ? (
                  <span className="truncate text-xs text-muted-foreground">{where}</span>
                ) : null}
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
