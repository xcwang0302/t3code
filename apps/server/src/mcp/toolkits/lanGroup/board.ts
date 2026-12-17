import {
  lanGroupBoardIndex,
  lanGroupInheritedDocLinks,
  lanGroupRequirementArchived,
  lanGroupRequirementTasks,
  lanGroupReviewUnit,
  lanGroupRollup,
  lanGroupTaskArchived,
  lanGroupTaskStatus,
  type LanGroupAssignee,
  type LanGroupBoardIndex,
  type LanGroupRequirement,
  type LanGroupRequirementId,
  type LanGroupSnapshot,
  type LanGroupTask,
  type LanGroupTaskId,
  type LanGroupWaitRef,
} from "@t3tools/contracts";

import { actorName, clip } from "../../../lanGroup/ai/logic.ts";

// The board view goes into the model's context, so every list and text is capped.
const TASKS_MAX = 60;
const LIST_MAX = 20;
const TITLE_MAX = 160;
const NOTE_MAX = 300;
const DETAILS_MAX = 1_500;
const CRITERIA_MAX = 20;
const DOCS_MAX = 10;

type BoardRisk = "failed" | "declined" | "cannot-start" | "checks-failing" | "unreviewed";

export type BoardScope =
  | { readonly type: "board" }
  | { readonly type: "requirement"; readonly id: LanGroupRequirementId }
  | { readonly type: "task"; readonly id: LanGroupTaskId };

const isOpen = (requirementId: string, index: LanGroupBoardIndex) =>
  !lanGroupRequirementArchived(requirementId, index);

/** Tasks in board order: each requirement's own, then its sub-requirements', then standalone. */
function orderedTasks(
  tasks: ReadonlyArray<LanGroupTask>,
  requirements: ReadonlyArray<LanGroupRequirement>,
) {
  const byOrder = <T extends { readonly order: number }>(items: ReadonlyArray<T>) =>
    items.toSorted((a, b) => a.order - b.order);
  const under = (requirementId: string | null) =>
    byOrder(tasks.filter((task) => task.requirementId === requirementId));
  const ordered: Array<LanGroupTask> = [];
  for (const top of byOrder(requirements.filter((entry) => entry.parentId === null))) {
    ordered.push(...under(top.id));
    for (const sub of byOrder(requirements.filter((entry) => entry.parentId === top.id))) {
      ordered.push(...under(sub.id));
    }
  }
  ordered.push(...under(null));
  return ordered;
}

/**
 * A compact, read-only view of a group's board for a member's own AI: progress, who waits on
 * whom, delivery risks, pull requests and the files shared in recent chat. Only what the
 * snapshot already shows this member; attachments by name, never by path.
 */
export function readBoard(snapshot: LanGroupSnapshot, scope: BoardScope) {
  const members = snapshot.members;
  const index = lanGroupBoardIndex({
    tasks: snapshot.tasks,
    requirements: snapshot.requirements,
    members,
  });
  const name = (who: LanGroupAssignee) => actorName(who, members);
  const person = (memberId: LanGroupTask["requestedBy"]) =>
    actorName({ type: "member", memberId }, members);
  const title = (text: string) => clip(text, TITLE_MAX);
  const taskTitle = (taskId: string) => title(index.tasks.get(taskId)?.title ?? taskId);
  const waitWords = (ref: LanGroupWaitRef) =>
    ref.type === "task"
      ? `"${taskTitle(ref.taskId)}"`
      : `sub-requirement "${title(index.requirements.get(ref.requirementId)?.title ?? ref.requirementId)}" passing`;

  const liveTasks = snapshot.tasks.filter((task) => !lanGroupTaskArchived(task, index));
  const liveRequirements = snapshot.requirements.filter((entry) => isOpen(entry.id, index));

  let scoped: ReadonlyArray<LanGroupTask>;
  let requirements: ReadonlyArray<LanGroupRequirement>;
  let shareRequirements: ReadonlySet<string> | null = null;
  let focus: LanGroupTask | undefined;
  if (scope.type === "task") {
    focus = index.tasks.get(scope.id);
    const neighbours = liveTasks.filter(
      (task) => focus?.waitsOn.includes(task.id) === true || task.waitsOn.includes(scope.id),
    );
    scoped = focus === undefined ? [] : [focus, ...neighbours.filter((task) => task !== focus)];
    const own =
      focus?.requirementId == null ? undefined : index.requirements.get(focus.requirementId);
    const parent = own?.parentId == null ? undefined : index.requirements.get(own.parentId);
    requirements = [parent, own].filter((entry) => entry !== undefined);
    shareRequirements = new Set(requirements.map((entry) => entry.id));
  } else if (scope.type === "requirement") {
    const inScope = liveRequirements.filter(
      (entry) => entry.id === scope.id || entry.parentId === scope.id,
    );
    requirements = inScope;
    shareRequirements = new Set(inScope.map((entry) => entry.id));
    scoped = orderedTasks(
      liveTasks.filter(
        (task) => task.requirementId !== null && shareRequirements!.has(task.requirementId),
      ),
      inScope,
    );
  } else {
    requirements = liveRequirements;
    scoped = orderedTasks(liveTasks, liveRequirements);
  }

  const statusOf = (task: LanGroupTask) => {
    const status = lanGroupTaskStatus(task, index);
    switch (status.type) {
      case "archived":
        return { status: "done" as const, note: "archived" };
      case "waiting-accept":
        return {
          status: status.type,
          note:
            status.by.type === "member"
              ? `waiting for ${name(status.by)} to do it`
              : `waiting for ${name(status.by)} to take it`,
        };
      case "doing":
        return { status: status.type, note: `${name(status.by)} is working on it` };
      case "awaiting-review":
        return {
          status: status.type,
          note: status.open
            ? `waiting for ${name(status.by)} to review it`
            : `${name(status.by)} reviews it once everything reviewed with it is delivered`,
        };
      case "done":
        return {
          status: status.type,
          note:
            lanGroupReviewUnit(task, index).type === "none"
              ? "done, nobody reviewed it"
              : "done, passed its review",
        };
      case "blocked": {
        const reason = status.reason;
        const note =
          reason.type === "failed"
            ? `its AI's last round failed: ${clip(reason.summary ?? "no reason given", NOTE_MAX)}`
            : reason.type === "declined"
              ? "the AI's owner declined this round"
              : reason.type === "cannot-start"
                ? `${name(reason.who)} cannot start it (not in the group, or their AI is off)`
                : `waits on ${reason.on.map(waitWords).join(", ")}`;
        return { status: status.type, note };
      }
    }
  };

  const taskEntry = (task: LanGroupTask) => {
    const unit = lanGroupReviewUnit(task, index);
    const progress = task.progress?.round === task.round ? task.progress : null;
    const pr =
      progress?.prUrl == null
        ? undefined
        : {
            url: progress.prUrl,
            ...(progress.prTitle === null ? {} : { title: title(progress.prTitle) }),
            checks: progress.checks,
          };
    const entry = {
      id: task.id,
      title: title(task.title),
      ...(task.requirementId === null ? {} : { requirement: task.requirementId }),
      assignee: name(task.assignee),
      ...statusOf(task),
      ...(task.waitsOn.length === 0 ? {} : { waitsOn: task.waitsOn }),
      ...(unit.type === "none" ? {} : { reviewer: name(unit.reviewer) }),
      round: task.round,
      ...(pr === undefined ? {} : { pr }),
      updatedAt: task.updatedAt,
    };
    if (task !== focus) return entry;
    const docs = [
      ...lanGroupInheritedDocLinks({ type: "task", taskId: task.id }, index).map(
        ({ link }) => link,
      ),
      ...task.docLinks,
    ].slice(0, DOCS_MAX);
    const waitedOnBy = liveTasks.filter((other) => other.waitsOn.includes(task.id));
    const files = (task.attachments ?? []).map((attachment) => attachment.name);
    const report = progress?.stage === "failed" ? null : (progress?.summary ?? null);
    return {
      ...entry,
      requestedBy: person(task.requestedBy),
      details: clip(task.details, DETAILS_MAX),
      acceptanceCriteria: task.acceptanceCriteria
        .slice(0, CRITERIA_MAX)
        .map((criterion) => clip(criterion, NOTE_MAX)),
      ...(task.returnReason === null
        ? {}
        : { returnReason: clip(task.returnReason, NOTE_MAX * 2) }),
      ...(progress?.branch == null ? {} : { branch: progress.branch }),
      ...(report === null ? {} : { report: clip(report, NOTE_MAX * 2) }),
      ...(waitedOnBy.length === 0 ? {} : { waitedOnBy: waitedOnBy.map((other) => other.id) }),
      ...(docs.length === 0
        ? {}
        : { docs: docs.map((link) => ({ title: title(link.title), url: link.url })) }),
      ...(files.length === 0 ? {} : { files }),
      ...(task.sourceMessageId === null ? {} : { source: task.sourceMessageId }),
    };
  };

  const rollupWords = (requirement: LanGroupRequirement) => {
    const rollup = lanGroupRollup(lanGroupRequirementTasks(requirement.id, index), index);
    const waiting = rollup.waitingOn;
    const on =
      waiting === null
        ? undefined
        : waiting.type === "blocked"
          ? `"${taskTitle(waiting.taskId)}" is blocked (${waiting.reason.type})`
          : waiting.type === "review"
            ? `${name(waiting.by)} to review "${taskTitle(waiting.taskId)}"`
            : waiting.type === "accept"
              ? `${name(waiting.by)} to take "${taskTitle(waiting.taskId)}"`
              : waiting.type === "doing"
                ? `${name(waiting.by)} working on "${taskTitle(waiting.taskId)}"`
                : `"${taskTitle(waiting.taskId)}" waits on ${waitWords(waiting.on)}`;
    return {
      progress: {
        total: rollup.total,
        done: rollup.done,
        awaitingReview: rollup.awaitingReview,
        doing: rollup.doing,
        waitingAccept: rollup.waitingAccept,
        blocked: rollup.blocked,
      },
      ...(on === undefined ? {} : { waitingOn: on }),
    };
  };

  const requirementEntries = requirements.map((requirement) => ({
    id: requirement.id,
    title: title(requirement.title),
    ...(requirement.parentId === null ? {} : { parent: requirement.parentId }),
    owner: person(requirement.ownerId),
    reviewer: name(requirement.reviewer),
    ...rollupWords(requirement),
    ...(requirement.waitsOn.length === 0 ? {} : { waitsOn: requirement.waitsOn }),
    ...(requirement.docLinks.length === 0
      ? {}
      : {
          docs: requirement.docLinks
            .slice(0, DOCS_MAX)
            .map((link) => ({ title: title(link.title), url: link.url })),
        }),
    ...(requirement.sourceMessageId === null ? {} : { source: requirement.sourceMessageId }),
  }));

  // Open work first, so a long board cuts what is done rather than what is not.
  const open = scoped.filter((task) => lanGroupTaskStatus(task, index).type !== "done");
  const shown = [...open, ...scoped.filter((task) => !open.includes(task))].slice(0, TASKS_MAX);
  const scopedIds = new Set(scoped.map((task) => task.id));

  const risks = scoped.flatMap((task) => {
    const status = lanGroupTaskStatus(task, index);
    const progress = task.progress?.round === task.round ? task.progress : null;
    const risk: BoardRisk | null =
      status.type === "blocked" && status.reason.type !== "waits"
        ? status.reason.type
        : progress?.checks === "failing"
          ? "checks-failing"
          : status.type === "done" && lanGroupReviewUnit(task, index).type === "none"
            ? "unreviewed"
            : null;
    return risk === null ? [] : [{ taskId: task.id, title: title(task.title), risk }];
  });

  const names = (ids: ReadonlyArray<LanGroupTask["requestedBy"]>) => ids.map(person).join(", ");
  const waiting = [
    ...scoped.flatMap((task) => {
      const status = lanGroupTaskStatus(task, index);
      return status.type === "awaiting-review" && status.open
        ? [
            {
              who: name(status.by),
              for: "review" as const,
              taskId: task.id,
              title: title(task.title),
            },
          ]
        : [];
    }),
    // Only that someone must answer; what the AI asks (a command line, say) stays in the group.
    ...(snapshot.jobRequests ?? []).flatMap((request) =>
      request.status === "pending" && scopedIds.has(request.taskId)
        ? [
            {
              who: names(request.deciders),
              for: request.kind === "approval" ? ("approve" as const) : ("answer" as const),
              taskId: request.taskId,
              title: taskTitle(request.taskId),
            },
          ]
        : [],
    ),
    ...(snapshot.taskChanges ?? []).flatMap((change) =>
      change.status === "pending" && scopedIds.has(change.taskId)
        ? [
            {
              who: names(change.deciders),
              for: "change" as const,
              taskId: change.taskId,
              title: title(change.before.title),
            },
          ]
        : [],
    ),
    ...(scope.type === "board"
      ? snapshot.drafts.flatMap((draft) =>
          draft.status === "pending"
            ? [{ who: person(draft.requestedBy), for: "draft" as const, title: title(draft.title) }]
            : [],
        )
      : []),
  ];

  const seen = new Set<string>();
  const pins = snapshot.pinnedMessages ?? [];
  const pinnedIds = new Set(pins.map((message) => message.id));
  const resources = [
    ...pins,
    ...snapshot.messages.toReversed().filter((message) => !pinnedIds.has(message.id)),
  ].flatMap((message) => {
    const pinned = pinnedIds.has(message.id);
    const files = (message.attachments ?? []).map((attachment) => attachment.name);
    if (!pinned && message.share === undefined && files.length === 0) return [];
    const requirement = message.share?.requirementId ?? message.assistant?.requirementId;
    if (
      shareRequirements !== null &&
      (requirement === undefined || !shareRequirements.has(requirement))
    ) {
      return [];
    }
    const label = message.share?.title ?? message.assistant?.title ?? files[0] ?? message.text;
    // The same share posted again lists once, newest first.
    const key = `${label}\u0000${files.join("\u0000")}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [
      {
        messageId: message.id,
        ...(pinned ? { pinned: true } : {}),
        title: title(label),
        ...(message.share === undefined ? {} : { kind: message.share.kind }),
        author: actorName(message.author, members),
        ...(files.length === 0 ? {} : { files }),
        ...(requirement === undefined ? {} : { requirement }),
        createdAt: message.createdAt,
      },
    ];
  });

  const omitted = {
    tasks: scoped.length - shown.length,
    waiting: Math.max(0, waiting.length - LIST_MAX),
    risks: Math.max(0, risks.length - LIST_MAX),
    resources: Math.max(0, resources.length - LIST_MAX),
  };
  const anyOmitted = Object.values(omitted).some((count) => count > 0);
  const totals = lanGroupRollup(scoped, index);
  return {
    group: { id: snapshot.group.id, name: snapshot.group.name },
    totals: {
      total: totals.total,
      done: totals.done,
      awaitingReview: totals.awaitingReview,
      doing: totals.doing,
      waitingAccept: totals.waitingAccept,
      blocked: totals.blocked,
    },
    requirements: requirementEntries,
    tasks: shown.map(taskEntry),
    waiting: waiting.slice(0, LIST_MAX),
    risks: risks.slice(0, LIST_MAX),
    resources: resources.slice(0, LIST_MAX),
    ...(anyOmitted
      ? {
          omitted: Object.fromEntries(Object.entries(omitted).filter(([, count]) => count > 0)),
        }
      : {}),
  };
}
