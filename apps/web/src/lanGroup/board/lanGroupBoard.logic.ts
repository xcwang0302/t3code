import {
  type LanGroupAiRef,
  type LanGroupAiRequest,
  type LanGroupAssignee,
  lanGroupBoardIndex,
  type LanGroupBoardIndex,
  type LanGroupDraftId,
  type LanGroupJobId,
  type LanGroupJobStage,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupRequirement,
  lanGroupRequirementArchived,
  type LanGroupRequirementId,
  lanGroupRequirementPath,
  lanGroupReviewJobSubject,
  lanGroupReviewOpen,
  lanGroupReviewUnit,
  type LanGroupReviewUnit,
  lanGroupReviewUnitKey,
  lanGroupReviewUnitTasks,
  type LanGroupRollup,
  lanGroupRollup,
  type LanGroupSnapshot,
  type LanGroupTask,
  lanGroupTaskArchived,
  type LanGroupTaskChangeId,
  type LanGroupTaskId,
  type LanGroupTaskReview,
  type LanGroupTaskStatus,
  lanGroupTaskStatus,
  lanGroupTaskWaits,
} from "@t3tools/contracts";

import type { RequirementProgress, TaskState } from "../../components/board/boardTasks.logic";
import type { LanGroupBoardSelection } from "../slots";

/**
 * What the group board tab shows, worked out from the snapshot. The host decides every move;
 * these only mirror its rules (apps/server/src/lanGroup/board/rules.ts, and the shared helpers in
 * @t3tools/contracts) to offer the right buttons.
 */
export type TaskById = LanGroupBoardIndex & {
  readonly children: Map<string | null, LanGroupRequirement[]>;
  readonly directTasks: Map<string | null, LanGroupTask[]>;
  readonly delegated: Map<string, LanGroupTask[]>;
};

export const indexTasks = (
  snapshot: Pick<LanGroupSnapshot, "tasks" | "requirements" | "members">,
): TaskById => {
  const index = lanGroupBoardIndex(snapshot);
  const children = new Map<string | null, LanGroupRequirement[]>();
  const directTasks = new Map<string | null, LanGroupTask[]>();
  const delegated = new Map<string, LanGroupTask[]>();
  for (const requirement of snapshot.requirements.toSorted(byOrder)) {
    if (!lanGroupRequirementArchived(requirement.id, index))
      append(children, requirement.parentId, requirement);
  }
  for (const task of snapshot.tasks.toSorted(byOrder)) {
    if (lanGroupTaskArchived(task, index)) continue;
    append(directTasks, task.requirementId, task);
    if (
      task.origin &&
      index.tasks.get(task.origin.parentTaskId)?.requirementId === task.requirementId
    ) {
      append(delegated, task.origin.parentTaskId, task);
    }
  }
  return { ...index, children, directTasks, delegated };
};

function append<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const entries = groups.get(key);
  if (entries) entries.push(value);
  else groups.set(key, [value]);
}

export const isAiWork = (task: LanGroupTask) => task.assignee.type !== "member";

/** "Task 3": a task's place in the order tasks went onto the board, from 1. */
export function taskNumbers(tasks: ReadonlyArray<LanGroupTask>): ReadonlyMap<string, number> {
  return new Map(tasks.map((task, index) => [task.id, index + 1]));
}

type AssigneeView =
  | { readonly kind: "person"; readonly name: string | null; readonly isMe: boolean }
  | { readonly kind: "group-ai" }
  | { readonly kind: "member-ai"; readonly name: string | null; readonly isMe: boolean };

/** Who a task is for; a name is null once that member left the group. */
export function assigneeView(
  assignee: LanGroupAssignee,
  members: ReadonlyArray<LanGroupMember>,
  me: LanGroupMemberId,
): AssigneeView {
  if (assignee.type === "group-ai") return { kind: "group-ai" };
  const name = members.find((member) => member.id === assignee.memberId)?.name ?? null;
  const isMe = assignee.memberId === me;
  return assignee.type === "member"
    ? { kind: "person", name, isMe }
    : { kind: "member-ai", name, isMe };
}

/** The titles of the tasks and requirements this one waits on that have not let it go yet. */
export function pendingWaitTitles(task: LanGroupTask, byId: TaskById): Array<string> {
  if (task.column === "done") return [];
  return lanGroupTaskWaits(task, byId).flatMap((wait) => {
    const title =
      wait.type === "task"
        ? byId.tasks.get(wait.taskId)?.title
        : byId.requirements.get(wait.requirementId)?.title;
    return title === undefined ? [] : [title];
  });
}

/** The reviewer of a delivered task once everything reviewed with it is delivered too. */
function openReviewer(task: LanGroupTask, byId: TaskById): LanGroupAssignee | null {
  if (task.column !== "review" || lanGroupTaskArchived(task, byId)) return null;
  const unit = lanGroupReviewUnit(task, byId);
  return unit.type !== "none" && lanGroupReviewOpen(unit, byId) ? unit.reviewer : null;
}

/** What I can do on a task now: complete my own task, or pass or return it as its reviewer. */
export function myTaskAction(
  task: LanGroupTask,
  me: LanGroupMemberId,
  byId: TaskById,
): "complete" | "review" | null {
  const reviewer = openReviewer(task, byId);
  if (reviewer !== null) {
    return reviewer.type === "member" && reviewer.memberId === me ? "review" : null;
  }
  if (task.column !== "todo" || lanGroupTaskArchived(task, byId)) return null;
  if (task.assignee.type !== "member" || task.assignee.memberId !== me) return null;
  return lanGroupTaskWaits(task, byId).length === 0 ? "complete" : null;
}

/** Who asked for what a review settles: the task's requester, or the requirement's. */
function reviewRequesters(task: LanGroupTask, byId: TaskById): Array<LanGroupMemberId> {
  const unit = lanGroupReviewUnit(task, byId);
  if (unit.type === "task") return [byId.tasks.get(unit.taskId)?.requestedBy ?? task.requestedBy];
  if (unit.type === "requirement") {
    const requirement = byId.requirements.get(unit.requirementId);
    return requirement === undefined ? [] : [requirement.requestedBy, requirement.ownerId];
  }
  return [];
}

/**
 * A review its requester or the group owner may pass or return in the stead of its AI, or of a
 * person who left the group.
 */
export function settlesReviewInStead(
  task: LanGroupTask,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
  byId: TaskById,
  members: ReadonlyArray<LanGroupMember>,
  items = lanGroupReviewUnitTasks(lanGroupReviewUnit(task, byId), byId),
): boolean {
  const reviewer = openReviewer(task, byId);
  return (
    reviewer !== null &&
    (reviewer.type !== "member" || !members.some((member) => member.id === reviewer.memberId)) &&
    (me === ownerId || reviewRequesters(task, byId).includes(me)) &&
    !items.some((item) => item.assignee.type === "member" && item.assignee.memberId === me)
  );
}

/** The stage the AI reported for the task's current round, if it reported one. */
export const currentStage = (task: LanGroupTask): LanGroupJobStage | null =>
  task.progress !== null && task.progress.round === task.round ? task.progress.stage : null;

const isRemoved = (task: LanGroupTask) => task.archivedAt != null;

/** Who acts on a task next, as its card and detail say it. */
export type NextStep =
  | { readonly kind: "done" }
  | { readonly kind: "removed" }
  | { readonly kind: "waits"; readonly titles: ReadonlyArray<string> }
  /** The AI's owner (the group owner for the group AI) has to accept the job. */
  | { readonly kind: "approve"; readonly approver: LanGroupMemberId }
  | { readonly kind: "ai" }
  | { readonly kind: "review"; readonly reviewer: LanGroupMemberId | null }
  | { readonly kind: "delivery"; readonly assignee: LanGroupAssignee }
  | { readonly kind: "ai-review" }
  | { readonly kind: "person"; readonly memberId: LanGroupMemberId }
  | { readonly kind: "failed" }
  | { readonly kind: "declined" };

const assigneeMemberId = (task: LanGroupTask) =>
  task.assignee.type === "group-ai" ? null : task.assignee.memberId;

/** The AI reviewer's stage for the current review round of what a task is reviewed with. */
function reviewStage(task: LanGroupTask, byId: TaskById): LanGroupJobStage | null {
  const unit = lanGroupReviewUnit(task, byId);
  const subject =
    unit.type === "task"
      ? byId.tasks.get(unit.taskId)
      : unit.type === "requirement"
        ? byId.requirements.get(unit.requirementId)
        : undefined;
  if (subject === undefined) return null;
  const progress = subject.reviewProgress;
  return progress !== null && progress.round === subject.reviewRound ? progress.stage : null;
}

/** Delivered work's reviewer; its requester settles an AI's review that ended undecided. */
function reviewStep(task: LanGroupTask, byId: TaskById, ownerId: LanGroupMemberId): NextStep {
  const unit = lanGroupReviewUnit(task, byId);
  if (unit.type === "none") return { kind: "done" };
  if (!lanGroupReviewOpen(unit, byId)) {
    const items = lanGroupReviewUnitTasks(unit, byId);
    const missing = items.find((item) => item.column !== "review" && item.column !== "done");
    if (missing) return { kind: "delivery", assignee: missing.assignee };
    return { kind: "waits", titles: items.flatMap((item) => pendingWaitTitles(item, byId)) };
  }
  const reviewer = unit.reviewer;
  if (reviewer.type === "member") return { kind: "review", reviewer: reviewer.memberId };
  switch (reviewStage(task, byId)) {
    case "failed":
      return { kind: "failed" };
    case "declined":
      return { kind: "declined" };
    case "waiting-approval":
      return {
        kind: "approve",
        approver: reviewer.type === "member-ai" ? reviewer.memberId : ownerId,
      };
    case "awaiting-review":
      return { kind: "review", reviewer: reviewRequesters(task, byId)[0] ?? null };
    default:
      return { kind: "ai-review" };
  }
}

export function nextStep(task: LanGroupTask, byId: TaskById, ownerId: LanGroupMemberId): NextStep {
  if (lanGroupTaskArchived(task, byId)) return { kind: "removed" };
  if (task.column === "done") return { kind: "done" };
  if (task.column === "review") return reviewStep(task, byId, ownerId);
  if (!isAiWork(task)) {
    const waiting = pendingWaitTitles(task, byId);
    return waiting.length > 0
      ? { kind: "waits", titles: waiting }
      : { kind: "person", memberId: assigneeMemberId(task) as LanGroupMemberId };
  }
  const stage = currentStage(task);
  if (stage === "failed") return { kind: "failed" };
  if (stage === "declined") return { kind: "declined" };
  const waiting = pendingWaitTitles(task, byId);
  if (waiting.length > 0) return { kind: "waits", titles: waiting };
  if (stage === "waiting-approval") {
    return { kind: "approve", approver: assigneeMemberId(task) ?? ownerId };
  }
  return { kind: "ai" };
}

/** Whether the task's AI runs on my machine: my own AI, or the group AI when I own the group. */
export const isMyAi = (task: LanGroupTask, me: LanGroupMemberId, ownerId: LanGroupMemberId) =>
  task.assignee.type === "group-ai"
    ? me === ownerId
    : task.assignee.type === "member-ai" && task.assignee.memberId === me;

/** The current round failed or its AI's owner declined it; a person retries or removes it. */
const endedUndone = (task: LanGroupTask) => {
  const stage = currentStage(task);
  return stage === "failed" || stage === "declined";
};

/**
 * A failed or declined AI round can be offered again by its AI's owner, its requester or the
 * group owner.
 */
export function canRetry(task: LanGroupTask, me: LanGroupMemberId, ownerId: LanGroupMemberId) {
  return (
    task.assignee.type !== "member" &&
    task.column !== "done" &&
    !isRemoved(task) &&
    endedUndone(task) &&
    (me === ownerId ||
      me === task.requestedBy ||
      (task.assignee.type === "member-ai" && task.assignee.memberId === me))
  );
}

/**
 * A failed or declined task nothing waits on can come off the board: its requester or the group
 * owner.
 */
export function canRemove(
  task: LanGroupTask,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
  byId: TaskById,
) {
  return (
    isAiWork(task) &&
    !isRemoved(task) &&
    endedUndone(task) &&
    (me === ownerId || me === task.requestedBy) &&
    waitingTitles(task, byId).length === 0
  );
}

/**
 * What I may change on a task as its requester or the group owner: anything before it starts,
 * all but who it is for after its AI failed. A round its AI took counts as started, like the host
 * counts it.
 */
export function taskChangeAccess(
  task: LanGroupTask,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
): "any" | "content" | null {
  if (isRemoved(task) || task.column !== "todo") return null;
  if (me !== ownerId && me !== task.requestedBy) return null;
  if (isAiWork(task) && currentStage(task) === "failed") return "content";
  return task.progress?.round === task.round && task.progress.accepted === true ? null : "any";
}

/** The titles of the tasks on the board that wait on this one. */
export const waitingTitles = (task: LanGroupTask, byId: TaskById) =>
  [...byId.tasks.values()].flatMap((other) =>
    other.id !== task.id && !lanGroupTaskArchived(other, byId) && other.waitsOn.includes(task.id)
      ? [other.title]
      : [],
  );

/** Whether I can hand my own task to an AI: a person's open task for me. */
export const canHandToAi = (task: LanGroupTask, me: LanGroupMemberId) =>
  task.assignee.type === "member" &&
  task.assignee.memberId === me &&
  task.column !== "done" &&
  !isRemoved(task);

/** The AIs I can hand my task to: mine first when I offer one, the group AI, then the others'. */
export function aiChoices(
  members: ReadonlyArray<LanGroupMember>,
  me: LanGroupMemberId,
): ReadonlyArray<LanGroupAiRef> {
  const offered = members.filter((member) => member.ai !== null);
  const toAi = (member: LanGroupMember): LanGroupAiRef => ({
    type: "member-ai",
    memberId: member.id,
  });
  return [
    ...offered.filter((member) => member.id === me).map(toAi),
    { type: "group-ai" },
    ...offered.filter((member) => member.id !== me).map(toAi),
  ];
}

/**
 * Whether I can take back the task I handed to an AI: until that AI takes the round, or after it
 * declines. A failed round is retried or removed instead.
 */
export const canTakeBack = (task: LanGroupTask, me: LanGroupMemberId) =>
  task.handedOnBy === me &&
  isAiWork(task) &&
  task.column === "todo" &&
  !isRemoved(task) &&
  currentStage(task) !== "failed" &&
  !(task.progress?.round === task.round && task.progress.accepted === true);

/** Who a new task can go to: each person, each AI a member offers, and the group AI. */
export function assigneeChoices(
  members: ReadonlyArray<LanGroupMember>,
): ReadonlyArray<LanGroupAssignee> {
  return [
    { type: "group-ai" },
    ...members.flatMap((member): Array<LanGroupAssignee> =>
      member.ai === null ? [] : [{ type: "member-ai", memberId: member.id }],
    ),
    ...members.map((member): LanGroupAssignee => ({ type: "member", memberId: member.id })),
  ];
}

export const assigneeKey = (assignee: LanGroupAssignee) =>
  assignee.type === "group-ai" ? "group-ai" : `${assignee.type}:${assignee.memberId}`;

/** Something on the group page that waits for me, newest first within each kind. */
export type TodoItem =
  | {
      readonly kind: "approve";
      readonly taskId: LanGroupTaskId;
      readonly title: string;
      readonly selection?: LanGroupBoardSelection;
    }
  /** An AI at work waits for my yes or my answer (a `job-request` card). */
  | {
      readonly kind: "request";
      readonly taskId: LanGroupTaskId;
      readonly jobId: LanGroupJobId;
      readonly requestId: string;
      readonly title: string;
    }
  /** An AI proposes to change or delete a task, and I decide (a `task-change` card). */
  | {
      readonly kind: "change";
      readonly taskId: LanGroupTaskId;
      readonly proposalId: LanGroupTaskChangeId;
      readonly title: string;
    }
  | { readonly kind: "review"; readonly taskId: LanGroupTaskId; readonly title: string }
  /** A requirement's or sub-requirement's tasks are all delivered and I review them together. */
  | {
      readonly kind: "whole-review";
      readonly requirementId: LanGroupRequirementId;
      readonly title: string;
    }
  | { readonly kind: "action"; readonly actionId: string; readonly title: string }
  | { readonly kind: "draft"; readonly draftId: LanGroupDraftId; readonly title: string }
  | {
      readonly kind: "task";
      readonly taskId: LanGroupTaskId;
      readonly title: string;
      readonly failed?: true;
    };

const needsFailureAction = (task: LanGroupTask, me: LanGroupMemberId, ownerId: LanGroupMemberId) =>
  currentStage(task) === "failed" && canRetry(task, me, ownerId);

/**
 * What waits for me in this group: jobs my machine waits for my yes on, AI requests and task
 * changes I am asked to settle, delivered work I review, drafts I as the owner confirm, and my
 * own tasks that can start or failed rounds I can retry.
 */
export function todoItems(
  snapshot: Pick<
    LanGroupSnapshot,
    | "group"
    | "members"
    | "me"
    | "tasks"
    | "requirements"
    | "jobRequests"
    | "taskChanges"
    | "drafts"
    | "aiActions"
  >,
  pendingRequests: ReadonlyArray<LanGroupAiRequest>,
): ReadonlyArray<TodoItem> {
  const byId = indexTasks(snapshot);
  const open = snapshot.tasks.filter((task) => !lanGroupTaskArchived(task, byId));
  return [
    ...pendingRequests.flatMap((request): Array<TodoItem> => {
      const unit = pendingReviewJob(request, byId, snapshot.me, snapshot.group.ownerMemberId);
      if (unit) {
        const subject =
          unit.type === "task"
            ? byId.tasks.get(unit.taskId)
            : byId.requirements.get(unit.requirementId);
        return [
          {
            kind: "approve",
            taskId: request.job.taskId,
            title: subject!.title,
            selection: reviewSelection(unit),
          },
        ];
      }
      const task = byId.tasks.get(request.job.taskId);
      return request.job.groupId === snapshot.group.id &&
        task !== undefined &&
        task.round === request.job.round &&
        isMyAi(task, snapshot.me, snapshot.group.ownerMemberId)
        ? [{ kind: "approve", taskId: task.id, title: task.title }]
        : [];
    }),
    ...(snapshot.jobRequests ?? []).flatMap((request): Array<TodoItem> =>
      request.status === "pending" && request.deciders.includes(snapshot.me)
        ? [
            {
              kind: "request",
              taskId: request.taskId,
              jobId: request.jobId,
              requestId: request.requestId,
              title: byId.tasks.get(request.taskId)?.title ?? request.title,
            },
          ]
        : [],
    ),
    ...(snapshot.taskChanges ?? []).flatMap((proposal): Array<TodoItem> =>
      proposal.status === "pending" && proposal.deciders.includes(snapshot.me)
        ? [
            {
              kind: "change",
              taskId: proposal.taskId,
              proposalId: proposal.id,
              title: byId.tasks.get(proposal.taskId)?.title ?? proposal.before.title,
            },
          ]
        : [],
    ),
    ...myReviews(byId, snapshot.me).map((unit): TodoItem =>
      unit.type === "task"
        ? { kind: "review", taskId: unit.taskId, title: byId.tasks.get(unit.taskId)?.title ?? "" }
        : {
            kind: "whole-review",
            requirementId: unit.requirementId,
            title: lanGroupRequirementPath(unit.requirementId, byId) ?? "",
          },
    ),
    ...(snapshot.aiActions ?? []).flatMap((action): Array<TodoItem> =>
      action.status === "pending" && action.deciders.includes(snapshot.me)
        ? [
            {
              kind: "action",
              actionId: action.id,
              title: action.items.map((item) => item.title).join(", "),
            },
          ]
        : [],
    ),
    ...snapshot.drafts.flatMap((draft): Array<TodoItem> =>
      draft.status === "pending" &&
      (draft.requestedBy === snapshot.me || snapshot.me === snapshot.group.ownerMemberId)
        ? [{ kind: "draft", draftId: draft.id, title: draft.title }]
        : [],
    ),
    ...open.flatMap((task): Array<TodoItem> => {
      if (needsFailureAction(task, snapshot.me, snapshot.group.ownerMemberId)) {
        return [{ kind: "task", taskId: task.id, title: task.title, failed: true }];
      }
      return myTaskAction(task, snapshot.me, byId) === "complete"
        ? [{ kind: "task", taskId: task.id, title: task.title }]
        : [];
    }),
  ];
}

/** One alert per work or review round, regardless of progress and pull request updates. */
export interface MyTurn {
  readonly key: string;
  readonly kind: "approve" | "failed" | "review";
  readonly title: string;
  readonly selection: LanGroupBoardSelection;
}

export function myTurns(snapshot: LanGroupSnapshot): ReadonlyArray<MyTurn> {
  const {
    me,
    group: { ownerMemberId },
  } = snapshot;
  const byId = indexTasks(snapshot);
  const turns: MyTurn[] = [];
  for (const task of snapshot.tasks) {
    if (lanGroupTaskArchived(task, byId) || task.column === "done") continue;
    const approval =
      currentStage(task) === "waiting-approval" &&
      // Taken already, it only waits for a project to work in.
      task.progress?.accepted !== true &&
      isMyAi(task, me, ownerMemberId);
    if (!approval && !needsFailureAction(task, me, ownerMemberId)) continue;
    const kind = approval ? "approve" : "failed";
    turns.push({
      key: `${kind}:${task.id}:${task.round}`,
      kind,
      title: task.title,
      selection: { type: "task", taskId: task.id },
    });
  }
  for (const unit of myReviews(byId, me)) {
    const subject =
      unit.type === "task"
        ? byId.tasks.get(unit.taskId)!
        : byId.requirements.get(unit.requirementId)!;
    turns.push({
      key: `review:${lanGroupReviewUnitKey(unit)}:${subject.reviewRound}`,
      kind: "review",
      title: subject.title,
      selection: reviewSelection(unit),
    });
  }
  return turns;
}

/** "#42" from a pull request link, when the link carries its number. */
export function pullRequestNumber(url: string): string | null {
  const match = /\/(?:pull|pulls|merge_requests)\/(\d+)(?:[/?#]|$)/.exec(url);
  return match?.[1] === undefined ? null : `#${match[1]}`;
}

/** A task's details as one short line for its card. */
export function firstLine(text: string): string | null {
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  return line ?? null;
}

/** A card on the group board: a requirement with everything under it, or a standalone task. */
export type BoardCard =
  | {
      readonly type: "requirement";
      readonly requirement: LanGroupRequirement;
      /** Its tasks and its sub-requirements' tasks still on the board. */
      readonly tasks: ReadonlyArray<LanGroupTask>;
      readonly rollup: LanGroupRollup;
    }
  | { readonly type: "task"; readonly task: LanGroupTask; readonly rollup: LanGroupRollup };

const byOrder = (a: { readonly order: number }, b: { readonly order: number }) => a.order - b.order;

const liveRequirements = (byId: TaskById, parentId: string | null) =>
  byId.children.get(parentId) ?? [];
const liveTasksUnder = (byId: TaskById, requirementId: string | null) =>
  byId.directTasks.get(requirementId) ?? [];

export function requirementTasks(id: string, byId: TaskById) {
  return [
    ...liveTasksUnder(byId, id),
    ...liveRequirements(byId, id).flatMap((sub) => liveTasksUnder(byId, sub.id)),
  ];
}

/** One card per requirement still on the board, then one per standalone task. */
export function boardCards(byId: TaskById): Array<BoardCard> {
  return [
    ...liveRequirements(byId, null).map((requirement): BoardCard => {
      const tasks = requirementTasks(requirement.id, byId);
      return { type: "requirement", requirement, tasks, rollup: lanGroupRollup(tasks, byId) };
    }),
    ...liveTasksUnder(byId, null).map((task): BoardCard => ({
      type: "task",
      task,
      rollup: lanGroupRollup([task], byId),
    })),
  ];
}

const cardTasks = (card: BoardCard) => (card.type === "task" ? [card.task] : card.tasks);

const isMeOrMyAi = (assignee: LanGroupAssignee, me: LanGroupMemberId) =>
  assignee.type !== "group-ai" && assignee.memberId === me;

/** "Mine": I asked for it or answer for it, or I or my AI do one of its tasks. */
export function cardIsMine(card: BoardCard, me: LanGroupMemberId): boolean {
  if (
    card.type === "requirement" &&
    (card.requirement.requestedBy === me || card.requirement.ownerId === me)
  ) {
    return true;
  }
  return cardTasks(card).some((task) => isMeOrMyAi(task.assignee, me) || task.requestedBy === me);
}

export type OpenReview = Exclude<LanGroupReviewUnit, { readonly type: "none" }>;

/** The reviews I give that are ready for my verdict, one per task or whole review. */
function pendingReviewJob(
  request: LanGroupAiRequest,
  byId: TaskById,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
): OpenReview | null {
  const { job } = request;
  const id = lanGroupReviewJobSubject(job.taskId);
  if (id === null) return null;
  const task = byId.tasks.get(id);
  const requirement = byId.requirements.get(id);
  const subject = task ?? requirement;
  if (!subject || subject.groupId !== job.groupId || subject.reviewRound !== job.round) return null;
  const unit = task
    ? lanGroupReviewUnit(task, byId)
    : requirement
      ? {
          type: "requirement" as const,
          requirementId: requirement.id,
          reviewer: requirement.reviewer,
        }
      : null;
  if (!unit || unit.type === "none" || !lanGroupReviewOpen(unit, byId)) return null;
  const ai = unit.reviewer;
  return (ai.type === "member-ai" && ai.memberId === me) ||
    (ai.type === "group-ai" && ownerId === me)
    ? unit
    : null;
}

export function myReviews(
  byId: TaskById,
  me: LanGroupMemberId,
  ownerId = me,
  pending: ReadonlyArray<LanGroupAiRequest> = [],
): Array<OpenReview> {
  const found = new Map<string, OpenReview>();
  for (const task of byId.tasks.values()) {
    if (task.column !== "review" || lanGroupTaskArchived(task, byId)) continue;
    const unit = lanGroupReviewUnit(task, byId);
    if (unit.type === "none" || found.has(lanGroupReviewUnitKey(unit))) continue;
    const reviewer = unit.reviewer;
    if (reviewer.type === "member" && reviewer.memberId === me && lanGroupReviewOpen(unit, byId)) {
      found.set(lanGroupReviewUnitKey(unit), unit);
    }
  }
  for (const request of pending) {
    const unit = pendingReviewJob(request, byId, me, ownerId);
    if (unit) found.set(lanGroupReviewUnitKey(unit), unit);
  }
  return [...found.values()];
}

/** Where a review opens: a whole review on its page, a task's own review in its detail. */
export const reviewSelection = (unit: OpenReview): LanGroupBoardSelection =>
  unit.type === "task"
    ? { type: "task", taskId: unit.taskId }
    : { type: "review", requirementId: unit.requirementId };

export function reviewsByCard(reviews: ReadonlyArray<OpenReview>, byId: TaskById) {
  const result = new Map<string, OpenReview[]>();
  for (const unit of reviews) {
    const requirement =
      unit.type === "requirement" ? unit.requirementId : byId.tasks.get(unit.taskId)?.requirementId;
    const card = requirement
      ? (byId.requirements.get(requirement)?.parentId ?? requirement)
      : unit.type === "task"
        ? unit.taskId
        : unit.requirementId;
    append(result, card, unit);
  }
  return result;
}

/** A rollup as the personal board's progress bar draws it. */
export const rollupProgress = (rollup: LanGroupRollup): RequirementProgress => ({
  done: rollup.done,
  doing: rollup.doing + rollup.awaitingReview,
  ready: rollup.waitingAccept,
  waiting: rollup.blocked,
  total: rollup.total,
});

/** A group task's state as the personal board's mark draws it. */
export function statusMark(status: LanGroupTaskStatus): TaskState {
  switch (status.type) {
    case "done":
    case "archived":
      return "done";
    case "doing":
    case "awaiting-review":
      return "doing";
    case "waiting-accept":
      return "ready";
    case "blocked":
      return "waiting";
  }
}

/** A sub-requirement's state as one mark, from its rollup. */
export function rollupMark(rollup: LanGroupRollup): TaskState {
  if (rollup.total > 0 && rollup.done === rollup.total) return "done";
  if (rollup.column !== "todo") return "doing";
  const waiting = rollup.waitingOn;
  return waiting !== null && (waiting.type === "blocked" || waiting.type === "waits")
    ? "waiting"
    : "ready";
}

/** One row on a requirement card's face: a task right under it, or a sub-requirement. */
export type CardRow =
  | { readonly kind: "task"; readonly task: LanGroupTask; readonly status: LanGroupTaskStatus }
  | {
      readonly kind: "sub";
      readonly requirement: LanGroupRequirement;
      readonly rollup: LanGroupRollup;
    };

/** What needs someone soonest comes first: stuck, then reviews, work under way, then waits. */
const RANK = { stuck: 0, review: 1, doing: 2, accept: 3, closed: 4, waits: 5, empty: 6 } as const;

function rowRank(row: CardRow): number | null {
  if (row.kind === "task") {
    const status = row.status;
    switch (status.type) {
      case "done":
      case "archived":
        return null;
      case "blocked":
        return status.reason.type === "waits" ? RANK.waits : RANK.stuck;
      case "awaiting-review":
        return status.open ? RANK.review : RANK.closed;
      case "doing":
        return RANK.doing;
      case "waiting-accept":
        return RANK.accept;
    }
  }
  const { rollup } = row;
  if (rollup.total > 0 && rollup.done === rollup.total) return null;
  switch (rollup.waitingOn?.type) {
    case "blocked":
      return RANK.stuck;
    case "review":
      return RANK.review;
    case "doing":
      return RANK.doing;
    case "accept":
      return RANK.accept;
    case "waits":
      return RANK.waits;
    case undefined:
      return rollup.total === 0 ? RANK.empty : RANK.closed;
  }
}

/**
 * The rows a card face lists, what matters most first, leaving out finished ones and the task
 * its red line already names.
 */
export function cardRows(card: BoardCard, byId: TaskById): Array<CardRow> {
  const stuck = card.rollup.waitingOn?.type === "blocked" ? card.rollup.waitingOn.taskId : null;
  const rows: Array<CardRow> =
    card.type === "task"
      ? [{ kind: "task", task: card.task, status: lanGroupTaskStatus(card.task, byId) }]
      : [
          ...liveRequirements(byId, card.requirement.id).map((requirement): CardRow => ({
            kind: "sub",
            requirement,
            rollup: lanGroupRollup(requirementTasks(requirement.id, byId), byId),
          })),
          ...liveTasksUnder(byId, card.requirement.id).map((task): CardRow => ({
            kind: "task",
            task,
            status: lanGroupTaskStatus(task, byId),
          })),
        ];
  return rows
    .flatMap((row) => {
      const rank = rowRank(row);
      if (rank === null) return [];
      if (card.type === "requirement" && row.kind === "task" && row.task.id === stuck) return [];
      return [{ row, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}

/** One row of a requirement's task plan, in plan order. */
export type PlanRow =
  | { readonly kind: "sub"; readonly requirement: LanGroupRequirement }
  | {
      readonly kind: "task";
      readonly task: LanGroupTask;
      /** How far in it is drawn: under a sub-requirement, under the task an AI handed it out from. */
      readonly depth: number;
      /** An AI handed it out while working on the row above it. */
      readonly delegated: boolean;
      /** Where it moves up or down to (`task.reorder`'s afterId); undefined: it cannot. */
      readonly upAfter: LanGroupTaskId | null | undefined;
      readonly downAfter: LanGroupTaskId | undefined;
    };

function taskPlan(byId: TaskById, requirementId: string, depth: number): Array<PlanRow> {
  const tasks = liveTasksUnder(byId, requirementId);
  const ids = new Set<string>(tasks.map((task) => task.id));
  const roots = tasks.filter((task) => task.origin == null || !ids.has(task.origin.parentTaskId));
  const rows: Array<PlanRow> = [];
  const add = (task: LanGroupTask, level: number, at: number) => {
    const delegated = at === -1;
    rows.push({
      kind: "task",
      task,
      depth: level,
      delegated,
      upAfter: delegated || at < 1 ? undefined : (roots[at - 2]?.id ?? null),
      downAfter: delegated ? undefined : roots[at + 1]?.id,
    });
    for (const child of byId.delegated.get(task.id) ?? []) add(child, level + 1, -1);
  };
  roots.forEach((root, at) => add(root, depth, at));
  return rows;
}

/** A requirement's plan: each sub-requirement with its tasks indented, then its own tasks. */
export function planRows(requirement: LanGroupRequirement, byId: TaskById): Array<PlanRow> {
  return [
    ...liveRequirements(byId, requirement.id).flatMap((sub): Array<PlanRow> => [
      { kind: "sub", requirement: sub },
      ...taskPlan(byId, sub.id, 1),
    ]),
    ...taskPlan(byId, requirement.id, 0),
  ];
}

/** The other sub-requirements still on the board that wait on this one. */
export const waitedOnBy = (requirement: LanGroupRequirement, byId: TaskById) =>
  [...byId.requirements.values()].filter(
    (other) =>
      !lanGroupRequirementArchived(other.id, byId) &&
      pendingRequirements(other, byId).some((wait) => wait.id === requirement.id),
  );

export function pendingRequirements(requirement: LanGroupRequirement, byId: TaskById) {
  return requirement.waitsOn.flatMap((id) => {
    const wait = byId.requirements.get(id);
    return wait && requirementTasks(id, byId).some((task) => task.column !== "done") ? [wait] : [];
  });
}

/** Who may change a requirement: its or its requirement's requester or owner, or the group owner. */
export function canEditRequirement(
  requirement: LanGroupRequirement,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
  byId: TaskById,
): boolean {
  const parent =
    requirement.parentId === null ? undefined : byId.requirements.get(requirement.parentId);
  return (
    me === ownerId ||
    [requirement, parent].some((entry) => entry?.requestedBy === me || entry?.ownerId === me)
  );
}

/** Who may change a task's documents and place: its requester, its requirement's, or the owner. */
export function canEditTask(
  task: LanGroupTask,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
  byId: TaskById,
): boolean {
  const requirement =
    task.requirementId === null ? undefined : byId.requirements.get(task.requirementId);
  return (
    me === ownerId ||
    task.requestedBy === me ||
    (requirement !== undefined && canEditRequirement(requirement, me, ownerId, byId))
  );
}

/** A requirement's whole review: whether it is ready for a verdict, and the items delivered now. */
export function wholeReview(requirement: LanGroupRequirement, byId: TaskById) {
  const unit: OpenReview = {
    type: "requirement",
    requirementId: requirement.id,
    reviewer: requirement.reviewer,
  };
  const tasks = lanGroupReviewUnitTasks(unit, byId);
  return {
    open: lanGroupReviewOpen(unit, byId),
    missing: tasks.find((task) => task.column !== "done" && task.column !== "review"),
    items: tasks.filter((task) => task.column === "review").sort(byOrder),
  };
}

/**
 * Whether I give a whole review's verdict: its reviewer, or in the stead of an AI or a reviewer
 * who left, the requirement's requester or owner, or the group owner.
 */
export function canSettleWholeReview(
  requirement: LanGroupRequirement,
  me: LanGroupMemberId,
  ownerId: LanGroupMemberId,
  members: ReadonlyArray<LanGroupMember>,
  items: ReadonlyArray<LanGroupTask> = [],
): boolean {
  const reviewer = requirement.reviewer;
  if (reviewer.type === "member" && members.some((member) => member.id === reviewer.memberId)) {
    return reviewer.memberId === me;
  }
  return (
    (me === ownerId || me === requirement.requestedBy || me === requirement.ownerId) &&
    !items.some((item) => item.assignee.type === "member" && item.assignee.memberId === me)
  );
}

/** What is off the board and can come back: requirements, and tasks whose requirement is on it. */
export function archivedEntries(byId: TaskById) {
  return {
    requirements: [...byId.requirements.values()].filter((entry) =>
      lanGroupRequirementArchived(entry.id, byId),
    ),
    tasks: [...byId.tasks.values()].filter(
      (task) =>
        task.archivedAt != null &&
        (task.requirementId === null || !lanGroupRequirementArchived(task.requirementId, byId)),
    ),
  };
}

/** Whether a document link can go on the board: http or https, as the host requires. */
export function isDocUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export const reviewKey = (review: LanGroupTaskReview) =>
  review.mode === "reviewer" ? `reviewer:${assigneeKey(review.reviewer)}` : review.mode;

/** The host's defaultReview rules for a new task without an AI delegation origin. */
export function defaultTaskReview(
  requirement: LanGroupRequirement | null,
  assignee: LanGroupAssignee,
  me: LanGroupMemberId,
  groupOwner: LanGroupMemberId,
): LanGroupTaskReview {
  if (requirement === null) return { mode: "none" };
  const doer = assigneeKey(assignee);
  if (requirement.parentId !== null && assigneeKey(requirement.reviewer) !== doer)
    return { mode: "with-parent" };
  const candidates: LanGroupAssignee[] = [
    ...[me, requirement.ownerId, groupOwner].map((memberId) => ({
      type: "member" as const,
      memberId,
    })),
    { type: "group-ai" },
  ];
  const reviewer = candidates.find((candidate) => assigneeKey(candidate) !== doer);
  return reviewer ? { mode: "reviewer", reviewer } : { mode: "none" };
}
