import {
  type LanGroupId,
  type LanGroupMemberId,
  type LanGroupSnapshot,
  lanGroupBoardIndex,
  lanGroupRequirementPath,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, TriangleAlertIcon, WorkflowIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import type { TodoItem } from "../board/lanGroupBoard.logic";
import { LanGroupTodoList } from "../board/LanGroupTodoBar";
import type { LanGroupBoardSelection } from "../slots";
import { type AttentionItem, type FeedItem, groupActivity } from "./activity.logic";
import { messageSnippet, requestMessageFocus } from "./mentionAlerts";
import { actorName, memberName } from "./names";

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

const rowClass =
  "flex w-full cursor-pointer items-start gap-3 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const hintClass =
  "flex cursor-pointer items-start gap-2 rounded-md px-1 text-start text-xs leading-relaxed text-muted-foreground wrap-anywhere outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Tasks a stuck one holds up that are named; the count says the rest. */
const HOLDS_NAMED = 3;

/**
 * The group's 动态 page: what waits for me, work that stopped, then the latest changes. Each row
 * opens the task or requirement on the board, or the message in the chat.
 */
export function LanGroupActivity({
  groupId,
  snapshot,
  todos,
  onOpen,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly todos: ReadonlyArray<TodoItem>;
  readonly onOpen: (selection: LanGroupBoardSelection) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}Z`);
  const { attention, warnings, recent, parallel } = groupActivity(snapshot, todos);
  const index = lanGroupBoardIndex(snapshot);
  const where = (requirementId: string | null) => lanGroupRequirementPath(requirementId, index);
  const name = (memberId: LanGroupMemberId) => memberName(snapshot.members, memberId, m);

  const attentionTitle = ({ kind, task }: AttentionItem) => {
    switch (kind) {
      case "failed":
        return gt("“{title}” failed", { title: task.title });
      case "declined":
        return gt("“{title}” was declined", { title: task.title });
      case "returned":
        return gt("“{title}” went back for rework", { title: task.title });
      case "checks":
        return gt("“{title}” was delivered, but its checks failed", { title: task.title });
      case "cannot-start":
        return gt("“{title}” can't start: whoever it's for left or no longer offers their AI", {
          title: task.title,
        });
    }
  };
  const holdsText = (holds: AttentionItem["holds"]) => {
    if (holds.length === 0) return null;
    const shown = holds.slice(0, HOLDS_NAMED).map((task) => `“${task.title}”`);
    const titles =
      new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(shown) +
      (holds.length > HOLDS_NAMED ? "…" : "");
    return gt("{count, plural, one {Holds up {titles}} other {Holds up {count} tasks: {titles}}}", {
      count: holds.length,
      titles,
    });
  };

  const feedText = (item: FeedItem): { title: string; detail: string | null } => {
    switch (item.kind) {
      case "done":
        return {
          title: gt("“{title}” is done", { title: item.task.title }),
          detail: where(item.task.requirementId),
        };
      case "delivered":
        return {
          title: gt("“{title}” was delivered for review", { title: item.task.title }),
          detail: where(item.task.requirementId),
        };
      case "task":
        return {
          title: gt("{name} added the task “{title}”", {
            name: name(item.task.requestedBy),
            title: item.task.title,
          }),
          detail: null,
        };
      case "requirement":
        return {
          title: gt("{name} added the requirement “{title}”", {
            name: name(item.requirement.requestedBy),
            title: item.requirement.title,
          }),
          detail: null,
        };
      case "share":
        return {
          title: gt("{name} shared “{title}”", {
            name: actorName(snapshot.members, item.message.author, m),
            title: item.message.share?.title ?? "",
          }),
          detail: messageSnippet(item.message, m) || null,
        };
      case "mention":
        return {
          title: gt("{name} mentioned you", {
            name: actorName(snapshot.members, item.message.author, m),
          }),
          detail: messageSnippet(item.message, m) || null,
        };
      case "files":
        return {
          title: gt("{name} shared files", {
            name: actorName(snapshot.members, item.message.author, m),
          }),
          detail: messageSnippet(item.message, m) || null,
        };
    }
  };
  const openFeed = (item: FeedItem) => {
    if ("message" in item) requestMessageFocus(groupId, item.message.id);
    else if ("requirement" in item) {
      onOpen({ type: "requirement", requirementId: item.requirement.id });
    } else onOpen({ type: "task", taskId: item.task.id });
  };

  if (todos.length === 0 && attention.length === 0 && recent.length === 0) {
    return (
      <p className="m-auto p-6 text-center text-sm text-muted-foreground">
        <T>Nothing has happened in this group yet.</T>
      </p>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-3 py-4 sm:px-4">
        {todos.length > 0 ? (
          <Section
            title={gt("Waiting for you", {
              $context: "things in a LAN group the user must act on",
            })}
          >
            <LanGroupTodoList groupId={groupId} snapshot={snapshot} items={todos} onOpen={onOpen} />
            {warnings.map((item) => {
              const holds = holdsText(item.holds);
              return (
                <button
                  key={item.task.id}
                  type="button"
                  className={hintClass}
                  onClick={() => onOpen({ type: "task", taskId: item.task.id })}
                >
                  <TriangleAlertIcon
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-destructive-foreground"
                  />
                  <span>
                    <span className="font-medium text-foreground">{attentionTitle(item)}</span>
                    {holds ? ` · ${holds}` : null}
                  </span>
                </button>
              );
            })}
            {parallel && (
              <button
                type="button"
                className={hintClass}
                onClick={() => onOpen({ type: "requirement", requirementId: parallel.next.id })}
              >
                <WorkflowIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
                {gt("You can review “{ready}” now. “{next}” also depends on “{other}”.", {
                  ready: parallel.ready.title,
                  next: parallel.next.title,
                  other: parallel.other.title,
                })}
              </button>
            )}
          </Section>
        ) : null}
        {attention.length > 0 ? (
          <Section
            title={gt("Needs attention", { $context: "LAN group work that failed or went back" })}
          >
            <ul className="overflow-hidden rounded-lg border border-border bg-card">
              {attention.map((item) => {
                const { kind, task } = item;
                const detail =
                  kind === "returned"
                    ? task.returnReason
                    : kind === "cannot-start"
                      ? where(task.requirementId)
                      : (task.progress?.summary ?? where(task.requirementId));
                const holds = holdsText(item.holds);
                return (
                  <li key={task.id} className="border-t border-border first:border-t-0">
                    <button
                      type="button"
                      className={cn(rowClass, "items-center px-3 py-2.5")}
                      onClick={() => onOpen({ type: "task", taskId: task.id })}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-destructive/12 text-destructive-foreground">
                        <TriangleAlertIcon aria-hidden className="size-3.5" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm font-medium wrap-anywhere">
                          {attentionTitle(item)}
                        </span>
                        {holds ? (
                          <span className="text-xs font-medium text-destructive-foreground wrap-anywhere">
                            {holds}
                          </span>
                        ) : null}
                        {detail ? (
                          <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
                            {detail}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
        {recent.length > 0 ? (
          <Section title={gt("Recent activity", { $context: "latest changes in a LAN group" })}>
            <ul>
              {recent.map((item) => {
                const { title, detail } = feedText(item);
                const key =
                  "requirement" in item
                    ? `requirement:${item.requirement.id}`
                    : "message" in item
                      ? `message:${item.message.id}`
                      : `${item.kind}:${item.task.id}`;
                return (
                  <li key={key} className="border-t border-border first:border-t-0">
                    <button
                      type="button"
                      className={cn(rowClass, "rounded-md px-1 py-2.5")}
                      onClick={() => openFeed(item)}
                    >
                      <time
                        dateTime={item.at}
                        className="w-16 shrink-0 pt-px text-xs text-muted-foreground tabular-nums sm:w-20"
                      >
                        {formatDayAwareTimestamp(item.at, timestampFormat, nowMs, undefined, m)}
                      </time>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm wrap-anywhere">{title}</span>
                        {detail ? (
                          <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
                            {detail}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
      </div>
    </div>
  );
}
