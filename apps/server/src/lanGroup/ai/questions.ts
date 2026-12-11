import {
  CommandId,
  LanGroupAiQuestion,
  LanGroupError,
  LanGroupId,
  type LanGroupCommandResult,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupMessage,
  LanGroupMessageId,
  type LanGroupPersonalAiSettings,
  MessageId,
  type OrchestrationV2DomainEvent,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked, ServerActivation } from "../../serverActivation.ts";
import type { LanGroupJobCommand } from "../ports/LanGroupAi.ts";
import { LanGroupBus } from "../ports/LanGroupBus.ts";
import { LanGroupUplink } from "../ports/LanGroupUplink.ts";
import { ensureLanGroupAiSchema } from "./aiSchema.ts";
import { LanGroupAiBackground } from "./background.ts";
import type { makeExecutor } from "./executor.ts";
import { clip, jobRunOf, questionPrompt, RUN_ENDED_UNFINISHED } from "./logic.ts";
import type { ChosenModel } from "./modelChoice.ts";
import { LanGroupAiThreadDefaults } from "./threadDefaults.ts";

const CATCH_UP_EVERY = Duration.minutes(1);
const ANSWER_MAX = 8_000;

const QuestionJson = Schema.fromJsonString(LanGroupAiQuestion);
const readQuestion = Schema.decodeEffect(QuestionJson);
const writeQuestion = Schema.encodeEffect(QuestionJson);

/** The thread a member's AI answers a question in; not a job thread, so no group job tools. */
const questionThreadId = (groupId: string, questionId: string) =>
  ThreadId.make(`thread:lan-group-question:${groupId}:${questionId}`);
const questionMessageId = (groupId: string, questionId: string) =>
  MessageId.make(`message:lan-group-question:${groupId}:${questionId}`);

interface AskedRow {
  readonly group_id: string;
  readonly question_id: string;
  readonly question: string;
  /** pending: not started. running: its thread works on it. answered: `answer` is final. */
  readonly status: "pending" | "running" | "answered";
  readonly thread_id: string | null;
  readonly answer: string | null;
  readonly delivered: number;
}

/**
 * Host: what the group AI's chat calls to pass a question on. Null when it went out, else why
 * not, for the reply.
 */
export class LanGroupAiQuestions extends Context.Service<
  LanGroupAiQuestions,
  {
    readonly ask: (
      groupId: LanGroupId,
      input: {
        readonly message: LanGroupMessage;
        readonly askedBy: LanGroupMember;
        readonly to: LanGroupMember;
        readonly question: string;
      },
    ) => Effect.Effect<void, LanGroupError>;
  }
>()("t3/lanGroup/ai/questions/LanGroupAiQuestions") {}

/**
 * A member asks the group AI to put a question to a member's own AI. The host keeps the question
 * and sends it only to that member's machine; there the AI answers it in a thread of its project,
 * and the answer comes back as that AI's reply to the member's message, once.
 */
export const makeQuestions = Effect.fn("LanGroupAiQuestions.make")(function* (
  executor: Pick<
    Effect.Success<typeof makeExecutor>,
    "readSettings" | "changed" | "fileIntoGroupFolder" | "newestRunReply"
  >,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureLanGroupAiSchema.pipe(Effect.orDie);
  const bus = yield* LanGroupBus;
  const uplink = yield* LanGroupUplink;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadDefaults = yield* LanGroupAiThreadDefaults;
  const background = yield* LanGroupAiBackground;
  const lock = yield* Semaphore.make(1);
  // The thread of each question at work here, for its domain events.
  const watched = new Map<string, { readonly groupId: string; readonly questionId: string }>();
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  // Host

  const ask = Effect.fn("LanGroupAiQuestions.ask")(function* (
    groupId: LanGroupId,
    input: {
      readonly message: LanGroupMessage;
      readonly askedBy: LanGroupMember;
      readonly to: LanGroupMember;
      readonly question: string;
    },
  ) {
    const group = yield* bus.getGroup(groupId);
    const question: LanGroupAiQuestion = {
      id: input.message.id,
      groupId,
      groupName: group.name,
      to: input.to.id,
      askedBy: { memberId: input.askedBy.id, name: input.askedBy.name },
      question: input.question,
      askedAt: yield* now,
    };
    const encoded = yield* writeQuestion(question).pipe(Effect.orDie);
    // Recorded first, so a question lost on the way is found by resendPending.
    const inserted = yield* sql`
      INSERT INTO lan_group_member_questions
        (group_id, question_id, member_id, question, answered, created_at)
      VALUES (${groupId}, ${question.id}, ${question.to}, ${encoded}, 0, ${question.askedAt})
      ON CONFLICT (group_id, question_id) DO NOTHING
      RETURNING question_id
    `.pipe(Effect.orDie);
    if (inserted.length === 0) return;
    yield* bus.publish(groupId, { type: "ai.question", question }, { to: question.to });
  });

  /** Host: the asked member's machine answers; posted once, as that member's AI. */
  const handleAnswer = Effect.fn("LanGroupAiQuestions.handleAnswer")(function* (
    caller: { readonly groupId: LanGroupId; readonly memberId: LanGroupMemberId },
    command: Extract<LanGroupJobCommand, { readonly type: "ai.answer" }>,
  ) {
    const row = (yield* sql<{ readonly member_id: string; readonly answered: number }>`
      SELECT member_id, answered FROM lan_group_member_questions
      WHERE group_id = ${caller.groupId} AND question_id = ${command.questionId}
    `.pipe(Effect.orDie))[0];
    if (row === undefined) {
      return yield* new LanGroupError({ message: "No such question.", code: "not-found" });
    }
    if (row.member_id !== caller.memberId) {
      return yield* new LanGroupError({
        message: "Only the machine of the AI that was asked can answer.",
        code: "forbidden",
      });
    }
    // An answer sent again after it was posted posts nothing new.
    if (row.answered === 1) return {} satisfies LanGroupCommandResult;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* bus.postMessage(caller.groupId, {
            author: { type: "member-ai", memberId: caller.memberId },
            text: command.text,
            replyTo: command.questionId,
          });
          yield* sql`
            UPDATE lan_group_member_questions SET answered = 1
            WHERE group_id = ${caller.groupId} AND question_id = ${command.questionId}
          `;
        }),
      )
      .pipe(
        Effect.catchTags({
          SqlError: () =>
            Effect.fail(
              new LanGroupError({ message: "Could not save the answer.", code: "unavailable" }),
            ),
        }),
      );
    return {} satisfies LanGroupCommandResult;
  });

  /** Host: the member's machine is back; questions to its AI it has not answered go again. */
  const resendPending = Effect.fn("LanGroupAiQuestions.resendPending")(function* (
    groupId: LanGroupId,
    memberId: LanGroupMemberId,
  ) {
    const rows = yield* sql<{ readonly question: string }>`
      SELECT question FROM lan_group_member_questions
      WHERE group_id = ${groupId} AND member_id = ${memberId} AND answered = 0
    `.pipe(Effect.orDie);
    for (const row of rows) {
      const question = yield* readQuestion(row.question).pipe(Effect.orDie);
      yield* bus.publish(groupId, { type: "ai.question", question }, { to: memberId });
    }
  });

  // The asked member's machine

  const getRow = (groupId: string, questionId: string) =>
    sql<AskedRow>`
      SELECT * FROM lan_group_ai_questions
      WHERE group_id = ${groupId} AND question_id = ${questionId}
    `.pipe(Effect.map((rows) => rows[0] ?? null));

  const settle = Effect.fn("LanGroupAiQuestions.settle")(function* (row: AskedRow, answer: string) {
    yield* sql`
      UPDATE lan_group_ai_questions
      SET status = 'answered', answer = ${clip(answer, ANSWER_MAX)}, updated_at = ${yield* now}
      WHERE group_id = ${row.group_id} AND question_id = ${row.question_id}
    `;
    if (row.thread_id !== null) watched.delete(row.thread_id);
  });

  /** Why my AI does not take this question, or null when it does. */
  const refusal = (settings: LanGroupPersonalAiSettings, question: LanGroupAiQuestion) => {
    if (!settings.enabled) return "My owner has turned me off for groups, so I cannot answer.";
    const asker = question.askedBy.memberId;
    const trusted =
      asker === question.to ||
      settings.autoAcceptFrom.some(
        (entry) => entry.groupId === question.groupId && entry.memberId === asker,
      );
    if (!trusted) {
      return `I only answer people my owner lets give me work without asking first. My owner can add ${question.askedBy.name} under Settings → Personal AI.`;
    }
    return null;
  };

  const projectOf = (settings: LanGroupPersonalAiSettings, groupId: string): ProjectId | null =>
    settings.groups?.find((entry) => entry.groupId === groupId)?.projectId ?? settings.projectId;

  const chosenModel = (
    settings: LanGroupPersonalAiSettings,
    groupId: string,
  ): ChosenModel | null => {
    const inGroup = settings.groups?.find((entry) => entry.groupId === groupId)?.modelSelection;
    if (inGroup != null) return { selection: inGroup, source: "group" };
    return settings.modelSelection == null
      ? null
      : { selection: settings.modelSelection, source: "personal" };
  };

  /** Starts the question's thread, or settles it with why it cannot be answered. */
  const start = Effect.fn("LanGroupAiQuestions.start")(function* (row: AskedRow) {
    const question = yield* readQuestion(row.question).pipe(Effect.orDie);
    const settings = yield* executor.readSettings;
    const refused = refusal(settings, question);
    if (refused !== null) return yield* settle(row, refused);
    const projectId = projectOf(settings, question.groupId);
    if (projectId === null) {
      return yield* settle(
        row,
        "My owner has not picked a project for me yet (Settings → Personal AI), so I cannot answer.",
      );
    }
    const launched = yield* Effect.gen(function* () {
      const plan = yield* threadDefaults.forQuestion(
        projectId,
        chosenModel(settings, question.groupId),
      );
      return yield* launches.launch({
        // Derived from the question, so a restart replays the same launch.
        commandId: CommandId.make(`command:lan-group-question:${row.group_id}:${row.question_id}`),
        threadId: questionThreadId(row.group_id, row.question_id),
        projectId,
        title: clip(`${question.askedBy.name}: ${question.question}`, 80),
        ...plan,
        initialMessage: {
          messageId: questionMessageId(row.group_id, row.question_id),
          text: questionPrompt(question),
          attachments: [],
        },
        createdBy: "system",
        creationSource: "server",
      });
    }).pipe(Effect.result);
    if (launched._tag === "Failure") {
      const cause = launched.failure;
      yield* Effect.logWarning("LAN group question could not start", {
        questionId: row.question_id,
        cause,
      });
      const why = cause instanceof Error ? cause.message : String(cause);
      return yield* settle(row, `I could not start on this question: ${clip(why, 400)}`);
    }
    const { threadId } = launched.success;
    yield* sql`
      UPDATE lan_group_ai_questions
      SET status = 'running', thread_id = ${threadId}, updated_at = ${yield* now}
      WHERE group_id = ${row.group_id} AND question_id = ${row.question_id}
    `;
    watched.set(threadId, { groupId: row.group_id, questionId: row.question_id });
    yield* background.run(
      "folder",
      executor.fileIntoGroupFolder(
        { groupId: question.groupId, groupName: question.groupName },
        threadId,
      ),
    );
  });

  /** A running question settles when its thread's run ends: its last reply is the answer. */
  const follow = Effect.fn("LanGroupAiQuestions.follow")(function* (row: AskedRow) {
    if (row.thread_id === null) return;
    const threadId = ThreadId.make(row.thread_id);
    // A shell that could not be read is tried again by the catch-up; only a gone one settles.
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.deletedAt !== null) {
      return yield* settle(row, "My thread for this question was deleted before I answered.");
    }
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    const run = jobRunOf(runs, questionMessageId(row.group_id, row.question_id));
    if (run === null) return;
    if (run.status === "completed") {
      const reply = (yield* executor.newestRunReply(threadId, run.id))?.trim() ?? "";
      return yield* settle(row, reply === "" ? "I finished without an answer." : reply);
    }
    // A run the server restarts after coming back is not the end of it.
    if (
      RUN_ENDED_UNFINISHED.has(run.status) &&
      !(yield* orchestrator.restartContinuationPending(run))
    ) {
      yield* settle(row, "I stopped before I could answer. Please ask again.");
    }
  });

  const deliver = Effect.fn("LanGroupAiQuestions.deliver")(function* (row: AskedRow) {
    if (row.status !== "answered" || row.answer === null || row.delivered === 1) return;
    const sent = yield* uplink
      .send(LanGroupId.make(row.group_id), {
        type: "ai.answer",
        questionId: LanGroupMessageId.make(row.question_id),
        text: row.answer,
      })
      .pipe(Effect.result);
    if (sent._tag === "Failure") {
      // Sent again by the catch-up; a question the host no longer has is dropped.
      if (sent.failure.code !== "not-found") {
        yield* Effect.logWarning("LAN group answer not delivered", {
          questionId: row.question_id,
          cause: sent.failure,
        });
        return;
      }
    }
    yield* sql`
      UPDATE lan_group_ai_questions SET delivered = 1
      WHERE group_id = ${row.group_id} AND question_id = ${row.question_id}
    `;
  });

  /** Moves a question on as far as it can go now. Idempotent. */
  const advance = (groupId: string, questionId: string) =>
    lock.withPermit(
      Effect.gen(function* () {
        const first = yield* getRow(groupId, questionId);
        if (first === null) return;
        if (first.status === "pending") yield* start(first);
        else if (first.status === "running") yield* follow(first);
        const row = yield* getRow(groupId, questionId);
        if (row !== null) yield* deliver(row);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("LAN group question not advanced", { questionId, cause }),
        ),
      ),
    );

  /** The asked member's machine: records the question before anything else, then answers it. */
  const receive = Effect.fn("LanGroupAiQuestions.receive")(
    function* (groupId: LanGroupId, question: LanGroupAiQuestion) {
      if (question.groupId !== groupId) return;
      const at = yield* now;
      const inserted = yield* sql`
        INSERT INTO lan_group_ai_questions
          (group_id, question_id, question, status, delivered, received_at, updated_at)
        VALUES (${groupId}, ${question.id}, ${yield* writeQuestion(question).pipe(Effect.orDie)},
          'pending', 0, ${at}, ${at})
        ON CONFLICT (group_id, question_id) DO NOTHING
        RETURNING question_id
      `;
      if (inserted.length === 0) return;
      // The asker may now be someone to add to my list.
      yield* executor.changed;
      yield* background.run("question", advance(groupId, question.id));
    },
    Effect.catchCause((cause) => Effect.logWarning("LAN group question not received", { cause })),
  );

  const onDomainEvent = (event: OrchestrationV2DomainEvent) => {
    if (event.type !== "run.updated") return Effect.void;
    const entry = watched.get(event.threadId);
    return entry === undefined
      ? Effect.void
      : background.run("question", advance(entry.groupId, entry.questionId));
  };

  // After a restart or while the host was out of reach: threads that ended, answers not sent.
  const catchUp = Effect.gen(function* () {
    const rows = yield* sql<AskedRow>`
      SELECT * FROM lan_group_ai_questions WHERE status != 'answered' OR delivered = 0
    `;
    for (const row of rows) {
      if (row.thread_id !== null && row.status === "running") {
        watched.set(row.thread_id, { groupId: row.group_id, questionId: row.question_id });
      }
      yield* advance(row.group_id, row.question_id);
    }
  });

  const activation = yield* ServerActivation;
  yield* background.run("questions", (activation ?? Effect.void).pipe(Effect.andThen(catchUp)));
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, onDomainEvent).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("LAN group questions stopped following threads", { cause }),
      ),
    ),
  );
  yield* forkParked(
    Effect.sleep(CATCH_UP_EVERY).pipe(
      Effect.andThen(catchUp),
      Effect.catchCause((cause) =>
        Effect.logWarning("LAN group question catch-up failed", { cause }),
      ),
      Effect.forever,
    ),
  );

  return {
    service: LanGroupAiQuestions.of({ ask }),
    handleAnswer,
    resendPending,
    receive,
    onDomainEvent,
  };
});
