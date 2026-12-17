import {
  type LanGroupAttachment,
  lanGroupInheritedDocLinks,
  type LanGroupMessage,
  type LanGroupMessageId,
  type LanGroupRequirement,
  lanGroupRequirementArchived,
  type LanGroupRequirementId,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupTaskArchived,
  type LanGroupTaskId,
} from "@t3tools/contracts";

import { indexTasks, isDocUrl } from "../board/lanGroupBoard.logic";

/**
 * The fields of the assistant's view this file reads. The contract's `LanGroupAssistantView`
 * carries more and is assignable to this.
 */
export interface ContentViewRequest {
  readonly kind: string;
  readonly requirementId?: string | undefined;
  readonly taskId?: string | undefined;
  readonly messageIds?: ReadonlyArray<string> | undefined;
  readonly title?: string | undefined;
  readonly text?: string | undefined;
  readonly columns?: ReadonlyArray<string> | undefined;
  readonly rows?: ReadonlyArray<ReadonlyArray<string>> | undefined;
  readonly html?: string | undefined;
}

/** The snapshot with the pinned messages the host sends alongside, when it does. */
export type ContentSnapshot = LanGroupSnapshot;
type ResourceSnapshot = Pick<
  LanGroupSnapshot,
  "members" | "requirements" | "tasks" | "messages" | "pinnedMessages"
>;

interface Keyed {
  readonly key: string;
  readonly text: string;
}

export interface ContentTable {
  readonly columns: ReadonlyArray<Keyed>;
  /** Each row has one cell per column. */
  readonly rows: ReadonlyArray<{ readonly key: string; readonly cells: ReadonlyArray<Keyed> }>;
}

/** The view's table with every row cut or padded to the columns; null when there is none. */
export function contentTable(view: ContentViewRequest): ContentTable | null {
  const columns = (view.columns ?? []).map((text, index) => ({ key: `c${index}`, text }));
  const rows = (view.rows ?? []).map((row, index) => ({
    key: `r${index}`,
    cells: columns.map((column, at) => ({ key: column.key, text: row[at] ?? "" })),
  }));
  return columns.length === 0 || rows.length === 0 ? null : { columns, rows };
}

/** Where a resource was shared: the message to jump back to, and the task or requirement it is on. */
export interface ResourceSource {
  readonly messageId: LanGroupMessageId | null;
  readonly taskId: LanGroupTaskId | null;
  readonly requirementId: LanGroupRequirementId | null;
}

export interface FileGroup {
  readonly key: string;
  readonly source: ResourceSource;
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
}

export type LinkKind = "feishu" | "doc" | "pull-request";

export interface LinkResource {
  readonly key: string;
  readonly kind: LinkKind;
  readonly url: string;
  /** The title the board gave it; null for a link only seen in a message. */
  readonly title: string | null;
  readonly source: ResourceSource;
}

export interface PinnedResource {
  readonly message: LanGroupMessage;
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
  readonly links: ReadonlyArray<LinkResource>;
}

export interface ContentResources {
  readonly pinned: ReadonlyArray<PinnedResource>;
  readonly files: ReadonlyArray<FileGroup>;
  readonly docs: ReadonlyArray<LinkResource>;
  readonly pullRequests: ReadonlyArray<LinkResource>;
}

const FEISHU_HOSTS = ["feishu.cn", "feishu.net", "larksuite.com", "larkoffice.com"];
const GITHUB_PULL = /^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/;
const MESSAGE_LINK = /https?:\/\/[^\s<>"'`()（）[\]{}【】「」『』《》，。；！？、]+/gi;

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** A Feishu or Lark document, a GitHub pull request, or null for any other link. */
function linkKind(url: string): Exclude<LinkKind, "doc"> | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (FEISHU_HOSTS.some((domain) => hostIs(host, domain))) return "feishu";
  if (host === "github.com" && GITHUB_PULL.test(parsed.pathname)) return "pull-request";
  return null;
}

/** The Feishu and GitHub pull request links a message's text carries, in order, once each. */
export function messageLinks(
  text: string,
): Array<{ readonly url: string; readonly kind: LinkKind }> {
  const found: Array<{ readonly url: string; readonly kind: LinkKind }> = [];
  for (const [match] of text.matchAll(MESSAGE_LINK)) {
    const url = match.replace(/[.,:;!?]+$/, "");
    const kind = linkKind(url);
    if (kind !== null && isDocUrl(url) && !found.some((entry) => entry.url === url)) {
      found.push({ url, kind });
    }
  }
  return found;
}

/** Comparable form of a link: trailing slash and fragment do not make it another document. */
const linkKey = (url: string) => {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.href.replace(/\/$/, "");
  } catch {
    return url;
  }
};

interface Scope {
  readonly requirementIds: ReadonlySet<string>;
  readonly taskIds: ReadonlySet<string>;
  readonly messageIds: ReadonlySet<string>;
}

/**
 * What the view is limited to, its requirement with its sub-requirements and their tasks, its task
 * with the tasks its AI handed out, and the messages it names; null when it names none of these.
 */
function resourceScope(snapshot: ResourceSnapshot, view: ContentViewRequest): Scope | null {
  const requirementIds = new Set<string>();
  const taskIds = new Set<string>();
  const messageIds = new Set<string>(view.messageIds ?? []);
  if (view.requirementId !== undefined) {
    requirementIds.add(view.requirementId);
    for (const entry of snapshot.requirements) {
      if (entry.parentId === view.requirementId) requirementIds.add(entry.id);
    }
    for (const task of snapshot.tasks) {
      if (task.requirementId !== null && requirementIds.has(task.requirementId)) {
        taskIds.add(task.id);
      }
    }
  }
  if (view.taskId !== undefined) {
    taskIds.add(view.taskId);
    for (const task of snapshot.tasks) {
      if (task.origin?.parentTaskId === view.taskId) taskIds.add(task.id);
    }
  }
  if (requirementIds.size === 0 && taskIds.size === 0 && messageIds.size === 0) return null;
  for (const entry of snapshot.requirements) {
    if (requirementIds.has(entry.id) && entry.sourceMessageId !== null) {
      messageIds.add(entry.sourceMessageId);
    }
  }
  for (const task of snapshot.tasks) {
    if (taskIds.has(task.id) && task.sourceMessageId !== null) messageIds.add(task.sourceMessageId);
  }
  for (const message of snapshot.messages) {
    const card = message.card;
    if (card?.type === "task-progress" && taskIds.has(card.taskId)) messageIds.add(message.id);
    const shared = message.share?.requirementId;
    if (shared !== undefined && requirementIds.has(shared)) messageIds.add(message.id);
  }
  return { requirementIds, taskIds, messageIds };
}

const messageSource = (message: LanGroupMessage): ResourceSource => ({
  messageId: message.id,
  taskId: message.card?.type === "task-progress" ? message.card.taskId : null,
  requirementId: message.share?.requirementId ?? null,
});

const taskSource = (task: LanGroupTask): ResourceSource => ({
  messageId: task.sourceMessageId,
  taskId: task.id,
  requirementId: task.requirementId,
});

const requirementSource = (requirement: LanGroupRequirement): ResourceSource => ({
  messageId: requirement.sourceMessageId,
  taskId: null,
  requirementId: requirement.id,
});

const sourceKey = (source: ResourceSource) =>
  source.messageId !== null
    ? `message:${source.messageId}`
    : source.taskId !== null
      ? `task:${source.taskId}`
      : `requirement:${source.requirementId ?? ""}`;

/**
 * The files, documents, Feishu links and pull requests the group can see, for the view's scope:
 * pinned messages first, then the rest newest first. Each file and link shows once, pinned before
 * anywhere else. Archived work only shows when the view names it.
 */
export function contentResources(
  snapshot: ResourceSnapshot,
  view: ContentViewRequest,
): ContentResources {
  const scope = resourceScope(snapshot, view);
  const byId = indexTasks(snapshot);
  const requirementShown = (entry: LanGroupRequirement) =>
    scope === null
      ? !lanGroupRequirementArchived(entry.id, byId)
      : scope.requirementIds.has(entry.id);
  const taskShown = (task: LanGroupTask) =>
    scope === null ? !lanGroupTaskArchived(task, byId) : scope.taskIds.has(task.id);
  const messageShown = (message: LanGroupMessage) =>
    scope === null || scope.messageIds.has(message.id);

  const seenFiles = new Set<string>();
  const seenLinks = new Set<string>();
  const freshFiles = (attachments: ReadonlyArray<LanGroupAttachment>) =>
    attachments.filter((attachment) => {
      if (seenFiles.has(attachment.id)) return false;
      seenFiles.add(attachment.id);
      return true;
    });
  const link = (
    url: string,
    kind: LinkKind,
    title: string | null,
    source: ResourceSource,
  ): LinkResource | null => {
    const key = linkKey(url);
    if (!isDocUrl(url) || seenLinks.has(key)) return null;
    seenLinks.add(key);
    return { key, kind, url, title, source };
  };
  const linksOf = (message: LanGroupMessage) =>
    messageLinks(message.text).flatMap(
      ({ url, kind }) => link(url, kind, null, messageSource(message)) ?? [],
    );

  const pinned: Array<PinnedResource> = [];
  const pinnedIds = new Set<string>();
  for (const message of snapshot.pinnedMessages ?? []) {
    if (pinnedIds.has(message.id) || !messageShown(message)) continue;
    pinnedIds.add(message.id);
    pinned.push({
      message,
      attachments: freshFiles(message.attachments ?? []),
      links: linksOf(message),
    });
  }

  const messages = snapshot.messages.filter(
    (message) => !pinnedIds.has(message.id) && messageShown(message),
  );
  const tasks = snapshot.tasks.filter(taskShown);
  const requirements = snapshot.requirements.filter(requirementShown);

  const files: Array<FileGroup> = [];
  const addFiles = (source: ResourceSource, attachments: ReadonlyArray<LanGroupAttachment>) => {
    const fresh = freshFiles(attachments);
    if (fresh.length === 0) return;
    const key = sourceKey(source);
    const known = files.findIndex((group) => group.key === key);
    if (known === -1) {
      files.push({ key, source, attachments: fresh });
    } else {
      const group = files[known]!;
      files[known] = {
        key,
        source: {
          messageId: group.source.messageId,
          taskId: group.source.taskId ?? source.taskId,
          requirementId: group.source.requirementId ?? source.requirementId,
        },
        attachments: [...group.attachments, ...fresh],
      };
    }
  };
  for (const message of messages.toReversed()) {
    addFiles(messageSource(message), message.attachments ?? []);
  }
  for (const task of tasks) {
    addFiles(taskSource(task), [
      ...(task.attachments ?? []),
      ...(task.progress?.screenshots ?? []),
    ]);
  }

  const docs: Array<LinkResource> = [];
  const pullRequests: Array<LinkResource> = [];
  const place = (entry: LinkResource | null) => {
    if (entry !== null) (entry.kind === "pull-request" ? pullRequests : docs).push(entry);
  };
  for (const task of tasks) {
    const url = task.progress?.prUrl;
    if (url) place(link(url, "pull-request", task.progress?.prTitle ?? null, taskSource(task)));
  }
  for (const entry of requirements) {
    for (const doc of entry.docLinks) {
      place(link(doc.url, linkKind(doc.url) ?? "doc", doc.title, requirementSource(entry)));
    }
  }
  for (const task of tasks) {
    const inherited =
      view.taskId === task.id
        ? lanGroupInheritedDocLinks({ type: "task", taskId: task.id }, byId).map(
            (entry) => entry.link,
          )
        : [];
    for (const doc of [...inherited, ...task.docLinks]) {
      place(link(doc.url, linkKind(doc.url) ?? "doc", doc.title, taskSource(task)));
    }
  }
  for (const message of messages.toReversed()) {
    for (const entry of linksOf(message)) place(entry);
  }

  return { pinned, files, docs, pullRequests };
}
