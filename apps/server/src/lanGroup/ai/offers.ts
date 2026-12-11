import {
  LanGroupAiRef,
  lanGroupBoardIndex,
  type LanGroupBoardIndex,
  type LanGroupDocLinkTarget,
  lanGroupInheritedDocLinks,
  LanGroupRequirementId,
  lanGroupTaskWaits,
  LanGroupError,
  LanGroupJob,
  lanGroupJobId,
  LanGroupJobId,
  lanGroupRequirementArchived,
  lanGroupRequirementPath,
  lanGroupReviewJobSubject,
  lanGroupTaskArchived,
  LanGroupTaskId,
  type LanGroupAiRef as LanGroupAiRefType,
  type LanGroupAssignee,
  type LanGroupCommandResult,
  type LanGroupId,
  type LanGroupMemberId,
  type LanGroupRequirement,
  type LanGroupRoundKind,
  type LanGroupTask,
  type LanGroupTaskChange,
  type LanGroupTaskProgress,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import type { LanGroupJobCommand, LanGroupJobWorkEvent } from "../ports/LanGroupAi.ts";
import {
  LanGroupBoard,
  type LanGroupBoardCaller,
  type LanGroupReadyReview,
} from "../ports/LanGroupBoard.ts";
import { LanGroupBus } from "../ports/LanGroupBus.ts";
import { ensureLanGroupAiSchema } from "./aiSchema.ts";
import { LanGroupAiBackground } from "./background.ts";

interface OfferRow {
  readonly job_id: string;
  readonly group_id: string;
  readonly task_id: string;
  readonly round: number;
  readonly ai: string;
  readonly job: string;
  readonly decision: string | null;
  readonly report_seq: number | null;
}

const AiJson = Schema.fromJsonString(LanGroupAiRef);
const readAi = Schema.decodeEffect(AiJson);
const writeAi = Schema.encodeEffect(AiJson);
const decodeAi = (row: OfferRow) => readAi(row.ai).pipe(Effect.orDie);
const encodeAi = (ai: LanGroupAiRefType) => writeAi(ai).pipe(Effect.orDie);
const JobJson = Schema.fromJsonString(LanGroupJob);
const readJob = Schema.decodeEffect(JobJson);
const writeJob = Schema.encodeEffect(JobJson);

const aiOf = (assignee: LanGroupAssignee): LanGroupAiRefType | null =>
  assignee.type === "member" ? null : assignee;

// Tasks from before round kinds were kept: every later round was a review sending it back.
const roundKindOf = (task: LanGroupTask): LanGroupRoundKind =>
  task.roundKind ?? (task.round === 0 ? "first" : "returned");

/** The host's answer to a yes for a job a change to its task withdrew; its machine drops it. */
const JOB_WITHDRAWN = "The task changed, so this job was withdrawn.";

const isLanGroupError = Schema.is(LanGroupError);
const unavailable = (cause: unknown) =>
  isLanGroupError(cause)
    ? cause
    : new LanGroupError({ message: "The group's AI jobs could not be read.", code: "unavailable" });

/**
 * The host's side of AI jobs: offers each round of each ready AI task once, posts the task's one
 * progress card, and turns what the AI's machine reports into the task's progress.
 */
export const makeOffers = Effect.fn("LanGroupJobs.makeOffers")(function* (executor: {
  readonly receive: (groupId: LanGroupId, event: LanGroupJobWorkEvent) => Effect.Effect<void>;
  readonly resumeWaiting: (groupId: LanGroupId) => Effect.Effect<void>;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureLanGroupAiSchema.pipe(Effect.orDie);
  const bus = yield* LanGroupBus;
  const board = yield* LanGroupBoard;
  const background = yield* LanGroupAiBackground;
  const lock = yield* Semaphore.make(1);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  /**
   * Who asks for a round: the task's requester, the reviewer who sent it back, the person who
   * retried or restored it, or the assignee who handed it to their AI. The AI's rules judge that
   * person, so a returned round starts without asking only if its reviewer could have asked for it.
   */
  const requesterOf = Effect.fn("LanGroupJobs.requesterOf")(function* (
    groupId: LanGroupId,
    task: LanGroupTask,
  ) {
    const recorded = yield* board.roundRequester(groupId, task.id);
    if (recorded !== null) return recorded;
    if (task.round === 0 || roundKindOf(task) !== "returned") return task.requestedBy;
    // Sent back before the board recorded who did it: its reviewer.
    return task.review.mode === "reviewer" && task.review.reviewer.type === "member"
      ? task.review.reviewer.memberId
      : task.requestedBy;
  });

  /** The newest pushed branch of these tasks' AI work. */
  const newestBranch = (tasks: ReadonlyArray<LanGroupTask>) =>
    tasks
      .flatMap((entry) =>
        entry.assignee.type !== "member" && entry.progress?.branch != null ? [entry.progress] : [],
      )
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.branch ?? null;

  /** The work a review checks, as its AI or person delivered it. */
  const reviewedWork = (items: ReadonlyArray<LanGroupTask>) =>
    items.map((task) => ({
      taskId: task.id,
      title: task.title,
      details: task.details,
      acceptanceCriteria: task.acceptanceCriteria,
      prUrl: task.progress?.prUrl ?? null,
      branch: task.progress?.branch ?? null,
      summary: task.progress?.summary ?? null,
    }));

  /** A work round's job; the task's AI is `ai`. */
  const workJob = Effect.fn("LanGroupJobs.workJob")(function* (
    groupId: LanGroupId,
    task: LanGroupTask,
    ai: LanGroupAiRefType,
    index: LanGroupBoardIndex,
  ) {
    const group = yield* bus.getGroup(groupId);
    return {
      id: lanGroupJobId(task.id, task.round),
      groupId,
      groupName: group.name,
      taskId: task.id,
      round: task.round,
      ai,
      requestedBy: yield* requesterOf(groupId, task),
      task: {
        title: task.title,
        details: task.details,
        acceptanceCriteria: task.acceptanceCriteria,
        requirement: lanGroupRequirementPath(task.requirementId, index),
      },
      returnReason: task.returnReason,
      // The branch of the AI work it waited on.
      baseBranch: newestBranch(task.waitsOn.flatMap((id) => index.tasks.get(id) ?? [])),
      docLinks: docLinksOf({ type: "task", taskId: task.id }, index),
      attachments: task.attachments ?? [],
      origin: task.origin ?? null,
      ...(task.origin == null
        ? {}
        : {
            dispatcherOwnerId:
              task.origin.dispatchedBy.type === "member-ai"
                ? task.origin.dispatchedBy.memberId
                : group.ownerMemberId,
          }),
      aiModel: task.aiModel ?? null,
      roundKind: roundKindOf(task),
    } as const;
  });

  /** A task's or requirement's own doc links after its ancestors', as the AI reads them. */
  const docLinksOf = (target: LanGroupDocLinkTarget, index: LanGroupBoardIndex) => {
    const own =
      target.type === "task"
        ? (index.tasks.get(target.taskId)?.docLinks ?? [])
        : (index.requirements.get(target.requirementId)?.docLinks ?? []);
    return [...lanGroupInheritedDocLinks(target, index).map((entry) => entry.link), ...own].map(
      (link) => ({ title: link.title, url: link.url }),
    );
  };

  /** A review round's job: an AI's review starts from the work it checks. */
  const reviewJob = Effect.fn("LanGroupJobs.reviewJob")(function* (
    groupId: LanGroupId,
    review: LanGroupReadyReview,
    index: LanGroupBoardIndex,
  ) {
    const group = yield* bus.getGroup(groupId);
    const subjectId = lanGroupReviewJobSubject(review.jobTaskId) ?? review.jobTaskId;
    const target: LanGroupDocLinkTarget = index.tasks.has(subjectId)
      ? { type: "task", taskId: LanGroupTaskId.make(subjectId) }
      : { type: "requirement", requirementId: LanGroupRequirementId.make(subjectId) };
    return {
      id: lanGroupJobId(review.jobTaskId, review.round),
      groupId,
      groupName: group.name,
      taskId: review.jobTaskId,
      round: review.round,
      ai: review.reviewer,
      requestedBy: review.requestedBy,
      task: {
        title: review.title,
        details: review.details,
        acceptanceCriteria: review.acceptanceCriteria,
        requirement: review.requirement,
      },
      returnReason: null,
      review: reviewedWork(review.items),
      baseBranch: newestBranch(review.items),
      docLinks: docLinksOf(target, index),
      attachments: [],
      origin: null,
      aiModel: null,
      roundKind: review.round === 0 ? "first" : "returned",
    } as const;
  });

  const offer = Effect.fn("LanGroupJobs.offer")(function* (
    groupId: LanGroupId,
    draft: Omit<LanGroupJob, "requestedBy" | "offeredAt"> & {
      readonly requestedBy: LanGroupMemberId;
    },
    card: { readonly type: "task-progress"; readonly taskId: LanGroupTaskId } | null,
  ) {
    const ai = draft.ai;
    const members = yield* bus.listMembers(groupId);
    const requester = members.find((member) => member.id === draft.requestedBy);
    const at = yield* now;
    const job: LanGroupJob = {
      ...draft,
      requestedBy: { memberId: draft.requestedBy, name: requester?.name ?? "A former member" },
      offeredAt: at,
    };
    // One card per task, whatever the round; it follows the task from then on.
    if (card !== null && (yield* bus.findMessageByCard(groupId, card)) === null) {
      yield* bus.postMessage(groupId, { author: ai, text: "", card });
    }
    const record = sql`
        INSERT INTO lan_group_job_offers
          (job_id, group_id, task_id, round, ai, job, stage, offered_at, updated_at)
        VALUES (${job.id}, ${groupId}, ${job.taskId}, ${job.round}, ${yield* encodeAi(ai)},
          ${yield* writeJob(job).pipe(Effect.orDie)}, 'offered', ${at}, ${at})
        ON CONFLICT (job_id) DO NOTHING
      `;
    // The group AI runs here: its job is recorded before the offer is, then starts in the background.
    if (ai.type === "group-ai") {
      yield* executor.receive(groupId, { type: "job.offered", job });
      yield* record;
    } else {
      // Recorded first, so an event lost before it reaches the member is found by resendPending.
      yield* record;
      yield* bus.publish(groupId, { type: "job.offered", job }, { to: ai.memberId });
    }
  });

  const withdraw = Effect.fn("LanGroupJobs.withdraw")(function* (
    groupId: LanGroupId,
    row: OfferRow,
  ) {
    yield* sql`
      UPDATE lan_group_job_offers SET decision = 'withdrawn', updated_at = ${yield* now}
      WHERE job_id = ${row.job_id}
    `;
    const ai = yield* decodeAi(row);
    // Through the bus even for the group AI, so its machine never waits on this command.
    const runner = ai.type === "group-ai" ? yield* bus.ownerMemberId(groupId) : ai.memberId;
    yield* bus.publish(
      groupId,
      { type: "job.withdrawn", jobId: LanGroupJobId.make(row.job_id) },
      { to: runner },
    );
  });

  /**
   * The round a job's task id is on now: a task's round, or the review round of the task or
   * requirement a review job is about. Null once it is off the board.
   */
  const liveRound = (jobTaskId: string, index: LanGroupBoardIndex) => {
    const subjectId = lanGroupReviewJobSubject(jobTaskId);
    const task = index.tasks.get(subjectId ?? jobTaskId);
    if (task !== undefined) {
      if (lanGroupTaskArchived(task, index)) return null;
      return subjectId === null ? task.round : task.reviewRound;
    }
    const requirement = subjectId === null ? undefined : index.requirements.get(subjectId);
    return requirement === undefined || lanGroupRequirementArchived(requirement.id, index)
      ? null
      : requirement.reviewRound;
  };

  /** Whether a job's round may still start: on the board, on that round, nothing it waits on. */
  const stillOpen = (
    jobTaskId: string,
    round: number,
    view: {
      readonly requirements: ReadonlyArray<LanGroupRequirement>;
      readonly tasks: ReadonlyArray<LanGroupTask>;
    },
  ) => {
    const index = lanGroupBoardIndex(view);
    if (liveRound(jobTaskId, index) !== round) return false;
    const task = index.tasks.get(jobTaskId);
    // A review job's round moves on whenever what it settles changes.
    return task === undefined || lanGroupTaskWaits(task, index).length === 0;
  };

  const offerReady = Effect.fn("LanGroupJobs.offerReady")(function* (groupId: LanGroupId) {
    yield* lock.withPermit(
      Effect.gen(function* () {
        // A returned task is back in to-do on its next round, so it is ready again.
        const ready = yield* board.readyAiTasks(groupId);
        const reviews = yield* board.readyAiReviews(groupId);
        const index = lanGroupBoardIndex(yield* board.snapshot(groupId));
        const rows = yield* sql<OfferRow>`
          SELECT * FROM lan_group_job_offers WHERE group_id = ${groupId}
        `;
        // An offer nobody took yet goes back once its task went off the board or moved to another
        // round (it came to wait on something, say), or its review moved on (a new reviewer, a
        // closed review, other work in it); the next round is offered anew when it is ready.
        for (const row of rows) {
          if (row.decision !== null) continue;
          if (liveRound(row.task_id, index) !== row.round) yield* withdraw(groupId, row);
        }
        const offered = new Set(rows.map((row) => row.job_id));
        for (const task of ready) {
          const ai = aiOf(task.assignee);
          const jobId = lanGroupJobId(task.id, task.round);
          if (ai === null || offered.has(jobId)) continue;
          offered.add(jobId);
          yield* offer(groupId, yield* workJob(groupId, task, ai, index), {
            type: "task-progress",
            taskId: task.id,
          });
        }
        for (const review of reviews) {
          const jobId = lanGroupJobId(review.jobTaskId, review.round);
          if (offered.has(jobId)) continue;
          offered.add(jobId);
          yield* offer(groupId, yield* reviewJob(groupId, review, index), null);
        }
      }),
    );
    // The group AI's accepted jobs wait here until the owner picks its project.
    yield* background.run("resume", executor.resumeWaiting(groupId));
  }, Effect.mapError(unavailable));

  const handleCommand = Effect.fn("LanGroupJobs.handleCommand")(function* (
    caller: { readonly groupId: LanGroupId; readonly memberId: LanGroupMemberId },
    command: Exclude<LanGroupJobCommand, { readonly type: "ai.answer" }>,
  ) {
    // The AI may answer an offer still being made; once that is done, the offer is recorded.
    yield* lock.withPermit(Effect.void);
    const jobId = command.type === "job.decide" ? command.jobId : command.report.jobId;
    const row = (yield* sql<OfferRow>`
          SELECT * FROM lan_group_job_offers
          WHERE job_id = ${jobId} AND group_id = ${caller.groupId}
        `)[0];
    if (row === undefined) {
      return yield* new LanGroupError({ message: "No such job in this group.", code: "not-found" });
    }
    // Only the machine running the AI answers for it: the owner's for the group AI.
    const ai = yield* decodeAi(row);
    const runner = ai.type === "group-ai" ? yield* bus.ownerMemberId(caller.groupId) : ai.memberId;
    if (caller.memberId !== runner) {
      return yield* new LanGroupError({
        message: "Only the machine running this AI can answer for its jobs.",
        code: "forbidden",
      });
    }
    // A change to the task withdrew this job; what its machine sent meanwhile counts no more, and
    // a machine that missed the withdrawal learns it when it says yes.
    if (row.decision === "withdrawn") {
      if (command.type === "job.decide" && command.decision === "accept") {
        return yield* new LanGroupError({ message: JOB_WITHDRAWN, code: "conflict" });
      }
      return {} satisfies LanGroupCommandResult;
    }
    const at = yield* now;
    const jobTaskId = LanGroupTaskId.make(row.task_id);
    const subjectId = lanGroupReviewJobSubject(jobTaskId);
    // A review job's progress is its task's or requirement's review progress.
    const apply = (progress: LanGroupTaskProgress) =>
      subjectId === null
        ? board.applyProgress(caller.groupId, jobTaskId, progress).pipe(Effect.asVoid)
        : board.applyReviewProgress(caller.groupId, jobTaskId, progress);
    const view = yield* board.snapshot(caller.groupId);
    const recorded =
      subjectId === null
        ? (view.tasks.find((task) => task.id === jobTaskId)?.progress ?? null)
        : (view.tasks.find((task) => task.id === subjectId)?.reviewProgress ??
          view.requirements.find((entry) => entry.id === subjectId)?.reviewProgress ??
          null);
    const previous = recorded?.round === row.round ? recorded : null;
    if (command.type === "job.decide") {
      // An offer can be outrun by a change: say yes only to a round that may still start.
      if (command.decision === "accept" && !stillOpen(jobTaskId, row.round, view)) {
        return yield* new LanGroupError({ message: JOB_WITHDRAWN, code: "conflict" });
      }
      yield* sql`
            UPDATE lan_group_job_offers SET decision = ${command.decision}, updated_at = ${at}
            WHERE job_id = ${row.job_id}
          `;
      // The board shows a round taken before it starts, e.g. while its AI waits for a project.
      if (command.decision === "accept" && previous?.accepted !== true) {
        yield* apply({
          round: row.round,
          stage: "offered",
          prUrl: null,
          prTitle: null,
          checks: "none",
          branch: null,
          summary: null,
          screenshots: [],
          ...previous,
          accepted: true,
          updatedAt: at,
        });
      }
      return {} satisfies LanGroupCommandResult;
    }
    const report = command.report;
    // Each report is applied once and in order: a retry of one already applied, or one that
    // arrives after a newer one, changes nothing.
    if (report.seq !== undefined && row.report_seq !== null && report.seq <= row.report_seq) {
      return {} satisfies LanGroupCommandResult;
    }
    // A report names what changed; the rest stays as last reported for this round.
    const progress: LanGroupTaskProgress = {
      round: row.round,
      stage: report.stage,
      prUrl: report.prUrl === undefined ? (previous?.prUrl ?? null) : report.prUrl,
      prTitle: report.prTitle === undefined ? (previous?.prTitle ?? null) : report.prTitle,
      checks: report.checks ?? previous?.checks ?? "none",
      branch: report.branch === undefined ? (previous?.branch ?? null) : report.branch,
      summary: report.summary === undefined ? (previous?.summary ?? null) : report.summary,
      screenshots: previous?.screenshots ?? [],
      ...(previous?.accepted === undefined ? {} : { accepted: previous.accepted }),
      updatedAt: at,
    };
    yield* apply(progress);
    yield* sql`
          UPDATE lan_group_job_offers
          SET stage = ${report.stage}, report_seq = ${report.seq ?? row.report_seq},
            decision = ${report.stage === "declined" ? "decline" : row.decision}, updated_at = ${at}
          WHERE job_id = ${row.job_id}
        `;
    return {} satisfies LanGroupCommandResult;
  }, Effect.mapError(unavailable));

  /**
   * A person changes or deletes a task. Under the offer lock, so no offer of the old content goes
   * out meanwhile; an open offer the change replaces is withdrawn from the AI's machine, and the
   * next `offerReady` offers the new round.
   */
  const changeTask = Effect.fn("LanGroupJobs.changeTask")(function* (
    caller: LanGroupBoardCaller,
    taskId: LanGroupTaskId,
    change: LanGroupTaskChange,
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const task = yield* board.getTask(caller.groupId, taskId);
        const row = (yield* sql<OfferRow>`
          SELECT * FROM lan_group_job_offers
          WHERE job_id = ${lanGroupJobId(task.id, task.round)} AND group_id = ${caller.groupId}
        `)[0];
        const after = yield* board.changeTask(caller, taskId, change, {
          offered: row !== undefined,
          accepted: row?.decision === "accept",
        });
        if (
          row === undefined ||
          row.decision !== null ||
          (after.round === row.round && after.archivedAt == null)
        ) {
          return after;
        }
        yield* withdraw(caller.groupId, row);
        return after;
      }),
    );
  }, Effect.mapError(unavailable));

  const resendPending = Effect.fn("LanGroupJobs.resendPending")(function* (
    groupId: LanGroupId,
    memberId: LanGroupMemberId,
  ) {
    const rows = yield* sql<OfferRow>`
      SELECT * FROM lan_group_job_offers
      WHERE group_id = ${groupId} AND (decision IS NULL OR decision = 'withdrawn')
    `;
    const index = lanGroupBoardIndex(yield* board.snapshot(groupId));
    for (const row of rows) {
      const ai = yield* decodeAi(row);
      if (ai.type !== "member-ai" || ai.memberId !== memberId) continue;
      // A machine that was away may have missed that the task changed under its offer.
      if (row.decision === "withdrawn") {
        yield* bus.publish(
          groupId,
          { type: "job.withdrawn", jobId: LanGroupJobId.make(row.job_id) },
          { to: memberId },
        );
        continue;
      }
      // Only the round the task or review is on now; an older round was replaced by it.
      if (liveRound(row.task_id, index) !== row.round) continue;
      const job = yield* readJob(row.job).pipe(Effect.orDie);
      yield* bus.publish(groupId, { type: "job.offered", job }, { to: memberId });
    }
  }, Effect.mapError(unavailable));

  return { offerReady, handleCommand, resendPending, changeTask };
});
