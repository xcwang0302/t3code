import {
  IsoDateTime,
  LAN_GROUP_DELEGATION_MAX_DEPTH,
  LAN_GROUP_DELEGATION_MAX_TASKS,
  LAN_GROUP_DOC_LINKS_MAX,
  type LanGroupAiRef,
  LanGroupAssignee as LanGroupAssigneeSchema,
  type LanGroupAssignee,
  LanGroupAttachment,
  type LanGroupAttachmentId,
  lanGroupBoardIndex,
  type LanGroupBoardIndex,
  type LanGroupCommand,
  LanGroupDocLink,
  LanGroupDocLinkId,
  type LanGroupDocLinkTarget,
  LanGroupDraft,
  LanGroupDraftId,
  LanGroupError,
  type LanGroupEvent,
  type LanGroupId,
  LanGroupMemberId,
  type LanGroupMessageId,
  LanGroupRequirement,
  LanGroupRequirementId,
  lanGroupRequirementArchived,
  lanGroupRequirementPath,
  lanGroupRequirementTasks,
  lanGroupReviewJobSubject,
  lanGroupReviewJobTaskId,
  lanGroupReviewOpen,
  lanGroupReviewUnit,
  lanGroupReviewUnitKey,
  lanGroupReviewUnitTasks,
  type LanGroupReviewUnit,
  LanGroupRoundKind,
  LanGroupTask,
  lanGroupTaskArchived,
  type LanGroupTaskChange,
  LanGroupTaskId,
  LanGroupTaskOrigin,
  LanGroupTaskProgress,
  LanGroupTaskReview,
  lanGroupTaskWaits,
  ModelSelection,
  parseLanGroupJobId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import {
  LanGroupBoard,
  BoardCommandReceipt,
  type LanGroupBoardCaller,
  type LanGroupReadyReview,
} from "../ports/LanGroupBoard.ts";
import { LanGroupBus } from "../ports/LanGroupBus.ts";
import {
  aiKey,
  archivable,
  assigneeProblem,
  canEditRequirement,
  canEditTask,
  changeableState,
  columnForStage,
  currentStage,
  defaultReview,
  delegationPlace,
  dependentsOf,
  draftProblem,
  draftTasksWithModels,
  endedUndone,
  isAiTask,
  isArchived,
  isPersonTask,
  mayPickAiModel,
  mergeLateProgress,
  nextOrder,
  nextRound,
  nextRoundProgress,
  readyAiReviews,
  readyAiTasks,
  reorder,
  reviewerProblem,
  reviewPlaceProblem,
  waitsCircle,
} from "./rules.ts";
import { ensureLanGroupBoardSchema } from "./schema.ts";

/**
 * Board line ③ (群看板与验收): requirements, drafts, tasks, dependencies and reviews of the groups
 * this machine hosts, in the shared SQLite. Every change is one transaction and is published
 * through LanGroupBus after it commits.
 */
const TaskRow = Schema.Struct({
  task_id: LanGroupTask.fields.id,
  group_id: LanGroupTask.fields.groupId,
  requirement_id: LanGroupTask.fields.requirementId,
  title: LanGroupTask.fields.title,
  details: LanGroupTask.fields.details,
  acceptance_criteria: Schema.fromJsonString(LanGroupTask.fields.acceptanceCriteria),
  assignee: Schema.fromJsonString(LanGroupTask.fields.assignee),
  review: Schema.fromJsonString(LanGroupTaskReview),
  waits_on: Schema.fromJsonString(LanGroupTask.fields.waitsOn),
  column_key: LanGroupTask.fields.column,
  requested_by: LanGroupTask.fields.requestedBy,
  round_no: LanGroupTask.fields.round,
  return_reason: LanGroupTask.fields.returnReason,
  progress: Schema.NullOr(Schema.fromJsonString(LanGroupTaskProgress)),
  review_round: LanGroupTask.fields.reviewRound,
  review_progress: Schema.NullOr(Schema.fromJsonString(LanGroupTaskProgress)),
  order_no: LanGroupTask.fields.order,
  doc_links: Schema.fromJsonString(Schema.Array(LanGroupDocLink)),
  source_message_id: LanGroupTask.fields.sourceMessageId,
  attachments: Schema.fromJsonString(Schema.Array(LanGroupAttachment)),
  origin: Schema.NullOr(Schema.fromJsonString(LanGroupTaskOrigin)),
  ai_model: Schema.NullOr(Schema.fromJsonString(ModelSelection)),
  round_kind: LanGroupRoundKind,
  archived_at: Schema.NullOr(IsoDateTime),
  handed_on_by: Schema.NullOr(LanGroupMemberId),
  created_at: LanGroupTask.fields.createdAt,
  updated_at: LanGroupTask.fields.updatedAt,
  completed_at: LanGroupTask.fields.completedAt,
});

const RequirementRow = Schema.Struct({
  requirement_id: LanGroupRequirement.fields.id,
  group_id: LanGroupRequirement.fields.groupId,
  parent_id: LanGroupRequirement.fields.parentId,
  title: LanGroupRequirement.fields.title,
  details: LanGroupRequirement.fields.details,
  requested_by: LanGroupRequirement.fields.requestedBy,
  owner_id: LanGroupRequirement.fields.ownerId,
  default_assignee: Schema.NullOr(Schema.fromJsonString(LanGroupAssigneeSchema)),
  reviewer: Schema.fromJsonString(LanGroupRequirement.fields.reviewer),
  waits_on: Schema.fromJsonString(LanGroupRequirement.fields.waitsOn),
  order_no: LanGroupRequirement.fields.order,
  doc_links: Schema.fromJsonString(LanGroupRequirement.fields.docLinks),
  review_round: LanGroupRequirement.fields.reviewRound,
  review_progress: Schema.NullOr(Schema.fromJsonString(LanGroupTaskProgress)),
  draft_id: LanGroupRequirement.fields.draftId,
  source_message_id: LanGroupRequirement.fields.sourceMessageId,
  archived_at: LanGroupRequirement.fields.archivedAt,
  created_at: LanGroupRequirement.fields.createdAt,
  updated_at: LanGroupRequirement.fields.updatedAt,
});

const DraftRow = Schema.Struct({
  version: Schema.Number,
  draft_id: LanGroupDraft.fields.id,
  group_id: LanGroupTask.fields.groupId,
  title: LanGroupDraft.fields.title,
  requested_by: LanGroupDraft.fields.requestedBy,
  source_message_id: LanGroupDraft.fields.sourceMessageId,
  source: Schema.fromJsonString(LanGroupDraft.fields.source),
  sub_requirements: Schema.fromJsonString(LanGroupDraft.fields.subRequirements),
  tasks: Schema.fromJsonString(LanGroupDraft.fields.tasks),
  status: LanGroupDraft.fields.status,
  confirmed_by: LanGroupDraft.fields.confirmedBy,
  confirmed_at: LanGroupDraft.fields.confirmedAt,
  created_at: LanGroupDraft.fields.createdAt,
});

const decodeTaskRows = Schema.decodeUnknownEffect(Schema.Array(TaskRow));
const encodeTaskRow = Schema.encodeEffect(TaskRow);
const decodeRequirementRows = Schema.decodeUnknownEffect(Schema.Array(RequirementRow));
const encodeRequirementRow = Schema.encodeEffect(RequirementRow);
const decodeDraftRows = Schema.decodeUnknownEffect(Schema.Array(DraftRow));
const encodeDraftRow = Schema.encodeEffect(DraftRow);

const toTask = (row: typeof TaskRow.Type): LanGroupTask => ({
  id: row.task_id,
  groupId: row.group_id,
  requirementId: row.requirement_id,
  title: row.title,
  details: row.details,
  acceptanceCriteria: row.acceptance_criteria,
  assignee: row.assignee,
  review: row.review,
  waitsOn: row.waits_on,
  column: row.column_key,
  requestedBy: row.requested_by,
  round: row.round_no,
  returnReason: row.return_reason,
  progress: row.progress,
  reviewRound: row.review_round,
  reviewProgress: row.review_progress,
  order: row.order_no,
  docLinks: row.doc_links,
  sourceMessageId: row.source_message_id,
  attachments: row.attachments,
  origin: row.origin,
  aiModel: row.ai_model,
  roundKind: row.round_kind,
  archivedAt: row.archived_at,
  handedOnBy: row.handed_on_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  completedAt: row.completed_at,
});

const toTaskRow = (task: LanGroupTask): typeof TaskRow.Type => ({
  task_id: task.id,
  group_id: task.groupId,
  requirement_id: task.requirementId,
  title: task.title,
  details: task.details,
  acceptance_criteria: task.acceptanceCriteria,
  assignee: task.assignee,
  review: task.review,
  waits_on: task.waitsOn,
  column_key: task.column,
  requested_by: task.requestedBy,
  round_no: task.round,
  return_reason: task.returnReason,
  progress: task.progress,
  review_round: task.reviewRound,
  review_progress: task.reviewProgress,
  order_no: task.order,
  doc_links: task.docLinks,
  source_message_id: task.sourceMessageId,
  attachments: task.attachments ?? [],
  origin: task.origin ?? null,
  ai_model: task.aiModel ?? null,
  round_kind: task.roundKind ?? "first",
  archived_at: task.archivedAt ?? null,
  handed_on_by: task.handedOnBy ?? null,
  created_at: task.createdAt,
  updated_at: task.updatedAt,
  completed_at: task.completedAt,
});

const toRequirement = (row: typeof RequirementRow.Type): LanGroupRequirement => ({
  id: row.requirement_id,
  groupId: row.group_id,
  parentId: row.parent_id,
  title: row.title,
  details: row.details,
  requestedBy: row.requested_by,
  ownerId: row.owner_id,
  defaultAssignee: row.default_assignee,
  reviewer: row.reviewer,
  waitsOn: row.waits_on,
  order: row.order_no,
  docLinks: row.doc_links,
  reviewRound: row.review_round,
  reviewProgress: row.review_progress,
  draftId: row.draft_id,
  sourceMessageId: row.source_message_id,
  archivedAt: row.archived_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toRequirementRow = (requirement: LanGroupRequirement): typeof RequirementRow.Type => ({
  requirement_id: requirement.id,
  group_id: requirement.groupId,
  parent_id: requirement.parentId,
  title: requirement.title,
  details: requirement.details,
  requested_by: requirement.requestedBy,
  owner_id: requirement.ownerId,
  default_assignee: requirement.defaultAssignee,
  reviewer: requirement.reviewer,
  waits_on: requirement.waitsOn,
  order_no: requirement.order,
  doc_links: requirement.docLinks,
  review_round: requirement.reviewRound,
  review_progress: requirement.reviewProgress,
  draft_id: requirement.draftId,
  source_message_id: requirement.sourceMessageId,
  archived_at: requirement.archivedAt,
  created_at: requirement.createdAt,
  updated_at: requirement.updatedAt,
});

/** What a task made on the board starts with besides these. */
interface NewTask {
  readonly id: LanGroupTaskId;
  readonly groupId: LanGroupId;
  readonly requirementId: LanGroupRequirementId | null;
  readonly title: string;
  readonly details: string;
  readonly acceptanceCriteria: ReadonlyArray<string>;
  readonly assignee: LanGroupAssignee;
  readonly review: LanGroupTaskReview;
  readonly waitsOn: ReadonlyArray<LanGroupTaskId>;
  readonly order: number;
  readonly requestedBy: LanGroupMemberId;
  readonly sourceMessageId: LanGroupMessageId | null;
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
  readonly origin: LanGroupTaskOrigin | null;
}

const newTask = (fields: NewTask, now: string): LanGroupTask => ({
  ...fields,
  column: "todo",
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  docLinks: [],
  aiModel: null,
  roundKind: "first",
  archivedAt: null,
  handedOnBy: null,
  createdAt: now,
  updatedAt: now,
  completedAt: null,
});

const toDraft = (row: typeof DraftRow.Type): LanGroupDraft => ({
  id: row.draft_id,
  version: row.version,
  title: row.title,
  requestedBy: row.requested_by,
  sourceMessageId: row.source_message_id,
  source: row.source,
  subRequirements: row.sub_requirements,
  tasks: row.tasks,
  status: row.status,
  confirmedBy: row.confirmed_by,
  confirmedAt: row.confirmed_at,
  createdAt: row.created_at,
});

const toDraftRow = (draft: LanGroupDraft, groupId: LanGroupId): typeof DraftRow.Type => ({
  draft_id: draft.id,
  version: draft.version ?? 0,
  group_id: groupId,
  title: draft.title,
  requested_by: draft.requestedBy,
  source_message_id: draft.sourceMessageId,
  source: draft.source,
  sub_requirements: draft.subRequirements,
  tasks: draft.tasks,
  status: draft.status,
  confirmed_by: draft.confirmedBy,
  confirmed_at: draft.confirmedAt,
  created_at: draft.createdAt,
});

type BoardFailure = LanGroupError | SqlError.SqlError | Schema.SchemaError;

const boardError = (
  code: "not-found" | "forbidden" | "invalid" | "conflict" | "unavailable",
  message: string,
) => new LanGroupError({ message, code });

/** A group's board as one change sees it. */
interface Board {
  readonly requirements: ReadonlyArray<LanGroupRequirement>;
  readonly tasks: ReadonlyArray<LanGroupTask>;
  readonly index: LanGroupBoardIndex;
}

const boardOf = (
  requirements: ReadonlyArray<LanGroupRequirement>,
  tasks: ReadonlyArray<LanGroupTask>,
): Board => ({ requirements, tasks, index: lanGroupBoardIndex({ requirements, tasks }) });

/** The board with these tasks and requirements changed or added. */
function withChanges(
  board: Board,
  tasks: ReadonlyArray<LanGroupTask>,
  requirements: ReadonlyArray<LanGroupRequirement> = [],
): Board {
  const taskById = new Map(board.tasks.map((task) => [task.id, task]));
  for (const task of tasks) taskById.set(task.id, task);
  const requirementById = new Map(board.requirements.map((entry) => [entry.id, entry]));
  for (const entry of requirements) requirementById.set(entry.id, entry);
  return boardOf([...requirementById.values()], [...taskById.values()]);
}

/** What one change decides: tasks and requirements it changes or adds, the draft it settles. */
interface BoardDecision {
  readonly tasks?: ReadonlyArray<LanGroupTask>;
  readonly requirements?: ReadonlyArray<LanGroupRequirement>;
  readonly draft?: LanGroupDraft;
}

const reviewSubjectKey = (unit: LanGroupReviewUnit) =>
  unit.type === "none" ? null : lanGroupReviewUnitKey(unit);

/** Each open review, with the exact tasks it settles: a round covers only that set. */
const openReviews = (board: Board) => {
  const open = new Map<string, { readonly unit: LanGroupReviewUnit; readonly items: string }>();
  for (const task of board.tasks) {
    if (task.column !== "review" || lanGroupTaskArchived(task, board.index)) continue;
    const unit = lanGroupReviewUnit(task, board.index);
    const key = reviewSubjectKey(unit);
    if (key !== null && !open.has(key) && lanGroupReviewOpen(unit, board.index)) {
      const items = lanGroupReviewUnitTasks(unit, board.index)
        .map((entry) => entry.id)
        .sort()
        .join(",");
      open.set(key, { unit, items });
    }
  }
  return open;
};

/** An AI task that could go before but now waits on something, on a round nobody took yet. */
const newlyBlocked = (task: LanGroupTask, before: Board, after: Board) => {
  const was = before.index.tasks.get(task.id);
  return (
    was !== undefined &&
    was.round === task.round &&
    isAiTask(task) &&
    task.column === "todo" &&
    !lanGroupTaskArchived(task, after.index) &&
    !endedUndone(task) &&
    task.progress?.accepted !== true &&
    lanGroupTaskWaits(was, before.index).length === 0 &&
    lanGroupTaskWaits(task, after.index).length > 0
  );
};

/**
 * Applies a decision and what follows: delivered work never loses its reviewer (refused); an AI
 * round that now waits on something moves to its next round, withdrawing its offer; a review that
 * closed or whose tasks changed starts its next round, so a verdict on the old set is refused.
 */
function settle(
  before: Board,
  decision: BoardDecision,
  now: string,
):
  | { readonly tasks: Array<LanGroupTask>; readonly requirements: Array<LanGroupRequirement> }
  | {
      readonly problem: string;
    } {
  const changedTasks = new Map<string, LanGroupTask>();
  const changedRequirements = new Map<string, LanGroupRequirement>();
  for (const task of decision.tasks ?? []) changedTasks.set(task.id, task);
  for (const entry of decision.requirements ?? []) changedRequirements.set(entry.id, entry);
  let after = withChanges(before, [...changedTasks.values()], [...changedRequirements.values()]);
  const unreviewed = after.tasks.find(
    (task) =>
      task.column === "review" &&
      !lanGroupTaskArchived(task, after.index) &&
      lanGroupReviewUnit(task, after.index).type === "none",
  );
  if (unreviewed !== undefined) {
    return {
      problem: `"${unreviewed.title}" waits for its review; this change would leave it without a reviewer.`,
    };
  }
  const blocked = after.tasks.filter((task) => newlyBlocked(task, before, after));
  for (const task of blocked)
    changedTasks.set(task.id, nextRound(task, task.roundKind ?? "first", now));
  if (blocked.length > 0) {
    after = withChanges(before, [...changedTasks.values()], [...changedRequirements.values()]);
  }
  const stillOpen = openReviews(after);
  for (const [key, { unit, items }] of openReviews(before)) {
    if (stillOpen.get(key)?.items === items) continue;
    if (unit.type === "task") {
      const task = after.index.tasks.get(unit.taskId);
      if (task !== undefined) {
        changedTasks.set(task.id, { ...task, reviewRound: task.reviewRound + 1, updatedAt: now });
      }
    } else if (unit.type === "requirement") {
      const entry = after.index.requirements.get(unit.requirementId);
      if (entry !== undefined) {
        changedRequirements.set(entry.id, {
          ...entry,
          reviewRound: entry.reviewRound + 1,
          updatedAt: now,
        });
      }
    }
  }
  return { tasks: [...changedTasks.values()], requirements: [...changedRequirements.values()] };
}

const done = (task: LanGroupTask, now: string): LanGroupTask =>
  task.column === "done" ? task : { ...task, column: "done", completedAt: now, updatedAt: now };

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureLanGroupBoardSchema.pipe(Effect.orDie);
  const bus = yield* LanGroupBus;
  const random = yield* SecureRandom.SecureRandom;
  const writes = yield* Semaphore.make(1);

  const newId = (prefix: string) =>
    random.uuidV4().pipe(
      Effect.orDie,
      Effect.map((uuid) => `${prefix}:${uuid}`),
    );
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  /**
   * The id of what a member's command creates: from its request id when it has one, so a retry
   * after the change committed but failed to go out finds the same row instead of adding one.
   */
  const createdId = (prefix: string, caller: LanGroupBoardCaller | null) =>
    caller?.requestId === undefined
      ? newId(prefix)
      : Effect.succeed(`${prefix}:${caller.memberId}:${encodeURIComponent(caller.requestId)}`);

  // Storage faults reach callers as a plain LanGroupError; the cause goes to the log.
  const storage = <A, R>(effect: Effect.Effect<A, BoardFailure, R>) =>
    effect.pipe(
      Effect.catchTags({
        SqlError: (cause) =>
          Effect.logError("LAN group board storage failed", cause).pipe(
            Effect.andThen(Effect.fail(new LanGroupError({ message: "The group board failed." }))),
          ),
        SchemaError: (cause) =>
          Effect.logError("LAN group board holds an unreadable row", cause).pipe(
            Effect.andThen(Effect.fail(new LanGroupError({ message: "The group board failed." }))),
          ),
      }),
    );

  // Review rows from before reviews moved onto tasks stay behind archived; the board skips them.
  const readTasks = (groupId: LanGroupId) =>
    sql`
      SELECT * FROM lan_group_tasks WHERE group_id = ${groupId} AND kind = 'work'
      ORDER BY created_at, rowid
    `.pipe(
      Effect.flatMap(decodeTaskRows),
      Effect.map((rows) => rows.map(toTask)),
    );

  const readRequirements = (groupId: LanGroupId) =>
    sql`
      SELECT * FROM lan_group_requirements WHERE group_id = ${groupId} ORDER BY created_at, rowid
    `.pipe(
      Effect.flatMap(decodeRequirementRows),
      Effect.map((rows) => rows.map(toRequirement)),
    );

  const readBoard = (groupId: LanGroupId) =>
    Effect.all([readRequirements(groupId), readTasks(groupId)]).pipe(
      Effect.map(([requirements, tasks]) => boardOf(requirements, tasks)),
    );

  const readDrafts = (groupId: LanGroupId) =>
    sql`
      SELECT * FROM lan_group_drafts WHERE group_id = ${groupId} ORDER BY created_at, rowid
    `.pipe(
      Effect.flatMap(decodeDraftRows),
      Effect.map((rows) => rows.map(toDraft)),
    );

  const insertTask = (task: LanGroupTask) =>
    encodeTaskRow(toTaskRow(task)).pipe(
      Effect.flatMap(
        (row) => sql`INSERT INTO lan_group_tasks ${sql.insert({ ...row, kind: "work" })}`,
      ),
    );

  // Everything the rules and edits change after a task is made.
  const updateTask = (task: LanGroupTask) =>
    encodeTaskRow(toTaskRow(task)).pipe(
      Effect.flatMap(
        (row) => sql`
          UPDATE lan_group_tasks
          SET requirement_id = ${row.requirement_id}, title = ${row.title},
            details = ${row.details}, acceptance_criteria = ${row.acceptance_criteria},
            assignee = ${row.assignee}, review = ${row.review}, waits_on = ${row.waits_on},
            column_key = ${row.column_key}, round_no = ${row.round_no},
            return_reason = ${row.return_reason}, progress = ${row.progress},
            review_round = ${row.review_round}, review_progress = ${row.review_progress},
            order_no = ${row.order_no}, doc_links = ${row.doc_links}, ai_model = ${row.ai_model},
            round_kind = ${row.round_kind}, archived_at = ${row.archived_at},
            handed_on_by = ${row.handed_on_by}, updated_at = ${row.updated_at},
            completed_at = ${row.completed_at}
          WHERE task_id = ${row.task_id}
        `,
      ),
    );

  const upsertRequirement = (requirement: LanGroupRequirement) =>
    encodeRequirementRow(toRequirementRow(requirement)).pipe(
      Effect.flatMap(
        (row) => sql`
          INSERT INTO lan_group_requirements ${sql.insert(row)}
          ON CONFLICT (requirement_id) DO UPDATE SET
            parent_id = excluded.parent_id, title = excluded.title, details = excluded.details,
            owner_id = excluded.owner_id, default_assignee = excluded.default_assignee,
            reviewer = excluded.reviewer, waits_on = excluded.waits_on,
            order_no = excluded.order_no, doc_links = excluded.doc_links,
            review_round = excluded.review_round, review_progress = excluded.review_progress,
            archived_at = excluded.archived_at, updated_at = excluded.updated_at
        `,
      ),
    );

  const setRoundRequester = (taskId: LanGroupTaskId, memberId: LanGroupMemberId) =>
    sql`UPDATE lan_group_tasks SET round_requested_by = ${memberId} WHERE task_id = ${taskId}`;

  const memberIds = (groupId: LanGroupId) =>
    bus
      .listMembers(groupId)
      .pipe(Effect.map((members) => new Set<string>(members.map((member) => member.id))));

  const requireAssignable = Effect.fn("LanGroupBoard.requireAssignable")(function* (
    groupId: LanGroupId,
    assignee: LanGroupAssignee,
  ) {
    const problem = assigneeProblem(assignee, yield* bus.listMembers(groupId));
    if (problem !== null) return yield* boardError("invalid", problem);
  });

  const requireMember = Effect.fn("LanGroupBoard.requireMember")(function* (
    groupId: LanGroupId,
    memberId: LanGroupMemberId,
  ) {
    if (!(yield* memberIds(groupId)).has(memberId)) {
      return yield* boardError("invalid", "That names someone who is not in the group.");
    }
  });

  const requireTitle = (title: string, what = "task") => {
    const trimmed = title.trim();
    return trimmed.length === 0
      ? Effect.fail(boardError("invalid", `The ${what} has no title.`))
      : Effect.succeed(trimmed);
  };

  /** Files someone uploaded to the group, to hand to the task's AI. */
  const readAttachments = (groupId: LanGroupId, ids: ReadonlyArray<LanGroupAttachmentId>) =>
    Effect.forEach(ids, (id) =>
      bus.readAttachment(groupId, id).pipe(Effect.map(({ attachment }) => attachment)),
    );

  // Delivery that fails briefly is tried again; a command that still fails can be sent again,
  // and one that finds its change already made sends that state out again.
  const publish = (groupId: LanGroupId, event: LanGroupEvent) =>
    bus
      .publish(groupId, event)
      .pipe(Effect.retry({ schedule: Schedule.exponential("50 millis"), times: 3 }));

  /**
   * One change to a group's board: `decide` sees the group's board inside the transaction and
   * returns what it changes; `settle` adds what follows. The change goes out after it commits and
   * before the next one starts, so members get changes in saved order. Returns the board after.
   */
  const commit = Effect.fn("LanGroupBoard.commit")(function* (
    scope: LanGroupId | LanGroupBoardCaller,
    decide: (board: Board, now: string) => Effect.Effect<BoardDecision, BoardFailure>,
  ) {
    const groupId = typeof scope === "string" ? scope : scope.groupId;
    const receipt = yield* BoardCommandReceipt;
    return yield* writes.withPermit(
      Effect.gen(function* () {
        const now = yield* nowIso;
        const { changed, draft, after } = yield* storage(
          sql.withTransaction(
            Effect.gen(function* () {
              const board = yield* readBoard(groupId);
              const decision = yield* decide(board, now);
              const changed = settle(board, decision, now);
              if ("problem" in changed) return yield* boardError("conflict", changed.problem);
              const knownTasks = new Set<string>(board.tasks.map((task) => task.id));
              for (const requirement of changed.requirements) {
                yield* upsertRequirement(requirement);
              }
              for (const task of changed.tasks) {
                if (knownTasks.has(task.id)) yield* updateTask(task);
                else yield* insertTask(task);
              }
              if (decision.draft !== undefined) {
                const row = yield* encodeDraftRow(toDraftRow(decision.draft, groupId));
                yield* sql`
                  UPDATE lan_group_drafts
                  SET version = ${row.version}, title = ${row.title}, sub_requirements = ${row.sub_requirements},
                    tasks = ${row.tasks}, status = ${row.status},
                    confirmed_by = ${row.confirmed_by}, confirmed_at = ${row.confirmed_at}
                  WHERE draft_id = ${row.draft_id}
                `;
              }
              const after = withChanges(board, changed.tasks, changed.requirements);
              if (receipt && typeof scope !== "string" && receipt.requestId === scope.requestId) {
                yield* receipt.record(board.index, after.index);
              }
              return { changed, draft: decision.draft, after };
            }),
          ),
        );
        if (draft !== undefined) yield* publish(groupId, { type: "draft.upserted", draft });
        for (const requirement of changed.requirements) {
          yield* publish(groupId, { type: "requirement.upserted", requirement });
        }
        for (const task of changed.tasks) yield* publish(groupId, { type: "task.upserted", task });
        return after;
      }),
    );
  });

  const requireTask = (board: Board, taskId: LanGroupTaskId) => {
    const task = board.index.tasks.get(taskId);
    return task === undefined
      ? Effect.fail(boardError("not-found", "The task is not on the group board."))
      : Effect.succeed(task);
  };

  const requireRequirement = (board: Board, requirementId: LanGroupRequirementId) => {
    const requirement = board.index.requirements.get(requirementId);
    return requirement === undefined
      ? Effect.fail(boardError("not-found", "The requirement is not on the group board."))
      : Effect.succeed(requirement);
  };

  const requireLiveTask = Effect.fn("LanGroupBoard.requireLiveTask")(function* (
    board: Board,
    taskId: LanGroupTaskId,
  ) {
    const task = yield* requireTask(board, taskId);
    if (lanGroupTaskArchived(task, board.index)) {
      return yield* boardError("conflict", "The task was taken off the board.");
    }
    return task;
  });

  const requireEditTask = (board: Board, task: LanGroupTask, caller: LanGroupBoardCaller) =>
    canEditTask(task, caller, board.index)
      ? Effect.void
      : Effect.fail(
          boardError(
            "forbidden",
            "Only the person who asked for the task, its requirement's owner or the group owner can change it.",
          ),
        );

  const requireEditRequirement = (
    board: Board,
    requirement: LanGroupRequirement,
    caller: LanGroupBoardCaller,
  ) =>
    canEditRequirement(requirement, caller, board.index)
      ? Effect.void
      : Effect.fail(
          boardError(
            "forbidden",
            "Only the person who asked for the requirement, its owner or the group owner can change it.",
          ),
        );

  /** A change must not make a task's reviewer the one doing it, or tasks wait in a circle. */
  const requireSound = Effect.fn("LanGroupBoard.requireSound")(function* (
    after: Board,
    checks: { readonly reviewers?: ReadonlyArray<LanGroupTask>; readonly waits?: boolean },
  ) {
    for (const task of checks.reviewers ?? []) {
      const current = after.index.tasks.get(task.id) ?? task;
      const problem = reviewerProblem(current, after.index);
      if (problem !== null) return yield* boardError("invalid", problem);
    }
    if (checks.waits === true) {
      const circle = waitsCircle(after.index);
      if (circle !== null) {
        return yield* boardError("conflict", `These wait on each other in a circle: ${circle}.`);
      }
    }
  });

  const readDraft = (groupId: LanGroupId, draftId: LanGroupDraftId) =>
    sql`
      SELECT * FROM lan_group_drafts WHERE group_id = ${groupId} AND draft_id = ${draftId}
    `.pipe(
      Effect.flatMap(decodeDraftRows),
      Effect.flatMap((rows) =>
        rows[0] === undefined
          ? Effect.fail(boardError("not-found", "The task draft was not found."))
          : Effect.succeed(toDraft(rows[0])),
      ),
    );

  const requireDraftDecider = (draft: LanGroupDraft, caller: LanGroupBoardCaller) =>
    caller.isOwner || draft.requestedBy === caller.memberId
      ? Effect.void
      : Effect.fail(
          boardError(
            "forbidden",
            "Only the person who asked for the draft or the group owner can do that.",
          ),
        );

  /**
   * A confirmed draft becomes one requirement with its sub-requirements and tasks, in one change.
   * Confirming again puts nothing new up: it sends out what the first confirmation made.
   */
  const confirmDraft = Effect.fn("LanGroupBoard.confirmDraft")(function* (
    caller: LanGroupBoardCaller,
    draftId: LanGroupDraftId,
    expectedVersion = 0,
  ) {
    const { groupId } = caller;
    const members = yield* bus.listMembers(groupId);
    yield* commit(groupId, (board, now) =>
      Effect.gen(function* () {
        const draft = yield* readDraft(groupId, draftId);
        yield* requireDraftDecider(draft, caller);
        // Confirming again sends out what the first confirmation put on the board, in case
        // delivering it failed.
        if (draft.status === "confirmed") {
          const requirements = board.requirements.filter((entry) => entry.draftId === draft.id);
          const ids = new Set<string>(requirements.map((entry) => entry.id));
          return {
            requirements,
            tasks: board.tasks.filter(
              (task) => task.requirementId !== null && ids.has(task.requirementId),
            ),
            draft,
          };
        }
        if (draft.status === "discarded") {
          return yield* boardError("conflict", "The task draft was discarded.");
        }
        if ((draft.version ?? 0) !== expectedVersion)
          return yield* boardError(
            "conflict",
            "The draft changed. Check the latest card before confirming.",
          );
        const problem = draftProblem(draft, members, { resolved: true });
        if (problem !== null) return yield* boardError("invalid", problem);
        // The work goes with the files its asker sent with the message the draft came from.
        const source =
          draft.sourceMessageId === null
            ? null
            : yield* bus.getMessage(groupId, draft.sourceMessageId);
        const files =
          source?.author.type === "member" && source.author.memberId === draft.requestedBy
            ? (source.attachments ?? [])
            : [];
        const requirementOf = (
          id: LanGroupRequirementId,
          fields: Pick<
            LanGroupRequirement,
            "parentId" | "title" | "reviewer" | "waitsOn" | "order"
          >,
        ): LanGroupRequirement => ({
          ...fields,
          id,
          groupId,
          details: "",
          requestedBy: draft.requestedBy,
          ownerId: draft.requestedBy,
          defaultAssignee: null,
          docLinks:
            fields.parentId === null
              ? draft.source.docs.map((doc, index) => ({
                  ...doc,
                  id: LanGroupDocLinkId.make(`doc:${id}:${index}`),
                  maintainerId: draft.requestedBy,
                }))
              : [],
          reviewRound: 0,
          reviewProgress: null,
          draftId: draft.id,
          sourceMessageId: draft.sourceMessageId,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        });
        const requirementId = LanGroupRequirementId.make(yield* newId("req"));
        const subIds = new Map<string, LanGroupRequirementId>();
        for (const sub of draft.subRequirements) {
          subIds.set(sub.ref, LanGroupRequirementId.make(yield* newId("req")));
        }
        const requirements = [
          requirementOf(requirementId, {
            parentId: null,
            title: draft.title,
            reviewer: { type: "member", memberId: draft.requestedBy },
            waitsOn: [],
            order: nextOrder(board.requirements.filter((entry) => entry.parentId === null)),
          }),
          ...draft.subRequirements.map((sub, order) =>
            requirementOf(subIds.get(sub.ref) as LanGroupRequirementId, {
              parentId: requirementId,
              title: sub.title,
              reviewer: sub.reviewer as LanGroupAssignee,
              waitsOn: sub.waitsOn.flatMap((ref) => subIds.get(ref) ?? []),
              order,
            }),
          ),
        ];
        const ids = new Map<string, LanGroupTaskId>();
        for (const entry of draft.tasks) {
          ids.set(entry.ref, LanGroupTaskId.make(yield* newId("task")));
        }
        const placed = new Map<string, number>();
        const tasks = draft.tasks.map((entry): LanGroupTask => {
          const parent =
            entry.subRequirement === null
              ? requirementId
              : (subIds.get(entry.subRequirement) as LanGroupRequirementId);
          const order = placed.get(parent) ?? 0;
          placed.set(parent, order + 1);
          const task = newTask(
            {
              id: ids.get(entry.ref) as LanGroupTaskId,
              groupId,
              requirementId: parent,
              title: entry.title,
              details: entry.details,
              acceptanceCriteria: entry.acceptanceCriteria,
              assignee: entry.assignee as LanGroupAssignee,
              review:
                entry.review.mode === "with-parent"
                  ? { mode: "with-parent" }
                  : { mode: "reviewer", reviewer: entry.review.reviewer as LanGroupAssignee },
              waitsOn: entry.waitsOn.flatMap((ref) => ids.get(ref) ?? []),
              order,
              requestedBy: draft.requestedBy,
              sourceMessageId: draft.sourceMessageId,
              attachments: files,
              origin: null,
            },
            now,
          );
          return { ...task, aiModel: entry.aiModel ?? null };
        });
        yield* requireSound(withChanges(board, tasks, requirements), {
          reviewers: tasks,
          waits: true,
        });
        return {
          requirements,
          tasks,
          draft: {
            ...draft,
            status: "confirmed" as const,
            confirmedBy: caller.memberId,
            confirmedAt: now,
          },
        };
      }),
    );
  });

  /** Whoever may confirm a pending draft rewrites it, e.g. picks who does or reviews a task. */
  const updateDraft = Effect.fn("LanGroupBoard.updateDraft")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "draft.update" }>,
  ) {
    const { type: _type, draftId, expectedVersion = 0, ...content } = command;
    const members = yield* bus.listMembers(caller.groupId);
    yield* commit(caller.groupId, () =>
      Effect.gen(function* () {
        const draft = yield* readDraft(caller.groupId, draftId);
        yield* requireDraftDecider(draft, caller);
        if (draft.status !== "pending") {
          return yield* boardError("conflict", "The task draft was already settled.");
        }
        if ((draft.version ?? 0) !== expectedVersion)
          return yield* boardError(
            "conflict",
            "The draft changed. Check the latest card before editing.",
          );
        const problem = draftProblem(content, members, { resolved: false });
        if (problem !== null) return yield* boardError("invalid", problem);
        const picked = draftTasksWithModels(content.tasks, draft.tasks, caller);
        if ("problem" in picked) return yield* boardError("forbidden", picked.problem);
        return {
          draft: { ...draft, ...content, tasks: picked.tasks, version: expectedVersion + 1 },
        };
      }),
    );
  });

  const refreshDraftOnConflict =
    (groupId: LanGroupId, draftId: LanGroupDraftId) => (error: LanGroupError) =>
      error.code !== "conflict"
        ? Effect.void
        : writes.withPermit(
            storage(readDraft(groupId, draftId)).pipe(
              Effect.flatMap((draft) => publish(groupId, { type: "draft.upserted", draft })),
              Effect.asVoid,
            ),
          );

  const discardDraft = Effect.fn("LanGroupBoard.discardDraft")(function* (
    caller: LanGroupBoardCaller,
    draftId: LanGroupDraftId,
  ) {
    yield* commit(caller.groupId, () =>
      Effect.gen(function* () {
        const draft = yield* readDraft(caller.groupId, draftId);
        yield* requireDraftDecider(draft, caller);
        if (draft.status === "discarded") return { draft };
        if (draft.status === "confirmed") {
          return yield* boardError("conflict", "The task draft is already on the board.");
        }
        return { draft: { ...draft, status: "discarded" as const } };
      }),
    );
  });

  const completeTask = Effect.fn("LanGroupBoard.completeTask")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
  ) {
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, taskId);
        if (!isPersonTask(task)) {
          return yield* boardError("invalid", "Only a person's own task is completed by hand.");
        }
        if (task.assignee.type !== "member" || task.assignee.memberId !== caller.memberId) {
          return yield* boardError("forbidden", "Only the person the task is for can complete it.");
        }
        if (task.column === "done" || task.column === "review") return { tasks: [task] };
        if (lanGroupTaskWaits(task, board.index).length > 0) {
          return yield* boardError("conflict", "The task still waits on other tasks.");
        }
        // Delivered work someone reviews is done only once its review passes.
        if (lanGroupReviewUnit(task, board.index).type !== "none") {
          return { tasks: [{ ...task, column: "review" as const, updatedAt: now }] };
        }
        return { tasks: [done(task, now)] };
      }),
    );
  });

  /**
   * Whether the caller may give this review's verdict: its person, or in the stead of an AI or
   * of a person who left the group, who asked for what it reviews or the group owner.
   */
  const mayGiveVerdict = (
    reviewer: LanGroupAssignee,
    caller: LanGroupBoardCaller,
    requesters: ReadonlyArray<LanGroupMemberId>,
    members: ReadonlySet<string>,
  ) =>
    (reviewer.type === "member" && reviewer.memberId === caller.memberId) ||
    ((reviewer.type !== "member" || !members.has(reviewer.memberId)) &&
      (caller.isOwner || requesters.includes(caller.memberId)));

  /** Someone standing in for the reviewer never settles work they did themselves. */
  const requireNotOwnWork = (
    reviewer: LanGroupAssignee,
    caller: LanGroupBoardCaller,
    items: ReadonlyArray<LanGroupTask>,
  ) => {
    if (reviewer.type === "member" && reviewer.memberId === caller.memberId) return Effect.void;
    const own = items.filter(
      (item) => item.assignee.type === "member" && item.assignee.memberId === caller.memberId,
    );
    return own.length === 0
      ? Effect.void
      : Effect.fail(
          boardError(
            "forbidden",
            `You did ${own.map((item) => `"${item.title}"`).join(", ")} yourself, so you cannot review it in the reviewer's stead. Ask the group owner or pick another reviewer.`,
          ),
        );
  };

  const requesterIds = (unit: LanGroupReviewUnit, board: Board): Array<LanGroupMemberId> => {
    if (unit.type === "task") {
      const task = board.index.tasks.get(unit.taskId);
      return task === undefined ? [] : [task.requestedBy];
    }
    if (unit.type === "requirement") {
      const entry = board.index.requirements.get(unit.requirementId);
      return entry === undefined ? [] : [entry.requestedBy, entry.ownerId];
    }
    return [];
  };

  /**
   * The task back in to-do on its next round, with the reason; `requester` asks for an AI's next
   * round, which that AI's rules then judge.
   */
  const returned = Effect.fn("LanGroupBoard.returned")(function* (
    task: LanGroupTask,
    reason: string,
    requester: LanGroupMemberId,
    now: string,
  ) {
    if (isAiTask(task)) yield* setRoundRequester(task.id, requester);
    return { ...nextRound(task, "returned", now), returnReason: reason };
  });

  const notReady = boardError("conflict", "The work it checks is not ready for review yet.");

  /**
   * A verdict on one task. With its own reviewer, passing passes everything reviewed with it and
   * returning sends the task back; in a whole review it settles that task alone.
   */
  const reviewTask = Effect.fn("LanGroupBoard.reviewTask")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "review.pass" | "review.return" }>,
  ) {
    const members = yield* memberIds(caller.groupId);
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, command.taskId);
        const unit = lanGroupReviewUnit(task, board.index);
        if (unit.type === "none") return yield* boardError("invalid", "Nobody reviews this task.");
        if (!mayGiveVerdict(unit.reviewer, caller, requesterIds(unit, board), members)) {
          return yield* boardError("forbidden", "Only the reviewer can pass or return this task.");
        }
        if (command.expectedRound !== undefined && command.expectedRound !== task.round) {
          return yield* boardError(
            "conflict",
            "The work was sent back and delivered again since you looked; check the new delivery.",
          );
        }
        // Passing again sends the result out again.
        if (command.type === "review.pass" && task.column === "done") return { tasks: [task] };
        if (task.column !== "review" || !lanGroupReviewOpen(unit, board.index)) {
          return yield* notReady;
        }
        yield* requireNotOwnWork(
          unit.reviewer,
          caller,
          unit.type === "requirement" ? [task] : lanGroupReviewUnitTasks(unit, board.index),
        );
        if (unit.type === "requirement") {
          return {
            tasks: [
              command.type === "review.pass"
                ? done(task, now)
                : yield* returned(task, command.reason, caller.memberId, now),
            ],
          };
        }
        if (command.type === "review.pass") {
          return {
            tasks: lanGroupReviewUnitTasks(unit, board.index).map((entry) => done(entry, now)),
          };
        }
        const root = board.index.tasks.get(unit.taskId) ?? task;
        return { tasks: [yield* returned(root, command.reason, caller.memberId, now)] };
      }),
    );
  });

  /** A whole review: the named tasks go back with their reasons, every other delivered passes. */
  const reviewRequirement = Effect.fn("LanGroupBoard.reviewRequirement")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "requirement.review" }>,
  ) {
    const members = yield* memberIds(caller.groupId);
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const requirement = yield* requireRequirement(board, command.requirementId);
        if (lanGroupRequirementArchived(requirement.id, board.index)) {
          return yield* boardError("conflict", "The requirement was taken off the board.");
        }
        const unit = {
          type: "requirement",
          requirementId: requirement.id,
          reviewer: requirement.reviewer,
        } as const;
        if (!mayGiveVerdict(unit.reviewer, caller, requesterIds(unit, board), members)) {
          return yield* boardError("forbidden", "Only the reviewer can give this review.");
        }
        if (
          command.expectedRound !== undefined &&
          command.expectedRound !== requirement.reviewRound
        ) {
          return yield* boardError(
            "conflict",
            "The review changed since you looked; check what is delivered now.",
          );
        }
        if (!lanGroupReviewOpen(unit, board.index)) return yield* notReady;
        const items = lanGroupReviewUnitTasks(unit, board.index).filter(
          (task) => task.column === "review",
        );
        yield* requireNotOwnWork(unit.reviewer, caller, items);
        const reasons = new Map<string, string>(
          command.returns.map((entry) => [entry.taskId, entry.reason]),
        );
        if ([...reasons.keys()].some((id) => !items.some((task) => task.id === id))) {
          return yield* boardError("invalid", "Only tasks waiting for this review can go back.");
        }
        const tasks: Array<LanGroupTask> = [];
        for (const task of items) {
          const reason = reasons.get(task.id);
          tasks.push(
            reason === undefined
              ? done(task, now)
              : yield* returned(task, reason, caller.memberId, now),
          );
        }
        return { tasks };
      }),
    );
  });

  /**
   * The AI of a review job gives its verdict. Only for the review's current round while it runs,
   * so a late or repeated verdict changes nothing that moved on. Who asked for what it reviews
   * asks for the next round of work it sends back.
   */
  const reviewByAi = Effect.fn("LanGroupBoard.reviewByAi")(function* (
    command: Extract<LanGroupCommand, { readonly type: "job.review" }>,
    groupId: LanGroupId,
  ) {
    const job = parseLanGroupJobId(command.jobId);
    const subjectId = lanGroupReviewJobSubject(job.taskId);
    if (subjectId === null) return yield* boardError("invalid", "The job is not an AI's review.");
    yield* commit(groupId, (board, now) =>
      Effect.gen(function* () {
        const task = board.index.tasks.get(subjectId);
        const requirement = board.index.requirements.get(subjectId);
        const unit: LanGroupReviewUnit =
          task !== undefined
            ? lanGroupReviewUnit(task, board.index)
            : requirement !== undefined
              ? {
                  type: "requirement",
                  requirementId: requirement.id,
                  reviewer: requirement.reviewer,
                }
              : { type: "none" };
        const subject = task ?? requirement;
        const moved = boardError(
          "conflict",
          "This review is no longer waiting for your verdict; it was settled or moved on.",
        );
        if (
          subject === undefined ||
          unit.type === "none" ||
          unit.reviewer.type === "member" ||
          (unit.type === "task" && unit.taskId !== subjectId)
        ) {
          return yield* moved;
        }
        const progress = subject.reviewProgress;
        const stage = progress?.round === subject.reviewRound ? progress.stage : null;
        if (
          subject.reviewRound !== job.round ||
          (stage !== "started" && stage !== "pr-opened") ||
          !lanGroupReviewOpen(unit, board.index)
        ) {
          return yield* moved;
        }
        const items = lanGroupReviewUnitTasks(unit, board.index).filter(
          (entry) => entry.column === "review",
        );
        const returns = command.returns ?? [];
        if (command.verdict === "pass") {
          if (returns.length > 0) {
            return yield* boardError("invalid", 'Items to send back go with a "return" verdict.');
          }
          return { tasks: items.map((entry) => done(entry, now)) };
        }
        // Only some items: those go back with their reasons, the rest pass.
        if (returns.length > 0) {
          if (returns.some((entry) => !items.some((item) => item.id === entry.taskId))) {
            return yield* boardError("invalid", "Only items waiting for this review can go back.");
          }
          const tasks: Array<LanGroupTask> = [];
          for (const item of items) {
            const back = returns.find((entry) => entry.taskId === item.id);
            tasks.push(
              back === undefined
                ? done(item, now)
                : yield* returned(item, back.reason, subject.requestedBy, now),
            );
          }
          return { tasks };
        }
        if (command.reason.length === 0) {
          return yield* boardError("invalid", "Say why the work goes back.");
        }
        const sendBack = unit.type === "task" && task !== undefined ? [task] : items;
        const tasks: Array<LanGroupTask> = [];
        for (const entry of sendBack) {
          tasks.push(yield* returned(entry, command.reason, subject.requestedBy, now));
        }
        return { tasks };
      }),
    );
  });

  interface AddTaskInput {
    readonly title: string;
    readonly details: string;
    readonly acceptanceCriteria: ReadonlyArray<string>;
    readonly assignee: LanGroupAssignee | undefined;
    readonly after: ReadonlyArray<LanGroupTaskId>;
    readonly requestedBy: LanGroupMemberId;
    readonly sourceMessageId: LanGroupMessageId | null;
    readonly attachments: ReadonlyArray<LanGroupAttachment>;
    readonly origin: LanGroupTaskOrigin | null;
    readonly requirementId: LanGroupRequirementId | null;
    readonly review: LanGroupTaskReview | undefined;
    /** A member adding it on the board, who must then be able to edit its requirement. */
    readonly caller: LanGroupBoardCaller | null;
  }

  /** A new task, from a person on the board or from a message. */
  const addTask = Effect.fn("LanGroupBoard.addTask")(function* (
    groupId: LanGroupId,
    input: AddTaskInput,
  ) {
    const title = yield* requireTitle(input.title);
    const members = yield* bus.listMembers(groupId);
    const groupOwner = yield* bus.ownerMemberId(groupId);
    if (input.review?.mode === "reviewer") {
      const problem = assigneeProblem(input.review.reviewer, members);
      if (problem !== null) return yield* boardError("invalid", problem);
    }
    const id = LanGroupTaskId.make(yield* createdId("task", input.caller));
    const after = yield* commit(groupId, (board, now) =>
      Effect.gen(function* () {
        const made = board.index.tasks.get(id);
        if (made !== undefined) return { tasks: [made] };
        const requirement =
          input.requirementId === null
            ? null
            : yield* requireRequirement(board, input.requirementId);
        if (requirement !== null) {
          if (lanGroupRequirementArchived(requirement.id, board.index)) {
            return yield* boardError("conflict", "The requirement was taken off the board.");
          }
          if (input.caller !== null) {
            yield* requireEditRequirement(board, requirement, input.caller);
          }
        }
        const assignee = input.assignee ?? requirement?.defaultAssignee ?? null;
        if (assignee === null) return yield* boardError("invalid", "Say who the task is for.");
        const problem = assigneeProblem(assignee, members);
        if (problem !== null) return yield* boardError("invalid", problem);
        for (const waited of input.after) {
          const other = board.index.tasks.get(waited);
          if (other === undefined || lanGroupTaskArchived(other, board.index)) {
            return yield* boardError("invalid", "It waits on a task that is not on the board.");
          }
        }
        const place = {
          assignee,
          requestedBy: input.requestedBy,
          origin: input.origin,
          requirementId: input.requirementId,
        };
        const task = newTask(
          {
            ...place,
            id,
            groupId,
            title,
            details: input.details,
            acceptanceCriteria: input.acceptanceCriteria,
            review: input.review ?? defaultReview(place, board.index, groupOwner),
            waitsOn: [...new Set(input.after)],
            order: nextOrder(
              board.tasks.filter(
                (entry) =>
                  entry.requirementId === input.requirementId &&
                  !lanGroupTaskArchived(entry, board.index),
              ),
            ),
            sourceMessageId: input.sourceMessageId,
            attachments: input.attachments,
          },
          now,
        );
        const placeProblem = reviewPlaceProblem(task);
        if (placeProblem !== null) return yield* boardError("invalid", placeProblem);
        yield* requireSound(withChanges(board, [task]), {
          reviewers: [task],
          waits: task.waitsOn.length > 0,
        });
        return { tasks: [task] };
      }),
    );
    return after.index.tasks.get(id) as LanGroupTask;
  });

  const handToAi = Effect.fn("LanGroupBoard.handToAi")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
    assignee: LanGroupAiRef,
    aiModel: ModelSelection | null,
  ) {
    const mine = assignee.type === "member-ai" && assignee.memberId === caller.memberId;
    // Only the caller's own machine knows its models.
    if (aiModel !== null && !mine) {
      return yield* boardError("invalid", "A model can only be picked for your own AI.");
    }
    const problem = assigneeProblem(assignee, yield* bus.listMembers(caller.groupId));
    if (problem !== null) {
      return yield* boardError("invalid", mine ? "Turn on your AI for groups first." : problem);
    }
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, taskId);
        if (task.assignee.type !== "member" || task.assignee.memberId !== caller.memberId) {
          return yield* boardError("forbidden", "Only the person a task is for can hand it on.");
        }
        if (task.column === "done") return yield* boardError("conflict", "The task is done.");
        const handed: LanGroupTask = {
          ...task,
          assignee,
          aiModel,
          roundKind: "first",
          handedOnBy: caller.memberId,
          updatedAt: now,
        };
        yield* requireSound(withChanges(board, [handed]), { reviewers: [handed] });
        // The person handing it over asks for the work: the AI's rules judge them.
        yield* setRoundRequester(task.id, caller.memberId);
        return { tasks: [handed] };
      }),
    );
  });

  const retryTask = Effect.fn("LanGroupBoard.retryTask")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "task.retry" }>,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireTask(board, command.taskId);
        if (!isAiTask(task)) return yield* boardError("invalid", "Only an AI's task is retried.");
        const aiOwner = task.assignee.type === "member-ai" ? task.assignee.memberId : null;
        if (caller.memberId !== aiOwner && !canEditTask(task, caller, board.index)) {
          return yield* boardError(
            "forbidden",
            "Only the AI's owner, the person who asked for the task or the group owner can retry it.",
          );
        }
        if (lanGroupTaskArchived(task, board.index)) {
          return yield* boardError("conflict", "The task was taken off the board.");
        }
        if (task.column === "done") {
          return yield* boardError("conflict", "The task is already done.");
        }
        // Two people retrying at once, or a retry after the round moved on: only one goes.
        if (task.round !== command.expectedRound || !endedUndone(task)) {
          return yield* boardError(
            "conflict",
            "This round did not fail and was not declined, or was already retried.",
          );
        }
        yield* setRoundRequester(task.id, caller.memberId);
        return { tasks: [nextRound(task, "retry", now)] };
      }),
    );
  });

  /** Archives `taskId` once nothing on the board waits on it. */
  const archived = (board: Board, task: LanGroupTask, now: string) => {
    const waiting = dependentsOf(new Set([task.id]), board.index);
    if (waiting.length > 0) {
      const titles = waiting.map((other) => `"${other.title}"`).join(", ");
      return Effect.fail(
        boardError(
          "conflict",
          `${titles} ${waiting.length === 1 ? "waits" : "wait"} on this task, so it cannot be taken off the board.`,
        ),
      );
    }
    return Effect.succeed({ ...task, archivedAt: now, updatedAt: now });
  };

  const removeTask = Effect.fn("LanGroupBoard.removeTask")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
  ) {
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireTask(board, taskId);
        yield* requireEditTask(board, task, caller);
        // Removing again sends the removal out again, in case delivering it failed.
        if (isArchived(task)) return { tasks: [task] };
        if (!isAiTask(task) || !endedUndone(task)) {
          return yield* boardError(
            "conflict",
            "Only a task whose AI failed or declined it can be removed.",
          );
        }
        return { tasks: [yield* archived(board, task, now)] };
      }),
    );
  });

  /**
   * A task restored to the board. An AI's round that had not started is offered as a new round,
   * through the usual offer and its AI's rules judging the person who restored it.
   */
  const restoreTask = Effect.fn("LanGroupBoard.restoreTask")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireTask(board, taskId);
        yield* requireEditTask(board, task, caller);
        if (
          task.requirementId !== null &&
          lanGroupRequirementArchived(task.requirementId, board.index)
        ) {
          return yield* boardError("conflict", "Restore its requirement first.");
        }
        if (!isArchived(task)) return { tasks: [task] };
        const restored: LanGroupTask = { ...task, archivedAt: null, updatedAt: now };
        yield* requireSound(withChanges(board, [restored]), { reviewers: [restored] });
        if (!isAiTask(task) || task.column !== "todo" || endedUndone(task)) {
          return { tasks: [restored] };
        }
        // The person restoring it asks for the new round, even for work an AI handed out.
        yield* setRoundRequester(task.id, caller.memberId);
        return { tasks: [nextRound(restored, "retry", now)] };
      }),
    );
  });

  const changeTask = Effect.fn("LanGroupBoard.changeTask")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
    change: LanGroupTaskChange,
    job: { readonly offered: boolean; readonly accepted: boolean },
  ) {
    const fields = change.kind === "update" ? change.fields : {};
    const title = fields.title === undefined ? undefined : yield* requireTitle(fields.title);
    if (fields.assignee !== undefined) yield* requireAssignable(caller.groupId, fields.assignee);
    const after = yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireTask(board, taskId);
        // Who handed their task to an AI may take it back or hand it to another AI, nothing more.
        const handerReassigns =
          task.handedOnBy === caller.memberId &&
          fields.title === undefined &&
          fields.details === undefined &&
          fields.acceptanceCriteria === undefined &&
          fields.appendAcceptanceCriteria === undefined &&
          fields.assignee !== undefined &&
          (fields.assignee.type !== "member" || fields.assignee.memberId === caller.memberId);
        if (!canEditTask(task, caller, board.index) && !handerReassigns) {
          return yield* boardError(
            "forbidden",
            "Only the person who asked for the task, its requirement's owner or the group owner can change or delete it.",
          );
        }
        // Deleting again sends the deletion out again, in case delivering it failed.
        if (isArchived(task) && change.kind === "delete") return { tasks: [task] };
        if (change.kind === "delete") {
          if (task.column === "done") return { tasks: [yield* archived(board, task, now)] };
          if (changeableState(task, job.accepted) === null) {
            return yield* boardError(
              "conflict",
              "The task is under way or waits for its review, so it cannot be taken off the board.",
            );
          }
          return { tasks: [yield* archived(board, task, now)] };
        }
        const state = changeableState(task, job.accepted);
        if (state === null) {
          return yield* boardError(
            "conflict",
            isArchived(task)
              ? "The task was taken off the board."
              : "The task has started or is done. Only a task that has not started, or whose AI failed, can be changed or deleted.",
          );
        }
        const assignee = fields.assignee ?? task.assignee;
        const reassigned = aiKey(assignee) !== aiKey(task.assignee);
        if (reassigned && state !== "not-started") {
          return yield* boardError(
            "conflict",
            "Who the task is for can only change before it starts.",
          );
        }
        const edited: LanGroupTask = {
          ...task,
          title: title ?? task.title,
          details: fields.details ?? task.details,
          acceptanceCriteria:
            fields.appendAcceptanceCriteria === undefined
              ? (fields.acceptanceCriteria ?? task.acceptanceCriteria)
              : [...new Set([...task.acceptanceCriteria, ...fields.appendAcceptanceCriteria])],
          assignee,
          // The old assignee's pick of model means nothing to the new one.
          aiModel: reassigned ? null : task.aiModel,
          handedOnBy:
            reassigned && (assignee.type === "member" || caller.memberId !== task.handedOnBy)
              ? null
              : task.handedOnBy,
        };
        if (
          !reassigned &&
          edited.title === task.title &&
          edited.details === task.details &&
          edited.acceptanceCriteria.length === task.acceptanceCriteria.length &&
          edited.acceptanceCriteria.every((line, index) => line === task.acceptanceCriteria[index])
        ) {
          return { tasks: [task] };
        }
        if (reassigned) yield* requireSound(withChanges(board, [edited]), { reviewers: [edited] });
        // Whoever changed what it asks for asks for it now: the AI's rules judge them, not the
        // person who first asked for something else.
        yield* setRoundRequester(task.id, caller.memberId);
        // An offer nobody took yet goes out again as the next round, with what the task says now:
        // the machine that got it keeps each job as first offered.
        const reoffer = job.offered && state === "not-started";
        const round = reoffer ? task.round + 1 : task.round;
        return {
          tasks: [
            {
              ...edited,
              round,
              progress: reoffer ? nextRoundProgress(task.progress, round, now) : task.progress,
              updatedAt: now,
            },
          ],
        };
      }),
    );
    return after.index.tasks.get(taskId) as LanGroupTask;
  });

  /** A task and what AIs handed out from it, which stay with it. */
  const withHandedOut = (task: LanGroupTask, board: Board) => {
    const family = [task];
    for (let at = 0; at < family.length; at++) {
      const parent = family[at]!;
      family.push(...board.tasks.filter((entry) => entry.origin?.parentTaskId === parent.id));
    }
    return family;
  };

  const moveTask = Effect.fn("LanGroupBoard.moveTask")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "task.move" }>,
  ) {
    const groupOwner = yield* bus.ownerMemberId(caller.groupId);
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, command.taskId);
        yield* requireEditTask(board, task, caller);
        if (task.origin != null) {
          return yield* boardError(
            "invalid",
            "A task an AI handed out stays with the task it came from.",
          );
        }
        if (task.requirementId === command.requirementId) return { tasks: [task] };
        if (command.requirementId !== null) {
          const target = yield* requireRequirement(board, command.requirementId);
          if (lanGroupRequirementArchived(target.id, board.index)) {
            return yield* boardError("conflict", "The requirement was taken off the board.");
          }
          yield* requireEditRequirement(board, target, caller);
        }
        if (task.column === "review") {
          return yield* boardError(
            "conflict",
            "The task waits for its review; move it after the review.",
          );
        }
        const placed: LanGroupTask = {
          ...task,
          requirementId: command.requirementId,
          order: nextOrder(
            board.tasks.filter(
              (entry) =>
                entry.requirementId === command.requirementId &&
                !lanGroupTaskArchived(entry, board.index),
            ),
          ),
          updatedAt: now,
        };
        const moved: LanGroupTask =
          reviewPlaceProblem(placed) === null
            ? placed
            : { ...placed, review: defaultReview(placed, board.index, groupOwner) };
        const family = withHandedOut(task, board)
          .slice(1)
          .map((entry) => ({ ...entry, requirementId: command.requirementId, updatedAt: now }));
        const tasks = [moved, ...family];
        yield* requireSound(withChanges(board, tasks), { reviewers: tasks, waits: true });
        return { tasks };
      }),
    );
  });

  const reorderTask = Effect.fn("LanGroupBoard.reorderTask")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "task.reorder" }>,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, command.taskId);
        yield* requireEditTask(board, task, caller);
        const siblings = board.tasks.filter(
          (entry) =>
            entry.requirementId === task.requirementId && !lanGroupTaskArchived(entry, board.index),
        );
        const moves = reorder(siblings, task.id, command.afterId);
        if (moves === null) {
          return yield* boardError(
            "invalid",
            "It can only go next to a task under the same parent.",
          );
        }
        return { tasks: moves.map(({ item, order }) => ({ ...item, order, updatedAt: now })) };
      }),
    );
  });

  const setReview = Effect.fn("LanGroupBoard.setReview")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "task.setReview" }>,
  ) {
    if (command.review.mode === "reviewer") {
      yield* requireAssignable(caller.groupId, command.review.reviewer);
    }
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, command.taskId);
        yield* requireEditTask(board, task, caller);
        if (task.column === "done") return yield* boardError("conflict", "The task is done.");
        // Delivered work never becomes done by taking its review away.
        if (task.column === "review" && command.review.mode === "none") {
          return yield* boardError(
            "conflict",
            "The task waits for its review; give it another reviewer instead.",
          );
        }
        const changed: LanGroupTask = { ...task, review: command.review, updatedAt: now };
        const placeProblem = reviewPlaceProblem(changed);
        if (placeProblem !== null) return yield* boardError("invalid", placeProblem);
        const before = lanGroupReviewUnit(task, board.index);
        const probe = withChanges(board, [changed]);
        const unit = lanGroupReviewUnit(changed, probe.index);
        const sameReviewer =
          reviewSubjectKey(before) === reviewSubjectKey(unit) &&
          (before.type === "none" ||
            unit.type === "none" ||
            aiKey(before.reviewer) === aiKey(unit.reviewer));
        // A new reviewer gets a new review round, so an AI reviewing before gets no say.
        const next = sameReviewer ? changed : { ...changed, reviewRound: task.reviewRound + 1 };
        const after = withChanges(board, [next]);
        yield* requireSound(after, {
          reviewers: [next, ...lanGroupReviewUnitTasks(unit, after.index)],
          waits: true,
        });
        return { tasks: [next] };
      }),
    );
  });

  const setWaitsOn = Effect.fn("LanGroupBoard.setWaitsOn")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "task.setWaitsOn" }>,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const task = yield* requireLiveTask(board, command.taskId);
        yield* requireEditTask(board, task, caller);
        const waitsOn = [...new Set(command.waitsOn)];
        for (const id of waitsOn) {
          const other = board.index.tasks.get(id);
          if (id === task.id || other === undefined || lanGroupTaskArchived(other, board.index)) {
            return yield* boardError("invalid", "It can only wait on other tasks on the board.");
          }
        }
        const changed = { ...task, waitsOn, updatedAt: now };
        yield* requireSound(withChanges(board, [changed]), { waits: true });
        return { tasks: [changed] };
      }),
    );
  });

  /** Checks a sub-requirement's waits: siblings under the same requirement. */
  const requireSiblingWaits = Effect.fn("LanGroupBoard.requireSiblingWaits")(function* (
    board: Board,
    requirement: Pick<LanGroupRequirement, "id" | "parentId">,
    waitsOn: ReadonlyArray<LanGroupRequirementId>,
  ) {
    if (waitsOn.length === 0) return;
    if (requirement.parentId === null) {
      return yield* boardError("invalid", "Only a sub-requirement waits on others.");
    }
    for (const id of waitsOn) {
      const other = board.index.requirements.get(id);
      if (
        id === requirement.id ||
        other === undefined ||
        other.parentId !== requirement.parentId ||
        lanGroupRequirementArchived(id, board.index)
      ) {
        return yield* boardError(
          "invalid",
          "A sub-requirement only waits on others under the same requirement.",
        );
      }
    }
  });

  const requireRequirementPeople = Effect.fn("LanGroupBoard.requireRequirementPeople")(function* (
    groupId: LanGroupId,
    fields: {
      readonly ownerId?: LanGroupMemberId | undefined;
      readonly reviewer?: LanGroupAssignee | undefined;
      readonly defaultAssignee?: LanGroupAssignee | null | undefined;
    },
  ) {
    if (fields.ownerId !== undefined) yield* requireMember(groupId, fields.ownerId);
    if (fields.reviewer !== undefined) yield* requireAssignable(groupId, fields.reviewer);
    if (fields.defaultAssignee != null) yield* requireAssignable(groupId, fields.defaultAssignee);
  });

  const createRequirement = Effect.fn("LanGroupBoard.createRequirement")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "requirement.create" }>,
  ) {
    const title = yield* requireTitle(command.title, "requirement");
    yield* requireRequirementPeople(caller.groupId, command);
    const id = LanGroupRequirementId.make(yield* createdId("req", caller));
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const made = board.index.requirements.get(id);
        if (made !== undefined) return { requirements: [made] };
        if (command.parentId !== null) {
          const parent = yield* requireRequirement(board, command.parentId);
          if (parent.parentId !== null) {
            return yield* boardError("invalid", "Sub-requirements go one level deep.");
          }
          if (lanGroupRequirementArchived(parent.id, board.index)) {
            return yield* boardError("conflict", "The requirement was taken off the board.");
          }
          yield* requireEditRequirement(board, parent, caller);
        }
        const waitsOn = [...new Set(command.waitsOn ?? [])];
        yield* requireSiblingWaits(board, { id, parentId: command.parentId }, waitsOn);
        const requirement: LanGroupRequirement = {
          id,
          groupId: caller.groupId,
          parentId: command.parentId,
          title,
          details: command.details,
          requestedBy: caller.memberId,
          ownerId: command.ownerId ?? caller.memberId,
          defaultAssignee: command.defaultAssignee ?? null,
          reviewer: command.reviewer ?? { type: "member", memberId: caller.memberId },
          waitsOn,
          order: nextOrder(
            board.requirements.filter(
              (entry) =>
                entry.parentId === command.parentId &&
                !lanGroupRequirementArchived(entry.id, board.index),
            ),
          ),
          docLinks: [],
          reviewRound: 0,
          reviewProgress: null,
          draftId: null,
          sourceMessageId: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        yield* requireSound(withChanges(board, [], [requirement]), { waits: waitsOn.length > 0 });
        return { requirements: [requirement] };
      }),
    );
    return id;
  });

  const updateRequirement = Effect.fn("LanGroupBoard.updateRequirement")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "requirement.update" }>,
  ) {
    const title =
      command.title === undefined ? undefined : yield* requireTitle(command.title, "requirement");
    yield* requireRequirementPeople(caller.groupId, command);
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const requirement = yield* requireRequirement(board, command.requirementId);
        if (lanGroupRequirementArchived(requirement.id, board.index)) {
          return yield* boardError("conflict", "The requirement was taken off the board.");
        }
        yield* requireEditRequirement(board, requirement, caller);
        const waitsOn =
          command.waitsOn === undefined ? requirement.waitsOn : [...new Set(command.waitsOn)];
        if (command.waitsOn !== undefined) yield* requireSiblingWaits(board, requirement, waitsOn);
        const reviewer = command.reviewer ?? requirement.reviewer;
        const newReviewer = aiKey(reviewer) !== aiKey(requirement.reviewer);
        const updated: LanGroupRequirement = {
          ...requirement,
          title: title ?? requirement.title,
          details: command.details ?? requirement.details,
          ownerId: command.ownerId ?? requirement.ownerId,
          defaultAssignee:
            command.defaultAssignee === undefined
              ? requirement.defaultAssignee
              : command.defaultAssignee,
          reviewer,
          // A new reviewer gets a new review round, so an AI reviewing before gets no say.
          reviewRound: requirement.reviewRound + (newReviewer ? 1 : 0),
          waitsOn,
          updatedAt: now,
        };
        const after = withChanges(board, [], [updated]);
        yield* requireSound(after, {
          reviewers: newReviewer
            ? lanGroupReviewUnitTasks(
                { type: "requirement", requirementId: updated.id, reviewer },
                after.index,
              )
            : [],
          waits: command.waitsOn !== undefined,
        });
        return { requirements: [updated] };
      }),
    );
  });

  const reorderRequirement = Effect.fn("LanGroupBoard.reorderRequirement")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "requirement.reorder" }>,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const requirement = yield* requireRequirement(board, command.requirementId);
        const parent =
          requirement.parentId === null
            ? null
            : yield* requireRequirement(board, requirement.parentId);
        // Requirements are anyone's to order; sub-requirements belong to their requirement.
        if (parent !== null) yield* requireEditRequirement(board, parent, caller);
        const siblings = board.requirements.filter(
          (entry) =>
            entry.parentId === requirement.parentId &&
            !lanGroupRequirementArchived(entry.id, board.index),
        );
        const moves = reorder(siblings, requirement.id, command.afterId);
        if (moves === null) {
          return yield* boardError("invalid", "It can only go next to one under the same parent.");
        }
        return {
          requirements: moves.map(({ item, order }) => ({ ...item, order, updatedAt: now })),
        };
      }),
    );
  });

  const archiveRequirement = Effect.fn("LanGroupBoard.archiveRequirement")(function* (
    caller: LanGroupBoardCaller,
    requirementId: LanGroupRequirementId,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const requirement = yield* requireRequirement(board, requirementId);
        yield* requireEditRequirement(board, requirement, caller);
        if (requirement.archivedAt !== null) return { requirements: [requirement] };
        const tasks = lanGroupRequirementTasks(requirement.id, board.index).filter(
          (task) => !lanGroupTaskArchived(task, board.index),
        );
        const busy = tasks.find((task) => !archivable(task));
        if (busy !== undefined) {
          return yield* boardError(
            "conflict",
            `"${busy.title}" is under way or waits for its review, so the requirement cannot be taken off the board.`,
          );
        }
        const inside = new Set<string>(tasks.map((task) => task.id));
        const waiting = dependentsOf(inside, board.index);
        const waitingSibling = board.requirements.find(
          (entry) =>
            entry.waitsOn.includes(requirement.id) &&
            !lanGroupRequirementArchived(entry.id, board.index),
        );
        const blocker = waiting[0]?.title ?? waitingSibling?.title;
        if (blocker !== undefined) {
          return yield* boardError(
            "conflict",
            `"${blocker}" waits on it, so it cannot be taken off the board.`,
          );
        }
        return { requirements: [{ ...requirement, archivedAt: now, updatedAt: now }] };
      }),
    );
  });

  const restoreRequirement = Effect.fn("LanGroupBoard.restoreRequirement")(function* (
    caller: LanGroupBoardCaller,
    requirementId: LanGroupRequirementId,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const requirement = yield* requireRequirement(board, requirementId);
        yield* requireEditRequirement(board, requirement, caller);
        if (
          requirement.parentId !== null &&
          lanGroupRequirementArchived(requirement.parentId, board.index)
        ) {
          return yield* boardError("conflict", "Restore its requirement first.");
        }
        if (requirement.archivedAt === null) return { requirements: [requirement] };
        const restored = { ...requirement, archivedAt: null, updatedAt: now };
        const after = withChanges(board, [], [restored]);
        // Its AI rounds that had not started are offered again, like a restored task's.
        const live = lanGroupRequirementTasks(requirement.id, after.index).filter(
          (task) => !lanGroupTaskArchived(task, after.index),
        );
        yield* requireSound(after, { reviewers: live });
        const tasks: Array<LanGroupTask> = [];
        for (const task of live) {
          if (!isAiTask(task) || task.column !== "todo" || endedUndone(task)) continue;
          yield* setRoundRequester(task.id, caller.memberId);
          tasks.push(nextRound(task, "retry", now));
        }
        return { requirements: [restored], tasks };
      }),
    );
  });

  type DocLinkOwner =
    | { readonly type: "task"; readonly task: LanGroupTask }
    | { readonly type: "requirement"; readonly requirement: LanGroupRequirement };

  const docLinkOwner = Effect.fn("LanGroupBoard.docLinkOwner")(function* (
    board: Board,
    target: LanGroupDocLinkTarget,
    caller: LanGroupBoardCaller,
  ): Effect.fn.Return<DocLinkOwner, LanGroupError> {
    if (target.type === "task") {
      const task = yield* requireLiveTask(board, target.taskId);
      yield* requireEditTask(board, task, caller);
      return { type: "task", task };
    }
    const requirement = yield* requireRequirement(board, target.requirementId);
    if (lanGroupRequirementArchived(requirement.id, board.index)) {
      return yield* boardError("conflict", "The requirement was taken off the board.");
    }
    yield* requireEditRequirement(board, requirement, caller);
    return { type: "requirement", requirement };
  });

  const withDocLinks = (
    owner: DocLinkOwner,
    docLinks: ReadonlyArray<LanGroupDocLink>,
    now: string,
  ): BoardDecision =>
    owner.type === "task"
      ? { tasks: [{ ...owner.task, docLinks, updatedAt: now }] }
      : { requirements: [{ ...owner.requirement, docLinks, updatedAt: now }] };

  const addDocLink = Effect.fn("LanGroupBoard.addDocLink")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "docLink.add" }>,
  ) {
    const maintainerId = command.maintainerId ?? caller.memberId;
    yield* requireMember(caller.groupId, maintainerId);
    const id = LanGroupDocLinkId.make(yield* createdId("doc", caller));
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const owner = yield* docLinkOwner(board, command.target, caller);
        const links = owner.type === "task" ? owner.task.docLinks : owner.requirement.docLinks;
        if (links.some((link) => link.id === id)) return withDocLinks(owner, links, now);
        if (links.length >= LAN_GROUP_DOC_LINKS_MAX) {
          return yield* boardError(
            "invalid",
            `It already has ${LAN_GROUP_DOC_LINKS_MAX} links, the most it may.`,
          );
        }
        return withDocLinks(
          owner,
          [...links, { id, title: command.title, url: command.url, maintainerId }],
          now,
        );
      }),
    );
    return id;
  });

  const removeDocLink = Effect.fn("LanGroupBoard.removeDocLink")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "docLink.remove" }>,
  ) {
    yield* commit(caller, (board, now) =>
      Effect.gen(function* () {
        const owner = yield* docLinkOwner(board, command.target, caller);
        const links = owner.type === "task" ? owner.task.docLinks : owner.requirement.docLinks;
        return withDocLinks(
          owner,
          links.filter((link) => link.id !== command.docLinkId),
          now,
        );
      }),
    );
  });

  const delegate = Effect.fn("LanGroupBoard.delegate")(function* (
    caller: LanGroupBoardCaller,
    command: Extract<LanGroupCommand, { readonly type: "job.delegate" }>,
  ) {
    const title = yield* requireTitle(command.title);
    yield* requireAssignable(caller.groupId, command.assignee);
    const groupOwner = yield* bus.ownerMemberId(caller.groupId);
    const parentJob = parseLanGroupJobId(command.parentJobId);
    let taskId = LanGroupTaskId.make(yield* newId("task"));
    // Counting the chain's tasks and adding this one happen in one transaction under the write
    // lock, so two hand-offs racing for the last place cannot both get it.
    yield* commit(caller.groupId, (board, now) =>
      Effect.gen(function* () {
        const made = yield* sql<{ readonly task_id: string }>`
          SELECT task_id FROM lan_group_delegations
          WHERE group_id = ${caller.groupId} AND parent_job_id = ${command.parentJobId}
            AND call_id = ${command.callId}
        `;
        if (made[0] !== undefined) {
          const task = yield* requireTask(board, LanGroupTaskId.make(made[0].task_id));
          taskId = task.id;
          return { tasks: [task] };
        }
        const parent = yield* requireTask(board, parentJob.taskId);
        const stage = currentStage(parent);
        if (
          !isAiTask(parent) ||
          lanGroupTaskArchived(parent, board.index) ||
          parent.round !== parentJob.round ||
          (stage !== "started" && stage !== "pr-opened")
        ) {
          return yield* boardError(
            "conflict",
            "Only an AI's job that is running can hand out work.",
          );
        }
        const place = delegationPlace(parent, command.assignee, board.tasks, {
          maxTasks: LAN_GROUP_DELEGATION_MAX_TASKS,
          maxDepth: LAN_GROUP_DELEGATION_MAX_DEPTH,
        });
        if ("problem" in place) return yield* boardError("conflict", place.problem);
        const attachments = (command.attachmentIds ?? []).map((id) =>
          (parent.attachments ?? []).find((attachment) => attachment.id === id),
        );
        if (attachments.some((attachment) => attachment === undefined)) {
          return yield* boardError(
            "invalid",
            "Only the files of the task at hand can be passed on.",
          );
        }
        const root = board.index.tasks.get(place.rootTaskId) ?? parent;
        yield* sql`
          INSERT INTO lan_group_delegations (group_id, parent_job_id, call_id, task_id)
          VALUES (${caller.groupId}, ${command.parentJobId}, ${command.callId}, ${taskId})
        `;
        const fields = {
          assignee: command.assignee,
          // The person who asked for the first task stays the one who asked.
          requestedBy: root.requestedBy,
          // It stays with the task it came from, under the same requirement.
          requirementId: parent.requirementId,
          origin: {
            dispatchedBy:
              parent.assignee.type === "member-ai"
                ? parent.assignee
                : ({ type: "group-ai" } as const),
            parentTaskId: parent.id,
            rootTaskId: place.rootTaskId,
            depth: place.depth,
          },
        };
        const task = newTask(
          {
            ...fields,
            id: taskId,
            groupId: caller.groupId,
            title,
            details: command.details,
            acceptanceCriteria: command.acceptanceCriteria,
            review: defaultReview(fields, board.index, groupOwner),
            // Reviewed with its parent, it starts once the parent is delivered.
            waitsOn: command.afterParent ? [parent.id] : [],
            order: nextOrder(
              board.tasks.filter((entry) => entry.requirementId === parent.requirementId),
            ),
            sourceMessageId: null,
            attachments: attachments.filter((attachment) => attachment !== undefined),
          },
          now,
        );
        return { tasks: [task] };
      }),
    );
    return taskId;
  });

  /** The task or requirement a review job is about, with its review as it is now. */
  const reviewJobOf = (board: Board, jobTaskId: LanGroupTaskId) => {
    const subjectId = lanGroupReviewJobSubject(jobTaskId);
    if (subjectId === null) return null;
    const task = board.index.tasks.get(subjectId);
    if (task !== undefined) return { type: "task", task } as const;
    const requirement = board.index.requirements.get(subjectId);
    return requirement === undefined ? null : ({ type: "requirement", requirement } as const);
  };

  const readyReview = (
    review: ReturnType<typeof readyAiReviews>[number],
    index: LanGroupBoardIndex,
  ): LanGroupReadyReview => {
    if (review.subject.type === "task") {
      const task = review.subject.task;
      return {
        jobTaskId: lanGroupReviewJobTaskId(task.id),
        round: review.round,
        reviewer: review.reviewer,
        title: task.title,
        details: task.details,
        acceptanceCriteria: task.acceptanceCriteria,
        requirement: lanGroupRequirementPath(task.requirementId, index),
        requestedBy: task.requestedBy,
        items: review.items,
      };
    }
    const requirement = review.subject.requirement;
    return {
      jobTaskId: lanGroupReviewJobTaskId(requirement.id),
      round: review.round,
      reviewer: review.reviewer,
      title: requirement.title,
      details: requirement.details,
      acceptanceCriteria: [],
      requirement: lanGroupRequirementPath(requirement.parentId, index),
      requestedBy: requirement.requestedBy,
      items: review.items,
    };
  };

  return LanGroupBoard.of({
    snapshot: Effect.fn("LanGroupBoard.snapshot")(function* (groupId) {
      // One read transaction, so a confirmation never lands between the tasks and the drafts.
      const [board, drafts] = yield* storage(
        sql
          .withTransaction(Effect.all([readBoard(groupId), readDrafts(groupId)]))
          .pipe(NodeSqliteClient.readOnly),
      );
      return { requirements: board.requirements, tasks: board.tasks, drafts };
    }),

    handleCommand: Effect.fn("LanGroupBoard.handleCommand")(function* (caller, command) {
      switch (command.type) {
        case "draft.confirm":
          yield* confirmDraft(caller, command.draftId, command.expectedVersion).pipe(
            Effect.tapError(refreshDraftOnConflict(caller.groupId, command.draftId)),
          );
          break;
        case "draft.discard":
          yield* discardDraft(caller, command.draftId);
          break;
        case "draft.update":
          yield* updateDraft(caller, command).pipe(
            Effect.tapError(refreshDraftOnConflict(caller.groupId, command.draftId)),
          );
          break;
        case "task.complete":
          yield* completeTask(caller, command.taskId);
          break;
        case "review.pass":
        case "review.return":
          yield* reviewTask(caller, command);
          break;
        case "requirement.review":
          yield* reviewRequirement(caller, command);
          break;
        case "task.create": {
          const task = yield* addTask(caller.groupId, {
            title: command.title,
            details: command.details,
            acceptanceCriteria: command.acceptanceCriteria,
            assignee: command.assignee,
            after: command.waitsOn,
            requestedBy: caller.memberId,
            sourceMessageId: null,
            attachments: yield* readAttachments(caller.groupId, command.attachmentIds ?? []),
            origin: null,
            requirementId: command.requirementId ?? null,
            review: command.review,
            caller,
          });
          return { taskIds: [task.id] };
        }
        case "task.assignToMyAi":
          yield* handToAi(
            caller,
            command.taskId,
            { type: "member-ai", memberId: caller.memberId },
            command.aiModel,
          );
          break;
        case "task.handToAi":
          yield* handToAi(caller, command.taskId, command.ai, command.aiModel);
          break;
        case "task.retry":
          yield* retryTask(caller, command);
          break;
        case "task.remove":
          yield* removeTask(caller, command.taskId);
          break;
        case "task.restore":
          yield* restoreTask(caller, command.taskId);
          break;
        case "task.move":
          yield* moveTask(caller, command);
          break;
        case "task.reorder":
          yield* reorderTask(caller, command);
          break;
        case "task.setReview":
          yield* setReview(caller, command);
          break;
        case "task.setWaitsOn":
          yield* setWaitsOn(caller, command);
          break;
        case "requirement.create":
          return { requirementId: yield* createRequirement(caller, command) };
        case "requirement.update":
          yield* updateRequirement(caller, command);
          break;
        case "requirement.reorder":
          yield* reorderRequirement(caller, command);
          break;
        case "requirement.archive":
          yield* archiveRequirement(caller, command.requirementId);
          break;
        case "requirement.restore":
          yield* restoreRequirement(caller, command.requirementId);
          break;
        case "docLink.add":
          return { docLinkId: yield* addDocLink(caller, command) };
        case "docLink.remove":
          yield* removeDocLink(caller, command);
          break;
        case "job.delegate":
          return { taskIds: [yield* delegate(caller, command)] };
        case "job.review":
          yield* reviewByAi(command, caller.groupId);
          break;
      }
      return {};
    }),

    changeTask,

    roundRequester: Effect.fn("LanGroupBoard.roundRequester")(function* (groupId, taskId) {
      const rows = yield* storage(
        sql<{ readonly round_requested_by: string | null }>`
          SELECT round_requested_by FROM lan_group_tasks
          WHERE group_id = ${groupId} AND task_id = ${taskId}
        `,
      );
      if (rows[0] === undefined) {
        return yield* boardError("not-found", "The task is not on the group board.");
      }
      const memberId = rows[0].round_requested_by;
      return memberId === null ? null : LanGroupMemberId.make(memberId);
    }),

    createDraft: Effect.fn("LanGroupBoard.createDraft")(function* (groupId, input) {
      const title = input.title.trim();
      if (title.length === 0) return yield* boardError("invalid", "The task draft has no title.");
      const requester = {
        memberId: input.requestedBy,
        isOwner: input.requestedBy === (yield* bus.ownerMemberId(groupId)),
      };
      // The group AI wrote it: a model stays only where its requester may pick one.
      const tasks = input.tasks.map(({ aiModel, ...task }) =>
        aiModel != null && mayPickAiModel(task.assignee, requester) ? { ...task, aiModel } : task,
      );
      const draft: LanGroupDraft = {
        id: LanGroupDraftId.make(yield* newId("draft")),
        version: 0,
        title,
        requestedBy: input.requestedBy,
        sourceMessageId: input.sourceMessageId,
        source: input.source,
        subRequirements: input.subRequirements,
        tasks,
        status: "pending",
        confirmedBy: null,
        confirmedAt: null,
        createdAt: yield* nowIso,
      };
      const insert = encodeDraftRow(toDraftRow(draft, groupId)).pipe(
        Effect.flatMap((row) => sql`INSERT INTO lan_group_drafts ${sql.insert(row)}`),
      );
      yield* writes.withPermit(
        storage(insert).pipe(Effect.andThen(publish(groupId, { type: "draft.upserted", draft }))),
      );
      return draft;
    }),

    createTask: Effect.fn("LanGroupBoard.createTask")(function* (groupId, input) {
      return yield* addTask(groupId, {
        title: input.title,
        details: input.details,
        acceptanceCriteria: input.acceptanceCriteria,
        assignee: input.assignee,
        after: input.waitsOn ?? [],
        requestedBy: input.requestedBy,
        sourceMessageId: input.sourceMessageId,
        attachments: input.attachments ?? [],
        origin: input.origin ?? null,
        requirementId: null,
        review: undefined,
        caller: null,
      });
    }),

    getTask: Effect.fn("LanGroupBoard.getTask")(function* (groupId, taskId) {
      const rows = yield* storage(
        sql`
          SELECT * FROM lan_group_tasks
          WHERE group_id = ${groupId} AND task_id = ${taskId} AND kind = 'work'
        `.pipe(Effect.flatMap(decodeTaskRows)),
      );
      if (rows[0] === undefined) {
        return yield* boardError("not-found", "The task is not on the group board.");
      }
      return toTask(rows[0]);
    }),

    jobAssignee: Effect.fn("LanGroupBoard.jobAssignee")(function* (groupId, jobTaskId) {
      const board = yield* storage(readBoard(groupId));
      if (lanGroupReviewJobSubject(jobTaskId) === null) {
        return (yield* requireTask(board, jobTaskId)).assignee;
      }
      const subject = reviewJobOf(board, jobTaskId);
      if (subject?.type === "requirement") return subject.requirement.reviewer;
      const unit = subject === null ? null : lanGroupReviewUnit(subject.task, board.index);
      if (unit === null || unit.type === "none") {
        return yield* boardError("not-found", "No such review on the group board.");
      }
      return unit.reviewer;
    }),

    readyAiTasks: Effect.fn("LanGroupBoard.readyAiTasks")(function* (groupId) {
      return readyAiTasks((yield* storage(readBoard(groupId))).index);
    }),

    readyAiReviews: Effect.fn("LanGroupBoard.readyAiReviews")(function* (groupId) {
      const { index } = yield* storage(readBoard(groupId));
      return readyAiReviews(index).map((review) => readyReview(review, index));
    }),

    applyProgress: Effect.fn("LanGroupBoard.applyProgress")(function* (groupId, taskId, progress) {
      const after = yield* commit(groupId, (board, now) =>
        Effect.gen(function* () {
          const task = yield* requireTask(board, taskId);
          if (!isAiTask(task)) {
            return yield* boardError("invalid", "Only an AI's task takes progress reports.");
          }
          // A report from a round that was sent back is about work that no longer counts.
          if (progress.round !== task.round) return {};
          if (task.column === "review" || task.column === "done") {
            const merged = mergeLateProgress(task.progress, progress);
            return { tasks: [{ ...task, progress: merged, updatedAt: now }] };
          }
          const reviewed = lanGroupReviewUnit(task, board.index).type !== "none";
          const column = columnForStage(progress.stage, reviewed);
          return {
            tasks: [
              {
                ...task,
                column,
                progress,
                completedAt: column === "done" ? now : null,
                updatedAt: now,
              },
            ],
          };
        }),
      );
      return after.index.tasks.get(taskId) as LanGroupTask;
    }),

    applyReviewProgress: Effect.fn("LanGroupBoard.applyReviewProgress")(
      function* (groupId, jobTaskId, progress) {
        yield* commit(groupId, (board, now) =>
          Effect.gen(function* () {
            const subject = reviewJobOf(board, jobTaskId);
            if (subject === null) {
              return yield* boardError("not-found", "No such review on the group board.");
            }
            const current = subject.type === "task" ? subject.task : subject.requirement;
            if (progress.round !== current.reviewRound) return {};
            // The verdict settles the review; a report after it only refreshes the details.
            const stage =
              current.reviewProgress?.round === current.reviewRound
                ? current.reviewProgress.stage
                : null;
            const merged =
              stage === "awaiting-review" || stage === "failed"
                ? mergeLateProgress(current.reviewProgress, progress)
                : progress;
            return subject.type === "task"
              ? { tasks: [{ ...subject.task, reviewProgress: merged, updatedAt: now }] }
              : {
                  requirements: [
                    { ...subject.requirement, reviewProgress: merged, updatedAt: now },
                  ],
                };
          }),
        );
      },
    ),
  });
});

export const layerBoard = Layer.effect(LanGroupBoard, make);
