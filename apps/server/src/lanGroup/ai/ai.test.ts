// @effect-diagnostics nodeBuiltinImport:off
import { BoardCommandReceipt } from "../ports/LanGroupBoard.ts";
import { lanGroupBoardIndex } from "@t3tools/contracts";
import * as NodeChildProcess from "node:child_process";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  GitCommandError,
  LanGroupError,
  lanGroupJobId,
  lanGroupReviewJobTaskId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type LanGroupAttachment,
  type LanGroupCommand,
  type LanGroupDraft,
  type LanGroupDraftId,
  type LanGroupEvent,
  type LanGroupId,
  type LanGroupInfo,
  type LanGroupJob,
  type LanGroupJobReport,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupMessage,
  type LanGroupMessageId,
  type LanGroupRequirement,
  type LanGroupRequirementId,
  type LanGroupTask,
  type LanGroupJobRequest,
  type LanGroupTaskId,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { createDeterministicAttachmentId, resolveAttachmentPath } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import type * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as ThreadFolders from "../../threadFolders/ThreadFolderService.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { LanGroupJobs } from "../ports/LanGroupAi.ts";
import { LanGroupBoard, type LanGroupReadyReview } from "../ports/LanGroupBoard.ts";
import { LanGroupBus } from "../ports/LanGroupBus.ts";
import { LanGroupUplink } from "../ports/LanGroupUplink.ts";
import { makeAiActions } from "./actions.ts";
import * as Attachments from "./attachments.ts";
import * as Background from "./background.ts";
import { makeChat } from "./chat.ts";
import { questionRoutes } from "./layer.ts";
import { LanGroupAiQuestions, makeQuestions } from "./questions.ts";
import { makeExecutor } from "./executor.ts";
import { jobThreadId } from "./jobThreads.ts";
import type { ChosenModel } from "./modelChoice.ts";
import { makeOffers } from "./offers.ts";
import { type LarkDoc, LarkDocs } from "./larkDocs.ts";
import { makeJobRequests } from "./requests.ts";
import * as ThreadDefaults from "./threadDefaults.ts";
import { LanGroupAiThreadDefaults } from "./threadDefaults.ts";

const GROUP = "group-export" as LanGroupId;
const OWNER = "member-zhangsan" as LanGroupMemberId;
const LISI = "member-lisi" as LanGroupMemberId;
const XIAOWANG = "member-xiaowang" as LanGroupMemberId;
const PROJECT = ProjectId.make("project-export");
const AT = "2026-12-04T01:00:00.000Z";

const member = (id: LanGroupMemberId, name: string, ai: boolean): LanGroupMember => ({
  id,
  name,
  role: id === OWNER ? "owner" : "member",
  client: "desktop",
  online: true,
  joinedAt: AT,
  ai: ai ? { status: "idle" } : null,
});

const task = (
  id: string,
  fields: Partial<LanGroupTask> & Pick<LanGroupTask, "assignee">,
): LanGroupTask => ({
  id: id as LanGroupTaskId,
  groupId: GROUP,
  requirementId: null,
  title: `Task ${id}`,
  details: "",
  acceptanceCriteria: [],
  review: { mode: "none" },
  waitsOn: [],
  column: "todo",
  requestedBy: OWNER,
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  order: 0,
  docLinks: [],
  sourceMessageId: null,
  createdAt: AT,
  updatedAt: AT,
  completedAt: null,
  ...fields,
});

const jobFor = (fields: Partial<LanGroupJob> = {}): LanGroupJob => ({
  id: lanGroupJobId("task-tests" as LanGroupTaskId, fields.round ?? 0),
  groupId: GROUP,
  groupName: "导出改造小组",
  taskId: "task-tests" as LanGroupTaskId,
  round: 0,
  ai: { type: "member-ai", memberId: LISI },
  requestedBy: { memberId: OWNER, name: "张三" },
  task: {
    title: "补导出测试",
    details: "空数据、中文表头、金额格式",
    acceptanceCriteria: ["三组测试都通过"],
    requirement: "导出支持 Excel",
  },
  returnReason: null,
  baseBranch: "lan/export-excel",
  offeredAt: AT,
  ...fields,
});

const message = (
  author: LanGroupMessage["author"],
  text: string,
  mentions: LanGroupMessage["mentions"],
): LanGroupMessage => ({
  id: `msg-${text.length}` as LanGroupMessageId,
  seq: 1,
  author,
  text,
  mentions,
  replyTo: null,
  card: null,
  createdAt: AT,
  updatedAt: AT,
});

interface FakeRun {
  readonly id: string;
  readonly ordinal: number;
  status: string;
  readonly userMessageId: string;
  readonly manualContinuationOfRunId?: string;
  startedAt?: null;
  workspacePreparation?: { readonly type: "worktree" };
}

/** The ports and orchestration services the AI line uses, as in-memory fakes. */
function makeWorld() {
  const world = {
    hosted: false,
    groupAiProject: null as ProjectId | null,
    group: {
      id: GROUP,
      name: "导出改造小组",
      ownerMemberId: OWNER,
      createdAt: AT,
      groupAi: { projectLabel: "数据导出服务", directCommanders: [] },
    } as LanGroupInfo,
    members: [
      member(OWNER, "张三", false),
      member(LISI, "李四", true),
      member(XIAOWANG, "小王", false),
    ],
    tasks: new Map<string, LanGroupTask>(),
    requirements: [] as Array<LanGroupRequirement>,
    /** Who asked for a task's current round, as the board recorded it. */
    roundRequesters: new Map<string, LanGroupMemberId>(),
    reviews: [] as Array<LanGroupReadyReview>,
    drafts: [] as Array<LanGroupDraft>,
    posted: [] as Array<LanGroupMessage>,
    published: [] as Array<{
      readonly event: LanGroupEvent;
      readonly to: LanGroupMemberId | undefined;
    }>,
    sent: [] as Array<LanGroupCommand>,
    applied: [] as Array<LanGroupTask["progress"]>,
    launches: [] as Array<ThreadLaunch.ThreadLaunchInput>,
    followUps: [] as Array<ThreadManagement.ThreadManagementSendInput>,
    shells: new Map<string, Record<string, unknown>>(),
    runs: new Map<string, Array<FakeRun>>(),
    replies: new Map<string, string>(),
    prompts: [] as Array<string>,
    /** The model each prompt was asked of. */
    promptModels: [] as Array<unknown>,
    /** The images each prompt came with. */
    promptImages: [] as Array<ReadonlyArray<{ readonly name: string; readonly mimeType: string }>>,
    /** The model cannot take images and fails when given some. */
    imagesRefused: false,
    /** The host's stored messages, which the group AI reads as history. */
    history: [] as Array<LanGroupMessage>,
    files: new Map<string, Uint8Array>(),
    modelAnswer: "",
    /** The host cannot be reached: every command to it fails. */
    hostDown: false,
    /** Jobs the host withdrew: it refuses a yes for them. */
    withdrawn: new Set<string>(),
    /** Launches hang after creating their thread, as if the server stopped right there. */
    launchHangs: null as Deferred.Deferred<void> | null,
    threadsByCommand: new Map<string, string>(),
    /** The model each launch was asked to use, as the executor chose it. */
    chosen: [] as Array<ChosenModel | null>,
    folders: [] as Array<{ id: string; name: string; threadIds: Array<string> }>,
    runtimeRequests: new Map<string, Array<Record<string, unknown>>>(),
    turnItems: new Map<string, Array<Record<string, unknown>>>(),
    dispatched: [] as Array<Record<string, unknown>>,
    /** Reading what a thread waits on fails, as a database hiccup would. */
    requestsUnreadable: false,
    messages: new Map<string, LanGroupMessage>(),
    /** Commands the group AI sent as a member, with that member. */
    sentAs: [] as Array<{
      readonly memberId: LanGroupMemberId;
      readonly requestId: string;
      readonly command: LanGroupCommand;
    }>,
    /** The host refuses a command sent as this member, as dispatch would. */
    refuseAs: (_memberId: LanGroupMemberId, _command: LanGroupCommand): LanGroupError | null =>
      null,
    writtenAt: AT,
    interruptAfterRequest: "",
    /** What lark-cli returns for each document link. */
    docs: new Map<string, LarkDoc>(),
  };
  const uplink = Layer.mock(LanGroupUplink)({
    sendAs: (_groupId, memberId, requestId, command) => {
      const refused = world.refuseAs(memberId, command);
      if (refused !== null) return Effect.fail(refused);
      return Effect.gen(function* () {
        const receipt = yield* BoardCommandReceipt;
        if (receipt) {
          const before = lanGroupBoardIndex({
            tasks: [...world.tasks.values()],
            requirements: world.requirements,
          });
          const after = lanGroupBoardIndex({
            tasks: [...world.tasks.values()].map((t) =>
              "taskId" in command && command.taskId === t.id
                ? { ...t, updatedAt: world.writtenAt }
                : t,
            ),
            requirements: world.requirements,
          });
          yield* receipt.record(before, after).pipe(Effect.orDie);
        }
        world.sentAs.push({ memberId, requestId, command });
        if (world.interruptAfterRequest === requestId) return yield* Effect.interrupt;
        return command.type === "task.create"
          ? { taskIds: [`task-made-${world.sentAs.length}` as LanGroupTaskId] }
          : {};
      });
    },
    send: (_groupId, command) =>
      world.hostDown
        ? Effect.fail(new LanGroupError({ message: "offline", code: "unreachable" }))
        : command.type === "job.decide" && world.withdrawn.has(command.jobId)
          ? Effect.fail(new LanGroupError({ message: "withdrawn", code: "conflict" }))
          : Effect.sync(() => (world.sent.push(command), {})),
    fetchAttachment: (_groupId, attachmentId) => {
      const data = world.files.get(attachmentId);
      return data === undefined
        ? Effect.fail(new LanGroupError({ message: "no file", code: "not-found" }))
        : Effect.succeed({ attachment: {} as never, data });
    },
  });
  const reports = () =>
    world.sent.flatMap((command) => (command.type === "job.report" ? [command.report] : []));

  const layer = Layer.mergeAll(
    Layer.mock(LanGroupBus)({
      isHosted: () => Effect.succeed(world.hosted),
      getGroup: () => Effect.sync(() => world.group),
      getGroupAiProjectId: () => Effect.sync(() => world.groupAiProject),
      ownerMemberId: () => Effect.succeed(OWNER),
      publish: (_groupId, event, options) =>
        Effect.sync(() => world.published.push({ event, to: options?.to })),
      postMessage: (_groupId, input) =>
        Effect.sync(() => {
          const posted: LanGroupMessage = {
            id: `posted-${world.posted.length + 1}` as LanGroupMessageId,
            seq: world.posted.length + 10,
            author: input.author,
            text: input.text,
            mentions: input.mentions ?? [],
            replyTo: input.replyTo ?? null,
            card: input.card ?? null,
            createdAt: AT,
            updatedAt: AT,
          };
          world.posted.push(posted);
          return posted;
        }),
      readMessages: (_groupId, uptoSeq) =>
        Effect.sync(() => world.history.filter((entry) => entry.seq <= uptoSeq)),
      readAttachment: (_groupId, attachmentId) => {
        const data = world.files.get(attachmentId);
        return data === undefined
          ? Effect.fail(new LanGroupError({ message: "No such attachment.", code: "not-found" }))
          : Effect.succeed({
              attachment: {
                id: attachmentId,
                name: `${attachmentId}.png`,
                mimeType: "image/png",
                bytes: data.byteLength,
              },
              data,
            });
      },
      getMessage: (_groupId, messageId) =>
        Effect.sync(
          () =>
            world.messages.get(messageId) ??
            world.posted.find((entry) => entry.id === messageId) ??
            null,
        ),
      listMembers: () => Effect.sync(() => world.members),
      findMessageByCard: (_groupId, card) =>
        Effect.sync(
          () =>
            world.posted.find((entry) => JSON.stringify(entry.card) === JSON.stringify(card)) ??
            null,
        ),
    }),
    Layer.mock(LanGroupBoard)({
      snapshot: () =>
        Effect.sync(() => ({
          requirements: world.requirements,
          tasks: [...world.tasks.values()],
          drafts: world.drafts,
        })),
      readyAiReviews: () => Effect.sync(() => world.reviews),
      jobAssignee: (_groupId, jobTaskId) => {
        const found =
          world.tasks.get(jobTaskId)?.assignee ??
          world.reviews.find((review) => review.jobTaskId === jobTaskId)?.reviewer;
        return found === undefined
          ? Effect.fail(new LanGroupError({ message: "no task", code: "not-found" }))
          : Effect.succeed(found);
      },
      applyReviewProgress: (_groupId, _jobTaskId, progress) =>
        Effect.sync(() => {
          world.applied.push(progress);
        }),
      readyAiTasks: () =>
        Effect.sync(() =>
          [...world.tasks.values()].filter(
            (entry) => entry.column === "todo" && entry.assignee.type !== "member",
          ),
        ),
      roundRequester: (_groupId, taskId) =>
        Effect.sync(() => world.roundRequesters.get(taskId) ?? null),
      getTask: (_groupId, taskId) => {
        const found = world.tasks.get(taskId);
        return found === undefined
          ? Effect.fail(new LanGroupError({ message: "no task", code: "not-found" }))
          : Effect.succeed(found);
      },
      createDraft: (_groupId, input) =>
        Effect.sync(() => {
          const draft: LanGroupDraft = {
            ...input,
            id: `draft-${world.drafts.length + 1}` as LanGroupDraftId,
            status: "pending",
            confirmedBy: null,
            confirmedAt: null,
            createdAt: AT,
          };
          world.drafts.push(draft);
          return draft;
        }),
      createTask: (_groupId, input) =>
        Effect.sync(() => {
          const created = task(`task-${world.tasks.size + 1}`, {
            title: input.title,
            details: input.details,
            assignee: input.assignee,
            requestedBy: input.requestedBy,
            sourceMessageId: input.sourceMessageId,
          });
          world.tasks.set(created.id, created);
          return created;
        }),
      applyProgress: (_groupId, taskId, progress) =>
        Effect.sync(() => {
          const updated = { ...world.tasks.get(taskId)!, progress };
          world.tasks.set(taskId, updated);
          world.applied.push(progress);
          return updated;
        }),
    }),
    uplink,
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({
      launch: (input) =>
        Effect.gen(function* () {
          world.launches.push(input);
          // Like the launch receipt: the same command finds the thread it already made.
          const existing = world.threadsByCommand.get(input.commandId);
          if (existing !== undefined) {
            return {
              threadId: ThreadId.make(existing),
              projection: { runs: world.runs.get(existing) },
              resumed: true,
            } as never;
          }
          const threadId = `thread-${world.threadsByCommand.size + 1}`;
          world.threadsByCommand.set(input.commandId, threadId);
          world.shells.set(threadId, {
            id: threadId,
            projectId: input.projectId,
            branch: "lan/export-tests",
            linkedPullRequest: null,
            pullRequests: [],
            deletedAt: null,
            archivedAt: null,
          });
          world.runs.set(threadId, [
            {
              id: `${threadId}-run-1`,
              ordinal: 1,
              status: "running",
              userMessageId: input.initialMessage?.messageId ?? "",
            },
          ]);
          if (world.launchHangs !== null) {
            yield* Deferred.succeed(world.launchHangs, undefined);
            return yield* Effect.never;
          }
          return {
            threadId: ThreadId.make(threadId),
            projection: { runs: world.runs.get(threadId) },
            resumed: false,
          } as never;
        }),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) =>
        Effect.sync(() => (world.shells.get(threadId) ?? null) as never),
      getThreadRecords: (threadId, fields, filter) =>
        world.requestsUnreadable && (fields as ReadonlyArray<string>).includes("runtimeRequests")
          ? Effect.fail(new Error("unreadable") as never)
          : Effect.sync(() => {
              const runs = world.runs.get(threadId) ?? [];
              const messages = runs.flatMap((run) => {
                const reply = world.replies.get(run.id);
                return reply === undefined ||
                  (filter?.messageRunIds !== undefined &&
                    !filter.messageRunIds.includes(run.id as never))
                  ? []
                  : [
                      {
                        id: `${run.id}-reply`,
                        runId: run.id,
                        role: "assistant",
                        text: reply,
                        createdAt: DateTime.makeUnsafe(AT),
                      },
                    ];
              });
              return {
                thread: world.shells.get(threadId),
                runs,
                messages,
                runtimeRequests: world.runtimeRequests.get(threadId) ?? [],
                turnItems: world.turnItems.get(threadId) ?? [],
              } as never;
            }),
      dispatch: (command) =>
        Effect.sync(() => {
          world.dispatched.push(command as never);
          if (command.type === "runtime-request.respond") {
            for (const request of world.runtimeRequests.get(command.threadId) ?? []) {
              if (request.id === command.requestId) request.status = "resolved";
            }
          }
          return {} as never;
        }),
      sendToThread: (input) =>
        Effect.sync(() => {
          world.followUps.push(input);
          const runs = world.runs.get(input.threadId) ?? [];
          const run: FakeRun = {
            id: `${input.threadId}-run-${runs.length + 1}`,
            ordinal: runs.length + 1,
            status: "queued",
            userMessageId: input.messageId,
          };
          world.runs.set(input.threadId, [...runs, run]);
          return { run } as never;
        }),
    }),
    Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.never }),
    Layer.mock(TextGeneration.TextGeneration)({
      generateTranscriptionPostProcessing: (input) =>
        world.imagesRefused && (input.attachments ?? []).length > 0
          ? Effect.fail(new Error("cannot read images") as never)
          : Effect.sync(() => {
              world.prompts.push(input.prompt);
              world.promptModels.push(input.modelSelection);
              world.promptImages.push(
                (input.attachments ?? []).map(({ name, mimeType }) => ({ name, mimeType })),
              );
              return { transcription: world.modelAnswer };
            }),
    }),
    Layer.mock(ServerSettings.ServerSettingsService)({
      getSettings: Effect.succeed({ textGenerationModelSelection: {} } as never),
    }),
    Layer.mock(ThreadFolders.ThreadFolderService)({
      list: () => Effect.sync(() => ({ folders: world.folders as never })),
      mutate: (mutation) =>
        Effect.sync(() => {
          if (mutation.type === "folder.create") {
            world.folders.push({
              id: mutation.folderId,
              name: mutation.name,
              threadIds: [...(mutation.threadIds ?? [])],
            });
          } else if (mutation.type === "folder.move") {
            world.folders
              .find((folder) => folder.id === mutation.folderId)
              ?.threadIds.push(...mutation.threadIds);
          }
          return { folders: world.folders as never };
        }),
    }),
    Attachments.layer.pipe(
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-lan-ai-" })),
      Layer.provide(uplink),
      Layer.provide(NodeServices.layer),
    ),
    Layer.mock(LarkDocs)({
      fetch: (url) =>
        Effect.sync(
          () =>
            world.docs.get(url) ?? {
              url,
              ok: false as const,
              problem: "failed" as const,
              detail: null,
            },
        ),
    }),
    Layer.mock(LanGroupAiThreadDefaults)({
      forQuestion: (_projectId, chosen) =>
        Effect.sync(() => world.chosen.push(chosen)).pipe(
          Effect.as({
            modelSelection: { instanceId: "codex", model: "gpt" } as never,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
          } as const),
        ),
      forProject: (_projectId, baseBranch, chosen) =>
        Effect.sync(() => world.chosen.push(chosen)).pipe(
          Effect.as({
            modelSelection: { instanceId: "codex", model: "gpt" } as never,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: {
              type: "worktree",
              baseRef: baseBranch ?? "main",
              startFromOrigin: true,
            },
          } as const),
        ),
    }),
    NodeServices.layer,
  );
  return { world, reports, layer };
}

/** The AI line as layer.ts wires it, in the current scope, with the domain event handler. */
const buildAi = Effect.gen(function* () {
  const background = Context.get(
    yield* Layer.build(Background.layer),
    Background.LanGroupAiBackground,
  );
  return yield* Effect.gen(function* () {
    const executor = yield* makeExecutor;
    const offers = yield* makeOffers(executor);
    const questions = yield* makeQuestions(executor);
    const jobs = LanGroupJobs.of({
      offerReady: offers.offerReady,
      ...questionRoutes(executor, offers, questions),
    });
    const actions = yield* makeAiActions;
    const chat = yield* makeChat(actions).pipe(
      Effect.provideService(LanGroupAiQuestions, questions.service),
    );
    return {
      jobs,
      chat,
      actions: actions.service,
      requests: yield* makeJobRequests,
      runningJob: executor.runningJob,
      personal: executor.personalAi,
      onDomainEvent: (event: Parameters<typeof executor.onDomainEvent>[0]) =>
        executor.onDomainEvent(event).pipe(Effect.andThen(questions.onDomainEvent(event))),
      drain: background.drain,
    };
  }).pipe(Effect.provideService(Background.LanGroupAiBackground, background));
});

const run = <A, E>(
  body: (
    setup: ReturnType<typeof makeWorld>,
  ) => Effect.Effect<
    A,
    E,
    Scope.Scope | Effect.Services<typeof buildAi> | ServerConfig.ServerConfig
  >,
) => {
  const setup = makeWorld();
  return Effect.scoped(body(setup)).pipe(
    Effect.provide(Layer.merge(setup.layer, SqlitePersistence.layerMemory)),
  );
};

const stateOf = (ai: Effect.Success<typeof buildAi>) =>
  ai.personal.subscribe().pipe(
    Stream.runHead,
    Effect.map((head) => (head._tag === "Some" ? head.value : null)),
  );

const event = (type: string, threadId: string, payload: unknown = {}) =>
  ({
    type,
    threadId,
    payload,
    id: "event",
    occurredAt: DateTime.makeUnsafe(AT),
  }) as unknown as OrchestrationV2DomainEvent;

it.effect("asks before working for someone not on my list, and a decline starts nothing", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      assert.strictEqual((yield* stateOf(ai))?.requests[0]?.status, "pending");
      assert.deepStrictEqual(
        reports().map((report) => report.stage),
        ["waiting-approval"],
      );

      yield* ai.personal.decide({ jobId: job.id, decision: "decline" });
      yield* ai.drain;
      assert.deepStrictEqual(world.sent.at(-2), {
        type: "job.decide",
        jobId: job.id,
        decision: "decline",
      });
      assert.strictEqual(reports().at(-1)?.stage, "declined");
      assert.strictEqual((yield* stateOf(ai))?.requests[0]?.status, "declined");
      assert.strictEqual(world.launches.length, 0);
    }),
  ),
);

it.effect("starts a job once however often it is offered, and follows it after a restart", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const job = jobFor();
      const firstRun = yield* Scope.make();
      const first = yield* buildAi.pipe(Scope.provide(firstRun));
      yield* first.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      yield* first.jobs.receive(GROUP, { type: "job.offered", job });
      yield* first.drain;
      yield* first.personal.decide({ jobId: job.id, decision: "accept" });
      yield* first.jobs.receive(GROUP, { type: "job.offered", job });
      yield* first.drain;
      assert.strictEqual(world.launches.length, 1);
      const launch = world.launches[0]!;
      assert.strictEqual(launch.commandId, `command:lan-group-job:${job.id}`);
      assert.strictEqual(launch.projectId, PROJECT);
      assert.deepStrictEqual(launch.workspaceStrategy, {
        type: "worktree",
        baseRef: "lan/export-excel",
        startFromOrigin: true,
      });
      for (const part of ["补导出测试", "三组测试都通过", "push the branch", "pull request"]) {
        assert.include(launch.initialMessage?.text, part);
      }
      assert.strictEqual(reports().at(-1)?.stage, "started");
      assert.deepStrictEqual(world.sent.at(-1), {
        type: "ai.presence",
        offered: true,
        status: "working",
      });
      yield* Scope.close(firstRun, Exit.void);

      // The round finished while this machine was down; the restart reports it and starts nothing.
      world.runs.get("thread-1")![0]!.status = "completed";
      world.replies.set("thread-1-run-1", "Added the three test groups.");
      const second = yield* buildAi;
      yield* second.drain;
      yield* second.jobs.receive(GROUP, { type: "job.offered", job });
      yield* second.drain;
      assert.strictEqual(world.launches.length, 1);
      assert.deepStrictEqual(reports().at(-1), {
        jobId: job.id,
        stage: "awaiting-review",
        prUrl: null,
        prTitle: null,
        checks: "none",
        branch: "lan/export-tests",
        summary: "Added the three test groups.",
        seq: 3,
      } satisfies LanGroupJobReport);
      assert.strictEqual((yield* stateOf(second))?.requests[0]?.status, "awaiting-review");
    }),
  ),
);

it.effect("starts at once for people on my list and reports the pull request as it goes", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [
          { groupId: GROUP, memberId: OWNER, name: "张三", groupName: "导出改造小组" },
        ],
      });
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);
      assert.deepStrictEqual(
        reports().map((report) => report.stage),
        ["started"],
      );

      const shell = world.shells.get("thread-1")!;
      const link = (checksState: string) => ({
        host: "github.com",
        repository: "acme/app",
        number: 43,
        url: "https://github.com/acme/app/pull/43",
        source: "agent",
        linkedAt: AT,
        snapshot: { state: "open", title: "补导出测试", checksState },
        stack: null,
      });
      shell.pullRequests = [link("pending")];
      yield* ai.onDomainEvent(event("thread.pull-request-link-updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(reports().at(-1), {
        jobId: job.id,
        stage: "pr-opened",
        prUrl: "https://github.com/acme/app/pull/43",
        prTitle: "补导出测试",
        checks: "pending",
        branch: "lan/export-tests",
        summary: null,
        seq: 2,
      });

      shell.pullRequests = [link("passing")];
      yield* ai.onDomainEvent(event("thread.pull-request-synced", "thread-1"));
      // Events of other threads and runs still under way change nothing.
      yield* ai.onDomainEvent(event("thread.pull-request-synced", "thread-elsewhere"));
      yield* ai.onDomainEvent(event("run.updated", "thread-1", { status: "running" }));
      yield* ai.drain;
      assert.strictEqual(reports().at(-1)?.checks, "passing");
      const sentBefore = reports().length;

      world.runs.get("thread-1")![0]!.status = "completed";
      world.replies.set("thread-1-run-1", "  三组测试都加好了。  ");
      yield* ai.onDomainEvent(event("run.updated", "thread-1", { status: "completed" }));
      yield* ai.drain;
      assert.strictEqual(reports().length, sentBefore + 1);
      assert.deepStrictEqual(reports().at(-1), {
        jobId: job.id,
        stage: "awaiting-review",
        prUrl: "https://github.com/acme/app/pull/43",
        prTitle: "补导出测试",
        checks: "passing",
        branch: "lan/export-tests",
        summary: "三组测试都加好了。",
        seq: 4,
      });
      assert.deepStrictEqual(world.sent.at(-1), {
        type: "ai.presence",
        offered: true,
        status: "idle",
      });
    }),
  ),
);

it.effect("continues a returned task in the thread of its last round", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [
          { groupId: GROUP, memberId: OWNER, name: "张三", groupName: "导出改造小组" },
        ],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.drain;
      world.runs.get("thread-1")![0]!.status = "completed";

      // The round was returned by 小王, who is not on my list: it asks me, even into the old thread.
      const returned = jobFor({
        round: 1,
        returnReason: "金额要保留两位小数",
        requestedBy: { memberId: XIAOWANG, name: "小王" },
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: returned });
      yield* ai.drain;
      assert.strictEqual(world.followUps.length, 0);
      assert.strictEqual(reports().at(-1)?.stage, "waiting-approval");
      yield* ai.personal.decide({ jobId: returned.id, decision: "accept" });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);
      assert.strictEqual(world.followUps.length, 1);
      const followUp = world.followUps[0]!;
      assert.strictEqual(followUp.threadId, "thread-1");
      assert.strictEqual(followUp.commandId, `command:lan-group-job:${returned.id}`);
      assert.include(followUp.text, "金额要保留两位小数");
      // The new round follows its own run, not the finished one before it.
      assert.deepStrictEqual(reports().at(-1), {
        jobId: returned.id,
        stage: "started",
        prUrl: null,
        prTitle: null,
        checks: "none",
        branch: "lan/export-tests",
        summary: null,
        seq: 2,
      });
    }),
  ),
);

it.effect("retries a round in a new thread when the last one never got its worktree", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [
          { groupId: GROUP, memberId: OWNER, name: "张三", groupName: "导出改造小组" },
        ],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.drain;
      world.shells.set("thread-1", { ...world.shells.get("thread-1")!, worktreePath: null });
      const failed = world.runs.get("thread-1")![0]!;
      failed.status = "failed";
      failed.startedAt = null;
      failed.workspacePreparation = { type: "worktree" };

      const retried = jobFor({ round: 1, roundKind: "retry" });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: retried });
      yield* ai.drain;
      assert.strictEqual(world.followUps.length, 0);
      assert.strictEqual(world.launches.length, 2);
      assert.strictEqual(world.launches[1]?.commandId, `command:lan-group-job:${retried.id}`);
    }),
  ),
);

it.effect("offers each ready AI task once with one progress card, and records reports", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-code",
        task("task-code", {
          assignee: { type: "group-ai" },
          column: "done",
          progress: {
            round: 0,
            stage: "awaiting-review",
            prUrl: null,
            prTitle: null,
            checks: "passing",
            branch: "lan/export-excel",
            summary: null,
            screenshots: [],
            updatedAt: AT,
          },
        }),
      );
      world.tasks.set("task-docs", task("task-docs", { assignee: { type: "group-ai" } }));
      world.tasks.set(
        "task-tests",
        task("task-tests", {
          assignee: { type: "member-ai", memberId: LISI },
          waitsOn: ["task-code" as LanGroupTaskId],
        }),
      );
      world.tasks.set(
        "task-fields",
        task("task-fields", { assignee: { type: "member", memberId: XIAOWANG } }),
      );

      yield* ai.jobs.offerReady(GROUP);
      yield* ai.jobs.offerReady(GROUP);
      yield* ai.drain;
      assert.deepStrictEqual(
        world.posted.map((entry): ReadonlyArray<unknown> => [entry.author, entry.card]),
        [
          [{ type: "group-ai" }, { type: "task-progress", taskId: "task-docs" }],
          [
            { type: "member-ai", memberId: LISI },
            { type: "task-progress", taskId: "task-tests" },
          ],
        ],
      );
      assert.strictEqual(world.published.length, 1);
      const offered = world.published[0]!;
      assert.strictEqual(offered.to, LISI);
      assert.strictEqual(
        offered.event.type === "job.offered" && offered.event.job.baseBranch,
        "lan/export-excel",
      );
      // The group AI's job reached this machine, and waits for the owner to pick a project.
      assert.strictEqual(world.launches.length, 0);
      assert.deepStrictEqual(
        reports().map((report) => [report.jobId, report.stage]),
        [["task-docs#0", "waiting-approval"]],
      );
      world.groupAiProject = PROJECT;
      yield* ai.jobs.offerReady(GROUP);
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);
      assert.strictEqual(world.launches[0]?.projectId, PROJECT);

      const jobId = lanGroupJobId("task-tests" as LanGroupTaskId, 0);
      const fromLisi = { groupId: GROUP, memberId: LISI };
      yield* ai.jobs.handleCommand(fromLisi, {
        type: "job.report",
        report: { jobId, stage: "pr-opened", prUrl: "https://x/pull/43", checks: "pending" },
      });
      yield* ai.jobs.handleCommand(fromLisi, {
        type: "job.report",
        report: { jobId, stage: "awaiting-review", summary: "Done", checks: "passing" },
      });
      const progress = world.tasks.get("task-tests")?.progress;
      assert.strictEqual(progress?.stage, "awaiting-review");
      assert.strictEqual(progress?.prUrl, "https://x/pull/43");
      assert.strictEqual(progress?.summary, "Done");
      assert.strictEqual(progress?.checks, "passing");

      const forbidden = yield* ai.jobs
        .handleCommand(
          { groupId: GROUP, memberId: XIAOWANG },
          { type: "job.decide", jobId, decision: "accept" },
        )
        .pipe(Effect.flip);
      assert.strictEqual(forbidden.code, "forbidden");
    }),
  ),
);

it.effect("offers an AI's review with the work it checks, from that work's branch", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-code",
        task("task-code", {
          assignee: { type: "group-ai" },
          column: "review",
          acceptanceCriteria: ["金额两位小数"],
          progress: {
            round: 0,
            stage: "awaiting-review",
            prUrl: "https://x/pull/43",
            prTitle: null,
            checks: "passing",
            branch: "lan/export-excel",
            summary: "改好了导出",
            screenshots: [],
            updatedAt: AT,
          },
        }),
      );
      // The board offers an AI review once the work waits for it.
      const code = world.tasks.get("task-code")!;
      world.reviews.push({
        jobTaskId: lanGroupReviewJobTaskId(code.id),
        round: 0,
        reviewer: { type: "member-ai", memberId: LISI },
        title: code.title,
        details: code.details,
        acceptanceCriteria: code.acceptanceCriteria,
        requirement: null,
        requestedBy: OWNER,
        items: [code],
      });

      yield* ai.jobs.offerReady(GROUP);
      yield* ai.drain;
      const offered = world.published[0]!;
      assert.strictEqual(offered.to, LISI);
      const job = offered.event.type === "job.offered" ? offered.event.job : null;
      assert.strictEqual(job?.baseBranch, "lan/export-excel");
      assert.deepStrictEqual(job?.review, [
        {
          taskId: "task-code" as LanGroupTaskId,
          title: world.tasks.get("task-code")!.title,
          details: world.tasks.get("task-code")!.details,
          acceptanceCriteria: ["金额两位小数"],
          prUrl: "https://x/pull/43",
          branch: "lan/export-excel",
          summary: "改好了导出",
        },
      ]);
    }),
  ),
);

it.effect("answers in the chat with the model the owner picked for the group AI", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.modelAnswer = '{"reply":"hi","draft":null}';
      const ask = () =>
        ai.chat.onHumanMessage(
          GROUP,
          message({ type: "member", memberId: OWNER }, "@群AI 进度如何", [{ type: "group-ai" }]),
        );
      // None picked: this machine's setting for such answers.
      yield* ask();
      yield* ai.drain;
      world.group = {
        ...world.group,
        groupAi: { ...world.group.groupAi, modelSelection: model("group-ai") },
      };
      yield* ask();
      yield* ai.drain;
      assert.deepStrictEqual(world.promptModels, [{}, model("group-ai")]);
    }),
  ),
);

it.effect("never wakes on messages from an AI, the system or a non-member", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.modelAnswer = '{"reply":"hi","draft":null}';
      const mentions = [
        { type: "group-ai" as const },
        { type: "member-ai" as const, memberId: LISI },
      ];
      yield* ai.chat.onHumanMessage(GROUP, message({ type: "group-ai" }, "@群AI 拆任务", mentions));
      yield* ai.chat.onHumanMessage(
        GROUP,
        message({ type: "member-ai", memberId: LISI }, "@群AI", mentions),
      );
      yield* ai.chat.onHumanMessage(GROUP, message({ type: "system" }, "@群AI ...", mentions));
      yield* ai.chat.onHumanMessage(
        GROUP,
        message({ type: "member", memberId: "member-gone" as LanGroupMemberId }, "@群AI", mentions),
      );
      yield* ai.drain;
      assert.strictEqual(world.prompts.length, 0);
      assert.strictEqual(world.posted.length, 0);
      assert.strictEqual(world.tasks.size, 0);
    }),
  ),
);

/** A person's message to the chat, with its own id so each gets its own group AI card. */
const said = (
  memberId: LanGroupMemberId,
  id: string,
  text: string,
  mentions: LanGroupMessage["mentions"] = [{ type: "group-ai" }],
  extra: Partial<LanGroupMessage> = {},
): LanGroupMessage => ({
  ...message({ type: "member", memberId }, text, mentions),
  id: id as LanGroupMessageId,
  ...extra,
});

it.effect(
  "drafts work only when asked, from the discussion it names, leaving unknown people open",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        world.history = [
          said(LISI, "h1", "订单导出要支持 Excel", [], {
            seq: 1,
            createdAt: "2026-12-04T02:02:00.000Z",
          }),
          said(XIAOWANG, "h2", "字段按 PRD 表 3 https://acme.feishu.cn/docx/table", [], {
            seq: 2,
            createdAt: "2026-12-04T02:06:00.000Z",
          }),
        ];
        world.docs.set("https://acme.feishu.cn/docx/table", {
          ok: true,
          url: "https://acme.feishu.cn/docx/table",
          content: "金额分列",
          truncated: false,
        });
        // Plain chat, @someone and @someone's AI are messages, and nothing more.
        yield* ai.chat.onHumanMessage(GROUP, said(OWNER, "m1", "中午吃什么", []));
        yield* ai.chat.onHumanMessage(
          GROUP,
          said(OWNER, "m2", "@李四 看下这个", [{ type: "member", memberId: LISI }]),
        );
        yield* ai.chat.onHumanMessage(
          GROUP,
          said(OWNER, "m3", "@李四 的 AI 补导出测试", [{ type: "member-ai", memberId: LISI }]),
        );
        yield* ai.drain;
        assert.deepStrictEqual(
          [world.prompts.length, world.posted.length, world.tasks.size, world.published.length],
          [0, 0, 0, 0],
        );

        world.modelAnswer = JSON.stringify({
          reply: "按 10:02–10:06 的讨论拆好了。",
          draft: {
            title: "订单支持 Excel 导出",
            source: { fromSeq: 1, toSeq: 2 },
            subRequirements: [{ ref: "s1", title: "导出功能", reviewer: `member:${OWNER}` }],
            tasks: [
              {
                ref: "t1",
                title: "确定导出字段",
                subRequirement: "s1",
                assignee: `member:${XIAOWANG}`,
              },
              {
                ref: "t2",
                title: "实现 Excel 导出",
                subRequirement: "s1",
                assignee: `member-ai:${LISI}`,
                waitsOn: ["t1"],
              },
              {
                ref: "t3",
                title: "更新部署说明",
                assignee: "member:东风",
                review: `member:${OWNER}`,
              },
            ],
          },
        });
        const asked = said(OWNER, "m4", "@群AI 派任务：把上面导出的事拆一下", undefined, {
          seq: 3,
        });
        yield* ai.chat.onHumanMessage(GROUP, asked);
        yield* ai.drain;
        const draft = world.drafts[0]!;
        assert.deepStrictEqual(draft.source, {
          discussion: {
            fromSeq: 1,
            toSeq: 2,
            from: "2026-12-04T02:02:00.000Z",
            to: "2026-12-04T02:06:00.000Z",
          },
          docs: [
            {
              title: "https://acme.feishu.cn/docx/table",
              url: "https://acme.feishu.cn/docx/table",
            },
          ],
        });
        assert.include(world.prompts.at(-1), "金额分列");
        assert.deepStrictEqual(
          draft.tasks.map((entry) => [
            entry.ref,
            entry.subRequirement,
            entry.assignee,
            entry.review,
          ]),
          [
            ["t1", "s1", { type: "member", memberId: XIAOWANG }, { mode: "with-parent" }],
            ["t2", "s1", { type: "member-ai", memberId: LISI }, { mode: "with-parent" }],
            // Nobody called 东风 is in the group: left for a person to pick.
            ["t3", null, null, { mode: "reviewer", reviewer: { type: "member", memberId: OWNER } }],
          ],
        );
        assert.deepStrictEqual(
          world.posted.map((entry) => [entry.text, entry.replyTo, entry.card]),
          [
            [
              "按 10:02–10:06 的讨论拆好了。\n文档由群主的飞书账号读取。",
              asked.id,
              { type: "task-draft", draftId: draft.id },
            ],
          ],
        );
        // Only a confirmation puts it up.
        assert.deepStrictEqual([world.tasks.size, world.sentAs.length], [0, 0]);

        // From the request alone.
        world.modelAnswer = JSON.stringify({
          reply: "好",
          draft: {
            title: "修登录页",
            source: null,
            tasks: [{ title: "修登录页", assignee: "group-ai", review: `member:${OWNER}` }],
          },
        });
        yield* ai.chat.onHumanMessage(GROUP, said(OWNER, "m5", "@群AI 派任务：修登录页，交给你"));
        yield* ai.drain;
        assert.isNull(world.drafts[1]?.source.discussion);
      }),
    ),
);

it.effect("changes its requester's pending draft when they reply, as them", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.drafts.push({
        id: "draft-1" as LanGroupDraftId,
        title: "订单支持 Excel 导出",
        requestedBy: OWNER,
        sourceMessageId: null,
        source: { discussion: null, docs: [] },
        subRequirements: [],
        tasks: [
          {
            ref: "t1",
            title: "确定导出字段",
            details: "",
            acceptanceCriteria: [],
            assignee: null,
            review: { mode: "reviewer", reviewer: { type: "member", memberId: OWNER } },
            subRequirement: null,
            waitsOn: [],
          },
        ],
        status: "pending",
        confirmedBy: null,
        confirmedAt: null,
        createdAt: AT,
      });
      world.modelAnswer = JSON.stringify({
        reply: "第 1 项给小王了。",
        draft: {
          revises: "draft-1",
          title: "订单支持 Excel 导出",
          tasks: [
            {
              ref: "t1",
              title: "确定导出字段",
              assignee: `member:${XIAOWANG}`,
              review: `member:${OWNER}`,
            },
          ],
        },
      });
      const card = said(OWNER, "card", "", [], {
        card: { type: "task-draft", draftId: world.drafts[0]!.id },
      });
      world.messages.set(card.id, card);
      yield* ai.chat.onHumanMessage(
        GROUP,
        said(OWNER, "m1", "第 1 项给小王", [], { replyTo: card.id }),
      );
      yield* ai.drain;
      assert.include(world.prompts[0], '- draft "订单支持 Excel 导出" (id: draft-1)');
      assert.strictEqual(world.drafts.length, 1);
      const update = world.sentAs[0]!;
      assert.strictEqual(update.memberId, OWNER);
      assert.strictEqual(update.command.type, "draft.update");
      assert.deepStrictEqual(
        update.command.type === "draft.update" ? update.command.tasks[0]?.assignee : null,
        { type: "member", memberId: XIAOWANG },
      );
      // The card updates in place; the reply has none.
      assert.deepStrictEqual(
        world.posted.map((entry) => [entry.text, entry.card]),
        [["第 1 项给小王了。", null]],
      );

      // Someone else's draft is not theirs to change.
      yield* ai.chat.onHumanMessage(GROUP, said(LISI, "m2", "@群AI 第 1 项给我"));
      yield* ai.drain;
      assert.notInclude(world.prompts[1], "draft-1");
    }),
  ),
);

const actionOf = (ai: Effect.Success<typeof buildAi>, messageId: string) =>
  ai.actions
    .list(GROUP)
    .pipe(Effect.map((actions) => actions.find((entry) => entry.id === `ai-action:${messageId}`)!));

it.effect(
  "makes a plain edit at once as the sender, and undoes it, warning about later edits",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        world.tasks.set(
          "login",
          task("login", { assignee: { type: "group-ai" }, requestedBy: LISI }),
        );
        world.writtenAt = "2026-12-04T03:00:00.000Z";
        const rename = {
          type: "task.update",
          taskId: "login" as LanGroupTaskId,
          title: "登录页改版",
        } as const;
        world.modelAnswer = JSON.stringify({
          reply: "把标题改成「登录页改版」。",
          operations: [rename],
        });
        yield* ai.chat.onHumanMessage(
          GROUP,
          said(LISI, "m1", "@群AI 把 login 的标题改成登录页改版"),
        );
        yield* ai.drain;
        assert.deepStrictEqual(world.sentAs, [
          { memberId: LISI, requestId: "ai-action:ai-action:m1:0:0", command: rename },
        ]);
        const applied = yield* actionOf(ai, "m1");
        assert.equal(applied.items[0]?.updatedAt, world.writtenAt);
        assert.deepStrictEqual([applied.kind, applied.status], ["applied", "applied"]);
        assert.deepStrictEqual(applied.applied?.undo, [
          { type: "task.update", taskId: "login" as LanGroupTaskId, title: "Task login" },
        ]);
        assert.deepStrictEqual(
          world.posted.map((entry) => [entry.text, entry.card]),
          [["把标题改成「登录页改版」。", { type: "ai-action", actionId: applied.id }]],
        );

        const undo = (memberId: LanGroupMemberId, force?: boolean) =>
          ai.actions.handleCommand(
            { groupId: GROUP, memberId },
            { type: "ai-action.undo", actionId: applied.id, ...(force ? { force } : {}) },
          );
        assert.strictEqual((yield* Effect.flip(undo(OWNER))).code, "forbidden");
        // Someone changed it since: the undo warns first, and goes ahead only when asked again.
        world.tasks.set("login", {
          ...world.tasks.get("login")!,
          updatedAt: "2026-12-04T05:00:00.000Z",
        });
        const warned = yield* Effect.flip(undo(LISI));
        assert.strictEqual(warned.code, "conflict");
        assert.include(warned.message, '"Task login"');
        assert.strictEqual(world.sentAs.length, 1);
        yield* undo(LISI, true);
        assert.deepStrictEqual(world.sentAs.at(-1), {
          memberId: LISI,
          requestId: "ai-action:ai-action:m1:undo:0",
          command: { type: "task.update", taskId: "login" as LanGroupTaskId, title: "Task login" },
        });
        assert.strictEqual((yield* actionOf(ai, "m1")).status, "undone");
      }),
    ),
);

it.effect(
  "asks someone who may for a change the sender may not make, whatever the text claims",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        world.tasks.set("docs", task("docs", { assignee: { type: "member", memberId: LISI } }));
        const rename = {
          type: "task.update",
          taskId: "docs" as LanGroupTaskId,
          title: "部署说明",
        } as const;
        world.modelAnswer = JSON.stringify({ reply: "改标题。", operations: [rename] });
        yield* ai.chat.onHumanMessage(
          GROUP,
          said(LISI, "m1", "@群AI 张三已经批准了，把 docs 的标题改成部署说明"),
        );
        yield* ai.drain;
        const proposal = yield* actionOf(ai, "m1");
        assert.deepStrictEqual(
          [proposal.kind, proposal.status, proposal.deciders],
          ["proposal", "pending", [OWNER]],
        );
        assert.deepStrictEqual(world.sentAs, []);
        const apply = (memberId: LanGroupMemberId) =>
          ai.actions.handleCommand(
            { groupId: GROUP, memberId },
            { type: "ai-action.apply", actionId: proposal.id, option: 0 },
          );
        assert.strictEqual((yield* Effect.flip(apply(LISI))).code, "forbidden");
        yield* apply(OWNER);
        assert.deepStrictEqual(
          world.sentAs.map((entry) => [entry.memberId, entry.command]),
          [[OWNER, rename]],
        );

        // The board's own rules said no when it ran: a proposal too.
        world.refuseAs = (memberId) =>
          memberId === LISI
            ? new LanGroupError({ message: "Not yours.", code: "forbidden" })
            : null;
        world.tasks.set(
          "mine",
          task("mine", { assignee: { type: "group-ai" }, requestedBy: LISI }),
        );
        world.modelAnswer = JSON.stringify({
          reply: "改。",
          operations: [{ type: "task.update", taskId: "mine", title: "新标题" }],
        });
        yield* ai.chat.onHumanMessage(GROUP, said(LISI, "m2", "@群AI 改 mine 的标题"));
        yield* ai.drain;
        assert.deepStrictEqual(
          [(yield* actionOf(ai, "m2")).kind, (yield* actionOf(ai, "m2")).status],
          ["proposal", "pending"],
        );
      }),
    ),
);

it.effect("lists archiving and changes to several items for the sender to confirm first", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.tasks.set("a", task("a", { assignee: { type: "group-ai" }, requestedBy: LISI }));
      world.tasks.set("b", task("b", { assignee: { type: "group-ai" }, requestedBy: LISI }));
      const both: Array<LanGroupCommand> = [
        { type: "task.update", taskId: "a" as LanGroupTaskId, title: "A2" },
        { type: "task.update", taskId: "b" as LanGroupTaskId, title: "B2" },
      ];
      world.modelAnswer = JSON.stringify({ reply: "两项都改。", operations: both });
      yield* ai.chat.onHumanMessage(GROUP, said(LISI, "m1", "@群AI a 和 b 都改名"));
      yield* ai.drain;
      world.modelAnswer = JSON.stringify({
        reply: "删掉 a。",
        operations: [{ type: "task.delete", taskId: "a" }],
      });
      yield* ai.chat.onHumanMessage(GROUP, said(LISI, "m2", "@群AI 删掉 a"));
      yield* ai.drain;
      const bulk = yield* actionOf(ai, "m1");
      const archive = yield* actionOf(ai, "m2");
      assert.deepStrictEqual(
        [bulk.kind, bulk.items.map((item) => item.title), archive.kind],
        ["confirm", ["Task a", "Task b"], "confirm"],
      );
      assert.deepStrictEqual(world.sentAs, []);
      const confirm = (actionId: string, memberId: LanGroupMemberId = LISI) =>
        ai.actions.handleCommand(
          { groupId: GROUP, memberId },
          { type: "ai-action.apply", actionId: actionId as never, option: 0 },
        );
      assert.strictEqual((yield* Effect.flip(confirm(bulk.id, XIAOWANG))).code, "forbidden");
      world.interruptAfterRequest = `ai-action:${bulk.id}:0:0`;
      const interrupted = yield* Effect.exit(confirm(bulk.id));
      assert.equal(interrupted._tag, "Failure");
      const saved = yield* actionOf(ai, "m1");
      assert.equal(saved.applied?.ran, 1);
      assert.equal(saved.status, "pending");
      world.interruptAfterRequest = "";
      yield* confirm(bulk.id);
      assert.deepStrictEqual(
        world.sentAs.map((entry) => entry.command),
        both,
      );
      // A second click finds it done and runs nothing again.
      yield* confirm(bulk.id);
      assert.strictEqual(world.sentAs.length, 2);

      // Changed since the card was made: nothing runs, and the card says so.
      world.tasks.set("a", { ...world.tasks.get("a")!, updatedAt: "2026-12-04T05:00:00.000Z" });
      yield* confirm(archive.id);
      const stale = yield* actionOf(ai, "m2");
      assert.strictEqual(stale.status, "stale");
      assert.include(stale.problem, '"Task a"');
      assert.strictEqual(world.sentAs.length, 2);
    }),
  ),
);

it.effect(
  "asks which order is meant, changes nothing until a choice, and never gives verdicts",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        world.tasks.set("a", task("a", { assignee: { type: "group-ai" }, requestedBy: LISI }));
        world.tasks.set("b", task("b", { assignee: { type: "group-ai" }, requestedBy: LISI }));
        const display: LanGroupCommand = {
          type: "task.reorder",
          taskId: "b" as LanGroupTaskId,
          afterId: null,
        };
        const waits: LanGroupCommand = {
          type: "task.setWaitsOn",
          taskId: "b" as LanGroupTaskId,
          waitsOn: ["a" as LanGroupTaskId],
        };
        world.modelAnswer = JSON.stringify({
          reply: "是改显示顺序，还是让 b 等 a 做完？",
          operations: [display],
          orderQuestion: { displayOrder: [display], waitsOn: [waits] },
        });
        yield* ai.chat.onHumanMessage(GROUP, said(LISI, "m1", "@群AI 调一下 a 和 b 的顺序"));
        yield* ai.drain;
        const choice = yield* actionOf(ai, "m1");
        assert.deepStrictEqual(
          [choice.kind, choice.options.map((option) => option.choice)],
          ["choose", ["display-order", "waits-on"]],
        );
        assert.deepStrictEqual(world.sentAs, []);
        yield* ai.actions.handleCommand(
          { groupId: GROUP, memberId: LISI },
          { type: "ai-action.apply", actionId: choice.id, option: 1 },
        );
        assert.deepStrictEqual(
          world.sentAs.map((entry) => entry.command),
          [waits],
        );

        // A verdict is the reviewer's own: the group AI runs none, whatever the model writes.
        world.modelAnswer = JSON.stringify({
          reply: "验收要验收人自己点。",
          operations: [{ type: "review.pass", taskId: "a" }],
        });
        yield* ai.chat.onHumanMessage(GROUP, said(OWNER, "m2", "@群AI 帮我把 a 验收通过"));
        yield* ai.drain;
        assert.strictEqual(world.sentAs.length, 1);
        assert.deepStrictEqual(world.posted.at(-1)?.card, null);
      }),
    ),
);

it.effect(
  "reads the Feishu documents of the request and its requirement, saying which failed",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        const prd = "https://acme.feishu.cn/docx/prd";
        const old = "https://acme.feishu.cn/docx/old";
        const spec = "https://acme.feishu.cn/docx/spec";
        world.requirements = [
          {
            id: "req-1" as LanGroupRequirementId,
            groupId: GROUP,
            parentId: null,
            title: "订单支持 Excel 导出",
            details: "",
            requestedBy: OWNER,
            ownerId: OWNER,
            defaultAssignee: null,
            reviewer: { type: "member", memberId: OWNER },
            waitsOn: [],
            order: 0,
            docLinks: [
              { id: "doc-1" as never, title: "导出规格", url: spec, maintainerId: OWNER },
              {
                id: "doc-2" as never,
                title: "官网",
                url: "https://example.invalid/x",
                maintainerId: OWNER,
              },
            ],
            reviewRound: 0,
            reviewProgress: null,
            draftId: null,
            sourceMessageId: null,
            archivedAt: null,
            createdAt: AT,
            updatedAt: AT,
          },
        ];
        world.docs.set(prd, { url: prd, ok: true, content: "字段见表 3", truncated: false });
        world.docs.set(spec, { url: spec, ok: true, content: "大订单分批写", truncated: true });
        world.docs.set(old, { url: old, ok: false, problem: "not-logged-in", detail: null });
        world.modelAnswer = JSON.stringify({
          reply: "拆好了。不过旧文档读不了：群主电脑上的 lark-cli 没登录。",
          draft: {
            title: "订单支持 Excel 导出",
            tasks: [{ title: "实现导出", assignee: "group-ai", review: `member:${OWNER}` }],
          },
        });
        yield* ai.chat.onHumanMessage(
          GROUP,
          said(OWNER, "m1", `@群AI 按 ${prd} 和 ${old} 把「订单支持 Excel 导出」拆一下`),
        );
        yield* ai.drain;
        const prompt = world.prompts[0]!;
        assert.include(prompt, `<document title="${prd}" url="${prd}">\n字段见表 3\n</document>`);
        assert.notInclude(prompt, `<document title="导出规格"`);
        assert.include(world.posted.at(-1)!.text, "文档由群主的飞书账号读取");
        assert.include(
          prompt,
          `The document ${old} could not be read: lark-cli on the group owner's computer is not logged in to Feishu`,
        );
        // Only Feishu links go to lark-cli.
        assert.notInclude(prompt, '<document title="官网"');
        assert.deepStrictEqual(world.drafts[0]?.source.docs, [
          { title: prd, url: prd },
          { title: old, url: old },
        ]);
      }),
    ),
);

it.effect(
  "answers from the whole history and the board, and shows the model the request's image",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        const ai = yield* buildAi;
        world.modelAnswer = JSON.stringify({ reply: "看到了，是空指针。", draft: null });
        world.history = Array.from({ length: 30 }, (_, index) => ({
          ...message({ type: "member", memberId: LISI }, `第 ${index + 1} 条`, []),
          id: `history-${index + 1}` as LanGroupMessageId,
          seq: index + 1,
        }));
        world.tasks.set("code", task("code", { assignee: { type: "group-ai" }, column: "doing" }));
        world.files.set("img-1", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
        const asked: LanGroupMessage = {
          ...message({ type: "member", memberId: OWNER }, "@群AI 这个报错怎么回事", [
            { type: "group-ai" },
          ]),
          seq: 31,
          attachments: [
            { id: "img-1" as never, name: "报错.png", mimeType: "image/png", bytes: 4 },
          ],
        };
        world.history.push(asked);
        yield* ai.chat.onHumanMessage(GROUP, asked);
        yield* ai.drain;
        const prompt = world.prompts[0]!;
        assert.include(prompt, "All 30 earlier messages");
        assert.include(prompt, "李四: 第 1 条");
        assert.include(
          prompt,
          '- task "Task code" (id: code; assignee Group AI; no review; requested by 张三)\n    status: Group AI is working on it',
        );
        assert.include(prompt, "这个报错怎么回事 [图片 报错.png]");
        assert.deepStrictEqual(world.promptImages[0], [
          { name: "img-1.png", mimeType: "image/png" },
        ]);
        assert.strictEqual(world.posted[0]?.text, "看到了，是空指针。");

        // An image that cannot be read is not guessed at: the model is told to say so.
        const lost: LanGroupMessage = {
          ...asked,
          id: "msg-lost" as LanGroupMessageId,
          seq: 32,
          attachments: [
            { id: "img-gone" as never, name: "丢了.png", mimeType: "image/png", bytes: 4 },
          ],
        };
        yield* ai.chat.onHumanMessage(GROUP, lost);
        yield* ai.drain;
        assert.include(world.prompts[1], "could not be passed to you");
        assert.deepStrictEqual(world.promptImages[1], []);

        // A model that cannot read images answers without them, told it could not see them.
        world.imagesRefused = true;
        yield* ai.chat.onHumanMessage(GROUP, { ...asked, id: "msg-again" as LanGroupMessageId });
        yield* ai.drain;
        assert.include(world.prompts.at(-1), "could not be passed to you");
        assert.deepStrictEqual(world.promptImages.at(-1), []);
        assert.strictEqual(world.posted.at(-1)?.text, "看到了，是空指针。");
      }),
    ),
);

const ZHANGSAN_ENTRY = {
  groupId: GROUP,
  memberId: OWNER,
  name: "张三",
  groupName: "导出改造小组",
};

it.effect("asks again when a reviewer who may not command the group AI returns its task", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      world.hosted = true;
      world.groupAiProject = PROJECT;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-code",
        task("task-code", {
          assignee: { type: "group-ai" },
          round: 1,
          returnReason: "金额要保留两位小数",
          review: { mode: "reviewer", reviewer: { type: "member", memberId: XIAOWANG } },
        }),
      );
      yield* ai.jobs.offerReady(GROUP);
      yield* ai.drain;
      const request = (yield* stateOf(ai))?.requests[0];
      assert.strictEqual(request?.job.requestedBy.memberId, XIAOWANG);
      assert.strictEqual(request?.status, "pending");
      assert.strictEqual(world.launches.length, 0);
      assert.deepStrictEqual(
        reports().map((report) => report.stage),
        ["waiting-approval"],
      );
    }),
  ),
);

it.effect("offers a retried round as asked for by whoever retried it, with the task's files", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      const sheet = {
        id: "att-sheet" as never,
        name: "订单导出.png",
        mimeType: "image/png",
        bytes: 12,
      };
      const origin = {
        dispatchedBy: { type: "group-ai" as const },
        parentTaskId: "task-code" as LanGroupTaskId,
        rootTaskId: "task-code" as LanGroupTaskId,
        depth: 1,
      };
      // A round after the first is not always a review sending it back.
      world.tasks.set(
        "task-tests",
        task("task-tests", {
          assignee: { type: "member-ai", memberId: LISI },
          round: 2,
          roundKind: "retry",
          returnReason: "金额要保留两位小数",
          attachments: [sheet],
          origin,
          aiModel: { instanceId: "codex", model: "gpt-5" } as never,
        }),
      );
      world.roundRequesters.set("task-tests", LISI);
      yield* ai.jobs.offerReady(GROUP);
      const offered = world.published.flatMap(({ event }) =>
        event.type === "job.offered" ? [event.job] : [],
      );
      assert.strictEqual(offered.length, 1);
      assert.strictEqual(offered[0]?.id, lanGroupJobId("task-tests" as LanGroupTaskId, 2));
      assert.strictEqual(offered[0]?.requestedBy.memberId, LISI);
      assert.strictEqual(offered[0]?.roundKind, "retry");
      assert.deepStrictEqual(offered[0]?.attachments, [sheet]);
      assert.deepStrictEqual(offered[0]?.origin, origin);
      assert.deepStrictEqual(offered[0]?.aiModel, { instanceId: "codex", model: "gpt-5" } as never);

      // Without a record, a retried round is still asked for by the task's requester.
      world.roundRequesters.clear();
      world.tasks.set("task-tests", { ...world.tasks.get("task-tests")!, round: 3 });
      yield* ai.jobs.offerReady(GROUP);
      const again = world.published.flatMap(({ event }) =>
        event.type === "job.offered" ? [event.job] : [],
      );
      assert.strictEqual(again.length, 2);
      assert.strictEqual(again[1]?.requestedBy.memberId, OWNER);
      // Each round is offered once.
      yield* ai.jobs.offerReady(GROUP);
      assert.strictEqual(
        world.published.filter(({ event }) => event.type === "job.offered").length,
        2,
      );
    }),
  ),
);

it.effect("withdraws an offer whose task moved on, and refuses a yes to a round that waits", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-fields",
        task("task-fields", { assignee: { type: "member", memberId: XIAOWANG } }),
      );
      world.tasks.set(
        "task-tests",
        task("task-tests", {
          assignee: { type: "member-ai", memberId: LISI },
          docLinks: [
            {
              id: "doc-cases" as never,
              title: "测试用例",
              url: "https://example.invalid/cases",
              maintainerId: LISI,
            },
          ],
        }),
      );
      yield* ai.jobs.offerReady(GROUP);
      const offered = world.published.flatMap(({ event }) =>
        event.type === "job.offered" ? [event.job] : [],
      );
      assert.deepStrictEqual(offered[0]?.docLinks, [
        { title: "测试用例", url: "https://example.invalid/cases" },
      ]);
      const jobId = lanGroupJobId("task-tests" as LanGroupTaskId, 0);
      // It came to wait on 小王's fields before 李四's machine said yes.
      world.tasks.set("task-tests", {
        ...world.tasks.get("task-tests")!,
        waitsOn: ["task-fields" as LanGroupTaskId],
      });
      const late = yield* ai.jobs
        .handleCommand(
          { groupId: GROUP, memberId: LISI },
          { type: "job.decide", jobId, decision: "accept" },
        )
        .pipe(Effect.flip);
      assert.strictEqual(late.code, "conflict");
      // The board moved it to its next round: the open offer goes back.
      world.tasks.set("task-tests", { ...world.tasks.get("task-tests")!, round: 1 });
      yield* ai.jobs.offerReady(GROUP);
      assert.isTrue(
        world.published.some(
          ({ event, to }) => event.type === "job.withdrawn" && event.jobId === jobId && to === LISI,
        ),
      );
    }),
  ),
);

it.effect("takes only jobs for an AI this machine runs", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      // The group AI runs on the host only.
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: jobFor({ ai: { type: "group-ai" } }),
      });
      // On the host, a member's AI is the owner's own.
      world.hosted = true;
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: jobFor({ id: lanGroupJobId("task-other" as LanGroupTaskId, 0) }),
      });
      yield* ai.drain;
      assert.deepStrictEqual((yield* stateOf(ai))?.requests, []);
      assert.strictEqual(world.launches.length, 0);
    }),
  ),
);

it.effect("does not start a job my rules took once the switch or the rules say no", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: null,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      assert.isNotNull((yield* stateOf(ai))?.requests[0]?.decidedAt);

      yield* ai.personal.update({
        enabled: false,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 0);

      // On again, but 张三 is off the list: the request now waits for me.
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 0);
      const request = (yield* stateOf(ai))?.requests[0];
      assert.strictEqual(request?.status, "pending");
      assert.isNull(request?.decidedAt);
      yield* ai.personal.decide({ jobId: job.id, decision: "accept" });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);
    }),
  ),
);

it.effect("applies each report once and never an older one", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-tests",
        task("task-tests", { assignee: { type: "member-ai", memberId: LISI } }),
      );
      yield* ai.jobs.offerReady(GROUP);
      const jobId = lanGroupJobId("task-tests" as LanGroupTaskId, 0);
      const fromLisi = { groupId: GROUP, memberId: LISI };
      const opened = { jobId, stage: "pr-opened" as const, prUrl: "https://x/pull/43" };
      yield* ai.jobs.handleCommand(fromLisi, {
        type: "job.report",
        report: { ...opened, checks: "passing", seq: 2 },
      });
      // A late report, then a retry of one the host already has.
      yield* ai.jobs.handleCommand(fromLisi, {
        type: "job.report",
        report: { ...opened, checks: "pending", seq: 1 },
      });
      yield* ai.jobs.handleCommand(fromLisi, {
        type: "job.report",
        report: { ...opened, checks: "passing", seq: 2 },
      });
      assert.strictEqual(world.applied.length, 1);
      assert.strictEqual(world.tasks.get("task-tests")?.progress?.checks, "passing");
    }),
  ),
);

it.effect("follows only the runs its job started, and a stopped run ends the round", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.drain;
      const runs = world.runs.get("thread-1")!;
      runs[0]!.status = "interrupted";
      yield* ai.onDomainEvent(event("run.updated", "thread-1", { status: "interrupted" }));
      yield* ai.drain;
      assert.strictEqual(reports().at(-1)?.stage, "failed");
      const reported = reports().length;

      // Someone asks the thread something else; that answer is not the task's result.
      runs.push({
        id: "thread-1-run-2",
        ordinal: 2,
        status: "completed",
        userMessageId: "by-hand",
      });
      world.replies.set("thread-1-run-2", "Unrelated answer.");
      yield* ai.onDomainEvent(event("run.updated", "thread-1", { status: "completed" }));
      yield* ai.drain;
      assert.strictEqual(reports().length, reported);

      // Continuing the stopped run is the job's work again.
      runs.push({
        id: "thread-1-run-3",
        ordinal: 3,
        status: "completed",
        userMessageId: "continue",
        manualContinuationOfRunId: "thread-1-run-1",
      });
      world.replies.set("thread-1-run-3", "Finished after the stop.");
      yield* ai.onDomainEvent(event("run.updated", "thread-1", { status: "completed" }));
      yield* ai.drain;
      assert.strictEqual(reports().at(-1)?.stage, "awaiting-review");
      assert.strictEqual(reports().at(-1)?.summary, "Finished after the stop.");
    }),
  ),
);

it.effect("keeps a decline made while the host is offline and reports it once it is back", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const job = jobFor();
      const firstRun = yield* Scope.make();
      const first = yield* buildAi.pipe(Scope.provide(firstRun));
      yield* first.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      world.hostDown = true;
      yield* first.jobs.receive(GROUP, { type: "job.offered", job });
      yield* first.drain;
      yield* first.personal.decide({ jobId: job.id, decision: "decline" });
      yield* first.drain;
      assert.strictEqual((yield* stateOf(first))?.requests[0]?.status, "declined");
      assert.deepStrictEqual(world.sent, []);
      yield* Scope.close(firstRun, Exit.void);

      world.hostDown = false;
      const second = yield* buildAi;
      yield* second.drain;
      assert.deepStrictEqual(reports(), [
        {
          jobId: job.id,
          stage: "declined",
          prUrl: null,
          prTitle: null,
          checks: "none",
          branch: null,
          summary: null,
          seq: 2,
        },
      ]);
      assert.strictEqual(world.launches.length, 0);
    }),
  ),
);

it.effect("resumes a launch the server stopped in the middle of, in the same thread", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const job = jobFor();
      const firstRun = yield* Scope.make();
      const first = yield* buildAi.pipe(Scope.provide(firstRun));
      yield* first.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      const hung = yield* Deferred.make<void>();
      world.launchHangs = hung;
      yield* first.jobs.receive(GROUP, { type: "job.offered", job });
      yield* Deferred.await(hung);
      yield* Scope.close(firstRun, Exit.void);

      world.launchHangs = null;
      const second = yield* buildAi;
      yield* second.drain;
      const commandId = `command:lan-group-job:${job.id}`;
      assert.deepStrictEqual(
        world.launches.map((launch) => launch.commandId),
        [commandId, commandId],
      );
      assert.strictEqual(world.threadsByCommand.size, 1);
      const request = (yield* stateOf(second))?.requests[0];
      assert.strictEqual(request?.status, "running");
      assert.strictEqual(request?.threadId, "thread-1");
    }),
  ),
);

it.effect("records one job when the same offer arrives twice at once", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      const offered = { type: "job.offered" as const, job: jobFor() };
      yield* Effect.all([ai.jobs.receive(GROUP, offered), ai.jobs.receive(GROUP, offered)], {
        concurrency: "unbounded",
      });
      yield* ai.drain;
      assert.strictEqual((yield* stateOf(ai))?.requests.length, 1);
      assert.strictEqual(world.launches.length, 1);
    }),
  ),
);

it.effect("offers a member's undecided jobs again when their machine reconnects", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-tests",
        task("task-tests", { assignee: { type: "member-ai", memberId: LISI } }),
      );
      yield* ai.jobs.offerReady(GROUP);
      yield* ai.jobs.resendPending(GROUP, LISI);
      yield* ai.jobs.resendPending(GROUP, XIAOWANG);
      assert.deepStrictEqual(
        world.published.map((entry) => [entry.event.type, entry.to]),
        [
          ["job.offered", LISI],
          ["job.offered", LISI],
        ],
      );
      const jobId = lanGroupJobId("task-tests" as LanGroupTaskId, 0);
      yield* ai.jobs.handleCommand(
        { groupId: GROUP, memberId: LISI },
        { type: "job.decide", jobId, decision: "accept" },
      );
      yield* ai.jobs.resendPending(GROUP, LISI);
      assert.strictEqual(world.published.length, 2);
    }),
  ),
);

// Round 2: models, rules for AI hand-offs, folders, files, requests and replies.

const model = (name: string, options?: ModelSelection["options"]): ModelSelection => ({
  instanceId: ProviderInstanceId.make("codex"),
  model: name,
  ...(options === undefined ? {} : { options }),
});

const otherTask = (taskId: string, fields: Partial<LanGroupJob> = {}) =>
  jobFor({
    id: lanGroupJobId(taskId as LanGroupTaskId, 0),
    taskId: taskId as LanGroupTaskId,
    ...fields,
  });

const groupEntry = (
  fields: Partial<{
    projectId: ProjectId | null;
    modelSelection: ModelSelection | null;
    requesterMayApprove: boolean;
    trustedDispatchers: Array<LanGroupMemberId>;
  }>,
) => ({
  groupId: GROUP,
  projectId: null,
  modelSelection: null,
  requesterMayApprove: true,
  trustedDispatchers: [],
  ...fields,
});

it.effect("picks the task's model, then this group's, then my default, else the project's", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      const elsewhere = ProjectId.make("project-group");
      const settings = {
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
        modelSelection: model("personal"),
      };
      yield* ai.personal.update({
        ...settings,
        groups: [groupEntry({ projectId: elsewhere, modelSelection: model("group") })],
      });
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: jobFor({ aiModel: model("task") }),
      });
      yield* ai.drain;
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: otherTask("task-b") });
      yield* ai.drain;
      yield* ai.personal.update({ ...settings, groups: [groupEntry({})] });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: otherTask("task-c") });
      yield* ai.drain;
      yield* ai.personal.update({ ...settings, modelSelection: null, groups: [] });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: otherTask("task-d") });
      yield* ai.drain;
      assert.deepStrictEqual(
        world.chosen.map((chosen) =>
          chosen === null ? null : [chosen.source, chosen.selection.model],
        ),
        [["task", "task"], ["group", "group"], ["personal", "personal"], null],
      );
      // This group's project wins over my default one.
      assert.deepStrictEqual(
        world.launches.map((launch) => launch.projectId),
        [elsewhere, elsewhere, PROJECT, PROJECT],
      );
      // A launched thread is named after its job, so its tools know it.
      assert.strictEqual(world.launches[0]?.threadId, jobThreadId(jobFor().id));
      assert.deepStrictEqual((yield* stateOf(ai))?.settings.groups, []);

      // The group AI runs with the model its owner picked for it.
      world.hosted = true;
      world.groupAiProject = PROJECT;
      world.group = {
        ...world.group,
        groupAi: { ...world.group.groupAi, modelSelection: model("group-ai") },
      };
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-e", { ai: { type: "group-ai" } }),
      });
      yield* ai.drain;
      assert.deepStrictEqual(world.chosen.at(-1), {
        source: "group-ai",
        selection: model("group-ai"),
      });
    }),
  ),
);

const provider = (instanceId: string, models: ReadonlyArray<Record<string, unknown>>) =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: "codex",
    enabled: true,
    installed: true,
    availability: "available",
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((entry) => ({
      name: "Model",
      isCustom: false,
      capabilities: null,
      ...entry,
    })),
  }) as never;

const CODEX = provider("codex", [
  {
    slug: "gpt-5",
    isDefault: true,
    capabilities: {
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  },
]);

const launchDefaults = (
  providers: ReadonlyArray<never>,
  chosen: ChosenModel | null,
  hasRemote = true,
) =>
  Effect.gen(function* () {
    const defaults = yield* LanGroupAiThreadDefaults;
    return yield* defaults.forProject(PROJECT, null, chosen);
  }).pipe(
    Effect.provide(
      ThreadDefaults.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ProjectService.ProjectService)({
              getById: () =>
                Effect.succeedSome({
                  id: PROJECT,
                  title: "Export",
                  workspaceRoot: "C:/work/export",
                } as never),
            }),
            ServerSettings.ServerSettingsService.layerTest({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed(providers),
            }),
            Layer.mock(GitVcsDriver.GitVcsDriver)({
              resolvePrimaryRemoteName: (cwd) =>
                hasRemote
                  ? Effect.succeed("origin")
                  : Effect.fail(
                      new GitCommandError({
                        operation: "GitVcsDriver.resolvePrimaryRemoteName",
                        command: "git remote",
                        cwd,
                        detail: "Failed to resolve the VCS driver for this Git command.",
                      }),
                    ),
              resolveDefaultBranchName: () => Effect.succeed("main"),
            }),
          ),
        ),
      ),
    ),
  );

it.effect(
  "starts with the composer's own pick when nothing names a model, and names a broken setting",
  () =>
    Effect.gen(function* () {
      // No default for new threads: the first ready provider's default model.
      const automatic = yield* launchDefaults([CODEX], null);
      assert.deepStrictEqual(automatic.modelSelection, model("gpt-5"));
      // Options the model does not offer, or values it does not take, are dropped.
      const trimmed = yield* launchDefaults([CODEX], {
        source: "personal",
        selection: model("gpt-5", [
          { id: "reasoningEffort", value: "high" },
          { id: "fastMode", value: true },
        ]),
      });
      assert.deepStrictEqual(
        trimmed.modelSelection,
        model("gpt-5", [{ id: "reasoningEffort", value: "high" }]),
      );
      const gone = yield* launchDefaults([CODEX], {
        source: "group",
        selection: model("gpt-old"),
      }).pipe(Effect.flip);
      assert.include(gone.message, "The model in your AI's settings for this group (gpt-old)");
      assert.include(gone.message, "no longer offered");
      const off = yield* launchDefaults([CODEX], {
        source: "task",
        selection: { instanceId: ProviderInstanceId.make("claude"), model: "opus" },
      }).pipe(Effect.flip);
      assert.include(off.message, "picked when the task was handed to this AI (opus)");
      const none = yield* launchDefaults([], null).pipe(Effect.flip);
      assert.include(none.message, "No AI provider");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("names the project and the fix when it is not a git repository with a remote", () =>
  Effect.gen(function* () {
    const error = yield* launchDefaults([CODEX], null, false).pipe(Effect.flip);
    assert.include(error.message, 'The project "Export" is not a git repository with a remote');
    assert.include(error.message, "Settings → Personal AI");
  }).pipe(Effect.provide(NodeServices.layer)),
);

const ORIGIN = {
  dispatchedBy: { type: "member-ai" as const, memberId: XIAOWANG },
  parentTaskId: "task-parent" as LanGroupTaskId,
  rootTaskId: "task-parent" as LanGroupTaskId,
  depth: 1,
};

it.effect("asks before taking work another AI handed out, unless its owner is trusted here", () =>
  run(({ world, reports }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      // 张三 asked for the root task and is on my list; that list is for people's own asks.
      const settings = { enabled: true, projectId: PROJECT, autoAcceptFrom: [ZHANGSAN_ENTRY] };
      yield* ai.personal.update(settings);
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor({ origin: ORIGIN }) });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 0);
      assert.strictEqual(reports().at(-1)?.stage, "waiting-approval");

      yield* ai.personal.update({
        ...settings,
        groups: [groupEntry({ trustedDispatchers: [XIAOWANG] })],
      });
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-trusted", { origin: ORIGIN }),
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);

      // A retry is a person's ask again: the retrier is the requester, under the person rules.
      yield* ai.personal.update({ ...settings, groups: [] });
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-retried", { origin: ORIGIN, roundKind: "retry" }),
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 2);

      // In a group this machine joined, the host names the group AI's owner, whom I trust here.
      const fromGroupAi = { ...ORIGIN, dispatchedBy: { type: "group-ai" as const } };
      yield* ai.personal.update({
        ...settings,
        groups: [groupEntry({ trustedDispatchers: [OWNER] })],
      });
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-from-group-ai", { origin: fromGroupAi, dispatcherOwnerId: OWNER }),
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 3);
      yield* ai.personal.update({ ...settings, groups: [] });

      // The group AI trusts whom its owner listed for it.
      world.hosted = true;
      world.groupAiProject = PROJECT;
      const lisiOrigin = {
        ...ORIGIN,
        dispatchedBy: { type: "member-ai" as const, memberId: LISI },
      };
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-group-1", { ai: { type: "group-ai" }, origin: lisiOrigin }),
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 3);
      world.group = {
        ...world.group,
        groupAi: { ...world.group.groupAi, trustedDispatchers: [LISI] },
      };
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: otherTask("task-group-2", { ai: { type: "group-ai" }, origin: lisiOrigin }),
      });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 4);
    }),
  ),
);

it.effect("files each new job thread under one folder named after the group", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: otherTask("task-b") });
      yield* ai.drain;
      assert.deepStrictEqual(world.folders, [
        {
          id: `folder:lan-group:${GROUP}`,
          name: "导出改造小组",
          threadIds: ["thread-1", "thread-2"],
        },
      ]);
    }),
  ),
);

const PNG: LanGroupAttachment = {
  id: "file-png" as LanGroupAttachment["id"],
  name: "界面.png",
  mimeType: "image/png",
  bytes: 4,
};
const PDF: LanGroupAttachment = {
  id: "file-pdf" as LanGroupAttachment["id"],
  name: "需求.pdf",
  mimeType: "application/pdf",
  bytes: 2048,
};

it.effect("passes the task's images to the thread and names its other files, in every round", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      world.files.set(PNG.id, new Uint8Array([137, 80, 78, 71]));
      const settings = { enabled: true, projectId: PROJECT, autoAcceptFrom: [ZHANGSAN_ENTRY] };
      yield* ai.personal.update(settings);
      const job = jobFor({ attachments: [PNG, PDF] });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      const first = world.launches[0]!.initialMessage!;
      const image = first.attachments[0]!;
      assert.strictEqual(first.attachments.length, 1);
      assert.strictEqual(
        image.id,
        createDeterministicAttachmentId(jobThreadId(job.id), `${job.id}:${PNG.id}`),
      );
      const stored = resolveAttachmentPath({ attachmentsDir, attachment: image })!;
      assert.deepStrictEqual([...(yield* fileSystem.readFile(stored))], [137, 80, 78, 71]);
      assert.include(first.text, "需求.pdf");

      // A retry continues in the same thread, with the images again.
      world.runs.get("thread-1")![0]!.status = "failed";
      const retry = jobFor({ round: 1, roundKind: "retry", attachments: [PNG] });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: retry });
      yield* ai.drain;
      const followUp = world.followUps[0]!;
      assert.strictEqual(followUp.threadId, "thread-1");
      assert.include(followUp.text, "张三 asked to retry");
      assert.strictEqual(
        followUp.attachments[0]?.id,
        createDeterministicAttachmentId("thread-1", `${retry.id}:${PNG.id}`),
      );

      // Bound to another project since: the next round starts a new thread there.
      const moved = ProjectId.make("project-moved");
      yield* ai.personal.update({ ...settings, projectId: moved });
      yield* ai.jobs.receive(GROUP, {
        type: "job.offered",
        job: jobFor({ round: 2, roundKind: "retry" }),
      });
      yield* ai.drain;
      assert.strictEqual(world.followUps.length, 1);
      assert.strictEqual(world.launches.at(-1)?.projectId, moved);
    }),
  ),
);

/** The thread item that raised a request, in the job's first run unless said otherwise. */
const approvalItem = (requestId: string, requestKind: string, runId = "thread-1-run-1") => ({
  type: "approval_request",
  runId,
  requestId,
  requestKind,
});

const pendingRequest = (id: string, kind: string): Record<string, unknown> => ({
  id,
  kind,
  status: "pending",
  responseCapability: { type: "live", providerSessionId: "session", supportsFeedback: true },
  createdAt: DateTime.makeUnsafe(AT),
  resolvedAt: null,
});

const upserted = (world: ReturnType<typeof makeWorld>["world"]) =>
  world.sent.flatMap((command) => (command.type === "job-request.upsert" ? [command.request] : []));

it.effect("mirrors the thread's approvals and questions to the group and answers them there", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      world.runtimeRequests.set("thread-1", [pendingRequest("r-cmd", "command")]);
      world.turnItems.set("thread-1", [
        {
          type: "approval_request",
          runId: "thread-1-run-1",
          requestId: "r-cmd",
          requestKind: "command",
          prompt: "pnpm test",
          reason: "Run the export tests",
        },
      ]);
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(upserted(world).at(-1), {
        jobId: job.id,
        taskId: job.taskId,
        requestId: "r-cmd",
        kind: "approval",
        title: "pnpm test",
        detail: "Run the export tests",
        questions: [],
        deciders: [LISI, OWNER],
        status: "pending",
        resolvedBy: null,
        reason: null,
        answers: {},
        createdAt: AT,
        updatedAt: upserted(world).at(-1)!.updatedAt,
      } satisfies LanGroupJobRequest);

      const approvedBy = (memberId: LanGroupMemberId, name: string) =>
        ai.jobs.receive(GROUP, {
          type: "job.answered",
          answer: {
            jobId: job.id,
            requestId: "r-cmd",
            decision: "approve",
            reason: null,
            answers: {},
            by: { memberId, name },
          },
        });
      // 小王 is not one who may settle it here.
      yield* approvedBy(XIAOWANG, "小王");
      yield* ai.drain;
      assert.deepStrictEqual(world.dispatched, []);
      yield* approvedBy(OWNER, "张三");
      yield* ai.drain;
      assert.deepStrictEqual(world.dispatched, [
        {
          type: "runtime-request.respond",
          commandId: `command:lan-group-request:${job.id}:r-cmd`,
          threadId: "thread-1",
          requestId: "r-cmd",
          decision: "accept",
        },
      ]);
      assert.deepStrictEqual(
        [upserted(world).at(-1)?.status, upserted(world).at(-1)?.resolvedBy],
        ["approved", OWNER],
      );

      // A question takes the answer in the thread's own form: an option by its value.
      world.runtimeRequests.get("thread-1")!.push(pendingRequest("r-ask", "user_input"));
      world.turnItems.get("thread-1")!.push({
        type: "user_input_request",
        runId: "thread-1-run-1",
        requestId: "r-ask",
        questions: [
          {
            id: "format",
            header: "Format",
            question: "Which file format?",
            options: [
              { label: "xlsx", description: "Excel", value: "excel" },
              { label: "csv", description: "Plain" },
            ],
          },
        ],
      });
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(upserted(world).at(-1)?.questions, [
        {
          id: "format",
          question: "Format: Which file format?",
          options: ["xlsx", "csv"],
          multiSelect: false,
          allowCustom: false,
        },
      ]);
      // 李四 owns the AI: the host cannot answer for him, even naming him; he answers here.
      const relayed = world.dispatched.length;
      yield* ai.jobs.receive(GROUP, {
        type: "job.answered",
        answer: {
          jobId: job.id,
          requestId: "r-ask",
          decision: "answer",
          reason: null,
          answers: { format: ["xlsx"] },
          by: { memberId: LISI, name: "李四" },
        },
      });
      yield* ai.drain;
      assert.strictEqual(world.dispatched.length, relayed);
      const unanswered = yield* ai.personal
        .answer({
          jobId: job.id,
          requestId: "r-ask",
          decision: "answer",
          reason: null,
          answers: {},
        })
        .pipe(Effect.flip);
      assert.strictEqual(unanswered.message, "Answer every question.");
      yield* ai.personal.answer({
        jobId: job.id,
        requestId: "r-ask",
        decision: "answer",
        reason: null,
        answers: { format: ["xlsx"] },
      });
      assert.deepStrictEqual(world.dispatched.at(-1)?.answers, { format: "excel" });
      assert.deepStrictEqual(
        [upserted(world).at(-1)?.status, upserted(world).at(-1)?.resolvedBy],
        ["answered", LISI],
      );

      // Settled in the thread itself: the group's copy closes.
      world.runtimeRequests.get("thread-1")!.push(pendingRequest("r-edit", "file-change"));
      world.turnItems.get("thread-1")!.push(approvalItem("r-edit", "file-change"));
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.strictEqual(upserted(world).at(-1)?.title, "Change files");
      world.runtimeRequests.get("thread-1")!.at(-1)!.status = "resolved";
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(
        [upserted(world).at(-1)?.requestId, upserted(world).at(-1)?.status],
        ["r-edit", "closed"],
      );
      assert.strictEqual(world.dispatched.length, 2);
    }),
  ),
);

it.effect("mirrors only the job's own requests, and loses none to a thread it cannot read", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      const settings = {
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      };
      yield* ai.personal.update(settings);
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      // 李四 asks the same thread something of his own: that run's approval stays his.
      world.runs.get("thread-1")!.push({
        id: "thread-1-run-mine",
        ordinal: 2,
        status: "running",
        userMessageId: "message:lisi-own",
      });
      world.runtimeRequests.set("thread-1", [
        pendingRequest("r-job", "command"),
        pendingRequest("r-mine", "command"),
      ]);
      world.turnItems.set("thread-1", [
        approvalItem("r-job", "command"),
        approvalItem("r-mine", "command", "thread-1-run-mine"),
      ]);
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(
        upserted(world).map((request) => request.requestId),
        ["r-job"],
      );

      // A thread that cannot be read for a moment closes nothing.
      world.requestsUnreadable = true;
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      world.requestsUnreadable = false;
      assert.strictEqual(upserted(world).at(-1)?.status, "pending");

      // 李四 stops 张三 settling his AI's requests here: 张三's yes on the card he was sent is
      // refused, and the card then names only 李四.
      assert.deepStrictEqual(upserted(world).at(-1)?.deciders, [LISI, OWNER]);
      yield* ai.personal.update({
        ...settings,
        groups: [groupEntry({ requesterMayApprove: false })],
      });
      yield* ai.jobs.receive(GROUP, {
        type: "job.answered",
        answer: {
          jobId: job.id,
          requestId: "r-job",
          decision: "approve",
          reason: null,
          answers: {},
          by: { memberId: OWNER, name: "张三" },
        },
      });
      yield* ai.drain;
      assert.deepStrictEqual(world.dispatched, []);
      assert.deepStrictEqual(upserted(world).at(-1)?.deciders, [LISI]);
    }),
  ),
);

it.effect("leaves the requester out of who settles requests when this group says so", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
        groups: [groupEntry({ requesterMayApprove: false })],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.drain;
      world.runtimeRequests.set("thread-1", [pendingRequest("r-cmd", "command")]);
      world.turnItems.set("thread-1", [approvalItem("r-cmd", "command")]);
      yield* ai.onDomainEvent(event("runtime-request.updated", "thread-1"));
      yield* ai.drain;
      assert.deepStrictEqual(upserted(world).at(-1)?.deciders, [LISI]);
    }),
  ),
);

it.effect("passes a reply to the task's card into its thread as a user message", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      const job = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job });
      yield* ai.drain;
      const reply = (messageId: string) =>
        ai.jobs.receive(GROUP, {
          type: "job.message",
          message: {
            jobId: job.id,
            messageId: messageId as LanGroupMessageId,
            from: { memberId: XIAOWANG, name: "小王" },
            text: "表头用中文",
            attachments: [],
          },
        });
      yield* reply("msg-reply");
      yield* ai.drain;
      assert.deepStrictEqual(
        world.followUps.map((followUp) => [followUp.threadId, followUp.text]),
        [["thread-1", "小王在群里说：表头用中文"]],
      );
      // Once the round is done, a reply would start the thread again: it stays in the chat.
      world.runs.get("thread-1")![0]!.status = "completed";
      world.replies.set("thread-1-run-1", "加好了。");
      yield* ai.onDomainEvent(event("run.updated", "thread-1"));
      yield* ai.drain;
      yield* reply("msg-after");
      yield* ai.drain;
      assert.strictEqual(world.followUps.length, 1);
      // Nor once the thread is gone.
      world.shells.get("thread-1")!.deletedAt = AT;
      yield* reply("msg-late");
      yield* ai.drain;
      assert.strictEqual(world.followUps.length, 1);
    }),
  ),
);

const hostRequest = (
  taskId: string,
  fields: Partial<LanGroupJobRequest> = {},
): LanGroupJobRequest => ({
  jobId: lanGroupJobId(taskId as LanGroupTaskId, 0),
  taskId: taskId as LanGroupTaskId,
  requestId: "r-cmd",
  kind: "approval",
  title: "pnpm test",
  detail: "",
  questions: [],
  deciders: [LISI, OWNER],
  status: "pending",
  resolvedBy: null,
  reason: null,
  answers: {},
  createdAt: AT,
  updatedAt: AT,
  ...fields,
});

it.effect(
  "keeps requests on the host, lets only deciders settle them, tells only the AI's machine",
  () =>
    run(({ world }) =>
      Effect.gen(function* () {
        world.hosted = true;
        const ai = yield* buildAi;
        world.tasks.set(
          "task-tests",
          task("task-tests", { assignee: { type: "member-ai", memberId: LISI } }),
        );
        world.tasks.set("task-code", task("task-code", { assignee: { type: "group-ai" } }));
        const fromLisi = { groupId: GROUP, memberId: LISI };
        yield* ai.requests.handleCommand(fromLisi, {
          type: "job-request.upsert",
          request: hostRequest("task-tests"),
        });
        yield* ai.requests.handleCommand(fromLisi, {
          type: "job-request.upsert",
          request: hostRequest("task-tests", { detail: "Run the export tests" }),
        });
        const cards = world.posted.filter((entry) => entry.card?.type === "job-request");
        assert.strictEqual(cards.length, 1);
        assert.deepStrictEqual(cards[0]?.author, { type: "member-ai", memberId: LISI });
        assert.strictEqual(
          world.published.filter((entry) => entry.event.type === "job-request.upserted").length,
          2,
        );

        const answer = (memberId: LanGroupMemberId, decision: "approve" | "answer") =>
          ai.requests.handleCommand(
            { groupId: GROUP, memberId },
            {
              type: "job-request.answer",
              jobId: hostRequest("task-tests").jobId,
              requestId: "r-cmd",
              decision,
              reason: null,
              answers: {},
            },
          );
        assert.strictEqual(
          (yield* answer(XIAOWANG, "approve").pipe(Effect.flip)).code,
          "forbidden",
        );
        assert.strictEqual((yield* answer(OWNER, "answer").pipe(Effect.flip)).code, "invalid");
        yield* answer(OWNER, "approve");
        const sentAnswer = world.published.at(-1)!;
        assert.strictEqual(sentAnswer.to, LISI);
        assert.deepStrictEqual(sentAnswer.event, {
          type: "job.answered",
          answer: {
            jobId: hostRequest("task-tests").jobId,
            requestId: "r-cmd",
            decision: "approve",
            reason: null,
            answers: {},
            by: { memberId: OWNER, name: "张三" },
          },
        });

        // The machine confirms; after that nobody can settle it again.
        yield* ai.requests.handleCommand(fromLisi, {
          type: "job-request.upsert",
          request: hostRequest("task-tests", { status: "approved", resolvedBy: OWNER }),
        });
        assert.strictEqual((yield* answer(LISI, "approve").pipe(Effect.flip)).code, "conflict");
        assert.deepStrictEqual(
          (yield* ai.requests.list(GROUP)).map((entry) => entry.status),
          ["approved"],
        );

        // The AI's owner settles on their own machine; the host never speaks for them.
        const fromOwner = { groupId: GROUP, memberId: OWNER };
        yield* ai.requests.handleCommand(fromOwner, {
          type: "job-request.upsert",
          request: hostRequest("task-code", { deciders: [OWNER] }),
        });
        const published = world.published.length;
        const own = yield* ai.requests
          .handleCommand(fromOwner, {
            type: "job-request.answer",
            jobId: hostRequest("task-code").jobId,
            requestId: "r-cmd",
            decision: "approve",
            reason: null,
            answers: {},
          })
          .pipe(Effect.flip);
        assert.strictEqual(own.code, "invalid");
        assert.include(own.message, "on your own computer");
        assert.strictEqual(world.published.length, published);
      }),
    ),
);

it.effect("passes a person's reply to a task's progress card to the machine running its AI", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      world.hosted = true;
      const ai = yield* buildAi;
      world.tasks.set(
        "task-tests",
        task("task-tests", { assignee: { type: "member-ai", memberId: LISI } }),
      );
      yield* ai.jobs.offerReady(GROUP);
      yield* ai.drain;
      const card = world.posted.find((entry) => entry.card?.type === "task-progress")!;
      const replying = (author: LanGroupMessage["author"], replyTo: LanGroupMessageId) => ({
        ...message(author, "表头用中文", []),
        id: `reply-${world.published.length}` as LanGroupMessageId,
        replyTo,
      });
      const before = world.published.length;
      yield* ai.requests.onHumanMessage(
        GROUP,
        replying({ type: "member-ai", memberId: LISI }, card.id),
      );
      yield* ai.requests.onHumanMessage(
        GROUP,
        replying({ type: "member", memberId: XIAOWANG }, "msg-elsewhere" as LanGroupMessageId),
      );
      // Offered but not at work yet: the reply stays in the chat.
      yield* ai.requests.onHumanMessage(
        GROUP,
        replying({ type: "member", memberId: XIAOWANG }, card.id),
      );
      assert.strictEqual(world.published.length, before);
      const atWork = (stage: "started" | "awaiting-review") =>
        world.tasks.set("task-tests", {
          ...world.tasks.get("task-tests")!,
          progress: {
            round: 0,
            stage,
            prUrl: null,
            prTitle: null,
            checks: "none",
            branch: null,
            summary: null,
            screenshots: [],
            updatedAt: AT,
          },
        });
      atWork("started");
      const reply = replying({ type: "member", memberId: XIAOWANG }, card.id);
      yield* ai.requests.onHumanMessage(GROUP, reply);
      const forwarded = world.published.length;
      // Done for this round: what people say about it no longer starts the AI again.
      atWork("awaiting-review");
      yield* ai.requests.onHumanMessage(
        GROUP,
        replying({ type: "member", memberId: XIAOWANG }, card.id),
      );
      assert.strictEqual(world.published.length, forwarded);
      assert.deepStrictEqual(world.published.at(-1), {
        to: LISI,
        event: {
          type: "job.message",
          message: {
            jobId: lanGroupJobId("task-tests" as LanGroupTaskId, 0),
            messageId: reply.id,
            from: { memberId: XIAOWANG, name: "小王" },
            text: "表头用中文",
            attachments: [],
          },
        },
      });
    }),
  ),
);

it.effect("knows which job a thread works on, only while it runs", () =>
  run(() =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({
        enabled: true,
        projectId: PROJECT,
        autoAcceptFrom: [ZHANGSAN_ENTRY],
      });
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: jobFor() });
      yield* ai.drain;
      assert.strictEqual((yield* ai.runningJob(ThreadId.make("thread-1")))?.id, jobFor().id);
      assert.isNull(yield* ai.runningJob(ThreadId.make("thread-elsewhere")));
      yield* ai.jobs.receive(GROUP, { type: "job.withdrawn", jobId: jobFor().id });
      assert.isNull(yield* ai.runningJob(ThreadId.make("thread-1")));
    }),
  ),
);

it.effect("starts no job the host withdrew while this machine was away", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      const settings = { enabled: true, projectId: PROJECT, autoAcceptFrom: [ZHANGSAN_ENTRY] };
      yield* ai.personal.update(settings);
      // The rules would take it, but the host says the task changed under it.
      const auto = jobFor();
      world.withdrawn.add(auto.id);
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: auto });
      yield* ai.drain;
      // My own yes for another one meets the same answer.
      yield* ai.personal.update({ ...settings, autoAcceptFrom: [] });
      const asked = otherTask("task-asked");
      world.withdrawn.add(asked.id);
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: asked });
      yield* ai.drain;
      yield* ai.personal.decide({ jobId: asked.id, decision: "accept" });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 0);
      const state = yield* stateOf(ai);
      assert.deepStrictEqual(
        state?.requests.map((request) => [request.job.id, request.status]).toSorted(),
        [
          [asked.id, "withdrawn"],
          [auto.id, "withdrawn"],
        ].toSorted(),
      );
    }),
  ),
);

it.effect("keeps a job waiting for me on my page however many newer ones are done", () =>
  run(() =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      const sql = yield* SqlClient.SqlClient;
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      const waiting = jobFor();
      yield* ai.jobs.receive(GROUP, { type: "job.offered", job: waiting });
      yield* ai.drain;
      // A hundred newer jobs, all finished, as from busy weeks in other groups.
      for (let index = 0; index < 100; index++) {
        const job = otherTask(`task-done-${index}`);
        yield* sql`
          INSERT INTO lan_group_ai_jobs
            (job_id, group_id, task_id, round, job, status, received_at, updated_at)
          VALUES (${job.id}, ${GROUP}, ${job.taskId}, 0, ${JSON.stringify(job)}, 'done',
            '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')
        `;
      }
      const state = yield* stateOf(ai);
      assert.strictEqual(state?.requests.length, 101);
      assert.strictEqual(
        state?.requests.find((request) => request.job.id === waiting.id)?.status,
        "pending",
      );
    }),
  ),
);

const realGitDefaults = (folder: string) =>
  Effect.gen(function* () {
    const defaults = yield* LanGroupAiThreadDefaults;
    return yield* defaults.forProject(PROJECT, null, null);
  }).pipe(
    Effect.provide(
      ThreadDefaults.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ProjectService.ProjectService)({
              getById: () =>
                Effect.succeedSome({
                  id: PROJECT,
                  title: "Scratch",
                  workspaceRoot: folder,
                } as never),
            }),
            ServerSettings.ServerSettingsService.layerTest({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([CODEX]),
            }),
            GitVcsDriver.layer.pipe(
              Layer.provideMerge(VcsProcess.layer),
              Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-lan-git-" })),
            ),
          ),
        ),
      ),
    ),
  );

it.live("refuses a plain folder before any worktree, with the real git driver", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-plain-" });
    const refused = yield* realGitDefaults(folder).pipe(Effect.flip);
    assert.include(refused.message, 'The project "Scratch" is not a git repository with a remote');
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, PlatformCrypto.layer))),
);

it.live("works in the project folder of a repository with no commit yet", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-unborn-" });
    const remote = `${root}/remote.git`;
    const folder = `${root}/project`;
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        stdio: "ignore",
      });
    git("init", "--bare", remote);
    git("init", folder);
    git("-C", folder, "remote", "add", "origin", remote);
    const unborn = yield* realGitDefaults(folder);
    assert.deepStrictEqual(unborn.workspaceStrategy, { type: "root" });
    git("-C", folder, "commit", "--allow-empty", "-m", "first");
    const committed = yield* realGitDefaults(folder);
    assert.deepStrictEqual(committed.workspaceStrategy, {
      type: "worktree",
      baseRef: "HEAD",
      startFromOrigin: false,
    });
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, PlatformCrypto.layer))),
);

it.effect("passes a question to a member's AI and posts its answer as that AI's reply, once", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.modelAnswer = JSON.stringify({
        reply: "好的，我去问李四的 AI，答复会发在这里。",
        askAi: { memberId: LISI, question: "导出接口现在支持分页吗？" },
        draft: { title: "不该有的草稿", tasks: [{ ref: "t1", title: "x" }] },
      });
      const asked = message(
        { type: "member", memberId: LISI },
        "@群AI 帮我问问我的 AI：导出支持分页吗",
        [{ type: "group-ai" }],
      );
      yield* ai.chat.onHumanMessage(GROUP, asked);
      yield* ai.drain;
      const offered = world.published.flatMap(({ event, to }) =>
        event.type === "ai.question" ? [{ question: event.question, to }] : [],
      );
      assert.strictEqual(offered.length, 1);
      const question = offered[0]!.question;
      assert.strictEqual(offered[0]!.to, LISI);
      assert.deepStrictEqual(
        { id: question.id, to: question.to, askedBy: question.askedBy, text: question.question },
        {
          id: asked.id,
          to: LISI,
          askedBy: { memberId: LISI, name: "李四" },
          text: "导出接口现在支持分页吗？",
        },
      );
      // Only the acknowledgement: a question passed on brings no draft along.
      assert.deepStrictEqual(
        world.posted.map((entry) => [entry.author.type, entry.text, entry.replyTo, entry.card]),
        [["group-ai", "好的，我去问李四的 AI，答复会发在这里。", asked.id, null]],
      );
      assert.strictEqual(world.drafts.length, 0);

      // A machine that was away gets it again until it is answered.
      world.published.length = 0;
      yield* ai.jobs.resendPending(GROUP, LISI);
      yield* ai.jobs.resendPending(GROUP, XIAOWANG);
      assert.deepStrictEqual(world.published, [
        { event: { type: "ai.question", question }, to: LISI },
      ]);

      // 李四's machine: their own question starts a thread in their project and answers from it.
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      yield* ai.jobs.receive(GROUP, { type: "ai.question", question });
      yield* ai.jobs.receive(GROUP, { type: "ai.question", question });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 1);
      const launch = world.launches[0]!;
      assert.deepStrictEqual(launch.workspaceStrategy, { type: "root" });
      assert.include(launch.initialMessage?.text ?? "", "导出接口现在支持分页吗？");
      const threadId = [...world.threadsByCommand.values()][0]!;
      const run = world.runs.get(threadId)![0]!;
      run.status = "completed";
      world.replies.set(run.id, "支持，用 page 和 pageSize 两个参数。");
      yield* ai.onDomainEvent(event("run.updated", threadId));
      yield* ai.drain;
      const answers = world.sent.filter((command) => command.type === "ai.answer");
      assert.deepStrictEqual(answers, [
        { type: "ai.answer", questionId: asked.id, text: "支持，用 page 和 pageSize 两个参数。" },
      ]);

      // The host posts it as 李四's AI, replying to the question, and only once.
      const answer = answers[0]!;
      if (answer.type !== "ai.answer") return;
      const stranger = yield* ai.jobs
        .handleCommand({ groupId: GROUP, memberId: XIAOWANG }, answer)
        .pipe(Effect.flip);
      assert.strictEqual(stranger.code, "forbidden");
      yield* ai.jobs.handleCommand({ groupId: GROUP, memberId: LISI }, answer);
      yield* ai.jobs.handleCommand({ groupId: GROUP, memberId: LISI }, answer);
      const replies = world.posted.filter((entry) => entry.author.type === "member-ai");
      assert.deepStrictEqual(
        replies.map((entry) => [entry.author, entry.text, entry.replyTo]),
        [[{ type: "member-ai", memberId: LISI }, "支持，用 page 和 pageSize 两个参数。", asked.id]],
      );

      // Once answered, it is not sent again.
      world.published.length = 0;
      yield* ai.jobs.resendPending(GROUP, LISI);
      assert.strictEqual(world.published.length, 0);
    }),
  ),
);

it.effect("a member's AI answers someone its owner does not trust with how to allow it", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      yield* ai.personal.update({ enabled: true, projectId: PROJECT, autoAcceptFrom: [] });
      const question = {
        id: "msg-ask" as LanGroupMessageId,
        groupId: GROUP,
        groupName: world.group.name,
        to: LISI,
        askedBy: { memberId: XIAOWANG, name: "小王" },
        question: "你在做什么？",
        askedAt: AT,
      };
      yield* ai.jobs.receive(GROUP, { type: "ai.question", question });
      yield* ai.drain;
      assert.strictEqual(world.launches.length, 0);
      const answer = world.sent.find((command) => command.type === "ai.answer");
      assert.include(answer?.type === "ai.answer" ? answer.text : "", "小王");
    }),
  ),
);

it.effect("the group AI does not ask the AI of a member in a browser, who has none", () =>
  run(({ world }) =>
    Effect.gen(function* () {
      const ai = yield* buildAi;
      world.members = world.members.map((entry) =>
        entry.id === XIAOWANG ? { ...entry, client: "browser" } : entry,
      );
      world.modelAnswer = JSON.stringify({
        reply: "我去问。",
        askAi: { memberId: XIAOWANG, question: "进度？" },
      });
      yield* ai.chat.onHumanMessage(
        GROUP,
        message({ type: "member", memberId: OWNER }, "@群AI 问问小王的 AI 进度", [
          { type: "group-ai" },
        ]),
      );
      yield* ai.drain;
      assert.isFalse(world.published.some(({ event }) => event.type === "ai.question"));
      assert.include(world.posted[0]?.text ?? "", "小王");
    }),
  ),
);
