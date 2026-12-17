import type {
  LanGroupActor,
  LanGroupId,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupSnapshot,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { BotIcon, CheckCheckIcon, ReplyIcon, UserRoundIcon } from "lucide-react";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { chatRows } from "../ai/cards.logic";
import { LanGroupMessageCardView } from "../ai/LanGroupMessageCardView";
import { LanGroupProgressSummary } from "../ai/LanGroupProgressSummary";
import { LanGroupAssistantCard } from "../assistant/LanGroupAssistantCard";
import { PinAction } from "../assistant/LanGroupPins";
import { indexTasks } from "../board/lanGroupBoard.logic";
import { getLanGroupClient, sendLanGroupCommand } from "../client/hooks";
import { LanGroupPrivateRequest } from "../personal/LanGroupPrivateRequest";
import { sharedMaterial } from "../personal/personalTools.logic";
import { mentionsMember, type LanGroupViewState } from "../client/reduce";
import type { LanGroupBoardSelection } from "../slots";
import {
  joinSeqs,
  messageReaders,
  readCount,
  readerLabels,
  readSeqToMark,
  seenUpTo,
} from "./chatRead";
import { LanGroupComposer } from "./LanGroupComposer";
import { LanGroupDraftFromShare } from "./LanGroupDraftFromShare";
import { LanGroupMessageFiles } from "./LanGroupFiles";
import { LanGroupMarkdown } from "./LanGroupMarkdown";
import { LanGroupSharedMessage } from "./LanGroupSharedMessage";
import { mentionCandidates, mentionKey, type MentionCandidate } from "./mentions";
import { actorName } from "./names";

const NEAR_BOTTOM_PX = 80;
const QUOTE_LENGTH = 80;

function subscribeAttention(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
  };
}

const readAttention = () => document.visibilityState === "visible" && document.hasFocus();

const isMine = (message: LanGroupMessage, snapshot: LanGroupSnapshot) =>
  message.author.type === "member" && message.author.memberId === snapshot.me;

function ActorGlyph({ actor }: { readonly actor: LanGroupActor }) {
  return actor.type === "group-ai" || actor.type === "member-ai" ? (
    <BotIcon aria-hidden className="size-3.5 text-primary" />
  ) : (
    <UserRoundIcon aria-hidden className="size-3.5" />
  );
}

interface ReadLineProps {
  readonly message: LanGroupMessage;
  readonly snapshot: LanGroupSnapshot;
  readonly joins: ReadonlyMap<LanGroupMemberId, number>;
}

/** Who has read the message and who has not; only built while its tooltip is open. */
function ReaderNames({ message, snapshot, joins }: ReadLineProps) {
  const gt = useGT();
  const locale = useLocale();
  const { read, unread } = messageReaders(snapshot.members, snapshot.me, message.seq, joins);
  const labels = readerLabels(snapshot.members);
  const names = (members: ReadonlyArray<LanGroupMember>) =>
    new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(
      members.map((member) => labels.get(member.id) ?? member.name),
    );
  return unread.length === 0
    ? gt("Read by {readers}", { readers: names(read) })
    : read.length === 0
      ? gt("Not read by {unread}", { unread: names(unread) })
      : gt("Read by {readers} · Not read by {unread}", {
          readers: names(read),
          unread: names(unread),
        });
}

/** Under a message I sent: how many of the other people have read it, and who, on hover. */
function ReadLine({ message, snapshot, joins }: ReadLineProps) {
  const gt = useGT();
  const hasAudience = snapshot.members.some(
    (member) => member.id !== snapshot.me && message.seq > (joins.get(member.id) ?? 0),
  );
  if (!hasAudience) return null;
  const count = readCount(snapshot.members, snapshot.me, message.seq, joins);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <CheckCheckIcon aria-hidden className="size-3.5" />
        {gt("{count} read", {
          count,
          $context: "how many other people in a LAN group have read a message I sent",
        })}
      </TooltipTrigger>
      <TooltipPopup side="top">
        <ReaderNames message={message} snapshot={snapshot} joins={joins} />
      </TooltipPopup>
    </Tooltip>
  );
}

function ChatMessage({
  groupId,
  message,
  snapshot,
  view,
  candidates,
  parent,
  time,
  highlighted,
  joins,
  onReply,
  onOpenTask,
  onOpenBoard,
}: {
  readonly onOpenBoard?: ((selection: LanGroupBoardSelection) => void) | undefined;
  readonly groupId: LanGroupId;
  readonly message: LanGroupMessage;
  readonly snapshot: LanGroupSnapshot;
  readonly view: LanGroupViewState;
  readonly candidates: ReadonlyArray<MentionCandidate>;
  readonly parent: LanGroupMessage | null;
  readonly time: string;
  readonly highlighted: boolean;
  readonly joins: ReadonlyMap<LanGroupMemberId, number>;
  readonly onReply: () => void;
  readonly onOpenTask: (taskId: LanGroupTaskId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const mine = isMine(message, snapshot);
  const mentionsMe = !mine && mentionsMember(message, snapshot.me);
  const card =
    message.card === null ? null : (
      <LanGroupMessageCardView
        groupId={groupId}
        card={message.card}
        onOpenBoard={onOpenBoard}
        view={view}
        onOpenTask={onOpenTask}
      />
    );
  // Join and leave lines and other notes from T3 Code sit in the middle, without a name.
  if (message.author.type === "system") {
    return (
      <div className="flex flex-col items-center gap-2">
        {message.text !== "" ? (
          <p className="max-w-[80%] text-center text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
            {message.text}
          </p>
        ) : null}
        {card}
      </div>
    );
  }
  const name = actorName(snapshot.members, message.author, m);
  const quote =
    message.replyTo === null
      ? null
      : parent === null
        ? gt("Reply to an earlier message")
        : gt("Reply to {name}: {text}", {
            name: actorName(snapshot.members, parent.author, m),
            text:
              parent.share?.title ??
              (parent.text.length > QUOTE_LENGTH
                ? `${parent.text.slice(0, QUOTE_LENGTH)}…`
                : parent.text),
          });
  const content = (
    <>
      {quote !== null ? (
        <span className="mb-1 line-clamp-2 border-s-2 border-input ps-2 text-xs text-muted-foreground">
          {quote}
        </span>
      ) : null}
      {message.text !== "" ? (
        <LanGroupMarkdown
          text={message.text}
          mentions={message.mentions}
          {...(message.mentionSpans === undefined ? {} : { mentionSpans: message.mentionSpans })}
          candidates={candidates}
          myKey={mentionKey({ type: "member", memberId: snapshot.me })}
        />
      ) : null}
    </>
  );
  const files = message.attachments?.length ? (
    <LanGroupMessageFiles groupId={groupId} attachments={message.attachments} />
  ) : null;
  return (
    <article
      data-message-id={message.id}
      data-highlighted={highlighted || undefined}
      className={cn(
        "group/message flex flex-col gap-1 rounded-xl",
        mine ? "items-end" : "items-start",
        highlighted && "-mx-2 bg-accent/60 px-2 py-1.5",
      )}
      aria-label={mentionsMe ? gt("{name} mentioned you", { name }) : undefined}
    >
      <div className="flex max-w-full items-center gap-2 text-xs text-muted-foreground">
        {mine ? null : <ActorGlyph actor={message.author} />}
        <span className="truncate font-medium text-foreground">{name}</span>
        <time className="shrink-0" dateTime={message.createdAt}>
          {time}
        </time>
        <span
          className={cn(
            "flex items-center gap-0.5 opacity-0 group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100",
            mine && "order-first",
          )}
        >
          {(!message.share || message.assistant) && !message.card && (
            <LanGroupDraftFromShare
              compact
              capture={
                message.assistant
                  ? () => sharedMaterial(snapshot, message, Date.now(), m)
                  : undefined
              }
              title={message.assistant?.title ?? ""}
              text={message.text}
              groupId={groupId}
              attachments={message.attachments ?? []}
            />
          )}
          {!message.card && message.assistant?.kind !== "pin" && (
            <PinAction groupId={groupId} message={message} snapshot={snapshot} />
          )}
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt("Reply to {name}", { name })}
            onClick={onReply}
          >
            <ReplyIcon />
            <T context="button, replies to a chat message">Reply</T>
          </Button>
        </span>
      </div>
      {message.share && !message.assistant ? (
        <LanGroupSharedMessage
          groupId={groupId}
          attachments={message.attachments ?? []}
          share={message.share}
          text={message.text}
          content={content}
          files={files}
          requirements={snapshot.requirements}
          onOpenBoard={onOpenBoard}
        />
      ) : (!message.assistant ||
          message.author.type !== "group-ai" ||
          message.assistant.kind === "pin" ||
          ((message.assistant.kind === "handoff" || message.assistant.kind === "personal-board") &&
            message.assistant.requesterId !== snapshot.me)) &&
        (message.text !== "" || quote !== null) ? (
        <div
          className={cn(
            "flex max-w-[80%] min-w-0 flex-col rounded-2xl bg-message px-3.5 py-2 text-sm leading-relaxed text-message-foreground [overflow-wrap:anywhere]",
            mentionsMe && "rounded-s-md border-s-3 border-warning bg-warning-surface",
          )}
        >
          {content}
        </div>
      ) : null}
      {(!message.share || message.assistant) && files && (
        <div className="max-w-[80%] min-w-0">{files}</div>
      )}
      {message.assistant && (
        <LanGroupAssistantCard
          groupId={groupId}
          snapshot={snapshot}
          view={message.assistant}
          onOpenBoard={onOpenBoard}
        />
      )}
      {card !== null ? <div className="w-full max-w-xl">{card}</div> : null}
      {mine ? <ReadLine message={message} snapshot={snapshot} joins={joins} /> : null}
    </article>
  );
}

/** The group's messages, newest at the bottom, and the composer under them. */
export function LanGroupChat({
  groupId,
  view,
  snapshot,
  focus,
  onOpenTask,
  onOpenBoard,
}: {
  readonly onOpenBoard?: ((selection: LanGroupBoardSelection) => void) | undefined;
  readonly groupId: LanGroupId;
  readonly view: LanGroupViewState;
  readonly snapshot: LanGroupSnapshot;
  /** A message to bring into view and mark, e.g. from a clicked notification. */
  readonly focus: { readonly messageId: LanGroupMessageId; readonly token: number } | null;
  readonly onOpenTask: (taskId: LanGroupTaskId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  const attentive = useSyncExternalStore(subscribeAttention, readAttention, () => false);
  // Where the unread divider sits: what was read when the chat opened.
  const [dividerSeq] = useState(snapshot.readSeq);
  const [replyTo, setReplyTo] = useState<LanGroupMessage | null>(null);
  const [privateRequest, setPrivateRequest] = useState<string | null>(null);
  // Whether the newest message is on screen; the observer reports it as soon as it starts.
  const [atBottom, setAtBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const markedSeqRef = useRef(snapshot.readSeq);
  // Rows on screen now, and every row that has been on screen while the window was in front.
  const visibleRef = useRef(new Set<number>());
  const seenRef = useRef(new Set<number>());
  const [seenSeq, setSeenSeq] = useState(snapshot.readSeq);
  const focusedTokenRef = useRef<number | null>(null);
  const connected = view.connection === "connected";

  const messages = snapshot.messages;
  const candidates = mentionCandidates(snapshot.members, m);
  const byId = new Map(messages.map((message) => [message.id, message]));
  const focusId = focus?.messageId ?? null;
  const byTask = indexTasks({
    tasks: snapshot.tasks,
    requirements: snapshot.requirements,
    members: snapshot.members,
  });
  const rows = chatRows(messages, byTask, focusId);
  const firstUnread = rows.find(
    ({ message }) => message.seq > dividerSeq && !isMine(message, snapshot),
  )?.message;
  const joins = joinSeqs(messages);
  // Earlier progress updates folded into a later summary must not hold up intervening chat.
  const displayedMessages = rows.map((row) => row.message);
  const rowSeqs = displayedMessages.map((message) => message.seq).join(",");
  const latestId = messages.at(-1)?.id ?? null;
  const lastIsMine = messages.at(-1) !== undefined && isMine(messages.at(-1)!, snapshot);
  const nowMs = Date.parse(`${nowMinute}Z`);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches whether the end of the scrolling list is on screen
  useEffect(() => {
    const scroller = scrollRef.current;
    const bottom = bottomRef.current;
    if (scroller === null || bottom === null) return;
    return observeIntersection(bottom, (entry) => setAtBottom(entry.isIntersecting), {
      root: scroller,
      rootMargin: `0px 0px ${NEAR_BOTTOM_PX}px 0px`,
    });
  }, []);

  const noteSeen = useEffectEvent(() => {
    if (!readAttention()) return;
    for (const seq of visibleRef.current) seenRef.current.add(seq);
    const upTo = seenUpTo(displayedMessages, snapshot.readSeq, seenRef.current, snapshot.me);
    setSeenSeq((current) => Math.max(current, upTo));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches which message rows the scrolling list shows, so only messages that appeared count as read
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const visible = visibleRef.current;
    const elements = scroller.querySelectorAll("[data-seq]");
    const stops = rowSeqs.split(",").flatMap((value, index) => {
      const row = elements[index];
      if (!row) return [];
      const seq = Number(value);
      return observeIntersection(
        row,
        (entry) => {
          if (entry.isIntersecting) visible.add(seq);
          else visible.delete(seq);
          noteSeen();
        },
        { root: scroller },
      );
    });
    return () => {
      for (const stop of stops) stop();
      visible.clear();
    };
  }, [rowSeqs, visibleRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- what is on screen counts once the window comes to the front
  useEffect(() => {
    if (attentive) noteSeen();
  }, [attentive]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves my read position on the group host to what has been on screen, again after a failed mark once reconnected
  useEffect(() => {
    const seq = readSeqToMark({
      attentive,
      connected,
      seenSeq,
      readSeq: snapshot.readSeq,
      markedSeq: markedSeqRef.current,
    });
    if (seq === null) return;
    markedSeqRef.current = seq;
    const readSeq = snapshot.readSeq;
    void sendLanGroupCommand(groupId, { type: "read.mark", seq }).catch(() => {
      markedSeqRef.current = readSeq;
    });
  }, [attentive, connected, groupId, seenSeq, snapshot.readSeq]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the newest message in view as a chat does, unless the person scrolled up
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || latestId === null) return;
    if (atBottom || lastIsMine) scroller.scrollTop = scroller.scrollHeight;
  }, [atBottom, latestId, lastIsMine]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the chat at the first unread message, else at the newest, once its rows are laid out
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const divider = scroller.querySelector("[data-unread-divider]");
    scroller.scrollTop =
      divider instanceof HTMLElement
        ? Math.max(0, divider.offsetTop - scroller.clientHeight / 3)
        : scroller.scrollHeight;
  }, []);

  const focusToken = focus?.token ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls a message asked for by a notification into view once its row exists
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || latestId === null || focusToken === null) return;
    if (focusedTokenRef.current === focusToken) return;
    const row = scroller.querySelector(`[data-message-id="${CSS.escape(focusId ?? "")}"]`);
    if (!(row instanceof HTMLElement)) return;
    focusedTokenRef.current = focusToken;
    row.scrollIntoView({ block: "center" });
  }, [focusToken, focusId, latestId]);

  const renderMessage = (message: LanGroupMessage) => (
    <ChatMessage
      key={message.id}
      groupId={groupId}
      message={message}
      snapshot={snapshot}
      view={view}
      candidates={candidates}
      parent={message.replyTo === null ? null : (byId.get(message.replyTo) ?? null)}
      time={formatDayAwareTimestamp(message.createdAt, timestampFormat, nowMs, undefined, m)}
      highlighted={message.id === focusId}
      joins={joins}
      onReply={() => setReplyTo(message)}
      onOpenTask={onOpenTask}
      onOpenBoard={onOpenBoard}
    />
  );

  return (
    <section
      aria-label={gt("Chat", { $context: "LAN group messages" })}
      className="flex min-w-0 flex-1 flex-col"
    >
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        {messages.length === 0 ? (
          <p className="chat-content-lane px-4 py-10 text-center text-sm text-muted-foreground">
            <T>No messages yet. Say hello, or @ the group AI to split some work into tasks.</T>
          </p>
        ) : (
          <ol className="chat-content-lane flex flex-col gap-4 px-4 pt-4 pb-3">
            {rows.map(({ message, summary }) => (
              <li key={message.id} data-seq={message.seq} className="flex flex-col gap-4">
                {message === firstUnread ? (
                  <div
                    data-unread-divider
                    role="separator"
                    className="flex items-center gap-3 text-xs font-medium text-primary"
                  >
                    <span aria-hidden className="h-px flex-1 bg-primary/40" />
                    <T>New messages</T>
                    <span aria-hidden className="h-px flex-1 bg-primary/40" />
                  </div>
                ) : null}
                {summary ? (
                  <LanGroupProgressSummary
                    requirement={summary.requirement}
                    byId={byTask}
                    snapshot={snapshot}
                    onOpenTask={onOpenTask}
                    onOpenBoard={onOpenBoard}
                  >
                    {summary.messages.map(renderMessage)}
                  </LanGroupProgressSummary>
                ) : (
                  renderMessage(message)
                )}
              </li>
            ))}
          </ol>
        )}
        <div ref={bottomRef} aria-hidden className="h-px" />
      </div>
      <div className="chat-content-lane shrink-0 px-4 pb-4">
        {privateRequest !== null && (
          <LanGroupPrivateRequest
            groupId={groupId}
            snapshot={snapshot}
            request={privateRequest}
            replyTo={replyTo}
            onClose={() => setPrivateRequest(null)}
          />
        )}
        <LanGroupComposer
          key={groupId}
          groupId={groupId}
          personal={
            getLanGroupClient().kind === "rpc"
              ? { me: snapshot.me, open: setPrivateRequest }
              : undefined
          }
          candidates={candidates.filter(
            (candidate) => candidate.key !== mentionKey({ type: "member", memberId: snapshot.me }),
          )}
          replyTo={
            replyTo === null
              ? null
              : {
                  id: replyTo.id,
                  label: gt("Replying to {name}", {
                    name: actorName(snapshot.members, replyTo.author, m),
                  }),
                }
          }
          onCancelReply={() => setReplyTo(null)}
          onSent={(repliedTo) =>
            setReplyTo((current) => (current?.id === repliedTo ? null : current))
          }
        />
      </div>
    </section>
  );
}
