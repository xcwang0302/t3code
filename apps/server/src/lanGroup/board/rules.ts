import {
  type BoardColumn,
  type LanGroupAiRef,
  type LanGroupAssignee,
  lanGroupAssigneeKey,
  type LanGroupBoardIndex,
  type LanGroupDraftContent,
  type LanGroupDraftTask,
  type LanGroupJobStage,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupRequirement,
  lanGroupRequirementArchived,
  lanGroupRequirementTasks,
  lanGroupReviewOpen,
  lanGroupReviewUnit,
  lanGroupReviewUnitKey,
  lanGroupReviewUnitTasks,
  type LanGroupReviewUnit,
  type LanGroupTask,
  lanGroupTaskArchived,
  type LanGroupTaskId,
  type LanGroupTaskProgress,
  type LanGroupTaskReview,
  lanGroupTaskWaits,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";

/**
 * The group board's rules as pure functions (design section 7), so the service only reads,
 * decides with these, and writes. Review units, waits and statuses are shared with clients in
 * `@t3tools/contracts`.
 */
export const aiKey = lanGroupAssigneeKey;

export const isAiTask = (task: LanGroupTask) => task.assignee.type !== "member";

export const isPersonTask = (task: LanGroupTask) => task.assignee.type === "member";

/** The stage the AI reported for the task's current round, if it reported one. */
export const currentStage = (task: LanGroupTask): LanGroupJobStage | null =>
  task.progress !== null && task.progress.round === task.round ? task.progress.stage : null;

export const isArchived = (task: LanGroupTask) => task.archivedAt != null;

/** The current round failed or its AI's owner declined it: a person retries or removes it. */
export const endedUndone = (task: LanGroupTask) => {
  const stage = currentStage(task);
  return stage === "failed" || stage === "declined";
};

const accepted = (task: LanGroupTask) =>
  task.progress?.round === task.round && task.progress.accepted === true;

/**
 * Whether a person may still change a task: before it starts (in to-do, and its AI has not taken
 * the current round), or after its AI failed. Null when neither.
 */
export function changeableState(
  task: LanGroupTask,
  taken: boolean,
): "not-started" | "failed" | null {
  if (isArchived(task) || task.column !== "todo") return null;
  if (isAiTask(task) && currentStage(task) === "failed") return "failed";
  return taken ? null : "not-started";
}

/** Whether a task can come off the board: not under way, not waiting for its review. */
export const archivable = (task: LanGroupTask) =>
  task.column === "done" || (task.column === "todo" && (endedUndone(task) || !accepted(task)));

/**
 * What a task's progress says as its next round is offered: the branch and pull request of the
 * last round stay to start from, but nobody has taken the new round yet.
 */
export const nextRoundProgress = (
  progress: LanGroupTaskProgress | null,
  round: number,
  now: string,
): LanGroupTaskProgress | null =>
  progress === null
    ? null
    : { ...progress, round, stage: "offered", accepted: false, updatedAt: now };

/** The task on its next round, offered again through the usual offer and its AI's rules. */
export const nextRound = (
  task: LanGroupTask,
  roundKind: NonNullable<LanGroupTask["roundKind"]>,
  now: string,
): LanGroupTask => ({
  ...task,
  column: "todo",
  round: task.round + 1,
  roundKind,
  progress: nextRoundProgress(task.progress, task.round + 1, now),
  completedAt: null,
  updatedAt: now,
});

/** Tasks still on the board that wait on this one. */
export const dependentsOf = (
  taskIds: ReadonlySet<string>,
  index: LanGroupBoardIndex,
): Array<LanGroupTask> =>
  [...index.tasks.values()].filter(
    (other) =>
      !taskIds.has(other.id) &&
      !lanGroupTaskArchived(other, index) &&
      other.waitsOn.some((id) => taskIds.has(id)),
  );

/**
 * AI tasks in todo whose waits are done: the AI line offers each round of these once. A round
 * that failed or was declined waits for a person to retry or remove it, and an archived task
 * never goes.
 */
export function readyAiTasks(index: LanGroupBoardIndex): Array<LanGroupTask> {
  return [...index.tasks.values()].filter(
    (task) =>
      isAiTask(task) &&
      task.column === "todo" &&
      !lanGroupTaskArchived(task, index) &&
      !endedUndone(task) &&
      lanGroupTaskWaits(task, index).length === 0,
  );
}

/** A review an AI gives: of one task (with what was handed out from it), or a whole review. */
export interface ReadyAiReview {
  readonly subject:
    | { readonly type: "task"; readonly task: LanGroupTask }
    | { readonly type: "requirement"; readonly requirement: LanGroupRequirement };
  readonly reviewer: LanGroupAiRef;
  readonly round: number;
  /** The delivered tasks it settles. */
  readonly items: ReadonlyArray<LanGroupTask>;
}

const reviewSubject = (unit: LanGroupReviewUnit, index: LanGroupBoardIndex) => {
  if (unit.type === "task") {
    const task = index.tasks.get(unit.taskId);
    return task === undefined ? null : ({ type: "task", task } as const);
  }
  if (unit.type === "requirement") {
    const requirement = index.requirements.get(unit.requirementId);
    return requirement === undefined ? null : ({ type: "requirement", requirement } as const);
  }
  return null;
};

const subjectReview = (subject: NonNullable<ReturnType<typeof reviewSubject>>) =>
  subject.type === "task"
    ? { round: subject.task.reviewRound, progress: subject.task.reviewProgress }
    : { round: subject.requirement.reviewRound, progress: subject.requirement.reviewProgress };

/** Open reviews whose reviewer is an AI, except a round its AI failed or declined. */
export function readyAiReviews(index: LanGroupBoardIndex): Array<ReadyAiReview> {
  const seen = new Set<string>();
  const ready: Array<ReadyAiReview> = [];
  for (const task of index.tasks.values()) {
    if (task.column !== "review" || lanGroupTaskArchived(task, index)) continue;
    const unit = lanGroupReviewUnit(task, index);
    const key = lanGroupReviewUnitKey(unit);
    if (unit.type === "none" || seen.has(key)) continue;
    seen.add(key);
    if (unit.reviewer.type === "member" || !lanGroupReviewOpen(unit, index)) continue;
    const subject = reviewSubject(unit, index);
    if (subject === null) continue;
    const { round, progress } = subjectReview(subject);
    const stage = progress?.round === round ? progress.stage : null;
    if (stage === "failed" || stage === "declined") continue;
    ready.push({
      subject,
      reviewer: unit.reviewer,
      round,
      items: lanGroupReviewUnitTasks(unit, index).filter((item) => item.column === "review"),
    });
  }
  return ready;
}

/** Why a task cannot go to this assignee, or null when it can. */
export function assigneeProblem(
  assignee: LanGroupAssignee,
  members: ReadonlyArray<LanGroupMember>,
): string | null {
  if (assignee.type === "group-ai") return null;
  const member = members.find((entry) => entry.id === assignee.memberId);
  if (member === undefined) return "The task goes to someone who is not in the group.";
  if (assignee.type === "member-ai" && member.ai === null) {
    return `${member.name} does not offer their AI to the group.`;
  }
  return null;
}

/** Why a task's reviewer is no good for it, or null: nobody checks their own work. */
export function reviewerProblem(task: LanGroupTask, index: LanGroupBoardIndex): string | null {
  if (task.column === "done" || lanGroupTaskArchived(task, index)) return null;
  const unit = lanGroupReviewUnit(task, index);
  if (unit.type === "none" || aiKey(unit.reviewer) !== aiKey(task.assignee)) return null;
  return `"${task.title}" would be reviewed by the one who does it; pick another reviewer.`;
}

/** Why a task cannot review this way where it is, or null. */
export function reviewPlaceProblem(task: LanGroupTask): string | null {
  if (task.review.mode === "none" && task.requirementId !== null) {
    return "A task under a requirement needs a reviewer; only a standalone task can skip review.";
  }
  if (task.review.mode === "with-parent" && task.requirementId === null && task.origin == null) {
    return "A standalone task has no requirement to be reviewed with.";
  }
  return null;
}

/**
 * Who reviews a new task where it goes, unless its creator said: a task an AI handed out with the
 * task it came from, one in a sub-requirement with it, one directly under a requirement its
 * requester (else the requirement's owner, the group owner, then the group AI, whichever is not
 * the one doing it), and a standalone task nobody.
 */
export function defaultReview(
  task: Pick<LanGroupTask, "assignee" | "requestedBy" | "origin" | "requirementId">,
  index: LanGroupBoardIndex,
  groupOwner: LanGroupMemberId,
): LanGroupTaskReview {
  const requirement =
    task.requirementId === null ? undefined : index.requirements.get(task.requirementId);
  const doer = aiKey(task.assignee);
  const parent = task.origin == null ? undefined : index.tasks.get(task.origin.parentTaskId);
  const withParent =
    parent !== undefined && parent.archivedAt == null
      ? lanGroupReviewUnit(parent, index)
      : requirement?.parentId != null
        ? ({
            type: "requirement",
            requirementId: requirement.id,
            reviewer: requirement.reviewer,
          } as const)
        : null;
  if (withParent !== null && (withParent.type === "none" || aiKey(withParent.reviewer) !== doer)) {
    return { mode: "with-parent" };
  }
  if (requirement === undefined && task.origin == null) return { mode: "none" };
  const candidates: Array<LanGroupAssignee> = [
    { type: "member", memberId: task.requestedBy },
    ...(requirement === undefined
      ? []
      : [{ type: "member" as const, memberId: requirement.ownerId }]),
    { type: "member", memberId: groupOwner },
    { type: "group-ai" },
  ];
  const reviewer = candidates.find((candidate) => aiKey(candidate) !== doer);
  return reviewer === undefined ? { mode: "none" } : { mode: "reviewer", reviewer };
}

/**
 * Two tasks that wait on each other, counting what a wait really waits for: a task reviewed with
 * the waiting one only needs delivering, any other is done once everything reviewed with it is
 * delivered and passes. A sub-requirement's waits count for each of its tasks. Null when none.
 */
export function waitsCircle(index: LanGroupBoardIndex): string | null {
  const live = [...index.tasks.values()].filter((task) => !lanGroupTaskArchived(task, index));
  const doneNeeds = (task: LanGroupTask): Array<LanGroupTask> => {
    const unit = lanGroupReviewUnit(task, index);
    return unit.type === "none" ? [task] : lanGroupReviewUnitTasks(unit, index);
  };
  const deliveryNeeds = (task: LanGroupTask): Array<LanGroupTask> => {
    const unitKey = lanGroupReviewUnitKey(lanGroupReviewUnit(task, index));
    const needs = task.waitsOn.flatMap((id) => {
      const other = index.tasks.get(id);
      if (other === undefined || other.column === "done" || lanGroupTaskArchived(other, index)) {
        return [];
      }
      const sameUnit =
        unitKey !== "none" && lanGroupReviewUnitKey(lanGroupReviewUnit(other, index)) === unitKey;
      return sameUnit ? [other] : doneNeeds(other);
    });
    const requirement =
      task.requirementId === null ? undefined : index.requirements.get(task.requirementId);
    for (const id of requirement?.waitsOn ?? []) {
      for (const other of lanGroupRequirementTasks(id, index)) {
        if (other.column !== "done" && !lanGroupTaskArchived(other, index)) {
          needs.push(...doneNeeds(other));
        }
      }
    }
    return needs;
  };
  const state = new Map<string, "open" | "closed">();
  const path: Array<LanGroupTask> = [];
  const visit = (task: LanGroupTask): string | null => {
    if (state.get(task.id) === "closed") return null;
    if (state.get(task.id) === "open") {
      const loop = path.slice(path.findIndex((entry) => entry.id === task.id));
      return loop.map((entry) => `"${entry.title}"`).join(" → ");
    }
    state.set(task.id, "open");
    path.push(task);
    for (const next of deliveryNeeds(task)) {
      const found = visit(next);
      if (found !== null) return found;
    }
    path.pop();
    state.set(task.id, "closed");
    return null;
  };
  for (const task of live) {
    const found = visit(task);
    if (found !== null) return found;
  }
  return requirementWaitsCircle(index);
}

/** Sub-requirements that wait on each other, even with no tasks in them yet. */
function requirementWaitsCircle(index: LanGroupBoardIndex): string | null {
  const state = new Map<string, "open" | "closed">();
  const path: Array<LanGroupRequirement> = [];
  const visit = (requirement: LanGroupRequirement): string | null => {
    if (state.get(requirement.id) === "closed") return null;
    if (state.get(requirement.id) === "open") {
      const loop = path.slice(path.findIndex((entry) => entry.id === requirement.id));
      return loop.map((entry) => `"${entry.title}"`).join(" → ");
    }
    state.set(requirement.id, "open");
    path.push(requirement);
    for (const id of requirement.waitsOn) {
      const next = index.requirements.get(id);
      if (next === undefined || lanGroupRequirementArchived(next.id, index)) continue;
      const found = visit(next);
      if (found !== null) return found;
    }
    path.pop();
    state.set(requirement.id, "closed");
    return null;
  };
  for (const requirement of index.requirements.values()) {
    const found = visit(requirement);
    if (found !== null) return found;
  }
  return null;
}

/** Who may edit a requirement: its requester or owner, its requirement's, or the group owner. */
export function canEditRequirement(
  requirement: LanGroupRequirement,
  caller: { readonly memberId: LanGroupMemberId; readonly isOwner: boolean },
  index: LanGroupBoardIndex,
): boolean {
  if (caller.isOwner) return true;
  const parent =
    requirement.parentId === null ? undefined : index.requirements.get(requirement.parentId);
  return [requirement, ...(parent === undefined ? [] : [parent])].some(
    (entry) => entry.requestedBy === caller.memberId || entry.ownerId === caller.memberId,
  );
}

/** Who may edit a task: its requester, who may edit its requirement, or the group owner. */
export function canEditTask(
  task: LanGroupTask,
  caller: { readonly memberId: LanGroupMemberId; readonly isOwner: boolean },
  index: LanGroupBoardIndex,
): boolean {
  if (caller.isOwner || task.requestedBy === caller.memberId) return true;
  const requirement =
    task.requirementId === null ? undefined : index.requirements.get(task.requirementId);
  return requirement !== undefined && canEditRequirement(requirement, caller, index);
}

/**
 * New orders for the siblings once `id` sits right after `afterId` (first when null). Returns the
 * ids whose order changes, with their new order.
 */
export function reorder<T extends { readonly id: string; readonly order: number }>(
  siblings: ReadonlyArray<T>,
  id: string,
  afterId: string | null,
): Array<{ readonly item: T; readonly order: number }> | null {
  const moving = siblings.find((entry) => entry.id === id);
  if (moving === undefined) return null;
  const rest = siblings.filter((entry) => entry.id !== id).toSorted((a, b) => a.order - b.order);
  const at = afterId === null ? 0 : rest.findIndex((entry) => entry.id === afterId) + 1;
  if (afterId !== null && at === 0) return null;
  const sorted = [...rest.slice(0, at), moving, ...rest.slice(at)];
  return sorted.flatMap((item, order) => (item.order === order ? [] : [{ item, order }]));
}

export const nextOrder = (siblings: ReadonlyArray<{ readonly order: number }>) =>
  siblings.reduce((max, entry) => Math.max(max, entry.order + 1), 0);

/**
 * Where a task an AI hands out sits in its chain, or why it cannot be handed out: at most
 * `maxTasks` handed-out tasks under one root, `maxDepth` levels, and never back to an AI already
 * working up the chain (it could hand the work back and forth for ever).
 */
export function delegationPlace(
  parent: LanGroupTask,
  assignee: LanGroupAssignee,
  tasks: ReadonlyArray<LanGroupTask>,
  limits: { readonly maxTasks: number; readonly maxDepth: number },
): { readonly rootTaskId: LanGroupTaskId; readonly depth: number } | { readonly problem: string } {
  const rootTaskId = parent.origin?.rootTaskId ?? parent.id;
  const depth = (parent.origin?.depth ?? 0) + 1;
  if (depth > limits.maxDepth) {
    return {
      problem: `Work handed out by AIs goes at most ${limits.maxDepth} levels deep; this would be level ${depth}.`,
    };
  }
  const handedOut = tasks.filter((task) => task.origin?.rootTaskId === rootTaskId).length;
  if (handedOut >= limits.maxTasks) {
    return {
      problem: `AIs already handed out ${limits.maxTasks} tasks for the task a person asked for, the most they may.`,
    };
  }
  if (assignee.type !== "member") {
    const chain = new Set<string>();
    const byId = new Map(tasks.map((task) => [task.id, task]));
    let task: LanGroupTask | undefined = parent;
    for (let step = 0; task !== undefined && step < depth; step++) {
      chain.add(aiKey(task.assignee));
      task = task.origin == null ? undefined : byId.get(task.origin.parentTaskId);
    }
    if (chain.has(aiKey(assignee))) {
      return {
        problem:
          "That AI already works on a task further up this chain; handing it work could go round in circles.",
      };
    }
  }
  return { rootTaskId, depth };
}

/**
 * The column an AI's report moves its task to. Waiting for the AI's owner to agree stays in
 * todo, since nothing has started yet; a failed round goes back there to be retried or removed.
 */
export function columnForStage(stage: LanGroupJobStage, reviewed: boolean): BoardColumn {
  switch (stage) {
    case "offered":
    case "waiting-approval":
    case "declined":
    case "failed":
      return "todo";
    case "started":
    case "pr-opened":
      return "doing";
    case "awaiting-review":
      return reviewed ? "review" : "done";
  }
}

/**
 * A report that arrives after the round ended, e.g. checks finishing after the AI stopped: it
 * refreshes the pull request and checks but keeps the round's stage, summary and screenshots.
 */
export function mergeLateProgress(
  previous: LanGroupTaskProgress | null,
  incoming: LanGroupTaskProgress,
): LanGroupTaskProgress {
  if (previous === null || incoming.stage === "awaiting-review") return incoming;
  return {
    ...incoming,
    stage: previous.stage,
    prUrl: incoming.prUrl ?? previous.prUrl,
    prTitle: incoming.prTitle ?? previous.prTitle,
    branch: incoming.branch ?? previous.branch,
    summary: incoming.summary ?? previous.summary,
    screenshots: incoming.screenshots.length > 0 ? incoming.screenshots : previous.screenshots,
  };
}

/**
 * Why a draft does not hold together, or null when it does. `resolved`: it is about to go onto
 * the board, so everyone who does or reviews something must be picked.
 */
export function draftProblem(
  draft: Pick<LanGroupDraftContent, "subRequirements" | "tasks">,
  members: ReadonlyArray<LanGroupMember>,
  { resolved }: { readonly resolved: boolean },
): string | null {
  if (draft.tasks.length === 0) return "The draft has no tasks.";
  const subs = new Set<string>();
  for (const sub of draft.subRequirements) {
    if (subs.has(sub.ref)) return `Two sub-requirements in the draft are both called "${sub.ref}".`;
    subs.add(sub.ref);
  }
  const refs = new Set<string>();
  for (const task of draft.tasks) {
    if (refs.has(task.ref)) return `Two tasks in the draft are both called "${task.ref}".`;
    refs.add(task.ref);
  }
  const person = (who: LanGroupAssignee | null, what: string) => {
    if (who === null) return resolved ? what : null;
    return assigneeProblem(who, members);
  };
  for (const sub of draft.subRequirements) {
    const problem = person(sub.reviewer, `Pick who reviews "${sub.title}".`);
    if (problem !== null) return problem;
    if (sub.waitsOn.some((ref) => !subs.has(ref) || ref === sub.ref)) {
      return `"${sub.title}" waits on a sub-requirement the draft does not have.`;
    }
  }
  for (const task of draft.tasks) {
    const doer = person(task.assignee, `Pick who does "${task.title}".`);
    if (doer !== null) return doer;
    if (task.review.mode === "reviewer") {
      const reviewer = person(task.review.reviewer, `Pick who reviews "${task.title}".`);
      if (reviewer !== null) return reviewer;
    }
    if (task.subRequirement !== null && !subs.has(task.subRequirement)) {
      return `"${task.title}" sits in a sub-requirement the draft does not have.`;
    }
    if (task.waitsOn.some((ref) => !refs.has(ref))) {
      return `"${task.title}" waits on a task the draft does not have.`;
    }
  }
  return null;
}

/**
 * Whether someone may pick the model an AI works with: only its own computer knows its models and
 * its owner decides, so a member picks for their own AI and the group owner for the group AI.
 */
export function mayPickAiModel(
  who: LanGroupAssignee | null,
  caller: { readonly memberId: LanGroupMemberId; readonly isOwner: boolean },
): boolean {
  if (who === null || who.type === "member") return false;
  return who.type === "group-ai" ? caller.isOwner : who.memberId === caller.memberId;
}

/**
 * A draft's tasks with the model each AI is to use. A task that leaves it out keeps the one it had
 * while it goes to the same AI, so a rewrite that does not mention models keeps them; a new pick
 * must be the caller's own to make (`mayPickAiModel`). Returns why not, when it is not.
 */
export function draftTasksWithModels(
  tasks: ReadonlyArray<LanGroupDraftTask>,
  before: ReadonlyArray<LanGroupDraftTask>,
  caller: { readonly memberId: LanGroupMemberId; readonly isOwner: boolean },
): { readonly tasks: Array<LanGroupDraftTask> } | { readonly problem: string } {
  const result: Array<LanGroupDraftTask> = [];
  for (const task of tasks) {
    const previous = before.find((entry) => entry.ref === task.ref);
    const kept =
      previous?.assignee != null &&
      task.assignee !== null &&
      aiKey(previous.assignee) === aiKey(task.assignee)
        ? (previous.aiModel ?? null)
        : null;
    const aiModel = task.aiModel === undefined ? kept : task.aiModel;
    const unchanged = aiModel !== null && kept !== null && modelSelectionsEqual(aiModel, kept);
    if (aiModel !== null && !unchanged && !mayPickAiModel(task.assignee, caller)) {
      return {
        problem: `Only the AI's owner can pick the model for "${task.title}": a member for their own AI, the group owner for the group AI.`,
      };
    }
    const { aiModel: _left, ...rest } = task;
    result.push(aiModel === null ? rest : { ...rest, aiModel });
  }
  return { tasks: result };
}
