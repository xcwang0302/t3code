import { assert, it } from "@effect/vitest";
import {
  type LanGroupAiRef,
  type LanGroupAssignee,
  type LanGroupAttachment,
  LanGroupAttachmentId,
  lanGroupBoardIndex,
  LanGroupCommand,
  type LanGroupDraftSubRequirement,
  type LanGroupDraftTask,
  LanGroupError,
  type LanGroupEvent,
  LanGroupId,
  lanGroupInheritedDocLinks,
  lanGroupJobId,
  type LanGroupMember,
  LanGroupMemberId,
  type LanGroupMessage,
  type LanGroupMessageId,
  type LanGroupRequirementId,
  lanGroupReviewJobTaskId,
  lanGroupRollup,
  lanGroupRequirementTasks,
  type LanGroupTask,
  type LanGroupTaskChange,
  type LanGroupTaskEdit,
  type LanGroupTaskId,
  type LanGroupTaskProgress,
  lanGroupTaskStatus,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import {
  LanGroupBoard,
  type LanGroupBoardCaller,
  type LanGroupBoardCommand,
} from "../ports/LanGroupBoard.ts";
import { LanGroupBus } from "../ports/LanGroupBus.ts";
import { layerBoard } from "./layer.ts";
import { ensureLanGroupBoardSchema } from "./schema.ts";

const OWNER = LanGroupMemberId.make("member-zhangsan");
const LISI = LanGroupMemberId.make("member-lisi");
const XIAOWANG = LanGroupMemberId.make("member-xiaowang");
/** A member whose AI is not offered to the group. */
const ZHAO = LanGroupMemberId.make("member-zhao");

const member = (id: LanGroupMemberId, role: "owner" | "member"): LanGroupMember => ({
  id,
  name: id,
  role,
  client: "desktop",
  online: true,
  joinedAt: "2026-12-04T01:00:00.000Z",
  ai: { status: "idle" },
});

const published: Array<{ readonly groupId: string; readonly event: LanGroupEvent }> = [];

/** Members a test took out of the group. */
const left = new Set<LanGroupMemberId>();

/** Runs before each publish; a test swaps it to slow delivery down or make it fail. */
let beforePublish: (event: LanGroupEvent) => Effect.Effect<void, LanGroupError> = () => Effect.void;

const SHEET: LanGroupAttachment = {
  id: LanGroupAttachmentId.make("att-sheet"),
  name: "订单导出.png",
  mimeType: "image/png",
  bytes: 12,
};

const fakeBus = Layer.mock(LanGroupBus)({
  ownerMemberId: () => Effect.succeed(OWNER),
  listMembers: () =>
    Effect.sync(() =>
      [
        member(OWNER, "owner"),
        member(LISI, "member"),
        member(XIAOWANG, "member"),
        { ...member(ZHAO, "member"), ai: null },
      ].filter((entry) => !left.has(entry.id)),
    ),
  // The owner's message that carried the sheet.
  getMessage: (_groupId, messageId) =>
    Effect.succeed(
      messageId === "msg-plan"
        ? ({
            id: messageId,
            author: { type: "member", memberId: OWNER },
            attachments: [SHEET],
          } as unknown as LanGroupMessage)
        : null,
    ),
  readAttachment: (_groupId, attachmentId) =>
    attachmentId === SHEET.id
      ? Effect.succeed({ attachment: SHEET, data: new Uint8Array(12) })
      : Effect.fail(new LanGroupError({ message: "No such attachment.", code: "not-found" })),
  publish: (groupId, event) =>
    Effect.suspend(() => beforePublish(event)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          published.push({ groupId, event });
          return published.length;
        }),
      ),
    ),
});

const layer = layerBoard.pipe(
  Layer.provide(fakeBus),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const caller = (groupId: LanGroupId, memberId: LanGroupMemberId): LanGroupBoardCaller => ({
  groupId,
  memberId,
  isOwner: memberId === OWNER,
});

const work = (
  ref: string,
  assignee: LanGroupDraftTask["assignee"],
  waitsOn: ReadonlyArray<string> = [],
  extra: Partial<LanGroupDraftTask> = {},
): LanGroupDraftTask => ({
  ref,
  title: `Task ${ref}`,
  details: "",
  acceptanceCriteria: [],
  assignee,
  review: { mode: "with-parent" },
  subRequirement: null,
  waitsOn,
  ...extra,
});

const NO_SOURCE = { discussion: null, docs: [] };

// The prototype's plan: an export sub-requirement (小王 picks the fields, the group AI writes the
// export) the owner reviews as a whole, tests by 李四's AI that 李四 reviews, and a release
// sub-requirement that waits for the export to pass.
const EXCEL_DRAFT = {
  title: "Export to Excel",
  requestedBy: OWNER,
  sourceMessageId: null,
  source: NO_SOURCE,
  subRequirements: [
    {
      ref: "s-export",
      title: "Export",
      reviewer: { type: "member", memberId: OWNER },
      waitsOn: [],
    },
    {
      ref: "s-ship",
      title: "Ship",
      reviewer: { type: "member", memberId: OWNER },
      waitsOn: ["s-export"],
    },
  ],
  tasks: [
    work("fields", { type: "member", memberId: XIAOWANG }, [], { subRequirement: "s-export" }),
    work("export", { type: "group-ai" }, ["fields"], { subRequirement: "s-export" }),
    work("tests", { type: "member-ai", memberId: LISI }, ["export"], {
      review: { mode: "reviewer", reviewer: { type: "member", memberId: LISI } },
    }),
    work("release", { type: "group-ai" }, [], { subRequirement: "s-ship" }),
  ],
} satisfies Parameters<LanGroupBoard["Service"]["createDraft"]>[1];

const draftOf = (tasks: ReadonlyArray<LanGroupDraftTask>, title = "Plan") => ({
  title,
  requestedBy: OWNER,
  sourceMessageId: null,
  source: NO_SOURCE,
  subRequirements: [] as ReadonlyArray<LanGroupDraftSubRequirement>,
  tasks,
});

const progress = (
  round: number,
  stage: LanGroupTaskProgress["stage"],
  extra: Partial<LanGroupTaskProgress> = {},
): LanGroupTaskProgress => ({
  round,
  stage,
  prUrl: null,
  prTitle: null,
  checks: "none",
  branch: null,
  summary: null,
  screenshots: [],
  updatedAt: "2026-12-04T02:00:00.000Z",
  ...extra,
});

/**
 * The same chain as standalone tasks nobody reviews, asked for by the owner: 小王's fields, then
 * the group AI's export, 李四's AI's tests, the group AI's release.
 */
const standalonePlan = (name: string) =>
  Effect.gen(function* () {
    const board = yield* LanGroupBoard;
    const groupId = LanGroupId.make(`group-${name}`);
    const ids = new Map<string, LanGroupTaskId>();
    for (const [ref, assignee, after] of [
      ["fields", { type: "member", memberId: XIAOWANG }, null],
      ["export", { type: "group-ai" }, "fields"],
      ["tests", { type: "member-ai", memberId: LISI }, "export"],
      ["release", { type: "group-ai" }, "tests"],
    ] as const) {
      const task = yield* board.createTask(groupId, {
        title: `Task ${ref}`,
        details: "",
        acceptanceCriteria: [],
        assignee,
        requestedBy: OWNER,
        sourceMessageId: null,
        waitsOn: after === null ? [] : [ids.get(after)!],
      });
      ids.set(ref, task.id);
    }
    const idOf = (ref: string) => ids.get(ref) as LanGroupTaskId;
    return { board, groupId, idOf };
  });

const columnsOf = (tasks: ReadonlyArray<LanGroupTask>) =>
  Object.fromEntries(tasks.map((task) => [task.title.replace("Task ", ""), task.column]));

const readyTitles = (tasks: ReadonlyArray<LanGroupTask>) =>
  tasks.map((task) => task.title.replace("Task ", ""));

type TaskCreate = Extract<LanGroupBoardCommand, { type: "task.create" }>;
type RequirementCreate = Extract<LanGroupBoardCommand, { type: "requirement.create" }>;

/** Shorthands on one group's board. */
const onBoard = (name: string) =>
  Effect.gen(function* () {
    const board = yield* LanGroupBoard;
    const groupId = LanGroupId.make(`group-${name}`);
    const send = (memberId: LanGroupMemberId, command: LanGroupBoardCommand) =>
      board.handleCommand(caller(groupId, memberId), command);
    const requirement = (
      memberId: LanGroupMemberId,
      title: string,
      fields: Partial<RequirementCreate> = {},
    ) =>
      send(memberId, {
        type: "requirement.create",
        parentId: null,
        title,
        details: "",
        ...fields,
      }).pipe(Effect.map((result) => result.requirementId as LanGroupRequirementId));
    const task = (memberId: LanGroupMemberId, title: string, fields: Partial<TaskCreate> = {}) =>
      send(memberId, {
        type: "task.create",
        title,
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "group-ai" },
        waitsOn: [],
        ...fields,
      }).pipe(Effect.map((result) => result.taskIds![0]!));
    const get = (taskId: LanGroupTaskId) => board.getTask(groupId, taskId);
    const view = Effect.gen(function* () {
      const snapshot = yield* board.snapshot(groupId);
      return {
        ...snapshot,
        index: lanGroupBoardIndex({
          ...snapshot,
          members: [member(OWNER, "owner"), member(LISI, "member"), member(XIAOWANG, "member")],
        }),
      };
    });
    const requirementOf = (id: LanGroupRequirementId) =>
      board
        .snapshot(groupId)
        .pipe(Effect.map(({ requirements }) => requirements.find((entry) => entry.id === id)!));
    return { board, groupId, send, requirement, task, get, view, requirementOf };
  });

const person = (memberId: LanGroupMemberId): LanGroupAssignee => ({ type: "member", memberId });

it.layer(layer)("LanGroupBoard", (it) => {
  it.effect("turns a confirmed draft into a requirement with its sub-requirements, once", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-draft");
      const draft = yield* board.createDraft(groupId, {
        ...EXCEL_DRAFT,
        title: " Export to Excel ",
        source: {
          discussion: null,
          docs: [{ title: "Spec", url: "https://acme.feishu.cn/docx/spec" }],
        },
        requestedBy: LISI,
      });
      assert.strictEqual(draft.status, "pending");
      assert.strictEqual(draft.title, "Export to Excel");
      let snapshot = yield* board.snapshot(groupId);
      assert.deepStrictEqual([snapshot.tasks, snapshot.requirements], [[], []]);

      // Its requester confirms it, not only the owner; nobody else may.
      const stranger = yield* Effect.flip(
        board.handleCommand(caller(groupId, XIAOWANG), {
          type: "draft.confirm",
          draftId: draft.id,
        }),
      );
      assert.strictEqual(stranger.code, "forbidden");
      const before = published.length;
      yield* board.handleCommand(caller(groupId, LISI), {
        type: "draft.confirm",
        draftId: draft.id,
      });
      snapshot = yield* board.snapshot(groupId);
      const top = snapshot.requirements.find((entry) => entry.parentId === null)!;
      assert.equal(top.docLinks[0]?.url, "https://acme.feishu.cn/docx/spec");
      const sub = (title: string) => snapshot.requirements.find((entry) => entry.title === title)!;
      assert.deepStrictEqual(
        [top.title, top.requestedBy, top.ownerId, top.reviewer, top.draftId],
        ["Export to Excel", LISI, LISI, person(LISI), draft.id],
      );
      assert.deepStrictEqual(
        [sub("Export").parentId, sub("Export").reviewer, sub("Ship").waitsOn],
        [top.id, person(OWNER), [sub("Export").id]],
      );
      assert.deepStrictEqual(
        snapshot.tasks.map((task) => [task.title, task.requirementId, task.order, task.review]),
        [
          ["Task fields", sub("Export").id, 0, { mode: "with-parent" }],
          ["Task export", sub("Export").id, 1, { mode: "with-parent" }],
          ["Task tests", top.id, 0, { mode: "reviewer", reviewer: person(LISI) }],
          ["Task release", sub("Ship").id, 0, { mode: "with-parent" }],
        ],
      );
      const titleOf = (id: string) => snapshot.tasks.find((task) => task.id === id)?.title;
      const byTitle = new Map(snapshot.tasks.map((task) => [task.title, task]));
      assert.deepStrictEqual(byTitle.get("Task export")?.waitsOn.map(titleOf), ["Task fields"]);
      const confirmed = snapshot.drafts.find((entry) => entry.id === draft.id)!;
      assert.deepStrictEqual([confirmed.status, confirmed.confirmedBy], ["confirmed", LISI]);
      const events = published.slice(before).map(({ event }) => event.type);
      assert.strictEqual(events.filter((type) => type === "task.upserted").length, 4);
      assert.strictEqual(events.filter((type) => type === "requirement.upserted").length, 3);

      // Confirming again, by the owner too, puts nothing new up.
      yield* board.handleCommand(caller(groupId, OWNER), {
        type: "draft.confirm",
        draftId: draft.id,
      });
      const again = yield* board.snapshot(groupId);
      assert.strictEqual(again.requirements.length, 3);
      assert.deepStrictEqual(
        again.tasks.map((task) => task.id),
        snapshot.tasks.map((task) => task.id),
      );
    }),
  );

  it.effect("refuses drafts that could never finish or leave someone to pick", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-invalid");
      const attempt = (
        tasks: ReadonlyArray<LanGroupDraftTask>,
        subRequirements: ReadonlyArray<LanGroupDraftSubRequirement> = [],
      ) =>
        Effect.gen(function* () {
          const draft = yield* board.createDraft(groupId, { ...draftOf(tasks), subRequirements });
          const error = yield* Effect.flip(
            board.handleCommand(caller(groupId, OWNER), {
              type: "draft.confirm",
              draftId: draft.id,
            }),
          );
          return { draft, error };
        });

      const circle = yield* attempt([
        work("a", { type: "group-ai" }, ["c"]),
        work("b", { type: "group-ai" }, ["a"]),
        work("c", { type: "group-ai" }, ["b"]),
      ]);
      assert.strictEqual(circle.error.code, "conflict");
      assert.include(circle.error.message, "circle");
      const unknown = yield* attempt([work("a", { type: "group-ai" }, ["nowhere"])]);
      assert.strictEqual(unknown.error.code, "invalid");
      const stranger = yield* attempt([
        work("a", { type: "member", memberId: LanGroupMemberId.make("member-gone") }),
      ]);
      assert.strictEqual(stranger.error.code, "invalid");
      const noAi = yield* attempt([work("a", { type: "member-ai", memberId: ZHAO })]);
      assert.strictEqual(noAi.error.code, "invalid");
      const nobody = yield* attempt([work("a", null)]);
      assert.include(nobody.error.message, 'Pick who does "Task a"');
      const noReviewer = yield* attempt(
        [work("a", person(XIAOWANG), [], { subRequirement: "s" })],
        [{ ref: "s", title: "Sub", reviewer: null, waitsOn: [] }],
      );
      assert.include(noReviewer.error.message, 'Pick who reviews "Sub"');
      const ownWork = yield* attempt([
        work("a", person(LISI), [], { review: { mode: "reviewer", reviewer: person(LISI) } }),
      ]);
      assert.strictEqual(ownWork.error.code, "invalid");

      const { tasks, requirements } = yield* board.snapshot(groupId);
      assert.deepStrictEqual([tasks, requirements], [[], []]);
      // Picking the missing person makes it confirmable; only its requester or the owner may.
      const pick = {
        type: "draft.update",
        draftId: nobody.draft.id,
        expectedVersion: 0,
        title: "Plan",
        subRequirements: [],
        tasks: [work("a", person(XIAOWANG))],
      } as const;
      const notTheirs = yield* Effect.flip(board.handleCommand(caller(groupId, XIAOWANG), pick));
      assert.strictEqual(notTheirs.code, "forbidden");
      yield* board.handleCommand(caller(groupId, OWNER), pick);
      assert.strictEqual(
        (yield* Effect.flip(board.handleCommand(caller(groupId, OWNER), pick))).code,
        "conflict",
      );
      assert.strictEqual(
        (yield* Effect.flip(
          board.handleCommand(caller(groupId, OWNER), {
            type: "draft.confirm",
            draftId: pick.draftId,
            expectedVersion: 0,
          }),
        )).code,
        "conflict",
      );
      yield* board.handleCommand(caller(groupId, OWNER), {
        type: "draft.confirm",
        draftId: nobody.draft.id,
        expectedVersion: 1,
      });
      assert.strictEqual((yield* board.snapshot(groupId)).tasks.length, 1);

      yield* board.handleCommand(caller(groupId, OWNER), {
        type: "draft.discard",
        draftId: circle.draft.id,
      });
      const drafts = (yield* board.snapshot(groupId)).drafts;
      assert.strictEqual(drafts.find((entry) => entry.id === circle.draft.id)?.status, "discarded");
    }),
  );

  it.effect("lets only an AI's owner pick its model in a draft, and keeps the pick", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-draft-models");
      const opus = { instanceId: "claudeAgent", model: "claude-opus-4-6" } as never;
      const codex = { instanceId: "codex", model: "gpt-5" } as never;
      const lisiAi = { type: "member-ai", memberId: LISI } as const;
      // The group AI wrote 李四's draft: it cannot pick for the group AI, only for 李四's own AI.
      const draft = yield* board.createDraft(groupId, {
        ...draftOf([
          work("mine", lisiAi, [], { aiModel: opus }),
          work("group", { type: "group-ai" }, [], { aiModel: codex }),
        ]),
        requestedBy: LISI,
      });
      assert.deepStrictEqual(
        draft.tasks.map((task) => task.aiModel),
        [opus, undefined],
      );
      let version = 0;
      const edit = (memberId: LanGroupMemberId, tasks: ReadonlyArray<LanGroupDraftTask>) =>
        board
          .handleCommand(caller(groupId, memberId), {
            type: "draft.update",
            draftId: draft.id,
            expectedVersion: version,
            title: "Plan",
            subRequirements: [],
            tasks,
          })
          .pipe(Effect.tap(() => Effect.sync(() => version++)));
      const models = Effect.map(board.snapshot(groupId), (snapshot) =>
        snapshot.drafts
          .find((entry) => entry.id === draft.id)!
          .tasks.map((task) => task.aiModel ?? null),
      );

      // 李四 cannot pick for the group AI; the owner can.
      const forGroup = yield* Effect.flip(
        edit(LISI, [
          work("mine", lisiAi),
          work("group", { type: "group-ai" }, [], { aiModel: opus }),
        ]),
      );
      assert.strictEqual(forGroup.code, "forbidden");
      yield* edit(OWNER, [
        work("mine", lisiAi),
        work("group", { type: "group-ai" }, [], { aiModel: codex }),
      ]);
      // Left out, 李四's pick stays; sent back as it was, too.
      assert.deepStrictEqual(yield* models, [opus, codex]);
      yield* edit(OWNER, [
        work("mine", lisiAi, [], { aiModel: opus, title: "Renamed" }),
        work("group", { type: "group-ai" }),
      ]);
      assert.deepStrictEqual(yield* models, [opus, codex]);
      // The owner never picks for 李四's computer, and another AI does not inherit the pick.
      const forLisi = yield* Effect.flip(
        edit(OWNER, [
          work("mine", lisiAi, [], { aiModel: codex }),
          work("group", { type: "group-ai" }),
        ]),
      );
      assert.strictEqual(forLisi.code, "forbidden");
      yield* edit(OWNER, [
        work("mine", { type: "member-ai", memberId: OWNER }),
        work("group", { type: "group-ai" }, [], { aiModel: null }),
      ]);
      assert.deepStrictEqual(yield* models, [null, null]);
      yield* edit(LISI, [
        work("mine", lisiAi, [], { aiModel: opus }),
        work("group", { type: "group-ai" }),
      ]);

      yield* board.handleCommand(caller(groupId, OWNER), {
        type: "draft.confirm",
        draftId: draft.id,
        expectedVersion: version,
      });
      const { tasks } = yield* board.snapshot(groupId);
      assert.deepStrictEqual(
        tasks.map((task) => [task.title, task.aiModel]),
        [
          ["Task mine", opus],
          ["Task group", null],
        ],
      );
    }),
  );

  it.effect("offers AI work once its waits are done; a late report never reopens it", () =>
    Effect.gen(function* () {
      const { board, groupId, idOf } = yield* standalonePlan("ready");
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), []);
      const aiTask = yield* Effect.flip(
        board.handleCommand(caller(groupId, OWNER), {
          type: "task.complete",
          taskId: idOf("export"),
        }),
      );
      assert.strictEqual(aiTask.code, "invalid");
      const someoneElse = yield* Effect.flip(
        board.handleCommand(caller(groupId, LISI), {
          type: "task.complete",
          taskId: idOf("fields"),
        }),
      );
      assert.strictEqual(someoneElse.code, "forbidden");
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.complete",
        taskId: idOf("fields"),
      });
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), ["export"]);
      yield* board.applyProgress(groupId, idOf("export"), progress(0, "waiting-approval"));
      assert.strictEqual((yield* board.getTask(groupId, idOf("export"))).column, "todo");
      const started = yield* board.applyProgress(groupId, idOf("export"), progress(0, "started"));
      assert.strictEqual(started.column, "doing");
      // Nobody reviews a standalone task unless asked, so the AI finishing it is enough.
      const finished = yield* board.applyProgress(
        groupId,
        idOf("export"),
        progress(0, "awaiting-review", { branch: "lan/export", summary: "Added the export." }),
      );
      assert.strictEqual(finished.column, "done");
      assert.isNotNull(finished.completedAt);
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), ["tests"]);
      const late = yield* board.applyProgress(
        groupId,
        idOf("export"),
        progress(0, "pr-opened", { prUrl: "https://example.invalid/pull/42", checks: "passing" }),
      );
      assert.strictEqual(late.column, "done");
      assert.strictEqual(late.progress?.stage, "awaiting-review");
      assert.strictEqual(late.progress?.checks, "passing");
      assert.strictEqual(late.progress?.summary, "Added the export.");
    }),
  );

  it.effect("a task's own reviewer passes or returns it, and what waits on it goes on a pass", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("own-review");
      const req = yield* b.requirement(OWNER, "Release notes");
      // Directly under a requirement, its requester reviews it.
      const notes = yield* b.task(OWNER, "Write the notes", {
        requirementId: req,
        assignee: person(XIAOWANG),
      });
      const publish = yield* b.task(OWNER, "Publish", { requirementId: req, waitsOn: [notes] });
      assert.deepStrictEqual((yield* b.get(notes)).review, {
        mode: "reviewer",
        reviewer: person(OWNER),
      });
      const early = yield* Effect.flip(b.send(OWNER, { type: "review.pass", taskId: notes }));
      assert.strictEqual(early.code, "conflict");

      const complete = () => b.send(XIAOWANG, { type: "task.complete", taskId: notes });
      yield* complete();
      const delivered = yield* b.get(notes);
      assert.strictEqual(delivered.column, "review");
      assert.isNull(delivered.completedAt);
      assert.deepStrictEqual(yield* b.board.readyAiTasks(b.groupId), []);
      const { index } = yield* b.view;
      assert.deepStrictEqual(lanGroupTaskStatus(delivered, index), {
        type: "awaiting-review",
        by: person(OWNER),
        open: true,
      });

      const notReviewer = yield* Effect.flip(b.send(LISI, { type: "review.pass", taskId: notes }));
      assert.strictEqual(notReviewer.code, "forbidden");
      yield* b.send(OWNER, {
        type: "review.return",
        taskId: notes,
        reason: "The bug fixes are missing.",
      });
      const returned = yield* b.get(notes);
      assert.deepStrictEqual(
        [returned.column, returned.round, returned.roundKind, returned.returnReason],
        ["todo", 1, "returned", "The bug fixes are missing."],
      );
      yield* complete();
      // A pass given on the delivery that was sent back counts for nothing.
      const stale = yield* Effect.flip(
        b.send(OWNER, { type: "review.pass", taskId: notes, expectedRound: 0 }),
      );
      assert.strictEqual(stale.code, "conflict");
      yield* b.send(OWNER, { type: "review.pass", taskId: notes, expectedRound: 1 });
      assert.strictEqual((yield* b.get(notes)).column, "done");
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        [publish],
      );
      // Passing again only sends it out again.
      yield* b.send(OWNER, { type: "review.pass", taskId: notes });
    }),
  );

  it.effect("returning an AI's work starts its next round, asked for by the reviewer", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("ai-return");
      const tests = yield* b.task(XIAOWANG, "Add the tests", {
        assignee: { type: "member-ai", memberId: LISI },
        review: { mode: "reviewer", reviewer: person(LISI) },
      });
      yield* b.board.applyProgress(
        b.groupId,
        tests,
        progress(0, "awaiting-review", { prUrl: "https://example.invalid/pull/43" }),
      );
      assert.strictEqual((yield* b.get(tests)).column, "review");
      yield* b.send(LISI, {
        type: "review.return",
        taskId: tests,
        reason: "Amounts lose their decimals.",
      });
      const next = yield* b.get(tests);
      assert.deepStrictEqual(
        [next.column, next.round, next.progress?.round, next.progress?.stage, next.progress?.prUrl],
        ["todo", 1, 1, "offered", "https://example.invalid/pull/43"],
      );
      assert.strictEqual(yield* b.board.roundRequester(b.groupId, tests), LISI);
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        [tests],
      );
      // A report from the round that was sent back changes nothing.
      const stale = yield* b.board.applyProgress(b.groupId, tests, progress(0, "awaiting-review"));
      assert.strictEqual(stale.column, "todo");
    }),
  );

  it.effect("gives a sub-requirement's tasks one whole review that may send some back", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("whole-review");
      const req = yield* b.requirement(OWNER, "订单支持 Excel 导出");
      const exporting = yield* b.requirement(OWNER, "导出功能", {
        parentId: req,
        reviewer: person(LISI),
      });
      const launch = yield* b.requirement(OWNER, "上线", { parentId: req, waitsOn: [exporting] });
      const fields = yield* b.task(OWNER, "Fields", {
        requirementId: exporting,
        assignee: person(XIAOWANG),
      });
      const code = yield* b.task(OWNER, "Code", { requirementId: exporting });
      const tests = yield* b.task(OWNER, "Tests", {
        requirementId: exporting,
        assignee: { type: "member-ai", memberId: LISI },
      });
      const ship = yield* b.task(OWNER, "Ship", { requirementId: launch });
      for (const id of [fields, code, tests]) {
        assert.deepStrictEqual((yield* b.get(id)).review, { mode: "with-parent" });
      }
      // 上线 waits for 导出功能 to pass.
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id).toSorted(),
        [code, tests].toSorted(),
      );

      yield* b.send(XIAOWANG, { type: "task.complete", taskId: fields });
      yield* b.board.applyProgress(b.groupId, code, progress(0, "awaiting-review"));
      let view = yield* b.view;
      assert.deepStrictEqual(lanGroupTaskStatus(view.index.tasks.get(fields)!, view.index), {
        type: "awaiting-review",
        by: person(LISI),
        open: false,
      });
      const tooEarly = yield* Effect.flip(
        b.send(LISI, { type: "requirement.review", requirementId: exporting, returns: [] }),
      );
      assert.strictEqual(tooEarly.code, "conflict");
      yield* b.board.applyProgress(b.groupId, tests, progress(0, "awaiting-review"));
      view = yield* b.view;
      const rollup = lanGroupRollup(lanGroupRequirementTasks(req, view.index), view.index);
      assert.deepStrictEqual(
        [rollup.total, rollup.awaitingReview, rollup.blocked, rollup.column],
        [4, 3, 1, "doing"],
      );
      assert.deepStrictEqual(rollup.waitingOn, {
        type: "review",
        by: person(LISI),
        taskId: fields,
      });

      const notReviewer = yield* Effect.flip(
        b.send(XIAOWANG, { type: "requirement.review", requirementId: exporting, returns: [] }),
      );
      assert.strictEqual(notReviewer.code, "forbidden");
      const notInIt = yield* Effect.flip(
        b.send(LISI, {
          type: "requirement.review",
          requirementId: exporting,
          returns: [{ taskId: ship, reason: "Not yet." }],
        }),
      );
      assert.strictEqual(notInIt.code, "invalid");
      yield* b.send(LISI, {
        type: "requirement.review",
        requirementId: exporting,
        returns: [{ taskId: code, reason: "Amounts are rounded." }],
        expectedRound: 0,
      });
      view = yield* b.view;
      assert.deepStrictEqual(columnsOf(view.tasks), {
        Fields: "done",
        Code: "todo",
        Tests: "done",
        Ship: "todo",
      });
      assert.strictEqual(view.index.tasks.get(code)!.returnReason, "Amounts are rounded.");
      assert.strictEqual(yield* b.board.roundRequester(b.groupId, code), LISI);
      assert.strictEqual((yield* b.requirementOf(exporting)).reviewRound, 1);

      yield* b.board.applyProgress(b.groupId, code, progress(1, "awaiting-review"));
      const stale = yield* Effect.flip(
        b.send(LISI, {
          type: "requirement.review",
          requirementId: exporting,
          returns: [],
          expectedRound: 0,
        }),
      );
      assert.strictEqual(stale.code, "conflict");
      yield* b.send(LISI, {
        type: "requirement.review",
        requirementId: exporting,
        returns: [],
        expectedRound: 1,
      });
      assert.strictEqual((yield* b.get(code)).column, "done");
      // 导出功能 passed, so 上线 goes ahead.
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        [ship],
      );
    }),
  );

  it.effect("lets a task go once a task reviewed with it is delivered", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("same-unit");
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", { parentId: req, reviewer: person(LISI) });
      const first = yield* b.task(OWNER, "First", { requirementId: sub });
      const second = yield* b.task(OWNER, "Second", { requirementId: sub, waitsOn: [first] });
      yield* b.board.applyProgress(b.groupId, first, progress(0, "awaiting-review"));
      assert.strictEqual((yield* b.get(first)).column, "review");
      // Waiting for its review would wait for itself.
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        [second],
      );
    }),
  );

  it.effect("refuses waits that go round in a circle, reviews included", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("circles");
      const p = yield* b.task(OWNER, "P");
      const q = yield* b.task(OWNER, "Q", { waitsOn: [p] });
      const back = yield* Effect.flip(
        b.send(OWNER, { type: "task.setWaitsOn", taskId: p, waitsOn: [q] }),
      );
      assert.strictEqual(back.code, "conflict");
      assert.include(back.message, "circle");
      const self = yield* Effect.flip(
        b.send(OWNER, { type: "task.setWaitsOn", taskId: p, waitsOn: [p] }),
      );
      assert.strictEqual(self.code, "invalid");

      // M and N pass together in one whole review; T waits on N, so M cannot wait on T.
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", { parentId: req, reviewer: person(LISI) });
      const m = yield* b.task(OWNER, "M", { requirementId: sub });
      const n = yield* b.task(OWNER, "N", { requirementId: sub });
      const t = yield* b.task(OWNER, "T", { waitsOn: [n] });
      const viaReview = yield* Effect.flip(
        b.send(OWNER, { type: "task.setWaitsOn", taskId: m, waitsOn: [t] }),
      );
      assert.strictEqual(viaReview.code, "conflict");
      // Within the review, order is fine.
      yield* b.send(OWNER, { type: "task.setWaitsOn", taskId: m, waitsOn: [n] });

      const other = yield* b.requirement(OWNER, "Docs", { parentId: req, waitsOn: [sub] });
      const loop = yield* Effect.flip(
        b.send(OWNER, { type: "requirement.update", requirementId: sub, waitsOn: [other] }),
      );
      assert.strictEqual(loop.code, "conflict");
      const topLevel = yield* Effect.flip(
        b.send(OWNER, { type: "requirement.update", requirementId: req, waitsOn: [sub] }),
      );
      assert.strictEqual(topLevel.code, "invalid");
    }),
  );

  it.effect("never lets the one doing a task review it", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("self-review");
      const self = yield* Effect.flip(
        b.task(OWNER, "Notes", {
          assignee: person(XIAOWANG),
          review: { mode: "reviewer", reviewer: person(XIAOWANG) },
        }),
      );
      assert.strictEqual(self.code, "invalid");
      // A member and their AI are two different ones.
      const byOwnAi = yield* b.task(OWNER, "Notes", {
        assignee: person(XIAOWANG),
        review: { mode: "reviewer", reviewer: { type: "member-ai", memberId: XIAOWANG } },
      });
      const toReviewer = yield* Effect.flip(
        b.send(XIAOWANG, {
          type: "task.handToAi",
          taskId: byOwnAi,
          ai: { type: "member-ai", memberId: XIAOWANG },
          aiModel: null,
        }),
      );
      assert.strictEqual(toReviewer.code, "invalid");
      const none = yield* Effect.flip(
        b.task(OWNER, "Notes", {
          requirementId: yield* b.requirement(OWNER, "R"),
          review: { mode: "none" },
        }),
      );
      assert.strictEqual(none.code, "invalid");

      // Its requester doing it themselves: the requirement's owner reviews it instead.
      const req = yield* b.requirement(OWNER, "Release", { ownerId: LISI });
      const own = yield* b.task(OWNER, "Tag it", { requirementId: req, assignee: person(OWNER) });
      assert.deepStrictEqual((yield* b.get(own)).review, {
        mode: "reviewer",
        reviewer: person(LISI),
      });
      const sub = yield* b.requirement(OWNER, "Build", { parentId: req, reviewer: person(LISI) });
      const lisiTask = yield* b.task(OWNER, "Build it", {
        requirementId: sub,
        assignee: person(LISI),
      });
      // 李四 reviews the sub-requirement, so his own task there gets its own reviewer.
      assert.strictEqual((yield* b.get(lisiTask)).review.mode, "reviewer");
      const sub2 = yield* b.requirement(OWNER, "Docs", { parentId: req, reviewer: person(OWNER) });
      yield* b.task(OWNER, "Write docs", { requirementId: sub2, assignee: person(XIAOWANG) });
      const clash = yield* Effect.flip(
        b.send(OWNER, {
          type: "requirement.update",
          requirementId: sub2,
          reviewer: person(XIAOWANG),
        }),
      );
      assert.strictEqual(clash.code, "invalid");
    }),
  );

  it.effect("offers an AI the review once the work waits for it, and takes its verdict once", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("ai-review");
      const work = yield* b.task(XIAOWANG, "Export orders", {
        acceptanceCriteria: ["Amounts keep their decimals"],
        review: { mode: "reviewer", reviewer: { type: "member-ai", memberId: LISI } },
      });
      const jobTaskId = lanGroupReviewJobTaskId(work);
      const verdict = (round: number, value: "pass" | "return", reason = "") =>
        b.send(LISI, {
          type: "job.review",
          jobId: lanGroupJobId(jobTaskId, round),
          verdict: value,
          reason,
        });
      assert.deepStrictEqual(yield* b.board.readyAiReviews(b.groupId), []);
      yield* b.board.applyProgress(
        b.groupId,
        work,
        progress(0, "awaiting-review", { branch: "t3/x" }),
      );
      const [ready] = yield* b.board.readyAiReviews(b.groupId);
      assert.deepStrictEqual(
        [ready?.jobTaskId, ready?.round, ready?.reviewer, ready?.requestedBy, ready?.items.length],
        [jobTaskId, 0, { type: "member-ai", memberId: LISI }, XIAOWANG, 1],
      );
      assert.deepStrictEqual(yield* b.board.jobAssignee(b.groupId, jobTaskId), {
        type: "member-ai",
        memberId: LISI,
      });
      // Not before its AI is at it.
      assert.strictEqual((yield* Effect.flip(verdict(0, "pass"))).code, "conflict");
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(0, "started"));
      assert.strictEqual((yield* Effect.flip(verdict(0, "return"))).code, "invalid");
      yield* verdict(0, "return", "Amounts are rounded.");
      const returned = yield* b.get(work);
      assert.deepStrictEqual(
        [returned.column, returned.round, returned.returnReason, returned.reviewRound],
        ["todo", 1, "Amounts are rounded.", 1],
      );
      // Who asked for the work asks for its next round.
      assert.strictEqual(yield* b.board.roundRequester(b.groupId, work), XIAOWANG);
      assert.strictEqual((yield* Effect.flip(verdict(0, "pass"))).code, "conflict");

      yield* b.board.applyProgress(b.groupId, work, progress(1, "awaiting-review"));
      assert.strictEqual((yield* b.board.readyAiReviews(b.groupId))[0]?.round, 1);
      // Its run failing waits for a person; the requester or the owner may settle it instead.
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(1, "failed"));
      assert.deepStrictEqual(yield* b.board.readyAiReviews(b.groupId), []);
      const stranger = yield* Effect.flip(b.send(ZHAO, { type: "review.pass", taskId: work }));
      assert.strictEqual(stranger.code, "forbidden");
      yield* b.send(XIAOWANG, { type: "review.pass", taskId: work });
      assert.strictEqual((yield* b.get(work)).column, "done");
    }),
  );

  it.effect("offers a whole review to an AI, and a new reviewer gets a new round", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("ai-whole-review");
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", {
        parentId: req,
        reviewer: { type: "group-ai" },
      });
      const a = yield* b.task(OWNER, "A", {
        requirementId: sub,
        assignee: { type: "member-ai", memberId: LISI },
      });
      const c = yield* b.task(OWNER, "C", { requirementId: sub, assignee: person(XIAOWANG) });
      yield* b.board.applyProgress(b.groupId, a, progress(0, "awaiting-review"));
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: c });
      const jobTaskId = lanGroupReviewJobTaskId(sub);
      const [ready] = yield* b.board.readyAiReviews(b.groupId);
      assert.deepStrictEqual(
        [ready?.jobTaskId, ready?.round, ready?.title, ready?.requirement, ready?.items.length],
        [jobTaskId, 0, "Code", "Export", 2],
      );

      // 张三 hands the review to 李四's AI: the group AI's job no longer counts.
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(0, "started"));
      yield* b.send(OWNER, {
        type: "requirement.update",
        requirementId: sub,
        reviewer: { type: "member-ai", memberId: XIAOWANG },
      });
      const stale = yield* Effect.flip(
        b.send(OWNER, {
          type: "job.review",
          jobId: lanGroupJobId(jobTaskId, 0),
          verdict: "pass",
          reason: "",
        }),
      );
      assert.strictEqual(stale.code, "conflict");
      const [next] = yield* b.board.readyAiReviews(b.groupId);
      assert.deepStrictEqual(
        [next?.round, next?.reviewer],
        [1, { type: "member-ai", memberId: XIAOWANG }],
      );
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(1, "started"));
      yield* b.send(XIAOWANG, {
        type: "job.review",
        jobId: lanGroupJobId(jobTaskId, 1),
        verdict: "return",
        reason: "Both need tests.",
      });
      const view = yield* b.view;
      assert.deepStrictEqual(columnsOf(view.tasks), { A: "todo", C: "todo" });
      assert.strictEqual((yield* b.requirementOf(sub)).reviewRound, 2);
    }),
  );

  it.effect("lets the owner settle a review whose person left the group", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("reviewer-left");
      const notes = yield* b.task(LISI, "Write the release notes", {
        assignee: person(XIAOWANG),
        review: { mode: "reviewer", reviewer: person(ZHAO) },
      });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: notes });
      const pass = () => b.send(OWNER, { type: "review.pass", taskId: notes });
      assert.strictEqual((yield* Effect.flip(pass())).code, "forbidden");
      left.add(ZHAO);
      yield* pass().pipe(Effect.ensuring(Effect.sync(() => left.delete(ZHAO))));
      assert.strictEqual((yield* b.get(notes)).column, "done");
    }),
  );

  it.effect("never passes reviewed work by taking its review away", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("no-silent-pass");
      const notes = yield* b.task(OWNER, "Notes", {
        assignee: person(XIAOWANG),
        review: { mode: "reviewer", reviewer: person(LISI) },
      });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: notes });
      const unreview = yield* Effect.flip(
        b.send(OWNER, { type: "task.setReview", taskId: notes, review: { mode: "none" } }),
      );
      assert.strictEqual(unreview.code, "conflict");
      const archive = yield* Effect.flip(
        b.board.changeTask(
          caller(b.groupId, OWNER),
          notes,
          { kind: "delete" },
          {
            offered: false,
            accepted: false,
          },
        ),
      );
      assert.strictEqual(archive.code, "conflict");
      // Someone else may review it instead; it still waits for a verdict.
      yield* b.send(OWNER, {
        type: "task.setReview",
        taskId: notes,
        review: { mode: "reviewer", reviewer: person(OWNER) },
      });
      const after = yield* b.get(notes);
      assert.deepStrictEqual([after.column, after.reviewRound], ["review", 1]);

      // Its requirement cannot go either while work under it waits for review.
      const req = yield* b.requirement(OWNER, "Export");
      const code = yield* b.task(OWNER, "Code", { requirementId: req, assignee: person(LISI) });
      yield* b.send(LISI, { type: "task.complete", taskId: code });
      const whole = yield* Effect.flip(
        b.send(OWNER, { type: "requirement.archive", requirementId: req }),
      );
      assert.strictEqual(whole.code, "conflict");
      assert.strictEqual((yield* b.get(code)).column, "review");
    }),
  );

  it.effect("archives and restores tasks; a restored AI round goes through the usual offer", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("archive-task");
      const task = yield* b.task(XIAOWANG, "Faster writer", {
        assignee: { type: "member-ai", memberId: LISI },
      });
      const after = yield* b.task(XIAOWANG, "After it", { waitsOn: [task] });
      const del = (taskId: LanGroupTaskId, memberId = XIAOWANG) =>
        b.board.changeTask(
          caller(b.groupId, memberId),
          taskId,
          { kind: "delete" },
          {
            offered: true,
            accepted: false,
          },
        );
      const waited = yield* Effect.flip(del(task));
      assert.include(waited.message, '"After it" waits on this task');
      yield* del(after);
      const archived = yield* del(task);
      assert.isNotNull(archived.archivedAt);
      assert.deepStrictEqual(yield* b.board.readyAiTasks(b.groupId), []);
      const stranger = yield* Effect.flip(b.send(ZHAO, { type: "task.restore", taskId: task }));
      assert.strictEqual(stranger.code, "forbidden");
      yield* b.send(OWNER, { type: "task.restore", taskId: task });
      const restored = yield* b.get(task);
      // Its old offer was withdrawn; the next round is offered and judged as asked by the restorer.
      assert.deepStrictEqual(
        [restored.archivedAt, restored.round, restored.roundKind, restored.id],
        [null, 1, "retry", task],
      );
      assert.strictEqual(yield* b.board.roundRequester(b.groupId, task), OWNER);
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((entry) => entry.id),
        [task],
      );
      // A failed round stays failed; a person retries it.
      yield* b.board.applyProgress(b.groupId, task, progress(1, "failed"));
      yield* b.send(XIAOWANG, { type: "task.remove", taskId: task });
      yield* b.send(XIAOWANG, { type: "task.restore", taskId: task });
      const stillFailed = yield* b.get(task);
      assert.deepStrictEqual([stillFailed.round, stillFailed.progress?.stage], [1, "failed"]);
    }),
  );

  it.effect("archives a requirement with everything under it, and restores it", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("archive-requirement");
      const req = yield* b.requirement(LISI, "Export");
      const sub = yield* b.requirement(LISI, "Code", { parentId: req });
      const code = yield* b.task(LISI, "Code it", { requirementId: sub });
      const outside = yield* b.task(LISI, "Docs", { waitsOn: [code] });
      const waited = yield* Effect.flip(
        b.send(LISI, { type: "requirement.archive", requirementId: req }),
      );
      assert.include(waited.message, '"Docs"');
      yield* b.send(LISI, { type: "task.setWaitsOn", taskId: outside, waitsOn: [] });
      const stranger = yield* Effect.flip(
        b.send(XIAOWANG, { type: "requirement.archive", requirementId: req }),
      );
      assert.strictEqual(stranger.code, "forbidden");
      yield* b.send(LISI, { type: "requirement.archive", requirementId: req });
      assert.deepStrictEqual(
        (yield* b.board.readyAiTasks(b.groupId)).map((entry) => entry.id),
        [outside],
      );
      const view = yield* b.view;
      assert.deepStrictEqual(lanGroupTaskStatus(view.index.tasks.get(code)!, view.index), {
        type: "archived",
      });
      const taskFirst = yield* Effect.flip(b.send(LISI, { type: "task.restore", taskId: code }));
      assert.strictEqual(taskFirst.code, "conflict");
      const subFirst = yield* Effect.flip(
        b.send(LISI, { type: "requirement.restore", requirementId: sub }),
      );
      assert.include(subFirst.message, "Restore its requirement first");
      yield* b.send(OWNER, { type: "requirement.restore", requirementId: req });
      const back = yield* b.get(code);
      assert.deepStrictEqual([back.round, back.archivedAt], [1, null]);
      assert.include(
        (yield* b.board.readyAiTasks(b.groupId)).map((entry) => entry.id),
        code,
      );
    }),
  );

  it.effect("keeps doc links on requirements and tasks; children see their ancestors'", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("doc-links");
      const req = yield* b.requirement(OWNER, "订单支持 Excel 导出");
      const sub = yield* b.requirement(OWNER, "导出功能", { parentId: req });
      const task = yield* b.task(OWNER, "Code it", { requirementId: sub });
      const add = (
        memberId: LanGroupMemberId,
        target: Parameters<typeof lanGroupInheritedDocLinks>[0],
        title: string,
        maintainerId?: LanGroupMemberId,
      ) =>
        b.send(memberId, {
          type: "docLink.add",
          target,
          title,
          url: `https://feishu.example/docs/${encodeURIComponent(title)}`,
          ...(maintainerId === undefined ? {} : { maintainerId }),
        });
      const prd = yield* add(OWNER, { type: "requirement", requirementId: req }, "需求文档");
      yield* add(OWNER, { type: "requirement", requirementId: sub }, "接口设计", LISI);
      yield* add(OWNER, { type: "task", taskId: task }, "测试用例");
      const stranger = yield* Effect.flip(add(ZHAO, { type: "task", taskId: task }, "Mine"));
      assert.strictEqual(stranger.code, "forbidden");
      const notMember = yield* Effect.flip(
        add(OWNER, { type: "task", taskId: task }, "Theirs", LanGroupMemberId.make("member-gone")),
      );
      assert.strictEqual(notMember.code, "invalid");

      const view = yield* b.view;
      assert.deepStrictEqual(
        view.index.tasks.get(task)!.docLinks.map((link) => [link.title, link.maintainerId]),
        [["测试用例", OWNER]],
      );
      assert.deepStrictEqual(
        lanGroupInheritedDocLinks({ type: "task", taskId: task }, view.index).map((entry) => [
          entry.link.title,
          entry.from,
        ]),
        [
          ["需求文档", { type: "requirement", requirementId: req }],
          ["接口设计", { type: "requirement", requirementId: sub }],
        ],
      );
      yield* b.send(OWNER, {
        type: "docLink.remove",
        target: { type: "requirement", requirementId: req },
        docLinkId: prd.docLinkId!,
      });
      assert.deepStrictEqual((yield* b.requirementOf(req)).docLinks, []);
      // Only http(s) links make it into a command at all.
      const decode = Schema.decodeUnknownExit(LanGroupCommand);
      const command = (url: string) => ({
        type: "docLink.add",
        target: { type: "task", taskId: task },
        title: "Doc",
        url,
      });
      assert.strictEqual(decode(command("javascript:alert(1)"))._tag, "Failure");
      assert.strictEqual(decode(command("ftp://files.example/a"))._tag, "Failure");
      assert.strictEqual(decode(command("https://feishu.example/docx/1"))._tag, "Success");
    }),
  );

  it.effect("orders tasks within their parent and moves them with what their AI handed out", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("order-move");
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", { parentId: req, reviewer: person(LISI) });
      const [a, c, d] = [
        yield* b.task(OWNER, "A"),
        yield* b.task(OWNER, "C"),
        yield* b.task(OWNER, "D"),
      ];
      yield* b.send(OWNER, { type: "task.reorder", taskId: d, afterId: null });
      yield* b.send(OWNER, { type: "task.reorder", taskId: a, afterId: c });
      const orderOf = Effect.gen(function* () {
        const { tasks } = yield* b.board.snapshot(b.groupId);
        return tasks
          .filter((task) => task.requirementId === null)
          .toSorted((x, y) => x.order - y.order)
          .map((task) => task.title);
      });
      assert.deepStrictEqual(yield* orderOf, ["D", "C", "A"]);
      const elsewhere = yield* Effect.flip(
        b.send(OWNER, { type: "task.reorder", taskId: a, afterId: "task:missing" as never }),
      );
      assert.strictEqual(elsewhere.code, "invalid");

      // C's AI hands out a part; both move into 代码 and review with it there.
      yield* b.board.applyProgress(b.groupId, c, progress(0, "started"));
      const part = (yield* b.send(OWNER, {
        type: "job.delegate",
        parentJobId: lanGroupJobId(c, 0),
        callId: "part",
        assignee: { type: "member-ai", memberId: LISI },
        title: "Part",
        details: "",
        acceptanceCriteria: [],
        afterParent: false,
      })).taskIds![0]!;
      const handedOut = yield* Effect.flip(
        b.send(OWNER, { type: "task.move", taskId: part, requirementId: req }),
      );
      assert.strictEqual(handedOut.code, "invalid");
      yield* b.send(OWNER, { type: "task.move", taskId: c, requirementId: sub });
      const moved = yield* b.get(c);
      assert.deepStrictEqual([moved.requirementId, moved.review], [sub, { mode: "with-parent" }]);
      assert.strictEqual((yield* b.get(part)).requirementId, sub);
      // Back out on its own, it needs no review; a task left under a requirement does.
      yield* b.send(OWNER, { type: "task.move", taskId: a, requirementId: req });
      assert.deepStrictEqual((yield* b.get(a)).review, {
        mode: "reviewer",
        reviewer: person(OWNER),
      });
      const notTheirs = yield* Effect.flip(
        b.send(XIAOWANG, { type: "task.move", taskId: d, requirementId: req }),
      );
      assert.strictEqual(notTheirs.code, "forbidden");
    }),
  );

  it.effect("lets a requirement's requester, owner and the group owner edit it", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("edit-requirement");
      const req = yield* b.requirement(LISI, "Export", {
        ownerId: XIAOWANG,
        defaultAssignee: { type: "member-ai", memberId: LISI },
      });
      const requirement = yield* b.requirementOf(req);
      assert.deepStrictEqual(
        [requirement.requestedBy, requirement.ownerId, requirement.reviewer],
        [LISI, XIAOWANG, person(LISI)],
      );
      // Its owner adds a sub-requirement and a task; the default assignee takes it.
      const sub = yield* b.requirement(XIAOWANG, "Code", { parentId: req });
      const task = yield* b.send(XIAOWANG, {
        type: "task.create",
        title: "Code it",
        details: "",
        acceptanceCriteria: [],
        waitsOn: [],
        requirementId: req,
      });
      assert.deepStrictEqual((yield* b.get(task.taskIds![0]!)).assignee, {
        type: "member-ai",
        memberId: LISI,
      });
      const noDefault = yield* Effect.flip(
        b.send(XIAOWANG, {
          type: "task.create",
          title: "Code it",
          details: "",
          acceptanceCriteria: [],
          waitsOn: [],
          requirementId: sub,
        }),
      );
      assert.strictEqual(noDefault.code, "invalid");
      const stranger = yield* Effect.flip(b.task(ZHAO, "Mine", { requirementId: req }));
      assert.strictEqual(stranger.code, "forbidden");
      const renameByStranger = yield* Effect.flip(
        b.send(ZHAO, { type: "requirement.update", requirementId: req, title: "Mine" }),
      );
      assert.strictEqual(renameByStranger.code, "forbidden");
      yield* b.send(OWNER, { type: "requirement.update", requirementId: req, title: "导出" });
      assert.strictEqual((yield* b.requirementOf(req)).title, "导出");
      const deep = yield* Effect.flip(b.requirement(OWNER, "Deeper", { parentId: sub }));
      assert.strictEqual(deep.code, "invalid");
      const second = yield* b.requirement(OWNER, "Second");
      yield* b.send(OWNER, { type: "requirement.reorder", requirementId: second, afterId: null });
      assert.deepStrictEqual(
        [(yield* b.requirementOf(second)).order, (yield* b.requirementOf(req)).order],
        [0, 1],
      );
    }),
  );

  it.effect("starts a new review round when what an open review settles changes", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("review-set");
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", {
        parentId: req,
        reviewer: { type: "group-ai" },
      });
      const a = yield* b.task(OWNER, "A", { requirementId: sub, assignee: person(XIAOWANG) });
      const later = yield* b.task(OWNER, "B", {
        requirementId: sub,
        assignee: person(XIAOWANG),
        review: { mode: "reviewer", reviewer: person(LISI) },
      });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: a });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: later });
      const jobTaskId = lanGroupReviewJobTaskId(sub);
      const [offered] = yield* b.board.readyAiReviews(b.groupId);
      assert.deepStrictEqual([offered?.round, offered?.items.map((t) => t.id)], [0, [a]]);
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(0, "started"));
      // B joins the whole review while the AI checks only A.
      yield* b.send(OWNER, {
        type: "task.setReview",
        taskId: later,
        review: { mode: "with-parent" },
      });
      assert.strictEqual((yield* b.requirementOf(sub)).reviewRound, 1);
      const stale = yield* Effect.flip(
        b.send(OWNER, {
          type: "job.review",
          jobId: lanGroupJobId(jobTaskId, 0),
          verdict: "pass",
          reason: "",
        }),
      );
      assert.strictEqual(stale.code, "conflict");
      assert.deepStrictEqual(
        [(yield* b.get(a)).column, (yield* b.get(later)).column],
        ["review", "review"],
      );
      const [next] = yield* b.board.readyAiReviews(b.groupId);
      assert.deepStrictEqual([next?.round, next?.items.length], [1, 2]);
    }),
  );

  it.effect("never completes delivered work by changing how it is reviewed", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("review-mode");
      const parent = yield* b.task(OWNER, "Parent", {
        review: { mode: "reviewer", reviewer: person(OWNER) },
      });
      yield* b.board.applyProgress(b.groupId, parent, progress(0, "started"));
      const child = (yield* b.send(OWNER, {
        type: "job.delegate",
        parentJobId: lanGroupJobId(parent, 0),
        callId: "child",
        assignee: person(LISI),
        title: "Child",
        details: "",
        acceptanceCriteria: [],
        afterParent: false,
      })).taskIds![0]!;
      assert.deepStrictEqual((yield* b.get(child)).review, { mode: "with-parent" });
      yield* b.send(LISI, { type: "task.complete", taskId: child });
      assert.strictEqual((yield* b.get(child)).column, "review");
      const none = yield* Effect.flip(
        b.send(OWNER, { type: "task.setReview", taskId: parent, review: { mode: "none" } }),
      );
      assert.strictEqual(none.code, "conflict");
      assert.strictEqual((yield* b.get(child)).column, "review");
    }),
  );

  it.effect("moves an AI round that came to wait on something to its next round", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("late-wait");
      const first = yield* b.task(OWNER, "First", { assignee: person(XIAOWANG) });
      const ai = yield* b.task(OWNER, "AI work");
      assert.include(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        ai,
      );
      yield* b.send(OWNER, { type: "task.setWaitsOn", taskId: ai, waitsOn: [first] });
      const moved = yield* b.get(ai);
      assert.deepStrictEqual([moved.round, moved.roundKind], [1, "first"]);
      assert.notInclude(
        (yield* b.board.readyAiTasks(b.groupId)).map((task) => task.id),
        ai,
      );
      // Its sub-requirement coming to wait on another moves it on as well.
      const req = yield* b.requirement(OWNER, "Export");
      const one = yield* b.requirement(OWNER, "One", { parentId: req });
      const two = yield* b.requirement(OWNER, "Two", { parentId: req });
      yield* b.task(OWNER, "One task", { requirementId: one, assignee: person(XIAOWANG) });
      const later = yield* b.task(OWNER, "Two task", { requirementId: two });
      yield* b.send(OWNER, { type: "requirement.update", requirementId: two, waitsOn: [one] });
      assert.strictEqual((yield* b.get(later)).round, 1);
    }),
  );

  it.effect("restores a handed-out task as asked for by the one who restores it", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("restore-origin");
      const parent = yield* b.task(LISI, "Parent");
      yield* b.board.applyProgress(b.groupId, parent, progress(0, "started"));
      const child = (yield* b.send(OWNER, {
        type: "job.delegate",
        parentJobId: lanGroupJobId(parent, 0),
        callId: "child",
        assignee: { type: "member-ai", memberId: LISI },
        title: "Child",
        details: "",
        acceptanceCriteria: [],
        afterParent: false,
      })).taskIds![0]!;
      yield* b.board.changeTask(
        caller(b.groupId, OWNER),
        child,
        { kind: "delete" },
        {
          offered: false,
          accepted: false,
        },
      );
      // The group owner restores it; 李四 asked for the work it came from.
      yield* b.send(OWNER, { type: "task.restore", taskId: child });
      const restored = yield* b.get(child);
      assert.deepStrictEqual([restored.round, restored.roundKind], [1, "retry"]);
      assert.strictEqual(yield* b.board.roundRequester(b.groupId, child), OWNER);
    }),
  );

  it.effect("refuses a restore that would have the doer review their own work", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("restore-self-review");
      const task = yield* b.task(OWNER, "Notes", {
        assignee: person(XIAOWANG),
        review: { mode: "reviewer", reviewer: person(LISI) },
      });
      yield* b.board.changeTask(
        caller(b.groupId, OWNER),
        task,
        { kind: "delete" },
        {
          offered: false,
          accepted: false,
        },
      );
      // Archived, its reviewer changes to the one who does it (an old row, say).
      const sql = yield* SqlClient.SqlClient;
      const selfReview = `{"mode":"reviewer","reviewer":{"type":"member","memberId":"${XIAOWANG}"}}`;
      yield* sql`UPDATE lan_group_tasks SET review = ${selfReview} WHERE task_id = ${task}`;
      const refused = yield* Effect.flip(b.send(OWNER, { type: "task.restore", taskId: task }));
      assert.strictEqual(refused.code, "invalid");
      assert.isNotNull((yield* b.get(task)).archivedAt);
    }),
  );

  it.effect("never lets a stand-in reviewer settle work they did themselves", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("stand-in");
      // The owner did it; its AI reviewer failed, and the owner may stand in for it.
      const own = yield* b.task(LISI, "Own", {
        assignee: person(OWNER),
        review: { mode: "reviewer", reviewer: { type: "group-ai" } },
      });
      yield* b.send(OWNER, { type: "task.complete", taskId: own });
      const refused = yield* Effect.flip(b.send(OWNER, { type: "review.pass", taskId: own }));
      assert.strictEqual(refused.code, "forbidden");
      assert.include(refused.message, '"Own"');
      // Its requester, who did not do it, may.
      yield* b.send(LISI, { type: "review.pass", taskId: own });
      assert.strictEqual((yield* b.get(own)).column, "done");

      const req = yield* b.requirement(XIAOWANG, "Export");
      const sub = yield* b.requirement(XIAOWANG, "Code", {
        parentId: req,
        reviewer: { type: "group-ai" },
      });
      const mine = yield* b.task(XIAOWANG, "Mine", {
        requirementId: sub,
        assignee: person(XIAOWANG),
      });
      const theirs = yield* b.task(XIAOWANG, "Theirs", {
        requirementId: sub,
        assignee: person(LISI),
      });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: mine });
      yield* b.send(LISI, { type: "task.complete", taskId: theirs });
      const whole = yield* Effect.flip(
        b.send(XIAOWANG, { type: "requirement.review", requirementId: sub, returns: [] }),
      );
      assert.strictEqual(whole.code, "forbidden");
      assert.include(whole.message, '"Mine"');
      yield* b.send(OWNER, { type: "requirement.review", requirementId: sub, returns: [] });
      assert.strictEqual((yield* b.get(mine)).column, "done");
    }),
  );

  it.effect("refuses a task that waits on itself, from a draft too", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-self-wait");
      const draft = yield* board.createDraft(
        groupId,
        draftOf([work("a", { type: "group-ai" }, ["a"])]),
      );
      const error = yield* Effect.flip(
        board.handleCommand(caller(groupId, OWNER), { type: "draft.confirm", draftId: draft.id }),
      );
      assert.include(error.message, "circle");
      assert.deepStrictEqual((yield* board.snapshot(groupId)).tasks, []);
    }),
  );

  it.effect("lets an AI reviewer send back only some items", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("ai-partial");
      const req = yield* b.requirement(OWNER, "Export");
      const sub = yield* b.requirement(OWNER, "Code", {
        parentId: req,
        reviewer: { type: "group-ai" },
      });
      const a = yield* b.task(OWNER, "A", { requirementId: sub, assignee: person(XIAOWANG) });
      const c = yield* b.task(OWNER, "C", { requirementId: sub, assignee: person(LISI) });
      yield* b.send(XIAOWANG, { type: "task.complete", taskId: a });
      yield* b.send(LISI, { type: "task.complete", taskId: c });
      const jobTaskId = lanGroupReviewJobTaskId(sub);
      yield* b.board.applyReviewProgress(b.groupId, jobTaskId, progress(0, "started"));
      const notAnItem = yield* Effect.flip(
        b.send(OWNER, {
          type: "job.review",
          jobId: lanGroupJobId(jobTaskId, 0),
          verdict: "return",
          reason: "",
          returns: [{ taskId: "task:missing" as LanGroupTaskId, reason: "No." }],
        }),
      );
      assert.strictEqual(notAnItem.code, "invalid");
      yield* b.send(OWNER, {
        type: "job.review",
        jobId: lanGroupJobId(jobTaskId, 0),
        verdict: "return",
        reason: "",
        returns: [{ taskId: c, reason: "Needs tests." }],
      });
      const back = yield* b.get(c);
      assert.deepStrictEqual(
        [(yield* b.get(a)).column, back.column, back.returnReason],
        ["done", "todo", "Needs tests."],
      );
    }),
  );

  it.effect("creates nothing twice when a create is retried with its request id", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("retry-create");
      const as = { ...caller(b.groupId, OWNER), requestId: "req-1" };
      const create = {
        type: "requirement.create",
        parentId: null,
        title: "Export",
        details: "",
      } as const;
      const first = yield* b.board.handleCommand(as, create);
      const again = yield* b.board.handleCommand(as, create);
      assert.strictEqual(again.requirementId, first.requirementId);
      const task = {
        type: "task.create",
        title: "T",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "group-ai" },
        waitsOn: [],
      } as const;
      const t1 = yield* b.board.handleCommand({ ...as, requestId: "req-2" }, task);
      const t2 = yield* b.board.handleCommand({ ...as, requestId: "req-2" }, task);
      assert.deepStrictEqual(t2.taskIds, t1.taskIds);
      const link = {
        type: "docLink.add",
        target: { type: "requirement", requirementId: first.requirementId! },
        title: "Doc",
        url: "https://example.invalid/doc",
      } as const;
      const l1 = yield* b.board.handleCommand({ ...as, requestId: "req-3" }, link);
      const l2 = yield* b.board.handleCommand({ ...as, requestId: "req-3" }, link);
      assert.strictEqual(l2.docLinkId, l1.docLinkId);
      const view = yield* b.board.snapshot(b.groupId);
      assert.deepStrictEqual(
        [view.requirements.length, view.tasks.length, view.requirements[0]?.docLinks.length],
        [1, 1, 1],
      );
    }),
  );

  it.effect("puts a single task for someone's AI straight onto the board", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-single");
      const task = yield* board.createTask(groupId, {
        title: "Fix the CSV header",
        details: "The header row is missing.",
        acceptanceCriteria: ["The header row is there"],
        assignee: { type: "member-ai", memberId: LISI },
        requestedBy: XIAOWANG,
        sourceMessageId: null,
      });
      assert.deepStrictEqual(
        [task.column, task.requirementId, task.review],
        ["todo", null, { mode: "none" }],
      );
      assert.deepStrictEqual(yield* board.getTask(groupId, task.id), task);
      const missing = yield* Effect.flip(board.getTask(groupId, "task:missing" as never));
      assert.strictEqual(missing.code, "not-found");
      const elsewhere = yield* Effect.flip(board.getTask(LanGroupId.make("group-other"), task.id));
      assert.strictEqual(elsewhere.code, "not-found");
    }),
  );

  it.effect("lets any member put a task on the board, with files, after another one", () =>
    Effect.gen(function* () {
      const b = yield* onBoard("create");
      const first = yield* b.task(XIAOWANG, " Ship the export ", { attachmentIds: [SHEET.id] });
      const created = yield* b.get(first);
      assert.deepStrictEqual(
        [created.title, created.requestedBy, created.roundKind, created.attachments],
        ["Ship the export", XIAOWANG, "first", [SHEET]],
      );
      const after = yield* b.task(LISI, "After", { assignee: person(XIAOWANG), waitsOn: [first] });
      assert.deepStrictEqual((yield* b.get(after)).waitsOn, [first]);
      for (const fields of [
        { assignee: { type: "member-ai" as const, memberId: ZHAO } },
        { waitsOn: ["task:missing" as LanGroupTaskId] },
        { title: " " },
      ]) {
        assert.strictEqual((yield* Effect.flip(b.task(LISI, "X", fields))).code, "invalid");
      }
      const noFile = yield* Effect.flip(
        b.task(LISI, "X", { attachmentIds: ["att-gone" as never] }),
      );
      assert.strictEqual(noFile.code, "not-found");
    }),
  );

  it.effect("gives a draft's work the files its asker sent with the message", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-draft-files");
      const draft = yield* board.createDraft(groupId, {
        ...draftOf([work("fix", { type: "group-ai" })], "Fix the export"),
        sourceMessageId: "msg-plan" as LanGroupMessageId,
      });
      yield* board.handleCommand(caller(groupId, OWNER), {
        type: "draft.confirm",
        draftId: draft.id,
      });
      const { tasks } = yield* board.snapshot(groupId);
      assert.deepStrictEqual(
        tasks.map((task) => [task.title, task.attachments?.map((file) => file.id)]),
        [["Task fix", [SHEET.id]]],
      );
    }),
  );

  it.effect("publishes changes in the order they were saved", () =>
    Effect.gen(function* () {
      const { board, groupId, idOf } = yield* standalonePlan("order");
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.complete",
        taskId: idOf("fields"),
      });
      const exportId = idOf("export");
      const firstPublishing = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      beforePublish = (event) =>
        event.type === "task.upserted" &&
        event.task.id === exportId &&
        event.task.column === "doing"
          ? Deferred.succeed(firstPublishing, undefined).pipe(
              Effect.andThen(Deferred.await(releaseFirst)),
            )
          : Effect.void;
      const started = yield* Effect.forkChild(
        board.applyProgress(groupId, exportId, progress(0, "started")),
      );
      yield* Deferred.await(firstPublishing);
      const finished = yield* Effect.forkChild(
        board.applyProgress(groupId, exportId, progress(0, "awaiting-review")),
      );
      // Room for the later change to overtake the earlier one's delivery, if it can; the
      // in-memory database answers without waiting, so yielding is enough.
      for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
      yield* Deferred.succeed(releaseFirst, undefined);
      yield* Fiber.join(started);
      yield* Fiber.join(finished);
      beforePublish = () => Effect.void;
      const columns = published.flatMap(({ event }) =>
        event.type === "task.upserted" && event.task.id === exportId ? [event.task.column] : [],
      );
      assert.strictEqual(columns.at(-1), "done");
    }),
  );

  it.effect("delivers a confirmed plan when the owner confirms again after delivery failed", () =>
    TestClock.withLive(
      Effect.gen(function* () {
        const board = yield* LanGroupBoard;
        const groupId = LanGroupId.make("group-undelivered");
        const draft = yield* board.createDraft(groupId, EXCEL_DRAFT);
        beforePublish = () => Effect.fail(new LanGroupError({ message: "Delivery failed." }));
        const failed = yield* Effect.flip(
          board.handleCommand(caller(groupId, OWNER), { type: "draft.confirm", draftId: draft.id }),
        );
        beforePublish = () => Effect.void;
        assert.strictEqual(failed.message, "Delivery failed.");

        const before = published.length;
        yield* board.handleCommand(caller(groupId, OWNER), {
          type: "draft.confirm",
          draftId: draft.id,
        });
        const events = published.slice(before).map(({ event }) => event);
        assert.strictEqual(events.filter((event) => event.type === "task.upserted").length, 4);
        assert.isTrue(
          events.some(
            (event) => event.type === "draft.upserted" && event.draft.status === "confirmed",
          ),
        );
        assert.strictEqual((yield* board.snapshot(groupId)).tasks.length, 4);
      }),
    ),
  );

  it.effect("hands a person's task to their own AI with the model they picked", () =>
    Effect.gen(function* () {
      const { board, groupId, idOf } = yield* standalonePlan("to-my-ai");
      const handOver = (memberId: LanGroupMemberId) =>
        board.handleCommand(caller(groupId, memberId), {
          type: "task.assignToMyAi",
          taskId: idOf("fields"),
          aiModel: { instanceId: "codex", model: "gpt-5" } as never,
        });
      const notMine = yield* Effect.flip(handOver(LISI));
      assert.strictEqual(notMine.code, "forbidden");
      yield* handOver(XIAOWANG);
      const fields = yield* board.getTask(groupId, idOf("fields"));
      assert.deepStrictEqual(fields.assignee, { type: "member-ai", memberId: XIAOWANG });
      assert.deepStrictEqual(fields.aiModel, { instanceId: "codex", model: "gpt-5" } as never);
      assert.strictEqual(fields.column, "todo");
      // Its own owner asked for it, so the AI takes it as theirs.
      assert.strictEqual(yield* board.roundRequester(groupId, fields.id), XIAOWANG);
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), ["fields"]);
      // It is the AI's now, so the person no longer completes it by hand.
      const byHand = yield* Effect.flip(
        board.handleCommand(caller(groupId, XIAOWANG), {
          type: "task.complete",
          taskId: fields.id,
        }),
      );
      assert.strictEqual(byHand.code, "invalid");

      const task = yield* board.createTask(groupId, {
        title: "Write the notes",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "member", memberId: ZHAO },
        requestedBy: OWNER,
        sourceMessageId: null,
      });
      const noAi = yield* Effect.flip(
        board.handleCommand(caller(groupId, ZHAO), {
          type: "task.assignToMyAi",
          taskId: task.id,
          aiModel: null,
        }),
      );
      assert.strictEqual(noAi.code, "invalid");
    }),
  );

  it.effect("hands a person's task to another AI, and lets them take it back", () =>
    Effect.gen(function* () {
      const { board, groupId } = yield* standalonePlan("to-an-ai");
      // 赵 offers no AI of his own, but can still hand his task to someone else's.
      const task = yield* board.createTask(groupId, {
        title: "Write the notes",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "member", memberId: ZHAO },
        requestedBy: OWNER,
        sourceMessageId: null,
      });
      const handTo = (memberId: LanGroupMemberId, ai: LanGroupAiRef, aiModel: unknown = null) =>
        board.handleCommand(caller(groupId, memberId), {
          type: "task.handToAi",
          taskId: task.id,
          ai,
          aiModel: aiModel as never,
        });
      const xiaowangAi = { type: "member-ai", memberId: XIAOWANG } as const;
      const notMine = yield* Effect.flip(handTo(LISI, { type: "group-ai" }));
      assert.strictEqual(notMine.code, "forbidden");
      // Only his own machine knows its models.
      const theirModel = yield* Effect.flip(
        handTo(ZHAO, xiaowangAi, { instanceId: "codex", model: "gpt-5" }),
      );
      assert.strictEqual(theirModel.code, "invalid");
      const noSuchAi = yield* Effect.flip(handTo(ZHAO, { type: "member-ai", memberId: ZHAO }));
      assert.strictEqual(noSuchAi.code, "invalid");

      yield* handTo(ZHAO, xiaowangAi);
      const handed = yield* board.getTask(groupId, task.id);
      assert.deepStrictEqual(handed.assignee, xiaowangAi);
      assert.strictEqual(handed.handedOnBy, ZHAO);
      assert.strictEqual(handed.requestedBy, OWNER);
      assert.strictEqual(yield* board.roundRequester(groupId, task.id), ZHAO);

      const edit = (fields: LanGroupTaskEdit, job = { offered: true, accepted: false }) =>
        board.changeTask(caller(groupId, ZHAO), task.id, { kind: "update", fields }, job);
      // He may only move it between AIs or take it back, not rewrite it or give it to someone.
      assert.strictEqual((yield* Effect.flip(edit({ title: "Other notes" }))).code, "forbidden");
      const toLisi = yield* Effect.flip(edit({ assignee: { type: "member", memberId: LISI } }));
      assert.strictEqual(toLisi.code, "forbidden");
      const taken = yield* Effect.flip(
        edit({ assignee: { type: "member", memberId: ZHAO } }, { offered: true, accepted: true }),
      );
      assert.strictEqual(taken.code, "conflict");
      const toGroupAi = yield* edit({ assignee: { type: "group-ai" } });
      assert.deepStrictEqual(toGroupAi.assignee, { type: "group-ai" });
      assert.strictEqual(toGroupAi.handedOnBy, ZHAO);
      // The group AI declined, or never took it: the offer is withdrawn as the next round.
      const back = yield* edit({ assignee: { type: "member", memberId: ZHAO } });
      assert.deepStrictEqual(back.assignee, { type: "member", memberId: ZHAO });
      assert.isNull(back.handedOnBy ?? null);
      assert.strictEqual(back.round, toGroupAi.round + 1);
      // Back with him, the task is his to hand on again, not to edit.
      const again = yield* Effect.flip(edit({ assignee: { type: "group-ai" } }));
      assert.strictEqual(again.code, "forbidden");
    }),
  );

  it.effect("waits for a person to retry a failed round, once", () =>
    Effect.gen(function* () {
      const { board, groupId, idOf } = yield* standalonePlan("retry");
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.complete",
        taskId: idOf("fields"),
      });
      yield* board.applyProgress(groupId, idOf("export"), progress(0, "started"));
      const failed = yield* board.applyProgress(
        groupId,
        idOf("export"),
        progress(0, "failed", { branch: "lan/export" }),
      );
      assert.strictEqual(failed.column, "todo");
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), []);

      const retry = (memberId: LanGroupMemberId, expectedRound: number) =>
        board.handleCommand(caller(groupId, memberId), {
          type: "task.retry",
          taskId: idOf("export"),
          expectedRound,
        });
      // The group AI's owner is the group owner; 李四 neither asked for it nor runs it.
      const stranger = yield* Effect.flip(retry(LISI, 0));
      assert.strictEqual(stranger.code, "forbidden");
      const notThisRound = yield* Effect.flip(retry(OWNER, 1));
      assert.strictEqual(notThisRound.code, "conflict");
      yield* retry(OWNER, 0);
      const retried = yield* board.getTask(groupId, idOf("export"));
      assert.strictEqual(retried.round, 1);
      assert.strictEqual(retried.roundKind, "retry");
      assert.strictEqual(retried.progress?.stage, "offered");
      assert.strictEqual(retried.progress?.branch, "lan/export");
      assert.strictEqual(yield* board.roundRequester(groupId, retried.id), OWNER);
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), ["export"]);
      // A second click on the same failure finds it retried already.
      const twice = yield* Effect.flip(retry(OWNER, 0));
      assert.strictEqual(twice.code, "conflict");
      // A late report of the failed round changes nothing.
      const late = yield* board.applyProgress(groupId, idOf("export"), progress(0, "failed"));
      assert.strictEqual(late.progress?.stage, "offered");
      const notFailed = yield* Effect.flip(retry(OWNER, 1));
      assert.strictEqual(notFailed.code, "conflict");

      // Someone's AI: its owner may retry it too.
      yield* board.applyProgress(groupId, idOf("export"), progress(1, "awaiting-review"));
      yield* board.applyProgress(groupId, idOf("tests"), progress(0, "failed"));
      yield* board.handleCommand(caller(groupId, LISI), {
        type: "task.retry",
        taskId: idOf("tests"),
        expectedRound: 0,
      });
      assert.strictEqual(yield* board.roundRequester(groupId, idOf("tests")), LISI);
      assert.isNull(yield* board.roundRequester(groupId, idOf("release")));
    }),
  );

  it.effect("retries or removes a declined round, by the same people as a failed one", () =>
    Effect.gen(function* () {
      const { board, groupId } = yield* standalonePlan("declined");
      const side = (title: string) =>
        board.createTask(groupId, {
          title,
          details: "",
          acceptanceCriteria: [],
          assignee: { type: "member-ai", memberId: LISI },
          requestedBy: XIAOWANG,
          sourceMessageId: null,
        });
      const again = yield* side("Try a faster writer");
      yield* board.applyProgress(groupId, again.id, progress(0, "declined"));
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), []);
      const stranger = yield* Effect.flip(
        board.handleCommand(caller(groupId, ZHAO), {
          type: "task.retry",
          taskId: again.id,
          expectedRound: 0,
        }),
      );
      assert.strictEqual(stranger.code, "forbidden");
      // The person who asked offers it again; the AI's owner is asked under the usual rules.
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.retry",
        taskId: again.id,
        expectedRound: 0,
      });
      const retried = yield* board.getTask(groupId, again.id);
      assert.deepStrictEqual([retried.round, retried.roundKind], [1, "retry"]);
      assert.include(readyTitles(yield* board.readyAiTasks(groupId)), "Try a faster writer");

      const gone = yield* side("Try a smaller sheet");
      yield* board.applyProgress(groupId, gone.id, progress(0, "declined"));
      const notRequester = yield* Effect.flip(
        board.handleCommand(caller(groupId, LISI), { type: "task.remove", taskId: gone.id }),
      );
      assert.strictEqual(notRequester.code, "forbidden");
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.remove",
        taskId: gone.id,
      });
      assert.isNotNull((yield* board.getTask(groupId, gone.id)).archivedAt);
    }),
  );

  it.effect("lets its requester or the owner edit a task until it starts, or after it failed", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-edit");
      const side = yield* board.createTask(groupId, {
        title: "Try a faster writer",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "member-ai", memberId: LISI },
        requestedBy: XIAOWANG,
        sourceMessageId: null,
      });
      const notOffered = { offered: false, accepted: false };
      const open = { offered: true, accepted: false };
      const edit = (
        memberId: LanGroupMemberId,
        fields: Extract<LanGroupTaskChange, { kind: "update" }>,
        job = notOffered,
      ) => board.changeTask(caller(groupId, memberId), side.id, fields, job);
      const retitle = (title: string) => ({ kind: "update" as const, fields: { title } });

      const stranger = yield* Effect.flip(edit(LISI, retitle("x")));
      assert.strictEqual(stranger.code, "forbidden");
      const before = published.length;
      const edited = yield* edit(XIAOWANG, {
        kind: "update",
        fields: {
          title: " Faster writer ",
          details: "Use a streaming writer.",
          acceptanceCriteria: ["1 GB in a minute"],
        },
      });
      assert.strictEqual(edited.title, "Faster writer");
      assert.strictEqual(edited.details, "Use a streaming writer.");
      assert.deepStrictEqual(edited.acceptanceCriteria, ["1 GB in a minute"]);
      assert.strictEqual(edited.round, 0);
      assert.isTrue(
        published
          .slice(before)
          .some(
            ({ event }) => event.type === "task.upserted" && event.task.title === "Faster writer",
          ),
      );
      assert.strictEqual(
        (yield* board.getTask(groupId, side.id)).details,
        "Use a streaming writer.",
      );
      // Nothing changes, nothing moves on.
      assert.strictEqual((yield* edit(OWNER, retitle("Faster writer"), open)).round, 0);

      // Offered and not taken: the next round goes out with the new content.
      assert.strictEqual((yield* edit(OWNER, retitle("Faster writer v2"), open)).round, 1);
      yield* board.applyProgress(groupId, side.id, progress(1, "waiting-approval"));
      const reoffered = yield* edit(
        OWNER,
        { kind: "update", fields: { assignee: { type: "group-ai" } } },
        open,
      );
      assert.strictEqual(reoffered.round, 2);
      assert.deepStrictEqual(reoffered.assignee, { type: "group-ai" });
      assert.strictEqual(reoffered.progress?.round, 2);
      assert.strictEqual(reoffered.progress?.stage, "offered");
      assert.deepStrictEqual(readyTitles(yield* board.readyAiTasks(groupId)), ["Faster writer v2"]);
      // No AI of ZHAO's to give it to.
      const noAi = yield* Effect.flip(
        edit(OWNER, {
          kind: "update",
          fields: { assignee: { type: "member-ai", memberId: ZHAO } },
        }),
      );
      assert.strictEqual(noAi.code, "invalid");

      // Taken by its AI, or under way: no more changes.
      const accepted = yield* Effect.flip(
        edit(OWNER, retitle("x"), { offered: true, accepted: true }),
      );
      assert.strictEqual(accepted.code, "conflict");
      yield* board.applyProgress(groupId, side.id, progress(2, "started"));
      const started = yield* Effect.flip(edit(OWNER, retitle("x")));
      assert.strictEqual(started.code, "conflict");

      // Failed: what it says may change, who it is for may not.
      yield* board.applyProgress(groupId, side.id, progress(2, "failed"));
      const fixed = yield* edit(XIAOWANG, retitle("Faster writer, smaller batches"), {
        offered: true,
        accepted: true,
      });
      assert.strictEqual(fixed.title, "Faster writer, smaller batches");
      assert.strictEqual(fixed.round, 2);
      const reassign = yield* Effect.flip(
        edit(XIAOWANG, {
          kind: "update",
          fields: { assignee: { type: "member", memberId: LISI } },
        }),
      );
      assert.strictEqual(reassign.code, "conflict");
      assert.include(reassign.message, "before it starts");

      // Done is done.
      yield* board.handleCommand(caller(groupId, XIAOWANG), {
        type: "task.retry",
        taskId: side.id,
        expectedRound: 2,
      });
      yield* board.applyProgress(groupId, side.id, progress(3, "awaiting-review"));
      const done = yield* Effect.flip(edit(OWNER, retitle("x")));
      assert.strictEqual(done.code, "conflict");
    }),
  );

  it.effect("makes the one who changes a task the one who asks for its next round", () =>
    Effect.gen(function* () {
      const { board, groupId } = yield* standalonePlan("edit-requester");
      // 小王's own to-do; the owner turns it into a job for 小王's AI.
      const own = yield* board.createTask(groupId, {
        title: "Tidy the export folder",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "member", memberId: XIAOWANG },
        requestedBy: XIAOWANG,
        sourceMessageId: null,
      });
      assert.isNull(yield* board.roundRequester(groupId, own.id));
      const toAi = yield* board.changeTask(
        caller(groupId, OWNER),
        own.id,
        {
          kind: "update",
          fields: {
            title: "Rewrite the exporter",
            assignee: { type: "member-ai", memberId: XIAOWANG },
          },
        },
        { offered: false, accepted: false },
      );
      // The task stays 小王's, but 小王's AI is asked by the owner, under 小王's rules for him.
      assert.strictEqual(toAi.requestedBy, XIAOWANG);
      assert.strictEqual(yield* board.roundRequester(groupId, own.id), OWNER);
    }),
  );

  it.effect("lets a running AI hand out work within the chain's limits", () =>
    Effect.gen(function* () {
      const board = yield* LanGroupBoard;
      const groupId = LanGroupId.make("group-delegate");
      const root = yield* board.createTask(groupId, {
        title: "Export to Excel",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "group-ai" },
        requestedBy: XIAOWANG,
        sourceMessageId: null,
        attachments: [SHEET],
      });
      const delegate = (
        parent: LanGroupTask,
        callId: string,
        assignee: LanGroupAssignee,
        fields: Partial<Extract<LanGroupBoardCommand, { type: "job.delegate" }>> = {},
      ) =>
        board
          .handleCommand(caller(groupId, OWNER), {
            type: "job.delegate",
            parentJobId: lanGroupJobId(parent.id, parent.round),
            callId,
            assignee,
            title: `Part ${callId}`,
            details: "",
            acceptanceCriteria: [],
            afterParent: false,
            ...fields,
          })
          .pipe(Effect.flatMap((result) => board.getTask(groupId, result.taskIds![0]!)));
      const running = (task: LanGroupTask) =>
        board.applyProgress(groupId, task.id, progress(task.round, "started"));

      const notRunning = yield* Effect.flip(delegate(root, "c0", { type: "group-ai" }));
      assert.strictEqual(notRunning.code, "conflict");
      yield* running(root);

      const tests = yield* delegate(
        root,
        "c1",
        { type: "member-ai", memberId: LISI },
        { afterParent: true, attachmentIds: [SHEET.id] },
      );
      assert.deepStrictEqual(tests.origin, {
        dispatchedBy: { type: "group-ai" },
        parentTaskId: root.id,
        rootTaskId: root.id,
        depth: 1,
      });
      assert.strictEqual(tests.requestedBy, XIAOWANG);
      assert.deepStrictEqual(tests.waitsOn, [root.id]);
      assert.deepStrictEqual(tests.attachments, [SHEET]);
      // The same tool call again finds the task it made.
      const again = yield* delegate(root, "c1", { type: "member-ai", memberId: LISI });
      assert.strictEqual(again.id, tests.id);
      const notItsFile = yield* Effect.flip(
        delegate(
          root,
          "c-file",
          { type: "member", memberId: LISI },
          { attachmentIds: ["att-other" as never] },
        ),
      );
      assert.strictEqual(notItsFile.code, "invalid");

      // Never back to an AI up the chain, and at most three levels down.
      yield* running(tests);
      const back = yield* Effect.flip(delegate(tests, "c2", { type: "group-ai" }));
      assert.strictEqual(back.code, "conflict");
      assert.include(back.message, "chain");
      const second = yield* delegate(tests, "c3", { type: "member-ai", memberId: XIAOWANG });
      assert.strictEqual(second.origin?.depth, 2);
      assert.strictEqual(second.origin?.rootTaskId, root.id);
      assert.deepStrictEqual(second.origin?.dispatchedBy, { type: "member-ai", memberId: LISI });
      assert.strictEqual(second.requestedBy, XIAOWANG);
      yield* running(second);
      const third = yield* delegate(second, "c4", { type: "member-ai", memberId: OWNER });
      assert.strictEqual(third.origin?.depth, 3);
      yield* running(third);
      const tooDeep = yield* Effect.flip(delegate(third, "c5", { type: "member", memberId: LISI }));
      assert.strictEqual(tooDeep.code, "conflict");
      assert.include(tooDeep.message, "levels");

      // Eight tasks per root: two racing for the last place, one gets it.
      for (const callId of ["p1", "p2", "p3", "p4"]) {
        yield* delegate(root, callId, { type: "member", memberId: LISI });
      }
      const handedOut = (yield* board.snapshot(groupId)).tasks.filter(
        (task) => task.origin?.rootTaskId === root.id,
      );
      assert.strictEqual(handedOut.length, 7);
      const racing = yield* Effect.all(
        [
          Effect.exit(delegate(root, "last-a", { type: "member", memberId: LISI })),
          Effect.exit(delegate(root, "last-b", { type: "member", memberId: XIAOWANG })),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(racing.map((exit) => exit._tag).toSorted(), ["Failure", "Success"]);
      const full = yield* Effect.flip(delegate(root, "p9", { type: "member", memberId: LISI }));
      assert.strictEqual(full.code, "conflict");
      // The parent's round moved on: its old job hands out nothing.
      yield* board.applyProgress(groupId, root.id, progress(0, "awaiting-review"));
      const finished = yield* Effect.flip(delegate(root, "late", { type: "group-ai" }));
      assert.strictEqual(finished.code, "conflict");
    }),
  );
});

it.effect("marks later rounds of a round-1 board as sent back when it adds round kinds", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // The board as round 1 left it, with a task a review sent back once.
    yield* sql`
      CREATE TABLE lan_group_tasks (
        task_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, requirement TEXT, draft_id TEXT,
        title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
        acceptance_criteria TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL,
        assignee TEXT NOT NULL, waits_on TEXT NOT NULL DEFAULT '[]',
        reviews TEXT NOT NULL DEFAULT '[]', column_key TEXT NOT NULL,
        requested_by TEXT NOT NULL, round_no INTEGER NOT NULL DEFAULT 0, return_reason TEXT,
        progress TEXT, source_message_id TEXT, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, completed_at TEXT
      )
    `;
    for (const [taskId, round] of [
      ["task-first", 0],
      ["task-returned", 1],
    ] as const) {
      yield* sql`
        INSERT INTO lan_group_tasks
          (task_id, group_id, title, kind, assignee, column_key, requested_by, round_no,
            created_at, updated_at)
        VALUES (${taskId}, 'group-old', 'Old task', 'work', '{"type":"group-ai"}', 'todo',
          ${OWNER}, ${round}, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
      `;
    }
    const kinds = sql<{ task_id: string; round_kind: string }>`
      SELECT task_id, round_kind FROM lan_group_tasks ORDER BY task_id
    `.pipe(Effect.map((rows) => rows.map((row) => [row.task_id, row.round_kind])));
    yield* ensureLanGroupBoardSchema;
    assert.deepStrictEqual(yield* kinds, [
      ["task-first", "first"],
      ["task-returned", "returned"],
    ]);
    // Once the board has round kinds, starting again leaves them as they are.
    yield* sql`UPDATE lan_group_tasks SET round_kind = 'retry' WHERE task_id = 'task-returned'`;
    yield* ensureLanGroupBoardSchema;
    assert.deepStrictEqual(yield* kinds, [
      ["task-first", "first"],
      ["task-returned", "retry"],
    ]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
