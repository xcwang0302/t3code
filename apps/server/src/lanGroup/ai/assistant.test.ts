import { assert, it } from "@effect/vitest";
import type {
  LanGroupId,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupRequirement,
  LanGroupRequirementId,
} from "@t3tools/contracts";

import {
  type AssistantContext,
  assistantCommand,
  assistantFromModel,
  staticHtml,
} from "./assistant.ts";

const OWNER = "member-zhangsan" as LanGroupMemberId;
const LISI = "member-lisi" as LanGroupMemberId;
const AT = "2026-12-04T01:00:00.000Z";
const member = (id: LanGroupMemberId, name: string): LanGroupMember => ({
  id,
  name,
  role: id === OWNER ? "owner" : "member",
  client: "desktop",
  online: true,
  joinedAt: AT,
  ai: null,
});
const requirement = (id: string, title: string): LanGroupRequirement => ({
  id: id as LanGroupRequirementId,
  groupId: "group-export" as LanGroupId,
  parentId: null,
  title,
  details: "",
  requestedBy: OWNER,
  ownerId: OWNER,
  defaultAssignee: null,
  reviewer: { type: "member", memberId: OWNER },
  waitsOn: [],
  order: 0,
  docLinks: [],
  reviewRound: 0,
  reviewProgress: null,
  draftId: null,
  sourceMessageId: null,
  archivedAt: null,
  createdAt: AT,
  updatedAt: AT,
});
const said = (
  seq: number,
  text: string,
  extra: Partial<LanGroupMessage> = {},
): LanGroupMessage => ({
  id: `msg-${seq}` as LanGroupMessageId,
  seq,
  author: { type: "member", memberId: LISI },
  text,
  mentions: text.includes("@群AI") ? [{ type: "group-ai" }] : [],
  replyTo: null,
  card: null,
  createdAt: AT,
  updatedAt: AT,
  ...extra,
});

const FILE = said(1, "方案对比见附件", {
  attachments: [{ id: "att-1" as never, name: "方案.pdf", mimeType: "application/pdf", bytes: 10 }],
});
const contextFor = (
  text: string,
  extra: Partial<LanGroupMessage> = {},
  requirements = [requirement("req-export", "订单导出"), requirement("req-login", "登录改版")],
): AssistantContext => {
  const message = said(5, text, extra);
  return {
    requesterId: LISI,
    members: [member(OWNER, "张三"), member(LISI, "李四")],
    requirements,
    tasks: [],
    history: [FILE, said(2, "B 更省事"), message],
    message,
    repliedTo: message.replyTo === FILE.id ? FILE : null,
  };
};
const command = (text: string, extra: Partial<LanGroupMessage> = {}) =>
  assistantCommand(contextFor(text, extra));
const viewOf = (outcome: ReturnType<typeof assistantCommand>) =>
  outcome?.type === "show" ? outcome.view : outcome;

it("does not turn edits and uploads into views on a partial title match", () => {
  const requirements = [
    requirement("a", "版本更新"),
    requirement("b", "数据同步"),
    requirement("c", "文件上传"),
  ];
  for (const request of ["更新进度", "同步看板", "上传文件"]) {
    assert.isNull(assistantCommand(contextFor("@群AI " + request, {}, requirements)));
  }
  assert.deepStrictEqual(
    viewOf(assistantCommand(contextFor("@群AI 调出任务看板", {}, requirements))),
    { kind: "board", requesterId: LISI },
  );
});

it("reads common requests without the model, always for the sender", () => {
  assert.deepStrictEqual(viewOf(command("@群AI 打开任务看板")), {
    kind: "board",
    requesterId: LISI,
  });
  assert.deepStrictEqual(viewOf(command("@群AI 订单导出的看板")), {
    kind: "board",
    requesterId: LISI,
    requirementId: "req-export" as LanGroupRequirementId,
  });
  assert.deepStrictEqual(viewOf(command("@群AI 画一下订单导出需求的流程图")), {
    kind: "flow",
    requesterId: LISI,
    requirementId: "req-export" as LanGroupRequirementId,
  });
  assert.deepStrictEqual(viewOf(command("@群AI 今日进度")), {
    kind: "report",
    requesterId: LISI,
    period: "today",
  });
  assert.deepStrictEqual(viewOf(command("@群AI 张三的工作量")), {
    kind: "workload",
    requesterId: LISI,
    memberId: OWNER,
  });
  assert.deepStrictEqual(
    viewOf(
      command("@群AI @张三 的工作量", {
        mentions: [{ type: "group-ai" }, { type: "member", memberId: OWNER }],
      }),
    ),
    { kind: "workload", requesterId: LISI, memberId: OWNER },
  );
  const yesterday = command("@群AI 张三昨天交付了啥？");
  assert.deepStrictEqual(viewOf(yesterday), {
    kind: "delivery",
    requesterId: LISI,
    memberId: OWNER,
    period: "yesterday",
  });
  assert.strictEqual(yesterday?.text, "这是张三昨天的交付。");
  assert.deepStrictEqual(viewOf(command("@群AI 看看文件和文档")), {
    kind: "resources",
    requesterId: LISI,
  });
  assert.deepStrictEqual(viewOf(command("@群AI 我的个人任务")), {
    kind: "personal-board",
    requesterId: LISI,
  });
});

it("takes the message replied to for pinning and handing off", () => {
  const pin = command("@群AI 置顶这个文件", { replyTo: FILE.id });
  assert.deepStrictEqual(viewOf(pin), { kind: "pin", requesterId: LISI, messageIds: [FILE.id] });
  assert.include(pin?.text, "确认后才会置顶");
  const handoff = command("@群AI 把讨论和附件追加到我会话", { replyTo: FILE.id });
  assert.deepStrictEqual(viewOf(handoff), {
    kind: "handoff",
    requesterId: LISI,
    messageIds: [FILE.id],
    mode: "existing",
  });
  // The chat sees only a short hint; the draft is made on the sender's computer.
  assert.strictEqual(handoff?.text, "请在你自己的电脑上查看会话草稿，确认后才会发出。");
  // Without a reply, which messages is the model's to ask about.
  assert.isNull(command("@群AI 把讨论和附件追加到我会话"));
  assert.isNull(command("@群AI 置顶"));
});

it("asks which requirement when a name fits several, and leaves the rest to the model", () => {
  const two = [requirement("req-a", "导出 Excel"), requirement("req-b", "导出 PDF")];
  const asked = assistantCommand(contextFor("@群AI 导出的流程图", {}, two));
  assert.strictEqual(asked?.type, "ask");
  assert.include(asked?.text, "「导出 Excel」");
  assert.include(asked?.text, "「导出 PDF」");
  assert.strictEqual(assistantCommand(contextFor("@群AI 流程图", {}, two))?.type, "ask");
  // Old requests and unknown names keep their meaning.
  assert.isNull(command("@群AI 派任务：修登录页，交给李四"));
  assert.isNull(command("@群AI 进度怎么样，有风险吗"));
  assert.isNull(command("@群AI 我的看板"));
  assert.isNull(command("@群AI 王五的工作量"));
  assert.isNull(command("@群AI 支付的流程图"));
});

it("checks a suggested view against the group and keeps it within limits", () => {
  const context = contextFor("@群AI 比一下上面两个方案");
  // Who it is for comes from the request, never from the model.
  assert.deepStrictEqual(
    viewOf(
      assistantFromModel(
        { kind: "personal-board", requesterId: OWNER, text: "已经帮你发出去了" },
        context,
      ),
    ),
    { kind: "personal-board", requesterId: LISI },
  );
  assert.isNull(assistantFromModel({ kind: "run-code" }, context));
  assert.strictEqual(
    assistantFromModel({ kind: "flow", requirementId: "req-x" }, context)?.type,
    "ask",
  );
  assert.strictEqual(
    assistantFromModel({ kind: "workload", memberId: "nobody" }, context)?.type,
    "ask",
  );
  assert.strictEqual(assistantFromModel({ kind: "pin", messages: [99] }, context)?.type, "ask");
  assert.strictEqual(assistantFromModel({ kind: "pin" }, context)?.type, "ask");

  const tabled = assistantFromModel(
    {
      kind: "table",
      title: "方案对比",
      messages: [1, "#2"],
      columns: Array.from({ length: 10 }, (_, index) => `列${index}`),
      rows: [...Array.from({ length: 50 }, () => ["x".repeat(600)]), "not a row"],
    },
    context,
  );
  assert(tabled?.type === "show");
  const table = tabled.view;
  assert.deepStrictEqual(table.messageIds, [FILE.id, "msg-2" as LanGroupMessageId]);
  assert.strictEqual(table.columns?.length, 8);
  assert.strictEqual(table.rows?.length, 40);
  assert.strictEqual(table.rows?.[0]?.length, 8);
  assert.strictEqual(table.rows?.[0]?.[0]?.length, 500);
  assert.strictEqual(table.rows?.[0]?.[1], "");

  const handoff = viewOf(
    assistantFromModel(
      {
        kind: "handoff",
        mode: "existing",
        title: "私下的标题",
        text: "整理好的需求",
        requirementId: "req-export",
      },
      contextFor("@群AI 放到我会话", { replyTo: FILE.id }),
    ),
  );
  assert.deepStrictEqual(handoff, {
    kind: "handoff",
    requesterId: LISI,
    requirementId: "req-export" as LanGroupRequirementId,
    messageIds: [FILE.id],
    mode: "existing",
  });
  // A pin points at one message, the first named.
  const pin = viewOf(assistantFromModel({ kind: "pin", messages: [2, 1] }, context));
  assert.deepStrictEqual(pin, {
    kind: "pin",
    requesterId: LISI,
    messageIds: ["msg-2" as LanGroupMessageId],
  });
});

it("keeps prototypes static", () => {
  assert.strictEqual(
    staticHtml(
      '<div style="color:red" onclick="steal()">原型<script>fetch("x")</script><a href="javascript:x">去</a><img src="https://evil/x.png"></div>',
    ),
    '<div style="color:red">原型<a>去</a><img></div>',
  );
  assert.isNull(staticHtml("<style>@import 'https://evil/x.css'</style>"));
  assert.isNull(staticHtml(`<div>${"x".repeat(24_001)}</div>`));
  const context = contextFor("@群AI 画个原型");
  assert.strictEqual(
    assistantFromModel({ kind: "prototype", html: "<script>x</script>" }, context)?.type,
    "ask",
  );
});
