import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  LanGroupError,
  lanGroupJobId,
  ProviderInstanceId,
  ThreadId,
  type LanGroupAttachmentId,
  type LanGroupCommand,
  type LanGroupId,
  type LanGroupJob,
  type LanGroupMemberId,
  type LanGroupMessageId,
  type LanGroupSnapshot,
  type LanGroupTaskChangeId,
  type LanGroupTaskId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
// @effect-diagnostics-next-line nodeBuiltinImport:off - FileSystem.symlink cannot select a Windows junction.
import * as NodeFSP from "node:fs/promises";

import { jobThreadId, LanGroupJobThreads } from "../../../lanGroup/ai/jobThreads.ts";
import { LanGroupClient } from "../../../lanGroup/ports/LanGroupClient.ts";
import { LanGroupUplink } from "../../../lanGroup/ports/LanGroupUplink.ts";
import * as ServerConfig from "../../../config.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as LanGroupHandlers from "./handlers.ts";
import { LanGroupToolkit } from "./tools.ts";

const GROUP = "group-export" as LanGroupId;
const LISI = "member-lisi" as LanGroupMemberId;
const JOB: LanGroupJob = {
  id: lanGroupJobId("task-code" as LanGroupTaskId, 0),
  groupId: GROUP,
  groupName: "导出改造小组",
  taskId: "task-code" as LanGroupTaskId,
  round: 0,
  ai: { type: "group-ai" },
  requestedBy: { memberId: "member-zhangsan" as LanGroupMemberId, name: "张三" },
  task: { title: "改导出代码", details: "", acceptanceCriteria: [], requirement: null },
  returnReason: null,
  baseBranch: null,
  offeredAt: "2026-12-04T01:00:00.000Z",
};
const JOB_THREAD = jobThreadId(JOB.id);

interface DelegateParams {
  readonly target:
    | { readonly type: "group-ai" }
    | { readonly type: "member-ai" | "member"; readonly member: string };
  readonly title: string;
  readonly acceptanceCriteria?: ReadonlyArray<string>;
  readonly afterParent: boolean;
  readonly attachmentIds?: ReadonlyArray<LanGroupAttachmentId>;
}

interface ProposeParams {
  readonly taskId: string;
  readonly change:
    | { readonly kind: "delete" }
    | {
        readonly kind: "update";
        readonly title?: string;
        readonly assignee?: DelegateParams["target"];
      };
  readonly reason: string;
}

interface VerdictParams {
  readonly verdict: "pass" | "return";
  readonly reason?: string;
}

interface ReadParams {
  readonly group?: string;
  readonly limit?: number;
}

interface SendParams {
  readonly group?: string;
  readonly title: string;
  readonly text: string;
  readonly files?: ReadonlyArray<string>;
  readonly requirement?: string;
  readonly view?: {
    readonly kind: "board" | "flow" | "report" | "workload" | "delivery" | "resources";
    readonly task?: string;
    readonly member?: string;
    readonly period?: "today" | "yesterday" | "week" | "all";
  };
}

interface BoardParams {
  readonly group?: string;
  readonly requirement?: string;
  readonly task?: string;
}

const DESIGN = "group-design" as LanGroupId;
const TWO_GROUPS = [
  { groupId: GROUP, name: "导出改造小组" },
  { groupId: DESIGN, name: "设计组" },
];

const run = (
  threadId: ThreadId,
  options: {
    readonly failFirst?: boolean;
    readonly job?: LanGroupJob;
    readonly groups?: ReadonlyArray<{ readonly groupId: LanGroupId; readonly name: string }>;
    readonly linked?: boolean;
    readonly runtimeMode?: "full-access" | "approval-required";
    readonly worktreePath?: string;
  } = {},
) => {
  const sent: Array<LanGroupCommand> = [];
  const requests: Array<string> = [];
  const sentTo: Array<LanGroupId> = [];
  let failNext = options.failFirst === true;
  const message = (seq: number, author: object, text: string, extra: object = {}) => ({
    id: `message-${seq}`,
    seq,
    author,
    text,
    mentions: [],
    replyTo: null,
    card: null,
    createdAt: `2026-12-04T01:0${seq}:00.000Z`,
    updatedAt: `2026-12-04T01:0${seq}:00.000Z`,
    ...extra,
  });
  const snapshot = {
    group: { id: GROUP, name: "导出改造小组" },
    members: [
      { id: LISI, name: "李四", ai: { status: "idle" } },
      { id: "member-xiaowang", name: "小王", ai: null },
    ],
    messages: [
      message(1, { type: "member", memberId: LISI }, "导出要支持 CSV"),
      message(2, { type: "group-ai" }, "好的，我来拆任务", { replyTo: "message-1" }),
      message(3, { type: "member-ai", memberId: LISI }, "日志见附件", {
        attachments: [{ id: "file-1", name: "导出.log", mimeType: "text/plain", bytes: 10 }],
        share: { kind: "files", title: "导出日志", requirementId: "req-export" },
      }),
    ],
    requirements: [
      { id: "req-export", title: "导出改造", archivedAt: null },
      { id: "req-import", title: "导入", archivedAt: null },
      { id: "req-import-old", title: "导入", archivedAt: "2026-12-01T00:00:00.000Z" },
    ].map((requirement) => ({
      parentId: null,
      ownerId: "member-zhangsan",
      reviewer: { type: "member", memberId: "member-zhangsan" },
      waitsOn: [],
      order: 0,
      docLinks: [],
      sourceMessageId: null,
      ...requirement,
    })),
    tasks: [
      {
        id: "task-api",
        requirementId: "req-export",
        title: "导出接口",
        details: "加 CSV 导出接口",
        acceptanceCriteria: ["能下载 CSV"],
        assignee: { type: "member-ai", memberId: LISI },
        review: { mode: "with-parent" },
        waitsOn: [],
        column: "doing",
        requestedBy: "member-zhangsan",
        round: 0,
        returnReason: null,
        progress: null,
        order: 0,
        docLinks: [],
        sourceMessageId: "message-1",
        updatedAt: "2026-12-04T01:05:00.000Z",
      },
    ],
    drafts: [],
  } as unknown as LanGroupSnapshot;
  // The design group's board is its own: no task of the export group is on it.
  const designSnapshot: LanGroupSnapshot = {
    ...snapshot,
    group: { ...snapshot.group, id: DESIGN, name: "设计组" },
    requirements: [],
    tasks: [],
  };
  const groups = (options.groups ?? [{ groupId: GROUP, name: "导出改造小组" }]).map((group) => ({
    ...group,
    role: "member",
    connection: "connected",
    unread: 0,
    mentions: 0,
  }));
  const layerDependencies = Layer.mergeAll(
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment:lan"),
      requestNamespace: "provider:lan",
      thread: {
        threadId,
        providerSessionId: "provider:lan",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["orchestration" as const]),
      issuedAt: 0,
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: () =>
        Effect.succeed({
          ...liveThreadShell(threadId, { runtimeMode: options.runtimeMode ?? "full-access" }),
          worktreePath: options.worktreePath ?? null,
          ...(options.linked === true
            ? {
                linkOrigin: { sessionId: "peer-session", label: "Laptop", access: "auto" as const },
              }
            : {}),
        }),
    }),
    Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
    Layer.mock(LanGroupJobThreads)({
      runningJob: (id) => Effect.succeed(id === JOB_THREAD ? (options.job ?? JOB) : null),
    }),
    Layer.mock(LanGroupClient)({
      command: ({ groupId, command, requestId }) => {
        sent.push(command);
        sentTo.push(groupId);
        requests.push(requestId);
        if (failNext) {
          failNext = false;
          return Effect.fail(new LanGroupError({ message: "unreachable", code: "unreachable" }));
        }
        return Effect.succeed(
          command.type === "attachment.upload"
            ? { attachmentId: `upload-${sent.length}` as LanGroupAttachmentId }
            : { messageId: "message-new" as LanGroupMessageId },
        );
      },
      subscribe: ({ groupId }) =>
        Stream.make({
          type: "snapshot" as const,
          snapshot: groupId === DESIGN ? designSnapshot : snapshot,
        }),
      list: () => Stream.make({ groups, pendingAiRequests: 0 } as never),
    }),
    Layer.mock(LanGroupUplink)({
      send: (groupId, command) => {
        sent.push(command);
        sentTo.push(groupId);
        if (failNext) {
          failNext = false;
          return Effect.fail(new LanGroupError({ message: "unreachable", code: "unreachable" }));
        }
        return Effect.succeed(
          command.type === "task-change.propose"
            ? { proposalId: "proposal-1" as LanGroupTaskChangeId }
            : { taskIds: ["task-new" as LanGroupTaskId] },
        );
      },
    }),
    PlatformCrypto.layer,
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-lan-mcp-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
    NodeServices.layer,
  );
  const layer = McpToolAccess.HandlersLayer.layer(LanGroupHandlers.layer).pipe(
    Layer.provideMerge(layerDependencies),
  );
  const call = (
    params: DelegateParams | ProposeParams | VerdictParams | ReadParams | SendParams | BoardParams,
    tool:
      | "lan_group_delegate"
      | "lan_group_propose_task_change"
      | "lan_group_review_verdict"
      | "lan_group_read_messages"
      | "lan_group_read_board"
      | "lan_group_send_message" = "lan_group_delegate",
  ) =>
    Effect.gen(function* () {
      const toolkit = yield* LanGroupToolkit;
      return yield* toolkit.handle(tool, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts): unknown => parts.at(-1)?.result),
      );
    }).pipe(Effect.provide(layer), Effect.orDie);
  return { sent, sentTo, requests, call };
};

it.effect("refuses to hand out work from a thread that is not working on a group task", () => {
  const { sent, call } = run(ThreadId.make("thread:someone-else"));
  return Effect.gen(function* () {
    expect(
      yield* call({ target: { type: "group-ai" }, title: "补测试", afterParent: false }),
    ).toMatchObject({ code: "invalid_request" });
    expect(sent).toEqual([]);
  });
});

const callIdOf = (command: LanGroupCommand | undefined) =>
  command !== undefined && "callId" in command ? command.callId : undefined;

it.effect("hands out a task by member name; a call tried again is one, a new call is new", () => {
  const { sent, call } = run(JOB_THREAD, { failFirst: true });
  return Effect.gen(function* () {
    const params = {
      target: { type: "member-ai" as const, member: "李四" },
      title: "补导出测试",
      acceptanceCriteria: ["三组测试都通过"],
      afterParent: true,
    };
    // The group could not be reached; the same call again goes under the same id.
    expect(yield* call(params)).toMatchObject({ code: "invalid_request" });
    expect(yield* call(params)).toEqual({ taskId: "task-new" });
    expect(sent[1]).toEqual(sent[0]);
    // Asking for the same once more, after it went through, is a separate hand-off.
    yield* call(params);
    expect(sent[0]).toMatchObject({
      type: "job.delegate",
      parentJobId: JOB.id,
      assignee: { type: "member-ai", memberId: LISI },
      title: "补导出测试",
      details: "",
      afterParent: true,
    });
    expect(sent[2]).toMatchObject({ type: "job.delegate", title: "补导出测试" });
    expect(callIdOf(sent[2])).not.toBe(callIdOf(sent[0]));
    // 小王 has no AI of their own; a file that is not the task's is not passed on.
    expect(
      yield* call({
        target: { type: "member-ai", member: "小王" },
        title: "x",
        afterParent: false,
      }),
    ).toMatchObject({ code: "invalid_request" });
    expect(
      yield* call({
        target: { type: "group-ai" },
        title: "x",
        afterParent: false,
        attachmentIds: ["file-elsewhere" as LanGroupAttachmentId],
      }),
    ).toMatchObject({ code: "invalid_request" });
    expect(sent).toHaveLength(3);
  });
});

it.effect(
  "proposes a task change only from a thread working on a group task, each call its own",
  () => {
    const propose = (threadId: ThreadId, params: ProposeParams) =>
      run(threadId).call(params, "lan_group_propose_task_change");
    const params: ProposeParams = {
      taskId: "task-tests",
      change: {
        kind: "update",
        title: "补导入测试",
        assignee: { type: "member-ai", member: "李四" },
      },
      reason: "导入也要测",
    };
    return Effect.gen(function* () {
      const elsewhere = run(ThreadId.make("thread:someone-else"));
      expect(yield* elsewhere.call(params, "lan_group_propose_task_change")).toMatchObject({
        code: "invalid_request",
      });
      expect(elsewhere.sent).toEqual([]);

      const { sent, call } = run(JOB_THREAD);
      expect(yield* call(params, "lan_group_propose_task_change")).toEqual({
        proposalId: "proposal-1",
      });
      yield* call(params, "lan_group_propose_task_change");
      expect(sent[0]).toMatchObject({
        type: "task-change.propose",
        parentJobId: JOB.id,
        taskId: "task-tests",
        change: {
          kind: "update",
          fields: { title: "补导入测试", assignee: { type: "member-ai", memberId: LISI } },
        },
        reason: "导入也要测",
      });
      // Proposing the same again, say after the first was declined, is a new proposal.
      expect(sent[1]).toMatchObject({ type: "task-change.propose", reason: "导入也要测" });
      expect(callIdOf(sent[1])).not.toBe(callIdOf(sent[0]));
      expect(
        yield* propose(JOB_THREAD, {
          taskId: "task-tests",
          change: { kind: "delete" },
          reason: "重复了",
        }),
      ).toEqual({ proposalId: "proposal-1" });
    });
  },
);

it.effect("gives a review's verdict only from a thread reviewing, with a reason to send back", () =>
  Effect.gen(function* () {
    const work = run(JOB_THREAD);
    expect(yield* work.call({ verdict: "pass" }, "lan_group_review_verdict")).toMatchObject({
      code: "invalid_request",
    });
    expect(work.sent).toEqual([]);

    const review: LanGroupJob = {
      ...JOB,
      review: [
        {
          title: "改导出代码",
          details: "",
          acceptanceCriteria: [],
          prUrl: null,
          branch: "t3/export",
          summary: null,
        },
      ],
    };
    const { sent, call } = run(JOB_THREAD, { job: review });
    expect(yield* call({ verdict: "return" }, "lan_group_review_verdict")).toMatchObject({
      code: "invalid_request",
    });
    expect(
      yield* call({ verdict: "return", reason: "金额丢了小数" }, "lan_group_review_verdict"),
    ).toEqual({});
    yield* call({ verdict: "pass" }, "lan_group_review_verdict");
    expect(sent).toEqual([
      { type: "job.review", jobId: JOB.id, verdict: "return", reason: "金额丢了小数" },
      { type: "job.review", jobId: JOB.id, verdict: "pass", reason: "" },
    ]);
  }),
);

it.effect("reads a group's chat from any thread, as the group shows it", () =>
  Effect.gen(function* () {
    const other = ThreadId.make("thread:someone-else");
    const { call } = run(other);
    expect(yield* call({}, "lan_group_read_messages")).toEqual({
      group: { id: GROUP, name: "导出改造小组" },
      messages: [
        {
          id: "message-1",
          seq: 1,
          author: "李四",
          text: "导出要支持 CSV",
          createdAt: "2026-12-04T01:01:00.000Z",
        },
        {
          id: "message-2",
          seq: 2,
          author: "Group AI",
          text: "好的，我来拆任务",
          replyTo: "message-1",
          createdAt: "2026-12-04T01:02:00.000Z",
        },
        {
          id: "message-3",
          seq: 3,
          author: "李四's AI",
          text: "日志见附件",
          files: ["导出.log"],
          shared: { kind: "files", title: "导出日志" },
          createdAt: "2026-12-04T01:03:00.000Z",
        },
      ],
    });
    expect(yield* call({ limit: 1 }, "lan_group_read_messages")).toMatchObject({
      messages: [{ id: "message-3" }],
    });

    // With several groups, a thread names one.
    const several = run(other, { groups: TWO_GROUPS });
    expect(yield* several.call({}, "lan_group_read_messages")).toMatchObject({
      code: "invalid_request",
    });
    expect(yield* several.call({ group: "导出改造小组" }, "lan_group_read_messages")).toMatchObject(
      { group: { id: GROUP } },
    );
    expect(yield* several.call({ group: "没有这个群" }, "lan_group_read_messages")).toMatchObject({
      code: "invalid_request",
    });
    // A group task's thread reads its own group, and no other.
    const job = run(JOB_THREAD, { groups: TWO_GROUPS });
    expect(yield* job.call({}, "lan_group_read_messages")).toMatchObject({ group: { id: GROUP } });
    expect(yield* job.call({ group: "设计组" }, "lan_group_read_messages")).toMatchObject({
      code: "invalid_request",
    });
  }),
);

const sendWith = (
  threadId: ThreadId,
  params: SendParams,
  options: Parameters<typeof run>[1] = {},
) => {
  const session = run(threadId, { groups: TWO_GROUPS, ...options });
  return session
    .call(params, "lan_group_send_message")
    .pipe(Effect.map((result) => ({ result, sent: session.sent, sentTo: session.sentTo })));
};
const ELSEWHERE = ThreadId.make("thread:someone-else");

it.effect("never treats a finished group job as a personal thread", () =>
  Effect.gen(function* () {
    const { call, sent } = run(jobThreadId(lanGroupJobId("old-task" as LanGroupTaskId, 1)));
    expect(yield* call({}, "lan_group_read_messages")).toMatchObject({ code: "invalid_request" });
    expect(yield* call({ title: "Update", text: "Ready" }, "lan_group_send_message")).toMatchObject(
      { code: "invalid_request" },
    );
    expect(sent).toEqual([]);
  }),
);

it.effect("keeps a share's request id after a lost reply but not after success", () =>
  Effect.gen(function* () {
    const { call, requests } = run(ELSEWHERE, { failFirst: true });
    const post = () => call({ title: "Update", text: "Ready" }, "lan_group_send_message");
    yield* post();
    yield* post();
    yield* post();
    expect(requests).toHaveLength(3);
    expect(requests[0]).toBe(requests[1]);
    expect(requests[2]).not.toBe(requests[1]);
  }),
);

it.effect("posts a thread's conclusion as its owner's AI to the group it names or works in", () =>
  Effect.gen(function* () {
    const conclusion = { title: "导出方案", text: "结论：先改导出" };
    // Two groups and none named: nothing goes out, and the groups are listed.
    const unnamed = yield* sendWith(ELSEWHERE, conclusion);
    expect(unnamed.result).toMatchObject({ code: "invalid_request" });
    expect(JSON.stringify(unnamed.result)).toContain("设计组");
    expect(unnamed.sent).toEqual([]);

    const named = yield* sendWith(ELSEWHERE, { ...conclusion, group: "设计组" });
    expect(named.result).toEqual({ messageId: "message-new" });
    expect(named.sentTo).toEqual([DESIGN]);
    expect(named.sent).toEqual([
      {
        type: "message.send",
        text: "结论：先改导出",
        mentions: [],
        replyTo: null,
        share: { kind: "summary", title: "导出方案" },
        fromMyAi: true,
      },
    ]);

    // A member AI's task thread posts to its own group, and to no other.
    const mine: LanGroupJob = { ...JOB, ai: { type: "member-ai", memberId: LISI } };
    expect((yield* sendWith(JOB_THREAD, conclusion, { job: mine })).sentTo).toEqual([GROUP]);
    const across = yield* sendWith(JOB_THREAD, { ...conclusion, group: "设计组" }, { job: mine });
    expect(across.result).toMatchObject({ code: "invalid_request" });
    expect(across.sent).toEqual([]);
    // The group AI's task thread would post as the owner's AI, so it does not post at all.
    expect((yield* sendWith(JOB_THREAD, conclusion)).sent).toEqual([]);
    // Work started through a link below full access may not speak for this machine.
    const linked = yield* sendWith(ELSEWHERE, { ...conclusion, group: "设计组" }, { linked: true });
    expect(linked.result).toMatchObject({ code: "capability_denied" });
    expect(linked.sent).toEqual([]);
    expect((yield* sendWith(ELSEWHERE, { ...conclusion, group: "没有的群" })).result).toMatchObject(
      { code: "invalid_request" },
    );
  }),
);

it.effect("ties a share to a requirement of the same group, by id or title", () =>
  Effect.gen(function* () {
    const base = { group: "导出改造小组", title: "导出方案", text: "结论：先改导出" };
    const byTitle = yield* sendWith(ELSEWHERE, { ...base, requirement: "导出改造" });
    expect(byTitle.sent).toMatchObject([
      { share: { kind: "summary", title: "导出方案", requirementId: "req-export" } },
    ]);
    const byId = yield* sendWith(ELSEWHERE, { ...base, requirement: "req-import" });
    expect(byId.sent).toMatchObject([{ share: { requirementId: "req-import" } }]);
    const active = yield* sendWith(ELSEWHERE, { ...base, requirement: "导入" });
    expect(active.sent).toMatchObject([{ share: { requirementId: "req-import" } }]);
    for (const requirement of ["req-import-old", "导出v2"]) {
      const refused = yield* sendWith(ELSEWHERE, { ...base, requirement });
      expect(refused.result).toMatchObject({ code: "invalid_request" });
      expect(refused.sent).toEqual([]);
    }
  }),
);

it.effect(
  "shares workspace files only from a full-access thread, never through a link or a secret",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-share-" });
      const outside = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-outside-" });
      yield* fs.makeDirectory(path.join(workspace, "docs"));
      yield* fs.writeFileString(path.join(workspace, "docs", "plan.md"), "# 导出方案\n先改导出");
      yield* fs.writeFileString(path.join(workspace, ".env"), "TOKEN=secret");
      yield* fs.writeFileString(path.join(workspace, ".env.example"), "TOKEN=");
      yield* fs.writeFileString(path.join(outside, "notes.txt"), "private");
      yield* Effect.promise(() =>
        NodeFSP.symlink(outside, path.join(workspace, "linked"), "junction"),
      );
      const base = { group: "导出改造小组", title: "导出方案", text: "方案见附件" };
      const options = { worktreePath: workspace };

      const shared = yield* sendWith(
        ELSEWHERE,
        { ...base, files: ["docs/plan.md", path.join(workspace, ".env.example")] },
        options,
      );
      expect(shared.result).toEqual({ messageId: "message-new" });
      expect(shared.sent).toEqual([
        {
          type: "attachment.upload",
          name: "plan.md",
          mimeType: expect.any(String),
          base64: Buffer.from("# 导出方案\n先改导出").toString("base64"),
          purpose: "message",
        },
        expect.objectContaining({ type: "attachment.upload", name: ".env.example" }),
        {
          type: "message.send",
          text: "方案见附件",
          mentions: [],
          replyTo: null,
          attachmentIds: ["upload-1", "upload-2"],
          share: { kind: "files", title: "导出方案" },
          fromMyAi: true,
        },
      ]);

      // Each of these is refused before anything is uploaded.
      for (const [file, why] of [
        [`../${path.basename(outside)}/notes.txt`, "is not a file in this thread's workspace"],
        [path.join(outside, "notes.txt"), "is not a file in this thread's workspace"],
        ["linked/notes.txt", "symbolic link"],
        [".env", "credentials"],
        ["docs", "is not a file."],
        ["docs/missing.md", "does not exist"],
      ] as const) {
        const refused = yield* sendWith(
          ELSEWHERE,
          { ...base, files: ["docs/plan.md", file] },
          options,
        );
        expect(refused.result, file).toMatchObject({ code: "invalid_request" });
        expect(JSON.stringify(refused.result), file).toContain(why);
        expect(refused.sent, file).toEqual([]);
      }
      // A supervised thread cannot have the server read files for it; its text still goes.
      const supervised = { ...options, runtimeMode: "approval-required" as const };
      const asked = yield* sendWith(ELSEWHERE, { ...base, files: ["docs/plan.md"] }, supervised);
      expect(asked.result).toMatchObject({ code: "capability_denied" });
      expect(asked.sent).toEqual([]);
      expect((yield* sendWith(ELSEWHERE, base, supervised)).result).toEqual({
        messageId: "message-new",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("reads a group's board by requirement or task, only from the group it may read", () =>
  Effect.gen(function* () {
    const { call, sent } = run(ELSEWHERE);
    expect(yield* call({}, "lan_group_read_board")).toMatchObject({
      group: { id: GROUP, name: "导出改造小组" },
      totals: { total: 1, doing: 1 },
      tasks: [{ id: "task-api", assignee: "李四's AI", status: "doing" }],
    });
    expect(yield* call({ task: "导出接口" }, "lan_group_read_board")).toMatchObject({
      tasks: [{ id: "task-api", details: "加 CSV 导出接口", acceptanceCriteria: ["能下载 CSV"] }],
    });
    expect(yield* call({ requirement: "req-import" }, "lan_group_read_board")).toMatchObject({
      requirements: [{ id: "req-import" }],
      tasks: [],
    });
    for (const params of [{ task: "没有的任务" }, { requirement: "req-import-old" }]) {
      expect(yield* call(params, "lan_group_read_board")).toMatchObject({
        code: "invalid_request",
      });
    }
    expect(sent).toEqual([]);

    // A group task's thread reads its own group's board, and no other.
    const job = run(JOB_THREAD, { groups: TWO_GROUPS });
    expect(yield* job.call({}, "lan_group_read_board")).toMatchObject({ group: { id: GROUP } });
    expect(yield* job.call({ group: "设计组" }, "lan_group_read_board")).toMatchObject({
      code: "invalid_request",
    });
    // A finished group job is not a personal thread.
    const finished = run(jobThreadId(lanGroupJobId("old-task" as LanGroupTaskId, 1)));
    expect(yield* finished.call({}, "lan_group_read_board")).toMatchObject({
      code: "invalid_request",
    });
  }),
);

it.effect("shares a live view of a group's own board as ids, never another group's task", () =>
  Effect.gen(function* () {
    const base = { group: "导出改造小组", title: "导出进度", text: "导出进度见看板" };
    const flow = yield* sendWith(ELSEWHERE, {
      ...base,
      requirement: "导出改造",
      view: { kind: "flow", task: "导出接口", member: "李四", period: "week" },
    });
    expect(flow.result).toEqual({ messageId: "message-new" });
    expect(flow.sent).toEqual([
      {
        type: "message.send",
        text: "导出进度见看板",
        mentions: [],
        replyTo: null,
        share: { kind: "summary", title: "导出进度", requirementId: "req-export" },
        view: {
          kind: "flow",
          requirementId: "req-export",
          taskId: "task-api",
          memberId: LISI,
          period: "week",
        },
        fromMyAi: true,
      },
    ]);
    const board = yield* sendWith(ELSEWHERE, { ...base, view: { kind: "board" } });
    expect(board.sent).toMatchObject([{ view: { kind: "board" } }]);
    expect(board.sent[0]).not.toHaveProperty("view.requirementId");

    for (const view of [
      { kind: "delivery" as const, task: "没有的任务" },
      { kind: "workload" as const, member: "没这个人" },
    ]) {
      const refused = yield* sendWith(ELSEWHERE, { ...base, view });
      expect(refused.result).toMatchObject({ code: "invalid_request" });
      expect(refused.sent).toEqual([]);
    }
    // The export group's task is not on the design group's board.
    const across = yield* sendWith(ELSEWHERE, {
      ...base,
      group: "设计组",
      view: { kind: "flow", task: "task-api" },
    });
    expect(across.result).toMatchObject({ code: "invalid_request" });
    expect(across.sent).toEqual([]);
    // The group AI's task thread does not post, a view included.
    expect(
      (yield* sendWith(JOB_THREAD, {
        title: base.title,
        text: base.text,
        view: { kind: "report" },
      })).sent,
    ).toEqual([]);
  }),
);
