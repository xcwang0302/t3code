import type {
  BoardColumn,
  EnvironmentId,
  LanGroupAssistantView,
  LanGroupAttachment,
  LanGroupMessage,
  LanGroupMemberId,
  LanGroupSnapshot,
} from "@t3tools/contracts";

import { msg } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";
import { weekStartsOn } from "../../timestampFormat";
import { contentResources } from "../assistant/contentView.logic";
import {
  liveScope,
  periodWindow,
  shownOnBoard,
  awaitingAcceptance,
  finishedIn,
} from "../assistant/liveView.logic";
import { indexTasks } from "../board/lanGroupBoard.logic";
import { actorName } from "../shell/names";

export type LanGroupPersonalView = LanGroupAssistantView;

/**
 * Threads and the personal board are private to this computer: only the member who asked, on
 * their own full T3 Code (not the browser page or demo data), sees or uses these tools.
 */
export function mayUsePersonalTools(
  clientKind: "rpc" | "browser" | "fake",
  me: LanGroupMemberId,
  requesterId: LanGroupMemberId,
): boolean {
  return clientKind === "rpc" && me === requesterId;
}

export interface HandoffMaterial {
  readonly title: string;
  readonly text: string;
  /** Every file the pointed-at messages and task carry; none goes in unless the user picks it. */
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
}

type HandoffSnapshot = Pick<
  LanGroupSnapshot,
  "members" | "messages" | "tasks" | "requirements" | "pinnedMessages"
>;

/** Capture what the sender shared, not just the fallback line that introduces the view. */
export function sharedMaterial(
  snapshot: HandoffSnapshot,
  message: LanGroupMessage,
  now: number,
  resolve: MessageResolver = m,
): HandoffMaterial {
  const view = message.assistant;
  const title = message.share?.title ?? view?.title ?? "";
  const attachments = [...(message.attachments ?? [])];
  const parts = [message.text];
  if (view?.text) parts.push(view.text);
  if (view?.kind === "table" && view.columns && view.rows) {
    parts.push([view.columns, ...view.rows].map((row) => row.join("\t")).join("\n"));
  } else if (view?.kind === "prototype" && view.html) {
    parts.push(view.html);
  } else if (view?.kind === "resources") {
    const resources = contentResources(snapshot, view);
    const links = [
      ...resources.docs,
      ...resources.pullRequests,
      ...resources.pinned.flatMap((item) => item.links),
    ];
    parts.push(...links.map((link) => [link.title, link.url].filter(Boolean).join(" ")));
    for (const item of [...resources.pinned, ...resources.files])
      attachments.push(...item.attachments);
  } else if (view && ["board", "flow", "delivery", "workload", "report"].includes(view.kind)) {
    const byId = indexTasks(snapshot);
    const scope = liveScope(view, byId);
    if (scope.kind === "ok") {
      const window = periodWindow(view.period, now, weekStartsOn ?? 1);
      const statuses = {
        todo: resolve(msg("To do", { $context: "board column of work not started" })),
        doing: resolve(msg("In progress", { $context: "board column of work under way" })),
        review: resolve(msg("To review", { $context: "group board column awaiting acceptance" })),
        done: resolve(msg("Done", { $context: "board column of finished work" })),
      };
      const checks = {
        none: "",
        passing: resolve(msg("Checks passed")),
        failing: resolve(msg("Checks failed")),
        pending: resolve(msg("Checks running")),
      };
      const tasks =
        view.kind === "delivery"
          ? [...awaitingAcceptance(scope.tasks, byId), ...finishedIn(scope.tasks, byId, window)]
          : scope.tasks.filter((task) => shownOnBoard(task, byId, window));
      for (const task of tasks) {
        const requirement = task.requirementId && byId.requirements.get(task.requirementId);
        const progress = task.progress?.round === task.round ? task.progress : null;
        parts.push(
          [
            requirement?.title,
            task.title,
            actorName(snapshot.members, task.assignee, resolve),
            statuses[task.column],
            progress?.prUrl,
            progress && checks[progress.checks],
          ]
            .filter(Boolean)
            .join(" · "),
        );
        if (view.kind === "delivery" && progress) {
          if (progress.summary) parts.push(progress.summary);
          attachments.push(...progress.screenshots);
        }
      }
    }
  }
  return { title, text: parts.filter(Boolean).join("\n"), attachments };
}

/** The text and files a view points at: the AI's own summary when it wrote one, else the sources. */
export function handoffMaterial(
  snapshot: HandoffSnapshot,
  view: Omit<LanGroupPersonalView, "kind" | "requesterId">,
  resolve: MessageResolver = m,
  now = Date.now(),
): HandoffMaterial {
  const ids = new Set(view.messageIds ?? []);
  const messages = [...snapshot.messages, ...(snapshot.pinnedMessages ?? [])].filter((message) =>
    ids.delete(message.id),
  );
  const materials = messages.map((message) => ({
    ...sharedMaterial(snapshot, message, now, resolve),
    author: message.author,
  }));
  const task = snapshot.tasks.find((entry) => entry.id === view.taskId);
  const requirement = snapshot.requirements.find((entry) => entry.id === view.requirementId);
  const attachments = new Map<string, LanGroupAttachment>();
  for (const file of [
    ...materials.flatMap((entry) => entry.attachments),
    ...(task?.attachments ?? []),
  ]) {
    attachments.set(file.id, file);
  }
  const sourceText = [
    requirement ? [requirement.title, requirement.details].filter(Boolean).join("\n\n") : "",
    task
      ? [task.title, task.details, task.acceptanceCriteria.map((line) => `- ${line}`).join("\n")]
          .filter(Boolean)
          .join("\n\n")
      : "",
    materials
      .filter((message) => message.text.trim() !== "")
      .map((message) => `${actorName(snapshot.members, message.author, resolve)}: ${message.text}`)
      .join("\n\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
  const summary = view.text?.trim() ?? "";
  return {
    title:
      view.title?.trim() ||
      task?.title ||
      requirement?.title ||
      materials.find((entry) => entry.title)?.title ||
      "",
    text: summary === "" ? sourceText : summary,
    attachments: [...attachments.values()],
  };
}

/** Group text as a quote for the user to write under, the way shared text has always opened. */
export function handoffPrompt(title: string, text: string): string {
  const body = [title.trim(), text.trim()].filter(Boolean).join("\n\n");
  return body === "" ? "" : `${body.replace(/^/gm, "> ")}\n\n`;
}

/** Adds to a draft below what is already there, so text the user has not sent stays. */
export function appendToPrompt(existing: string, addition: string): string {
  const kept = existing.replace(/\s+$/, "");
  return kept === "" ? addition : `${kept}\n\n${addition}`;
}

const CARD_TITLE_MAX = 200;
const CARD_DETAILS_MAX = 50_000;

/** A personal card from group content; null when there is nothing to call it. */
export function personalCardInput(
  title: string,
  text: string,
): { readonly title: string; readonly details: string } | null {
  const name = (title.trim() || text.trim().split("\n", 1)[0]!.trim()).slice(0, CARD_TITLE_MAX);
  if (name === "") return null;
  return { title: name.trim(), details: text.trim().slice(0, CARD_DETAILS_MAX) };
}

interface CardLike {
  readonly environmentId: EnvironmentId;
  readonly column: BoardColumn;
  readonly archivedAt: string | null;
  readonly pinned: boolean;
  readonly updatedAt: string;
}

const COLUMN_RANK: Record<BoardColumn, number> = { doing: 0, review: 1, todo: 2, done: 3 };

/** This computer's unfinished cards, work under way first, then pinned, then most recent. */
export function openPersonalCards<T extends CardLike>(
  cards: ReadonlyArray<T>,
  environmentId: EnvironmentId,
  limit: number,
): T[] {
  return cards
    .filter(
      (card) =>
        card.environmentId === environmentId && card.archivedAt === null && card.column !== "done",
    )
    .toSorted(
      (a, b) =>
        COLUMN_RANK[a.column] - COLUMN_RANK[b.column] ||
        Number(b.pinned) - Number(a.pinned) ||
        b.updatedAt.localeCompare(a.updatedAt),
    )
    .slice(0, limit);
}

/** Threads on this computer to add to, most recently active first. */
export function recentThreads<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly archivedAt: string | null;
    readonly updatedAt: string;
  },
>(shells: ReadonlyArray<T>, environmentId: EnvironmentId, limit: number): T[] {
  return shells
    .filter((shell) => shell.environmentId === environmentId && shell.archivedAt === null)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}
