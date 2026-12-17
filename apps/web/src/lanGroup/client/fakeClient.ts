import {
  type LanGroupActor,
  type LanGroupAttachment,
  type LanGroupAttachmentId,
  lanGroupBoardIndex,
  updateGroupPins,
  type LanGroupCommand,
  type LanGroupCommandResult,
  type LanGroupDocLink,
  type LanGroupDocLinkId,
  type LanGroupDraft,
  type LanGroupDraftId,
  type LanGroupEvent,
  type LanGroupId,
  type LanGroupJobId,
  type LanGroupListResult,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupMessage,
  type LanGroupMessageId,
  type LanGroupPersonalAiState,
  type LanGroupRequirement,
  type LanGroupRequirementId,
  lanGroupReviewUnit,
  lanGroupReviewUnitTasks,
  type LanGroupSnapshot,
  type LanGroupStreamItem,
  type LanGroupTask,
  type LanGroupTaskId,
} from "@t3tools/contracts";

import type { LanGroupClient } from "./LanGroupClient";

/* oxlint-disable t3code/no-untranslated-copy -- sample chat content from the prototypes, not interface copy */

/**
 * In-memory data from the prototypes (prototype-v2): the group 导出改造小组 working on
 * 订单支持 Excel 导出 (sub-requirements 导出功能 and 上线) and 登录页改版, plus standalone tasks. Turn it on with `?lanGroupFake=1` (or localStorage `t3.lanGroup.fake` = "1");
 * pick who you are with `t3.lanGroup.fakeAs` = zhangsan | lisi | xiaowang. Owned by the
 * contract; a line that needs other data builds it in its own directory.
 */

const GROUP = "group-export" as LanGroupId;
const ZHANGSAN = "member-zhangsan" as LanGroupMemberId;
const LISI = "member-lisi" as LanGroupMemberId;
const XIAOWANG = "member-xiaowang" as LanGroupMemberId;

const at = (minute: number) => new Date(Date.UTC(2026, 11, 4, 1, minute)).toISOString();

const members: LanGroupMember[] = [
  {
    id: ZHANGSAN,
    name: "张三",
    role: "owner",
    client: "desktop",
    online: true,
    joinedAt: at(0),
    readSeq: 9,
    ai: null,
  },
  {
    id: LISI,
    name: "李四",
    role: "member",
    client: "desktop",
    online: true,
    joinedAt: at(1),
    readSeq: 9,
    ai: { status: "working" },
  },
  {
    id: XIAOWANG,
    name: "小王",
    role: "member",
    client: "browser",
    online: false,
    joinedAt: at(2),
    readSeq: 2,
    ai: null,
  },
];

const task = (
  partial: Pick<LanGroupTask, "id" | "title" | "assignee" | "column"> & Partial<LanGroupTask>,
): LanGroupTask => ({
  groupId: GROUP,
  requirementId: null,
  details: "",
  acceptanceCriteria: [],
  review: { mode: "none" },
  waitsOn: [],
  requestedBy: ZHANGSAN,
  round: 0,
  returnReason: null,
  progress: null,
  reviewRound: 0,
  reviewProgress: null,
  order: 0,
  docLinks: [],
  sourceMessageId: null,
  createdAt: at(10),
  updatedAt: at(40),
  completedAt: null,
  ...partial,
});

const requirement = (
  partial: Pick<LanGroupRequirement, "id" | "title" | "requestedBy"> & Partial<LanGroupRequirement>,
): LanGroupRequirement => ({
  groupId: GROUP,
  parentId: null,
  details: "",
  ownerId: partial.requestedBy,
  defaultAssignee: null,
  reviewer: { type: "member", memberId: partial.requestedBy },
  waitsOn: [],
  order: 0,
  docLinks: [],
  reviewRound: 0,
  reviewProgress: null,
  draftId: null,
  sourceMessageId: null,
  archivedAt: null,
  createdAt: at(10),
  updatedAt: at(40),
  ...partial,
});

const docLink = (id: string, title: string, maintainerId: LanGroupMemberId): LanGroupDocLink => ({
  id: id as LanGroupDocLinkId,
  title,
  url: `https://example.feishu.cn/docx/${id}`,
  maintainerId,
});

const R_EXCEL = "req-excel" as LanGroupRequirementId;
const R_EXPORT = "req-excel-export" as LanGroupRequirementId;
const R_LAUNCH = "req-excel-launch" as LanGroupRequirementId;
const R_LOGIN = "req-login" as LanGroupRequirementId;

const requirements: LanGroupRequirement[] = [
  requirement({
    id: R_EXCEL,
    title: "订单支持 Excel 导出",
    details: "财务月底要用 Excel 对账，旧的 CSV 导出保留。",
    requestedBy: ZHANGSAN,
    draftId: "draft-excel" as LanGroupDraftId,
    sourceMessageId: "msg-3" as LanGroupMessageId,
    docLinks: [docLink("doc-prd", "需求文档：订单 Excel 导出", ZHANGSAN)],
  }),
  requirement({
    id: R_EXPORT,
    parentId: R_EXCEL,
    draftId: "draft-excel" as LanGroupDraftId,
    title: "导出功能",
    requestedBy: ZHANGSAN,
    reviewer: { type: "member", memberId: LISI },
    docLinks: [docLink("doc-api", "导出接口设计", LISI)],
  }),
  requirement({
    id: R_LAUNCH,
    parentId: R_EXCEL,
    draftId: "draft-excel" as LanGroupDraftId,
    title: "上线",
    requestedBy: ZHANGSAN,
    waitsOn: [R_EXPORT],
    order: 1,
  }),
  requirement({
    id: R_LOGIN,
    title: "登录页改版",
    requestedBy: LISI,
    order: 1,
  }),
];

const T1 = "task-fields" as LanGroupTaskId;
const T2 = "task-export" as LanGroupTaskId;
const T3 = "task-tests" as LanGroupTaskId;
const T_EMPTY = "task-empty-data" as LanGroupTaskId;
const T_NOTES = "task-notes" as LanGroupTaskId;
const T_RELEASE = "task-release" as LanGroupTaskId;
const T_LOGIN = "task-login" as LanGroupTaskId;
const T_HEADER = "task-csv-header" as LanGroupTaskId;

const tasks: LanGroupTask[] = [
  task({
    id: T1,
    requirementId: R_EXPORT,
    title: "确认导出字段",
    details: "订单号、客户名称、实付金额、下单时间，按这个顺序。",
    assignee: { type: "member", memberId: XIAOWANG },
    review: { mode: "reviewer", reviewer: { type: "member", memberId: ZHANGSAN } },
    column: "done",
    completedAt: at(20),
  }),
  task({
    id: T2,
    requirementId: R_EXPORT,
    order: 1,
    title: "改导出代码",
    details: "新增 .xlsx 导出，保留旧的 CSV 导出。",
    acceptanceCriteria: ["下载的 .xlsx 文件能用 Excel 打开", "表头依次为订单号、金额、下单时间"],
    assignee: { type: "group-ai" },
    review: { mode: "reviewer", reviewer: { type: "member", memberId: LISI } },
    waitsOn: [T1],
    column: "done",
    completedAt: at(36),
    progress: {
      round: 0,
      stage: "awaiting-review",
      prUrl: "https://example.invalid/pull/42",
      prTitle: "增加 Excel 导出",
      checks: "passing",
      branch: "lan/export-excel",
      summary: "加入了 Excel 导出，金额保留两位小数，旧的 CSV 导出不变。",
      screenshots: [],
      updatedAt: at(36),
    },
  }),
  task({
    id: T3,
    requirementId: R_EXPORT,
    order: 2,
    title: "补导出测试",
    details: "为 .xlsx 导出补齐空数据、中文表头、金额格式三组测试。",
    acceptanceCriteria: ["三组测试都通过"],
    assignee: { type: "member-ai", memberId: LISI },
    review: { mode: "with-parent" },
    waitsOn: [T2],
    column: "doing",
    docLinks: [docLink("doc-cases", "导出测试用例", LISI)],
    progress: {
      round: 0,
      stage: "pr-opened",
      prUrl: "https://example.invalid/pull/43",
      prTitle: "补导出测试",
      checks: "pending",
      branch: "lan/export-excel-tests",
      summary: null,
      screenshots: [],
      accepted: true,
      updatedAt: at(41),
    },
  }),
  task({
    id: T_EMPTY,
    requirementId: R_EXPORT,
    order: 3,
    title: "补空数据导出用例",
    details: "订单为空时只导出表头。",
    assignee: { type: "group-ai" },
    review: { mode: "with-parent" },
    column: "todo",
    origin: {
      dispatchedBy: { type: "member-ai", memberId: LISI },
      parentTaskId: T3,
      rootTaskId: T3,
      depth: 1,
    },
    createdAt: at(42),
    updatedAt: at(42),
  }),
  task({
    id: T_NOTES,
    requirementId: R_EXPORT,
    order: 4,
    title: "写导出使用说明",
    assignee: { type: "member", memberId: XIAOWANG },
    review: { mode: "with-parent" },
    column: "review",
  }),
  task({
    id: T_RELEASE,
    requirementId: R_LAUNCH,
    title: "发布到生产环境",
    assignee: { type: "group-ai" },
    review: { mode: "with-parent" },
    column: "todo",
  }),
  task({
    id: T_LOGIN,
    requirementId: R_LOGIN,
    title: "按新设计稿改登录页",
    assignee: { type: "member-ai", memberId: XIAOWANG },
    review: { mode: "reviewer", reviewer: { type: "member", memberId: LISI } },
    requestedBy: LISI,
    column: "todo",
  }),
  task({
    id: T_HEADER,
    order: 1,
    title: "修复 CSV 表头乱码",
    assignee: { type: "group-ai" },
    column: "done",
    completedAt: at(30),
  }),
];

const NO_SOURCE = { discussion: null, docs: [] };

const drafts: LanGroupDraft[] = [
  {
    id: "draft-excel" as LanGroupDraftId,
    title: "订单支持 Excel 导出",
    requestedBy: ZHANGSAN,
    sourceMessageId: "msg-3" as LanGroupMessageId,
    source: NO_SOURCE,
    subRequirements: [],
    status: "confirmed",
    confirmedBy: ZHANGSAN,
    confirmedAt: at(11),
    createdAt: at(10),
    tasks: [],
  },
  {
    id: "draft-csv-samples" as LanGroupDraftId,
    title: "整理财务部历史 CSV 样本",
    requestedBy: LISI,
    sourceMessageId: "msg-7" as LanGroupMessageId,
    source: {
      discussion: { fromSeq: 4, toSeq: 6, from: at(40), to: at(43) },
      docs: [{ title: "财务导出规范", url: "https://example.feishu.cn/docx/finance-export" }],
    },
    subRequirements: [
      {
        ref: "samples",
        title: "样本整理",
        reviewer: { type: "member", memberId: LISI },
        waitsOn: [],
      },
    ],
    status: "pending",
    confirmedBy: null,
    confirmedAt: null,
    createdAt: at(44),
    tasks: [
      {
        ref: "collect",
        title: "收集近三个月的导出样本",
        details: "",
        acceptanceCriteria: [],
        assignee: { type: "member", memberId: XIAOWANG },
        review: { mode: "with-parent" },
        subRequirement: "samples",
        waitsOn: [],
      },
      {
        ref: "compare",
        title: "对比新旧格式差异",
        details: "",
        acceptanceCriteria: ["列出所有不一致的字段"],
        assignee: { type: "group-ai" },
        review: { mode: "with-parent" },
        subRequirement: "samples",
        waitsOn: ["collect"],
      },
      {
        ref: "notes",
        title: "写一份差异说明",
        details: "",
        acceptanceCriteria: [],
        assignee: null,
        review: { mode: "reviewer", reviewer: { type: "member", memberId: LISI } },
        subRequirement: null,
        waitsOn: ["compare"],
      },
    ],
  },
];

const message = (
  seq: number,
  author: LanGroupActor,
  text: string,
  extra: Partial<LanGroupMessage> = {},
): LanGroupMessage => ({
  id: `msg-${seq}` as LanGroupMessageId,
  seq,
  author,
  text,
  mentions: [],
  replyTo: null,
  card: null,
  createdAt: at(seq * 4),
  updatedAt: at(seq * 4),
  ...extra,
});

const messages: LanGroupMessage[] = [
  message(1, { type: "member", memberId: ZHANGSAN }, "导出要支持 Excel，财务月底要用。", {
    mentions: [],
  }),
  message(
    2,
    { type: "member", memberId: XIAOWANG },
    "字段按订单号、客户名称、实付金额、下单时间排列。",
  ),
  message(3, { type: "member", memberId: ZHANGSAN }, "@群AI 把这件事拆成任务", {
    mentions: [{ type: "group-ai" }],
  }),
  message(4, { type: "group-ai" }, "拆好了，请群主确认。", {
    card: { type: "task-draft", draftId: "draft-excel" as LanGroupDraftId },
  }),
  message(5, { type: "group-ai" }, "", { card: { type: "task-progress", taskId: T2 } }),
  message(6, { type: "member-ai", memberId: LISI }, "", {
    card: { type: "task-progress", taskId: T3 },
  }),
  message(7, { type: "member", memberId: LISI }, "@群AI 把整理历史 CSV 样本也拆一下", {
    mentions: [{ type: "group-ai" }],
  }),
  message(8, { type: "group-ai" }, "拆好了，请群主确认。", {
    card: { type: "task-draft", draftId: "draft-csv-samples" as LanGroupDraftId },
  }),
  message(
    9,
    { type: "member", memberId: LISI },
    "@张三 导出字段按这三列可以吗？订单号、金额、下单时间。",
    {
      mentions: [{ type: "member", memberId: ZHANGSAN }],
    },
  ),
];

function readFakeMe(): LanGroupMemberId {
  const who =
    typeof localStorage === "undefined" ? null : localStorage.getItem("t3.lanGroup.fakeAs");
  if (who === "lisi") return LISI;
  if (who === "xiaowang") return XIAOWANG;
  return ZHANGSAN;
}

export function isLanGroupFakeEnabled(): boolean {
  if (typeof window === "undefined") return false;
  if (new URLSearchParams(window.location.search).get("lanGroupFake") === "1") return true;
  return typeof localStorage !== "undefined" && localStorage.getItem("t3.lanGroup.fake") === "1";
}

/** `extra`: AI requests and proposed task changes a test starts with; the demo data has none. */
export function createFakeLanGroupClient(
  extra: Pick<LanGroupSnapshot, "jobRequests" | "taskChanges"> = {},
): LanGroupClient {
  const me = readFakeMe();
  let seq = messages.length;
  let state: LanGroupSnapshot = {
    group: {
      id: GROUP,
      name: "导出改造小组",
      ownerMemberId: ZHANGSAN,
      createdAt: at(0),
      groupAi: { projectLabel: "数据导出服务", directCommanders: [LISI] },
    },
    me,
    members,
    messages,
    requirements,
    tasks,
    drafts,
    ...extra,
    lastSeq: seq,
    readSeq: 6,
    inviteUrl:
      me === ZHANGSAN
        ? `https://192.168.1.24:3774/lan-group/join#code=demo&fp=${"0".repeat(64)}`
        : null,
  };
  const groupListeners = new Set<(item: LanGroupStreamItem) => void>();
  const listListeners = new Set<(value: LanGroupListResult) => void>();
  let personalAi: LanGroupPersonalAiState = {
    settings: {
      enabled: true,
      projectId: null,
      autoAcceptFrom: [
        { groupId: GROUP, memberId: XIAOWANG, name: "小王", groupName: "导出改造小组" },
      ],
    },
    knownMembers: [
      { groupId: GROUP, memberId: ZHANGSAN, name: "张三", groupName: "导出改造小组" },
      { groupId: GROUP, memberId: XIAOWANG, name: "小王", groupName: "导出改造小组" },
    ],
    requests: [
      {
        job: {
          id: "task-tests#0" as LanGroupJobId,
          groupId: GROUP,
          groupName: "导出改造小组",
          taskId: T3,
          round: 0,
          ai: { type: "member-ai", memberId: LISI },
          requestedBy: { memberId: ZHANGSAN, name: "张三" },
          task: {
            title: "补导出测试",
            details: "为 .xlsx 导出补齐空数据、中文表头、金额格式三组测试。",
            acceptanceCriteria: ["三组测试都通过"],
            requirement: "订单支持 Excel 导出 · 导出功能",
          },
          returnReason: null,
          baseBranch: "lan/export-excel",
          offeredAt: at(37),
        },
        status: "pending",
        threadId: null,
        decidedAt: null,
      },
    ],
  };
  const personalListeners = new Set<(value: LanGroupPersonalAiState) => void>();

  const listValue = (): LanGroupListResult => {
    const others = state.messages.filter(
      (m) => m.seq > state.readSeq && !(m.author.type === "member" && m.author.memberId === me),
    );
    return {
      groups: [
        {
          groupId: GROUP,
          name: state.group.name,
          role: me === ZHANGSAN ? "owner" : "member",
          connection: "connected",
          unread: others.length,
          mentions: others.filter((m) =>
            m.mentions.some((x) => x.type === "member" && x.memberId === me),
          ).length,
        },
      ],
      pendingAiRequests: personalAi.requests.filter((r) => r.status === "pending").length,
    };
  };

  const emit = (event: LanGroupEvent) => {
    seq += 1;
    const item: LanGroupStreamItem = { type: "event", envelope: { seq, event } };
    // Keep the stored snapshot current for later subscribers.
    state = { ...state, lastSeq: seq };
    switch (event.type) {
      case "message.upserted":
        state = {
          ...state,
          messages: [...state.messages.filter((m) => m.id !== event.message.id), event.message],
        };
        break;
      case "message.pinned":
        state = {
          ...state,
          pinnedMessages: updateGroupPins(state.pinnedMessages, event.message, event.pinned),
        };
        break;
      case "requirement.upserted":
        state = {
          ...state,
          requirements: [
            ...state.requirements.filter((r) => r.id !== event.requirement.id),
            event.requirement,
          ],
        };
        break;
      case "task.upserted":
        state = {
          ...state,
          tasks: [...state.tasks.filter((t) => t.id !== event.task.id), event.task],
        };
        break;
      case "draft.upserted":
        state = {
          ...state,
          drafts: [...state.drafts.filter((d) => d.id !== event.draft.id), event.draft],
        };
        break;
      case "read.updated":
        state = { ...state, readSeq: event.readSeq };
        break;
      case "reads.updated": {
        const moved = new Map(event.reads.map((read) => [read.memberId, read.readSeq]));
        state = {
          ...state,
          members: state.members.map((m) => {
            const readSeq = moved.get(m.id);
            return readSeq === undefined ? m : { ...m, readSeq };
          }),
        };
        break;
      }
      case "group.updated":
        state = { ...state, group: event.group };
        break;
      case "member.removed":
        state = { ...state, members: state.members.filter((m) => m.id !== event.memberId) };
        break;
      case "member.upserted":
        state = {
          ...state,
          members: state.members.map((m) => (m.id === event.member.id ? event.member : m)),
        };
        break;
      case "job-request.upserted": {
        const key = (r: { readonly jobId: string; readonly requestId: string }) =>
          `${r.jobId}/${r.requestId}`;
        state = {
          ...state,
          jobRequests: [
            ...(state.jobRequests ?? []).filter((r) => key(r) !== key(event.request)),
            event.request,
          ],
        };
        break;
      }
      case "task-change.upserted":
        state = {
          ...state,
          taskChanges: [
            ...(state.taskChanges ?? []).filter((p) => p.id !== event.proposal.id),
            event.proposal,
          ],
        };
        break;
      default:
        break;
    }
    for (const listener of groupListeners) listener(item);
    for (const listener of listListeners) listener(listValue());
  };

  const now = () => new Date().toISOString();
  // A field left undefined, as in a task edit, stays as it is.
  const updateTask = (
    id: LanGroupTaskId,
    patch: { readonly [K in keyof LanGroupTask]?: LanGroupTask[K] | undefined },
  ) => {
    const current = state.tasks.find((t) => t.id === id);
    const fields = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Partial<LanGroupTask>;
    if (current) emit({ type: "task.upserted", task: { ...current, ...fields, updatedAt: now() } });
  };

  const updateRequirement = (
    id: LanGroupRequirementId,
    patch: { readonly [K in keyof LanGroupRequirement]?: LanGroupRequirement[K] | undefined },
  ) => {
    const current = state.requirements.find((r) => r.id === id);
    const fields = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Partial<LanGroupRequirement>;
    if (current) {
      emit({
        type: "requirement.upserted",
        requirement: { ...current, ...fields, updatedAt: now() },
      });
    }
  };
  const taskOf = (id: LanGroupTaskId) => state.tasks.find((t) => t.id === id);
  const returnTask = (id: LanGroupTaskId, reason: string) => {
    const current = taskOf(id);
    if (current === undefined) return;
    updateTask(id, {
      column: "todo",
      round: current.round + 1,
      roundKind: "returned",
      returnReason: reason,
      completedAt: null,
      progress: current.progress && {
        ...current.progress,
        round: current.round + 1,
        stage: "offered",
        accepted: false,
        updatedAt: now(),
      },
    });
  };
  const siblingsOf = (requirementId: LanGroupRequirementId | null) =>
    state.tasks.filter((t) => t.requirementId === requirementId && t.archivedAt == null);
  let createdRequirements = 0;
  let createdLinks = 0;
  type DocTarget = Extract<LanGroupCommand, { type: "docLink.add" }>["target"];
  const docLinksOf = (target: DocTarget) =>
    target.type === "task"
      ? (taskOf(target.taskId)?.docLinks ?? [])
      : (state.requirements.find((r) => r.id === target.requirementId)?.docLinks ?? []);
  const setDocLinks = (target: DocTarget, docLinks: ReadonlyArray<LanGroupDocLink>) =>
    target.type === "task"
      ? updateTask(target.taskId, { docLinks })
      : updateRequirement(target.requirementId, { docLinks });
  /** Puts the moving item right after afterId among its siblings and renumbers them. */
  const placeAfter = <T extends { readonly id: string; readonly order: number }>(
    siblings: ReadonlyArray<T>,
    moving: T,
    afterId: string | null,
    save: (item: T, order: number) => void,
  ) => {
    const rest = siblings.filter((t) => t.id !== moving.id).toSorted((a, b) => a.order - b.order);
    const index = afterId === null ? 0 : rest.findIndex((t) => t.id === afterId) + 1;
    [...rest.slice(0, index), moving, ...rest.slice(index)].forEach((item, order) => {
      if (item.order !== order) save(item, order);
    });
  };

  // Uploaded files, shown from data URLs since nothing stores them.
  const files = new Map<
    string,
    { readonly attachment: LanGroupAttachment; readonly url: string }
  >();
  const filesOf = (ids: ReadonlyArray<string> | undefined) =>
    (ids ?? []).flatMap((id) => files.get(id)?.attachment ?? []);
  let created = 0;
  const addTask = (fields: Omit<Parameters<typeof task>[0], "id" | "column">) => {
    created += 1;
    const id = `task-local-${created}` as LanGroupTaskId;
    const madeAt = now();
    emit({
      type: "task.upserted",
      task: task({
        id,
        column: "todo",
        requestedBy: me,
        createdAt: madeAt,
        updatedAt: madeAt,
        ...fields,
      }),
    });
    return id;
  };

  const command = async (command: LanGroupCommand): Promise<LanGroupCommandResult> => {
    switch (command.type) {
      case "message.send": {
        const attachments = filesOf(command.attachmentIds);
        const next: LanGroupMessage = {
          id: `msg-local-${seq + 1}` as LanGroupMessageId,
          seq: seq + 1,
          author: { type: command.fromMyAi ? "member-ai" : "member", memberId: me },
          text: command.text,
          mentions: command.mentions,
          replyTo: command.replyTo,
          card: null,
          ...(attachments.length === 0 ? {} : { attachments }),
          ...(command.share === undefined ? {} : { share: command.share }),
          ...(command.view ? { assistant: { ...command.view, requesterId: me } } : {}),
          ...(command.mentionSpans === undefined ? {} : { mentionSpans: command.mentionSpans }),
          createdAt: now(),
          updatedAt: now(),
        };
        emit({ type: "message.upserted", message: next });
        if (command.mentions.some((m) => m.type === "group-ai")) {
          setTimeout(() => {
            emit({
              type: "message.upserted",
              message: {
                ...next,
                id: `msg-local-${seq + 1}` as LanGroupMessageId,
                seq: seq + 1,
                author: { type: "group-ai" },
                text: "收到。这是演示数据里的回复。",
                mentions: [],
                replyTo: next.id,
              },
            });
          }, 800);
        }
        return { messageId: next.id };
      }
      case "message.pin": {
        const message = state.messages.find((m) => m.id === command.messageId);
        if (message) emit({ type: "message.pinned", message, pinned: command.pinned });
        return {};
      }
      case "read.mark":
        emit({ type: "read.updated", readSeq: command.seq });
        emit({ type: "reads.updated", reads: [{ memberId: me, readSeq: command.seq }] });
        return {};
      case "draft.update": {
        const draft = state.drafts.find((d) => d.id === command.draftId);
        if (draft === undefined || draft.status !== "pending") return {};
        const { type: _type, draftId: _draftId, expectedVersion = 0, ...content } = command;
        if (expectedVersion !== (draft.version ?? 0)) throw new Error("The draft changed.");
        emit({
          type: "draft.upserted",
          draft: { ...draft, ...content, version: expectedVersion + 1 },
        });
        return {};
      }
      case "draft.confirm":
      case "draft.discard": {
        const draft = state.drafts.find((d) => d.id === command.draftId);
        if (draft === undefined || draft.status !== "pending") return {};
        if (
          command.type === "draft.confirm" &&
          (command.expectedVersion ?? 0) !== (draft.version ?? 0)
        )
          throw new Error("The draft changed.");
        emit({
          type: "draft.upserted",
          draft:
            command.type === "draft.confirm"
              ? { ...draft, status: "confirmed", confirmedBy: me, confirmedAt: now() }
              : { ...draft, status: "discarded" },
        });
        if (command.type === "draft.confirm") {
          // As the host does it: one requirement, its sub-requirements, then the tasks.
          const requirementId = `req-${draft.id}` as LanGroupRequirementId;
          const subId = (ref: string) => `req-${draft.id}-${ref}` as LanGroupRequirementId;
          emit({
            type: "requirement.upserted",
            requirement: requirement({
              id: requirementId,
              title: draft.title,
              requestedBy: draft.requestedBy,
              draftId: draft.id,
              sourceMessageId: draft.sourceMessageId,
              order: state.requirements.filter((r) => r.parentId === null).length,
            }),
          });
          for (const [order, sub] of draft.subRequirements.entries()) {
            emit({
              type: "requirement.upserted",
              requirement: requirement({
                id: subId(sub.ref),
                parentId: requirementId,
                title: sub.title,
                requestedBy: draft.requestedBy,
                reviewer: sub.reviewer ?? { type: "member", memberId: draft.requestedBy },
                waitsOn: sub.waitsOn.map(subId),
                draftId: draft.id,
                order,
              }),
            });
          }
          const ids = new Map(
            draft.tasks.map((t) => [t.ref, `task-${draft.id}-${t.ref}` as LanGroupTaskId]),
          );
          for (const [order, t] of draft.tasks.entries()) {
            emit({
              type: "task.upserted",
              task: task({
                id: ids.get(t.ref)!,
                title: t.title,
                details: t.details,
                acceptanceCriteria: t.acceptanceCriteria,
                assignee: t.assignee ?? { type: "member", memberId: draft.requestedBy },
                review:
                  t.review.mode === "with-parent"
                    ? { mode: "with-parent" }
                    : {
                        mode: "reviewer",
                        reviewer: t.review.reviewer ?? {
                          type: "member",
                          memberId: draft.requestedBy,
                        },
                      },
                column: "todo",
                requirementId: t.subRequirement === null ? requirementId : subId(t.subRequirement),
                order,
                waitsOn: t.waitsOn.flatMap((ref) => ids.get(ref) ?? []),
                requestedBy: draft.requestedBy,
              }),
            });
          }
        }
        return {};
      }
      case "task.complete": {
        const current = taskOf(command.taskId);
        if (current === undefined) return {};
        // Delivered work someone reviews waits for that review.
        const reviewed = lanGroupReviewUnit(current, lanGroupBoardIndex(state)).type !== "none";
        updateTask(
          command.taskId,
          reviewed ? { column: "review" } : { column: "done", completedAt: now() },
        );
        return {};
      }
      case "review.pass": {
        const current = taskOf(command.taskId);
        if (current === undefined) return {};
        const index = lanGroupBoardIndex(state);
        const unit = lanGroupReviewUnit(current, index);
        // In a whole review one task passes at a time; its own review passes all that goes with it.
        const passing = unit.type === "task" ? lanGroupReviewUnitTasks(unit, index) : [current];
        for (const t of passing) updateTask(t.id, { column: "done", completedAt: now() });
        return {};
      }
      case "review.return":
        returnTask(command.taskId, command.reason);
        return {};
      case "requirement.review": {
        const index = lanGroupBoardIndex(state);
        const target = index.requirements.get(command.requirementId);
        if (target === undefined) return {};
        const items = lanGroupReviewUnitTasks(
          { type: "requirement", requirementId: target.id, reviewer: target.reviewer },
          index,
        ).filter((t) => t.column === "review");
        for (const t of items) {
          const returned = command.returns.find((entry) => entry.taskId === t.id);
          if (returned === undefined) updateTask(t.id, { column: "done", completedAt: now() });
          else returnTask(t.id, returned.reason);
        }
        updateRequirement(target.id, { reviewRound: target.reviewRound + 1 });
        return {};
      }
      case "requirement.create": {
        createdRequirements += 1;
        const id = `req-local-${createdRequirements}` as LanGroupRequirementId;
        emit({
          type: "requirement.upserted",
          requirement: requirement({
            id,
            parentId: command.parentId,
            title: command.title,
            details: command.details,
            requestedBy: me,
            ownerId: command.ownerId ?? me,
            defaultAssignee: command.defaultAssignee ?? null,
            reviewer: command.reviewer ?? { type: "member", memberId: me },
            waitsOn: command.waitsOn ?? [],
            order: state.requirements.filter((r) => r.parentId === command.parentId).length,
            createdAt: now(),
            updatedAt: now(),
          }),
        });
        return { requirementId: id };
      }
      case "requirement.update": {
        const { type: _type, requirementId, ...fields } = command;
        updateRequirement(requirementId, fields);
        return {};
      }
      case "requirement.reorder": {
        const moving = state.requirements.find((r) => r.id === command.requirementId);
        if (moving === undefined) return {};
        placeAfter(
          state.requirements.filter((r) => r.parentId === moving.parentId),
          moving,
          command.afterId,
          (r, order) => updateRequirement(r.id, { order }),
        );
        return {};
      }
      case "requirement.archive":
        updateRequirement(command.requirementId, { archivedAt: now() });
        return {};
      case "requirement.restore":
        updateRequirement(command.requirementId, { archivedAt: null });
        return {};
      case "task.restore":
        updateTask(command.taskId, { archivedAt: null });
        return {};
      case "task.move":
        updateTask(command.taskId, {
          requirementId: command.requirementId,
          order: siblingsOf(command.requirementId).length,
        });
        return {};
      case "task.reorder": {
        const moving = taskOf(command.taskId);
        if (moving === undefined) return {};
        placeAfter(siblingsOf(moving.requirementId), moving, command.afterId, (t, order) =>
          updateTask(t.id, { order }),
        );
        return {};
      }
      case "task.setReview":
        updateTask(command.taskId, { review: command.review });
        return {};
      case "task.setWaitsOn":
        updateTask(command.taskId, { waitsOn: command.waitsOn });
        return {};
      case "docLink.add": {
        createdLinks += 1;
        const id = `doc-local-${createdLinks}` as LanGroupDocLinkId;
        setDocLinks(command.target, [
          ...docLinksOf(command.target),
          { id, title: command.title, url: command.url, maintainerId: command.maintainerId ?? me },
        ]);
        return { docLinkId: id };
      }
      case "docLink.remove":
        setDocLinks(
          command.target,
          docLinksOf(command.target).filter((link) => link.id !== command.docLinkId),
        );
        return {};
      case "group.update": {
        const groupAi = state.group.groupAi;
        emit({
          type: "group.updated",
          group: {
            ...state.group,
            name: command.name ?? state.group.name,
            groupAi: {
              ...groupAi,
              directCommanders: command.directCommanders ?? groupAi.directCommanders,
              modelSelection:
                command.groupAiModel === undefined ? groupAi.modelSelection : command.groupAiModel,
              trustedDispatchers: command.groupAiTrustedDispatchers ?? groupAi.trustedDispatchers,
              requesterMayApprove:
                command.groupAiRequesterMayApprove ?? groupAi.requesterMayApprove,
            },
          },
        });
        return {};
      }
      case "attachment.upload": {
        const id = `file-local-${files.size + 1}` as LanGroupAttachmentId;
        files.set(id, {
          attachment: {
            id,
            name: command.name,
            mimeType: command.mimeType,
            bytes: Math.floor((command.base64.length * 3) / 4),
          },
          url: `data:${command.mimeType};base64,${command.base64}`,
        });
        return { attachmentId: id };
      }
      case "task.create": {
        const requirementId = command.requirementId ?? null;
        const parent = state.requirements.find((r) => r.id === requirementId);
        const workId = addTask({
          title: command.title,
          details: command.details,
          acceptanceCriteria: command.acceptanceCriteria,
          assignee: command.assignee ?? parent?.defaultAssignee ?? { type: "member", memberId: me },
          requirementId,
          order: siblingsOf(requirementId).length,
          review:
            command.review ??
            (parent === undefined
              ? { mode: "none" }
              : parent.parentId !== null
                ? { mode: "with-parent" }
                : { mode: "reviewer", reviewer: { type: "member", memberId: me } }),
          waitsOn: command.waitsOn,
          attachments: filesOf(command.attachmentIds),
        });
        return { taskIds: [workId] };
      }
      case "task.update": {
        const { type: _type, taskId, appendAcceptanceCriteria, ...fields } = command;
        updateTask(taskId, {
          ...fields,
          ...(appendAcceptanceCriteria
            ? {
                acceptanceCriteria: [
                  ...new Set([
                    ...(state.tasks.find((task) => task.id === taskId)?.acceptanceCriteria ?? []),
                    ...appendAcceptanceCriteria,
                  ]),
                ],
              }
            : {}),
          ...(fields.assignee?.type === "member" ? { handedOnBy: null } : {}),
        });
        return {};
      }
      case "task.delete":
      case "task.remove":
        updateTask(command.taskId, { archivedAt: now() });
        return {};
      case "task.assignToMyAi":
      case "task.handToAi":
        updateTask(command.taskId, {
          assignee:
            command.type === "task.handToAi" ? command.ai : { type: "member-ai", memberId: me },
          aiModel: command.aiModel,
          roundKind: "first",
          handedOnBy: me,
        });
        return {};
      case "task.retry": {
        const current = state.tasks.find((t) => t.id === command.taskId);
        if (current === undefined) return {};
        const round = current.round + 1;
        updateTask(command.taskId, {
          column: "todo",
          round,
          roundKind: "retry",
          progress: current.progress && {
            ...current.progress,
            round,
            stage: "offered",
            accepted: false,
            updatedAt: now(),
          },
        });
        return {};
      }
      case "job-request.answer": {
        const request = state.jobRequests?.find(
          (r) => r.jobId === command.jobId && r.requestId === command.requestId,
        );
        if (request === undefined) return {};
        emit({
          type: "job-request.upserted",
          request: {
            ...request,
            status:
              command.decision === "approve"
                ? "approved"
                : command.decision === "decline"
                  ? "declined"
                  : "answered",
            resolvedBy: me,
            reason: command.decision === "decline" ? command.reason : null,
            answers: command.decision === "answer" ? command.answers : {},
            updatedAt: now(),
          },
        });
        return {};
      }
      case "task-change.answer": {
        const proposal = state.taskChanges?.find((p) => p.id === command.proposalId);
        if (proposal === undefined) return {};
        if (command.decision === "approve") {
          updateTask(
            proposal.taskId,
            proposal.change.kind === "delete" ? { archivedAt: now() } : proposal.change.fields,
          );
        }
        emit({
          type: "task-change.upserted",
          proposal: {
            ...proposal,
            status: command.decision === "approve" ? "approved" : "declined",
            resolvedBy: me,
            declineReason: command.decision === "decline" ? (command.reason ?? null) : null,
            updatedAt: now(),
          },
        });
        return {};
      }
      case "invite.renew":
        return { inviteUrl: state.inviteUrl ?? "" };
      case "member.remove":
        emit({ type: "member.removed", memberId: command.memberId });
        return {};
      case "profile.set": {
        const mine = state.members.find((member) => member.id === me);
        if (mine === undefined) return {};
        const { jobTitle: _jobTitle, ...rest } = mine;
        emit({
          type: "member.upserted",
          member: {
            ...rest,
            name: command.name,
            ...(command.jobTitle === null ? {} : { jobTitle: command.jobTitle }),
          },
        });
        return {};
      }
      default:
        return {};
    }
  };

  return {
    kind: "fake",
    subscribeList(onValue) {
      listListeners.add(onValue);
      onValue(listValue());
      return () => listListeners.delete(onValue);
    },
    subscribeGroup(_groupId, onItem) {
      groupListeners.add(onItem);
      onItem({ type: "snapshot", snapshot: state });
      onItem({ type: "connection", state: "connected" });
      return () => groupListeners.delete(onItem);
    },
    command: (_groupId, next) => command(next),
    fileUrl: (attachmentId) => files.get(attachmentId)?.url ?? null,
    create: async () => ({ groupId: GROUP }),
    join: async () => ({ groupId: GROUP }),
    leave: async () => undefined,
    subscribePersonalAi(onValue) {
      personalListeners.add(onValue);
      onValue(personalAi);
      return () => personalListeners.delete(onValue);
    },
    updatePersonalAi: async (settings) => {
      personalAi = { ...personalAi, settings };
      for (const listener of personalListeners) listener(personalAi);
      return personalAi;
    },
    // The demo has no AI threads: settling one's own AI's request is settling it in the group.
    answerPersonalAi: async ({ jobId, requestId, decision, reason, answers }) => {
      await command({ type: "job-request.answer", jobId, requestId, decision, reason, answers });
    },
    decidePersonalAi: async (input) => {
      personalAi = {
        ...personalAi,
        requests: personalAi.requests.map((request) =>
          request.job.id === input.jobId
            ? {
                ...request,
                status: input.decision === "accept" ? "running" : "declined",
                decidedAt: now(),
              }
            : request,
        ),
      };
      for (const listener of personalListeners) listener(personalAi);
      for (const listener of listListeners) listener(listValue());
    },
  };
}
