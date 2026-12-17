import type { LanGroupId, LanGroupMessage, LanGroupSnapshot } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { getClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { hasNotificationSound, playNotificationSound } from "../../threadNotifications";
import { canDecideDraft } from "../ai/cards.logic";
import { type MyTurn, myTurns } from "../board/lanGroupBoard.logic";
import { mentionsMember } from "../client/reduce";
import type { LanGroupBoardSelection } from "../slots";
import { myRiskAlerts, type RiskAlert } from "./activity.logic";
import { watchLanGroup } from "./groupStreams";
import { LanGroupToastViewport, lanGroupToastManager } from "./LanGroupMessageToasts";
import {
  addToBurst,
  type AlertBurst,
  isCatchingUp,
  isViewingGroup,
  messageSnippet,
  newMessageFromOther,
  nextLiveSince,
  planMessageAlert,
  requestBoardFocus,
  requestMessageFocus,
} from "./mentionAlerts";
import { isMentionsOnly } from "./mentionsOnly";
import { actorName } from "./names";

const ALERTED_KEPT = 200;
// Shared by every mounted watcher, so one message alerts once; the oldest are forgotten.
const alerted = new Set<string>();
// Each group's messages that are being shown as one alert.
const bursts = new Map<LanGroupId, AlertBurst>();

function firstAlert(key: string): boolean {
  if (alerted.has(key)) return false;
  alerted.add(key);
  if (alerted.size > ALERTED_KEPT) alerted.delete(alerted.values().next().value!);
  return true;
}

function showDesktop(title: string, body: string, tag: string, onClick: () => void) {
  try {
    const notification = new Notification(title, { body, tag, silent: true });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      onClick();
    });
  } catch {
    // Some browsers expose Notification but reject desktop presentation.
  }
}

function needsDecision(snapshot: LanGroupSnapshot, card: LanGroupMessage["card"]) {
  switch (card?.type) {
    case "job-request":
      return snapshot.jobRequests?.some(
        (entry) =>
          entry.jobId === card.jobId &&
          entry.requestId === card.requestId &&
          entry.status === "pending" &&
          entry.deciders.includes(snapshot.me),
      );
    case "task-draft":
      return snapshot.drafts.some(
        (entry) => entry.id === card.draftId && canDecideDraft(snapshot, entry),
      );
    case "ai-action":
      return snapshot.aiActions?.some(
        (entry) =>
          entry.id === card.actionId &&
          entry.status === "pending" &&
          entry.deciders.includes(snapshot.me),
      );
    case "task-change":
      return snapshot.taskChanges?.some(
        (entry) =>
          entry.id === card.proposalId &&
          entry.status === "pending" &&
          entry.deciders.includes(snapshot.me),
      );
    default:
      return false;
  }
}

function alertMessage(
  groupId: LanGroupId,
  snapshot: LanGroupSnapshot,
  message: LanGroupMessage,
  open: (groupId: LanGroupId) => void,
) {
  const mention = mentionsMember(message, snapshot.me);
  const card = message.card;
  const decision = needsDecision(snapshot, card);
  if (
    !decision &&
    !mention &&
    (card?.type === "task-progress" || card?.type === "job-request" || isMentionsOnly(groupId))
  )
    return;
  if (!firstAlert(`${groupId}:${message.id}`)) return;
  const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
  const plan = planMessageAlert({
    mode,
    inAppEnabled: inAppNotificationsEnabled,
    focused: document.visibilityState === "visible" && document.hasFocus(),
    viewingThisGroup: isViewingGroup(groupId),
    desktopPermitted: typeof Notification !== "undefined" && Notification.permission === "granted",
  });
  if (!plan.sound && plan.show === null) return;

  const burst =
    mention || decision ? null : addToBurst(bursts.get(groupId), message.id, Date.now());
  if (burst !== null) bursts.set(groupId, burst);
  const merged = burst !== null && burst.count > 1;
  if (plan.sound && !merged) {
    void playNotificationSound("input", () =>
      hasNotificationSound(getClientSettings().notificationMode),
    );
  }
  const sender = actorName(snapshot.members, message.author);
  const group = snapshot.group.name;
  const snippet =
    decision && card?.type === "ai-action"
      ? m(
          msg("Decide on a change to “{title}”", {
            title:
              snapshot.aiActions
                ?.find((action) => action.id === card.actionId)
                ?.items.map((item) => item.title)
                .join(", ") ?? message.text,
          }),
        )
      : messageSnippet(message, m);
  const body = merged ? `${sender}: ${snippet}` : snippet;
  const focusId = burst?.firstMessageId ?? message.id;
  const show = () => {
    requestMessageFocus(groupId, focusId);
    open(groupId);
  };

  if (plan.show === "toast") {
    lanGroupToastManager.add({
      id:
        burst === null ? `mention:${groupId}:${message.id}` : `${groupId}:${burst.firstMessageId}`,
      title: mention
        ? m(msg("{name} mentioned you", { name: sender }))
        : merged
          ? m(
              msg("{count, plural, one {{count} new message} other {{count} new messages}}", {
                count: burst.count,
              }),
            )
          : sender,
      description: body,
      data: { mention, groupName: group, onOpen: show },
      ...(burst === null
        ? {}
        : {
            // A closed toast ends the burst; the next message pops a new one.
            onClose: () => {
              if (bursts.get(groupId)?.firstMessageId === burst.firstMessageId) {
                bursts.delete(groupId);
              }
            },
          }),
    });
    return;
  }
  if (plan.show !== "desktop") return;
  showDesktop(
    mention
      ? m(msg("{name} mentioned you in {group}", { name: sender, group }))
      : merged
        ? m(
            msg(
              "{count, plural, one {{count} new message in {group}} other {{count} new messages in {group}}}",
              { count: burst.count, group },
            ),
          )
        : m(msg("{name} in {group}", { name: sender, group })),
    body,
    decision
      ? `lan-group-request:${groupId}:${message.id}`
      : mention
        ? `lan-group-mention:${groupId}`
        : `lan-group:${groupId}`,
    show,
  );
}

function turnBody({ kind, title, selection }: MyTurn) {
  return kind === "approve"
    ? m(msg("Accept “{title}” for your AI", { title }))
    : kind === "failed"
      ? m(msg("Failed: “{title}”", { title }))
      : selection.type === "review"
        ? m(msg("Review “{title}” as a whole", { title }))
        : m(msg("Review “{title}”", { title }));
}

function riskBody({ risk: { kind, task, holds } }: RiskAlert) {
  const title = task.title;
  const count = holds.length;
  return kind === "checks"
    ? m(msg("“{title}” waits for your review, but its checks failed", { title }))
    : kind === "failed"
      ? m(
          msg(
            "“{title}” failed and holds up {count, plural, one {{count} task} other {{count} tasks}}",
            { title, count },
          ),
        )
      : m(
          msg(
            "“{title}” was declined and holds up {count, plural, one {{count} task} other {{count} tasks}}",
            { title, count },
          ),
        );
}

/** A task or review needs my attention, or work I can act on is at risk. */
function alertBoard(
  groupId: LanGroupId,
  snapshot: LanGroupSnapshot,
  key: string,
  body: string,
  selection: LanGroupBoardSelection,
  open: (groupId: LanGroupId) => void,
) {
  if (!firstAlert(`${groupId}:${key}`)) return;
  const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
  const plan = planMessageAlert({
    mode,
    inAppEnabled: inAppNotificationsEnabled,
    focused: document.visibilityState === "visible" && document.hasFocus(),
    viewingThisGroup: isViewingGroup(groupId),
    desktopPermitted: typeof Notification !== "undefined" && Notification.permission === "granted",
  });
  if (!plan.sound && plan.show === null) return;
  if (plan.sound) {
    void playNotificationSound("input", () =>
      hasNotificationSound(getClientSettings().notificationMode),
    );
  }
  const show = () => {
    requestBoardFocus(groupId, selection);
    open(groupId);
  };
  if (plan.show === "toast") {
    lanGroupToastManager.add({
      id: `turn:${groupId}:${key}`,
      title: snapshot.group.name,
      description: body,
      data: { mention: true, groupName: snapshot.group.name, onOpen: show },
    });
  } else if (plan.show === "desktop") {
    showDesktop(snapshot.group.name, body, `lan-group-turn:${groupId}:${key}`, show);
  }
}

const selectionKey = (selection: LanGroupBoardSelection) =>
  `${selection.type}:${selection.type === "task" ? selection.taskId : selection.requirementId}`;

// The host publishes a new review round before its returned tasks. Only alert when
// the review actually opens, not while the previous delivery is still on screen.
function turnIdentity(turn: MyTurn) {
  return turn.selection.type === "review" ? turn.selection.requirementId : turn.key;
}

function GroupMessageWatcher({
  groupId,
  onOpen,
}: {
  readonly groupId: LanGroupId;
  readonly onOpen: (groupId: LanGroupId) => void;
}) {
  const open = useEffectEvent((id: LanGroupId) => onOpen(id));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the group's shared stream open to raise message alerts while the app runs
  useEffect(() => {
    let liveSince: number | null = null;
    // My turns and risks as last seen; null until the first view, whose ones are not news.
    let turns: ReadonlySet<string> | null = null;
    let risks: ReadonlySet<string> = new Set();
    return watchLanGroup(groupId, {
      onView: (view, item, previous) => {
        const now = Date.now();
        liveSince = nextLiveSince(liveSince, view, item, now);
        const catchingUp = isCatchingUp(liveSince, now);
        const message = item === null ? null : newMessageFromOther(previous, item);
        if (message !== null && view.snapshot !== null && !catchingUp) {
          alertMessage(groupId, view.snapshot, message, open);
        }
        if (view.snapshot === null) return;
        if (
          turns !== null &&
          view.snapshot.tasks === previous.snapshot?.tasks &&
          view.snapshot.requirements === previous.snapshot.requirements &&
          view.snapshot.group.ownerMemberId === previous.snapshot.group.ownerMemberId &&
          view.snapshot.me === previous.snapshot.me
        )
          return;
        const snapshot = view.snapshot;
        const current = myTurns(snapshot);
        const currentRisks = myRiskAlerts(snapshot);
        if (turns !== null && item?.type === "event" && !catchingUp) {
          // One alert per place it opens; a risk says more than the turn it comes with.
          const opened = new Set<string>();
          const raise = (key: string, body: string, selection: LanGroupBoardSelection) => {
            const place = selectionKey(selection);
            if (opened.has(place)) firstAlert(`${groupId}:${key}`);
            else {
              opened.add(place);
              alertBoard(groupId, snapshot, key, body, selection, open);
            }
          };
          for (const alert of currentRisks) {
            if (!risks.has(alert.key)) raise(alert.key, riskBody(alert), alert.selection);
          }
          for (const turn of current) {
            if (!turns.has(turnIdentity(turn))) raise(turn.key, turnBody(turn), turn.selection);
          }
        }
        turns = new Set(current.map(turnIdentity));
        risks = new Set(currentRisks.map((alert) => alert.key));
      },
    });
  }, [groupId]);
  return null;
}

/** Live mentions and decisions alert individually. Ordinary chat alerts are opt-in and grouped. */
export function LanGroupMentionNotifier({
  groupIds,
  onOpen,
}: {
  readonly groupIds: ReadonlyArray<LanGroupId>;
  readonly onOpen: (groupId: LanGroupId) => void;
}) {
  return (
    <>
      {groupIds.map((groupId) => (
        <GroupMessageWatcher key={groupId} groupId={groupId} onOpen={onOpen} />
      ))}
      <LanGroupToastViewport />
    </>
  );
}
