import type { LanGroupActor, LanGroupId, LanGroupMessage } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  KanbanSquareIcon,
  MessageSquareIcon,
  PinIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { useHtmlRenderTheme } from "../../hooks/useHtmlRenderTheme";
import { cn } from "../../lib/utils";
import { PullRequestLink } from "../board/LanGroupTaskMarks";
import { LanGroupMessageFiles } from "../shell/LanGroupFiles";
import { messageSnippet, requestMessageFocus } from "../shell/mentionAlerts";
import type { LanGroupBoardSelection } from "../slots";
import {
  type ContentSnapshot,
  contentResources,
  contentTable,
  type ContentViewRequest,
  type LinkResource,
  type ResourceSource,
} from "./contentView.logic";
import { prototypeDocument, prototypeThemeCss, sanitizePrototypeHtml } from "./prototypeHtml";
import { PinAction } from "./LanGroupPins";
import { LanGroupLiveView } from "./LanGroupLiveView";

export interface LanGroupContentViewProps {
  readonly groupId: LanGroupId;
  readonly snapshot: ContentSnapshot;
  readonly view: ContentViewRequest;
  readonly onOpenBoard: (selection: LanGroupBoardSelection) => void;
  /** The view is open in the large window rather than in the discussion. */
  readonly expanded: boolean;
}

/** Rows a table shows in the discussion until someone asks for all of them. */
const COMPACT_TABLE_ROWS = 5;
/** Items each resource list shows in the discussion until the view is opened large. */
const COMPACT_RESOURCES = 4;

/**
 * Content the group's assistant put in the discussion: a comparison table, a static prototype, or
 * the files, documents and pull requests behind some work. The other kinds are drawn elsewhere.
 */
export function LanGroupContentView(props: LanGroupContentViewProps) {
  switch (props.view.kind) {
    case "table":
      return <TableView {...props} />;
    case "prototype":
      return <PrototypeView {...props} />;
    case "resources":
      return <ResourcesView {...props} />;
    default:
      return null;
  }
}

function Notice({ children }: { readonly children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function ViewText({ text }: { readonly text: string | undefined }) {
  if (text === undefined || text.trim() === "") return null;
  // Plain text on purpose: Markdown would load the images the model names from other hosts.
  return <p className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</p>;
}

function useActorName(snapshot: ContentSnapshot) {
  const gt = useGT();
  return (actor: LanGroupActor) => {
    if (actor.type === "group-ai") return gt("Group AI");
    if (actor.type === "system") return null;
    const name = snapshot.members.find((member) => member.id === actor.memberId)?.name ?? "";
    return actor.type === "member-ai" ? gt("{name}'s AI", { name }) : name;
  };
}

/** The chat messages the view was made from, each a button back to where it was said. */
function SourceMessages({
  groupId,
  snapshot,
  view,
  onOpenBoard,
}: Omit<LanGroupContentViewProps, "expanded">) {
  const gt = useGT();
  const actorName = useActorName(snapshot);
  const wanted = new Set(view.messageIds ?? []);
  const messages = snapshot.messages.filter((message) => wanted.has(message.id));
  const requirement = snapshot.requirements.find((entry) => entry.id === view.requirementId);
  const missing = wanted.size - messages.length;
  if (messages.length === 0 && requirement === undefined && missing === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-xs text-muted-foreground">
        {gt("Based on", { $context: "followed by the messages a table or prototype came from" })}
      </span>
      {messages.map((message) => (
        <Button
          key={message.id}
          size="xs"
          variant="ghost-muted"
          onClick={() => requestMessageFocus(groupId, message.id)}
        >
          <MessageSquareIcon aria-hidden />
          {actorName(message.author) ?? gt("Message", { $context: "a chat message" })}
        </Button>
      ))}
      {requirement !== undefined ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => onOpenBoard({ type: "requirement", requirementId: requirement.id })}
        >
          <KanbanSquareIcon aria-hidden />
          {requirement.title}
        </Button>
      ) : null}
      {missing > 0 ? (
        <span className="text-xs text-muted-foreground">
          {gt(
            "{count, plural, =1 {and an earlier message no longer in the chat} other {and {count} earlier messages no longer in the chat}}",
            { count: missing },
          )}
        </span>
      ) : null}
    </div>
  );
}

function TableView({ groupId, snapshot, view, onOpenBoard, expanded }: LanGroupContentViewProps) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const table = contentTable(view);
  if (table === null) return <Notice>{gt("This table has nothing in it.")}</Notice>;
  const limit = expanded || showAll ? table.rows.length : COMPACT_TABLE_ROWS;
  const rows = table.rows.slice(0, limit);
  const toggleRow = (key: string) =>
    setOpenRows((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ViewText text={view.text} />
      <div
        className={cn(
          "min-w-0 overflow-auto rounded-lg border border-border bg-card",
          expanded && "max-h-[70dvh]",
        )}
      >
        <table className="w-full border-collapse text-sm">
          {view.title ? <caption className="sr-only">{view.title}</caption> : null}
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border">
              <th className="w-7 p-0">
                <span className="sr-only">
                  {gt("Expand", { $context: "table column of row toggles" })}
                </span>
              </th>
              {table.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className="px-2 py-1.5 text-left align-bottom text-xs font-medium text-muted-foreground"
                >
                  {column.text}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const open = openRows.has(row.key);
              return (
                <tr key={row.key} className="border-b border-border last:border-b-0">
                  <td className="w-7 p-0 pt-1 pl-1 align-top">
                    <Button
                      size="icon-micro"
                      variant="ghost-muted"
                      aria-expanded={open}
                      aria-label={open ? gt("Collapse row") : gt("Show the whole row")}
                      onClick={() => toggleRow(row.key)}
                    >
                      {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    </Button>
                  </td>
                  {row.cells.map((cell) => (
                    <td key={cell.key} className="min-w-24 px-2 py-1.5 align-top">
                      <div
                        className={cn("whitespace-pre-wrap wrap-anywhere", !open && "line-clamp-3")}
                      >
                        {cell.text}
                      </div>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {table.rows.length > limit ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="self-start"
          onClick={() => setShowAll(true)}
        >
          {gt("Show all {count} rows", { count: table.rows.length })}
        </Button>
      ) : null}
      <SourceMessages groupId={groupId} snapshot={snapshot} view={view} onOpenBoard={onOpenBoard} />
    </div>
  );
}

function PrototypeView({
  groupId,
  snapshot,
  view,
  onOpenBoard,
  expanded,
}: LanGroupContentViewProps) {
  const gt = useGT();
  const theme = useHtmlRenderTheme();
  const body = sanitizePrototypeHtml(view.html ?? "");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ViewText text={view.text} />
      {body === "" ? (
        <Notice>{gt("This prototype has nothing that can be shown safely.")}</Notice>
      ) : (
        <iframe
          title={view.title ?? gt("Prototype", { $context: "a static mockup of a screen" })}
          // No permissions at all: no scripts, forms, popups, navigation or same-origin access.
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={prototypeDocument(body, prototypeThemeCss(theme))}
          className={cn(
            "block w-full rounded-lg border border-border bg-background",
            expanded ? "h-[min(70dvh,40rem)]" : "h-80",
          )}
        />
      )}
      <Notice>
        {gt(
          "A static preview: scripts, links, forms and anything loaded from elsewhere are turned off.",
        )}
      </Notice>
      <SourceMessages groupId={groupId} snapshot={snapshot} view={view} onOpenBoard={onOpenBoard} />
    </div>
  );
}

/** Where a resource came from: back to the discussion, and to its task or requirement on the board. */
function SourceActions({
  groupId,
  snapshot,
  source,
  inChat,
  onOpenBoard,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: ContentSnapshot;
  readonly source: ResourceSource;
  readonly inChat: ReadonlySet<string>;
  readonly onOpenBoard: (selection: LanGroupBoardSelection) => void;
}) {
  const gt = useGT();
  const task = snapshot.tasks.find((entry) => entry.id === source.taskId);
  const requirement =
    task === undefined
      ? snapshot.requirements.find((entry) => entry.id === source.requirementId)
      : undefined;
  const messageId = source.messageId;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {messageId !== null && inChat.has(messageId) ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => requestMessageFocus(groupId, messageId)}
        >
          <MessageSquareIcon aria-hidden />
          {gt("Go to discussion", { $context: "jump to the chat message a file was shared in" })}
        </Button>
      ) : null}
      {task !== undefined ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="max-w-full"
          onClick={() => onOpenBoard({ type: "task", taskId: task.id })}
        >
          <KanbanSquareIcon aria-hidden />
          <span className="truncate">{task.title}</span>
        </Button>
      ) : requirement !== undefined ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="max-w-full"
          onClick={() => onOpenBoard({ type: "requirement", requirementId: requirement.id })}
        >
          <KanbanSquareIcon aria-hidden />
          <span className="truncate">{requirement.title}</span>
        </Button>
      ) : null}
    </span>
  );
}

function LinkRow({ link }: { readonly link: LinkResource }) {
  const gt = useGT();
  if (link.kind === "pull-request") {
    return <PullRequestLink url={link.url} title={link.title} className="text-sm" />;
  }
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-0 items-center gap-1.5 text-sm outline-none hover:underline focus-visible:underline"
    >
      <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />
      <span className="truncate">
        {link.title ?? (link.kind === "feishu" ? gt("Feishu document") : link.url)}
      </span>
    </a>
  );
}

function Section({
  title,
  count,
  expanded,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  if (count === 0) return null;
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h4 className="flex items-center gap-1.5 text-xs font-medium">
        {title}
        <span className="rounded-full bg-secondary px-1.5 text-2xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      </h4>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {children}
      </ul>
      {!expanded && count > COMPACT_RESOURCES ? (
        <Notice>{gt("{count} more", { count: count - COMPACT_RESOURCES })}</Notice>
      ) : null}
    </section>
  );
}

function PinnedContent({
  message,
  groupId,
  snapshot,
  onOpenBoard,
}: Pick<LanGroupContentViewProps, "groupId" | "snapshot" | "onOpenBoard"> & {
  readonly message: LanGroupMessage;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const view = message.assistant;
  const visible =
    view &&
    view.kind !== "resources" &&
    view.kind !== "pin" &&
    view.kind !== "personal-board" &&
    view.kind !== "handoff";
  if (!visible && !message.share && message.text.length <= 80) return null;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-primary">{gt("Show shared text")}</summary>
      {open && (
        <div className="mt-2 min-w-0">
          {visible ? (
            view.kind === "table" || view.kind === "prototype" ? (
              <LanGroupContentView
                groupId={groupId}
                snapshot={snapshot}
                view={view}
                onOpenBoard={onOpenBoard}
                expanded
              />
            ) : (
              <LanGroupLiveView
                groupId={groupId}
                snapshot={snapshot}
                view={view}
                onOpenBoard={onOpenBoard}
                expanded
              />
            )
          ) : (
            <ViewText text={message.text} />
          )}
        </div>
      )}
    </details>
  );
}

function ResourcesView({
  groupId,
  snapshot,
  view,
  onOpenBoard,
  expanded,
}: LanGroupContentViewProps) {
  const gt = useGT();
  const resolve = useMessages();
  const actorName = useActorName(snapshot);
  const resources = contentResources(snapshot, view);
  const inChat = new Set<string>(snapshot.messages.map((message) => message.id));
  const shown = <T,>(items: ReadonlyArray<T>) =>
    expanded ? items : items.slice(0, COMPACT_RESOURCES);
  const source = (entry: ResourceSource) => (
    <SourceActions
      groupId={groupId}
      snapshot={snapshot}
      source={entry}
      inChat={inChat}
      onOpenBoard={onOpenBoard}
    />
  );
  const empty =
    resources.pinned.length +
      resources.files.length +
      resources.docs.length +
      resources.pullRequests.length ===
    0;
  const pinnedFrom = (message: LanGroupMessage) => {
    const name = actorName(message.author);
    return name === null ? null : gt("From {name}", { name });
  };
  const linkItems = (links: ReadonlyArray<LinkResource>) =>
    shown(links).map((link) => (
      <li key={link.key} className="flex min-w-0 flex-col gap-0.5 px-2.5 py-1.5">
        <LinkRow link={link} />
        {source(link.source)}
      </li>
    ));
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ViewText text={view.text} />
      {empty ? (
        <Notice>{gt("No files, documents or pull requests have been shared here yet.")}</Notice>
      ) : null}
      <Section
        title={gt("Pinned", { $context: "pinned group resources" })}
        count={resources.pinned.length}
        expanded={expanded}
      >
        {shown(resources.pinned).map(({ message, attachments, links }) => (
          <li key={message.id} className="flex min-w-0 flex-col gap-1.5 px-2.5 py-2">
            <div className="flex min-w-0 items-start gap-1.5 text-sm">
              <PinIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {message.share?.title ??
                  message.assistant?.title ??
                  messageSnippet(message, resolve)}
              </span>
              <PinAction groupId={groupId} snapshot={snapshot} message={message} />
            </div>
            <PinnedContent
              groupId={groupId}
              snapshot={snapshot}
              message={message}
              onOpenBoard={onOpenBoard}
            />
            {attachments.length > 0 ? (
              <LanGroupMessageFiles groupId={groupId} attachments={attachments} />
            ) : null}
            {links.map((link) => (
              <LinkRow key={link.key} link={link} />
            ))}
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              {pinnedFrom(message) !== null ? (
                <span className="text-xs text-muted-foreground">{pinnedFrom(message)}</span>
              ) : null}
              {source({ messageId: message.id, taskId: null, requirementId: null })}
            </span>
          </li>
        ))}
      </Section>
      <Section
        title={gt("Files", { $context: "files shared in a group" })}
        count={resources.files.length}
        expanded={expanded}
      >
        {shown(resources.files).map((group) => (
          <li key={group.key} className="flex min-w-0 flex-col gap-1.5 px-2.5 py-2">
            <LanGroupMessageFiles groupId={groupId} attachments={group.attachments} />
            {source(group.source)}
          </li>
        ))}
      </Section>
      <Section
        title={gt("Documents", { $context: "links to documents a group uses" })}
        count={resources.docs.length}
        expanded={expanded}
      >
        {linkItems(resources.docs)}
      </Section>
      <Section
        title={gt("Pull requests")}
        count={resources.pullRequests.length}
        expanded={expanded}
      >
        {linkItems(resources.pullRequests)}
      </Section>
    </div>
  );
}
