import type {
  LanGroupAssistantView,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupRequirement,
  LanGroupTask,
} from "@t3tools/contracts";

import { clip } from "./logic.ts";

type Kind = LanGroupAssistantView["kind"];
type Period = NonNullable<LanGroupAssistantView["period"]>;

const ASSISTANT_KINDS: ReadonlyArray<Kind> = [
  "board",
  "flow",
  "report",
  "workload",
  "delivery",
  "resources",
  "table",
  "prototype",
  "handoff",
  "personal-board",
  "pin",
];

const TITLE_MAX = 200;
const TEXT_MAX = 8_000;
const MESSAGES_MAX = 20;
const COLUMNS_MAX = 8;
const ROWS_MAX = 40;
const CELL_MAX = 500;
const HTML_MAX = 24_000;
/** Candidates an "ask which one" reply names. */
const CANDIDATES_SHOWN = 5;

/** Fields the model may fill for each kind; anything else it writes is dropped. */
const FIELDS: Record<Kind, ReadonlyArray<string>> = {
  board: ["requirementId", "taskId"],
  flow: ["requirementId"],
  report: ["requirementId", "period"],
  workload: ["memberId", "period"],
  delivery: ["memberId", "requirementId", "period"],
  resources: ["requirementId"],
  table: ["messageIds", "title", "text", "columns", "rows"],
  prototype: ["requirementId", "messageIds", "title", "text", "html"],
  // Only what the group already sees; the draft itself is written on the requester's computer.
  handoff: ["requirementId", "taskId", "messageIds", "mode"],
  "personal-board": [],
  pin: ["messageIds", "title"],
};

/** What the group knows that a view may point at; the requester is the sender, never the model's pick. */
export interface AssistantContext {
  readonly requesterId: LanGroupMemberId;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly requirements: ReadonlyArray<LanGroupRequirement>;
  readonly tasks: ReadonlyArray<LanGroupTask>;
  /** Group messages up to and including the request. */
  readonly history: ReadonlyArray<LanGroupMessage>;
  readonly message: LanGroupMessage;
  /** The message the request replies to, when it does. */
  readonly repliedTo: LanGroupMessage | null;
}

/** A view to post, or a question back when what it points at is unclear or not there. */
export type AssistantOutcome =
  | { readonly type: "show"; readonly view: LanGroupAssistantView; readonly text: string }
  | { readonly type: "ask"; readonly text: string };

const ask = (text: string): AssistantOutcome => ({ type: "ask", text });

const activeRequirements = (context: AssistantContext) =>
  context.requirements.filter((entry) => entry.archivedAt === null);

const squash = (text: string) => text.replace(/[\s"“”「」『』'‘’《》]/g, "").toLowerCase();

/** One active requirement by title, or the ones it could be. */
function findRequirement(
  name: string,
  context: AssistantContext,
  explicitView: boolean,
): { readonly found: LanGroupRequirement } | { readonly candidates: Array<LanGroupRequirement> } {
  const wanted = squash(name.replace(/(?:这个|那个)?需求$/, ""));
  const active = activeRequirements(context);
  const exact = active.filter((entry) => squash(entry.title) === wanted);
  if (exact.length === 1) return { found: exact[0]! };
  const partial =
    exact.length > 1
      ? exact
      : active.filter((entry) => wanted !== "" && squash(entry.title).includes(wanted));
  return explicitView && partial.length === 1 ? { found: partial[0]! } : { candidates: partial };
}

const whichRequirement = (candidates: ReadonlyArray<LanGroupRequirement>) =>
  ask(
    `有 ${candidates.length} 个需求对得上：${candidates
      .slice(0, CANDIDATES_SHOWN)
      .map((entry) => `「${entry.title}」`)
      .join("、")}。请说清是哪一个。`,
  );

const memberName = (memberId: LanGroupMemberId, context: AssistantContext) =>
  context.members.find((member) => member.id === memberId)?.name ?? "这位成员";

const requirementTitle = (id: string, context: AssistantContext) =>
  context.requirements.find((entry) => entry.id === id)?.title ?? "";

const PERIOD_WORDS: Record<Period, string> = {
  today: "今天",
  yesterday: "昨天",
  week: "本周",
  all: "全部",
};

/** Words that run together into "X的", or nothing. */
const of = (...parts: ReadonlyArray<string>) => {
  const words = parts.join("");
  return words === "" || words.endsWith("的") ? words : `${words}的`;
};

/** A short line for clients that cannot show the view, which also never claims it was done. */
function assistantText(view: LanGroupAssistantView, context: AssistantContext): string {
  const requirement =
    view.requirementId === undefined
      ? ""
      : `需求「${requirementTitle(view.requirementId, context)}」`;
  const who = view.memberId === undefined ? "" : memberName(view.memberId, context);
  const period = view.period === undefined ? "" : PERIOD_WORDS[view.period];
  switch (view.kind) {
    case "board":
      return `这是${of(requirement)}任务看板。`;
    case "flow":
      return `这是${of(requirement)}流程图。`;
    case "report":
      return `这是${of(requirement, period) || "群里的"}进度。`;
    case "workload":
      return `这是${of(who, period) || "成员的"}工作量。`;
    case "delivery":
      return `这是${of(who, period, requirement) || "群里的"}交付。`;
    case "resources":
      return `这是${of(requirement) || "群里的"}文件和文档。`;
    case "table":
      return `对比表「${view.title ?? "对比"}」，内容只来自群里说过的。`;
    case "prototype":
      return `静态原型「${view.title ?? "原型"}」，只供预览。`;
    case "handoff":
      return "请在你自己的电脑上查看会话草稿，确认后才会发出。";
    case "personal-board":
      return "这是你本机的个人任务。";
    case "pin":
      return "要置顶这条消息里的资料吗？有人确认后才会置顶。";
  }
}

/** A flow chart needs one requirement: the only one on the board, or the person says which. */
function flowWithoutRequirement(context: AssistantContext): AssistantOutcome {
  const top = activeRequirements(context).filter((entry) => entry.parentId === null);
  if (top.length === 1) {
    return show(
      { kind: "flow", requesterId: context.requesterId, requirementId: top[0]!.id },
      context,
    );
  }
  return top.length === 0 ? ask("群看板上还没有需求，画不了流程图。") : whichRequirement(top);
}

const show = (view: LanGroupAssistantView, context: AssistantContext): AssistantOutcome => ({
  type: "show",
  view,
  text: assistantText(view, context),
});

// Tags and attributes a static mockup never needs; anything that runs, loads or submits goes.
const DROPPED_BLOCKS =
  /<(script|iframe|object|embed|noscript|template|svg|math)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const DROPPED_TAGS = /<\/?(?:link|meta|base|form|frame|frameset|applet|portal)\b[^>]*>/gi;
const EVENT_ATTRIBUTES = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const LINK_ATTRIBUTES =
  /\s+(?:href|src|srcset|action|formaction|xlink:href|poster|background)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const STILL_ACTIVE =
  /<script|javascript:|vbscript:|@import|url\s*\(|expression\s*\(|\bon[a-z]+\s*=/i;

/** A static mockup: no scripts, handlers, links, remote loads or forms; null when it is not one. */
export function staticHtml(html: string): string | null {
  const cleaned = html
    .replace(DROPPED_BLOCKS, "")
    .replace(DROPPED_TAGS, "")
    .replace(EVENT_ATTRIBUTES, "")
    .replace(LINK_ATTRIBUTES, "")
    .trim();
  if (cleaned === "" || cleaned.length > HTML_MAX || STILL_ACTIVE.test(cleaned)) return null;
  return cleaned;
}

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const isPeriod = (value: unknown): value is Period =>
  value === "today" || value === "yesterday" || value === "week" || value === "all";

/** The chat messages a view points at: by # from the history, or the one replied to. */
function messagesOf(
  value: unknown,
  context: AssistantContext,
): ReadonlyArray<LanGroupMessageId> | null {
  const known = [
    ...context.history,
    context.message,
    ...(context.repliedTo ? [context.repliedTo] : []),
  ];
  const ids: Array<LanGroupMessageId> = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const raw = typeof entry === "number" ? String(entry) : str(entry).replace(/^#/, "");
    const found = known.find((message) => String(message.seq) === raw || message.id === raw);
    if (found === undefined) return null;
    if (!ids.includes(found.id)) ids.push(found.id);
  }
  return ids.slice(-MESSAGES_MAX);
}

const NOT_FOUND = "我在群里没找到你说的那个，请说清是哪一个（也可以回复那条消息再 @我）。";

/**
 * The model's suggested view checked against the group: only ids the board, member list and chat
 * show, within the limits; who it is for is always the sender. Null when it is no view at all.
 */
export function assistantFromModel(
  raw: unknown,
  context: AssistantContext,
): AssistantOutcome | null {
  if (!isRecord(raw)) return null;
  const kind = ASSISTANT_KINDS.find((entry) => entry === raw.kind);
  if (kind === undefined) return null;
  const allowed = new Set(FIELDS[kind]);
  const view: { -readonly [K in keyof LanGroupAssistantView]: LanGroupAssistantView[K] } = {
    kind,
    requesterId: context.requesterId,
  };
  if (allowed.has("requirementId") && str(raw.requirementId) !== "") {
    const found = activeRequirements(context).find((entry) => entry.id === str(raw.requirementId));
    if (found === undefined) return ask(NOT_FOUND);
    view.requirementId = found.id;
  }
  if (allowed.has("taskId") && str(raw.taskId) !== "") {
    const found = context.tasks.find((entry) => entry.id === str(raw.taskId));
    if (found === undefined) return ask(NOT_FOUND);
    view.taskId = found.id;
  }
  if (allowed.has("memberId") && str(raw.memberId) !== "") {
    const found = context.members.find((entry) => entry.id === str(raw.memberId));
    if (found === undefined) return ask(NOT_FOUND);
    view.memberId = found.id;
  }
  if (allowed.has("period") && isPeriod(raw.period)) view.period = raw.period;
  if (allowed.has("messageIds")) {
    const ids = messagesOf(raw.messages ?? raw.messageIds, context);
    if (ids === null) return ask(NOT_FOUND);
    const replied = context.repliedTo === null ? [] : [context.repliedTo.id];
    const chosen = ids.length > 0 ? ids : kind === "pin" || kind === "handoff" ? replied : [];
    // A pin card shows one message: the one it pins.
    if (chosen.length > 0) view.messageIds = kind === "pin" ? chosen.slice(0, 1) : chosen;
  }
  if (allowed.has("title") && str(raw.title) !== "") view.title = clip(str(raw.title), TITLE_MAX);
  if (allowed.has("text") && str(raw.text) !== "") view.text = clip(str(raw.text), TEXT_MAX);
  if (allowed.has("mode")) view.mode = raw.mode === "existing" ? "existing" : "new";
  if (allowed.has("columns")) {
    const columns = (Array.isArray(raw.columns) ? raw.columns : [])
      .slice(0, COLUMNS_MAX)
      .map((cell) => clip(str(cell), CELL_MAX));
    const rows = (Array.isArray(raw.rows) ? raw.rows : [])
      .filter(Array.isArray)
      .slice(0, ROWS_MAX)
      .map((row: ReadonlyArray<unknown>) =>
        columns.map((_, index) => clip(str(row[index]), CELL_MAX)),
      );
    if (columns.length === 0 || rows.length === 0)
      return ask("这个对比表没有可列的内容，请说清要比哪些、比什么。");
    view.columns = columns;
    view.rows = rows;
  }
  if (allowed.has("html")) {
    const html = staticHtml(str(raw.html));
    if (html === null)
      return ask(
        "这个原型画不出来：它太大，或含有脚本、外链这类只能静态展示时不允许的内容。请缩小范围再试。",
      );
    view.html = html;
  }
  if (kind === "flow" && view.requirementId === undefined) return flowWithoutRequirement(context);
  if (kind === "pin" && view.messageIds === undefined) {
    return ask("要置顶哪条消息里的资料？请回复那条消息再 @我。");
  }
  if (kind === "handoff" && view.messageIds === undefined && view.requirementId === undefined) {
    return ask("要把哪些讨论或附件整理到你的会话？请回复那条消息再 @我。");
  }
  return show(view, context);
}

const PERIODS: ReadonlyArray<readonly [RegExp, Period]> = [
  [/今天|今日/, "today"],
  [/昨天|昨日/, "yesterday"],
  [/本周|这周|这一周|这个星期/, "week"],
  [/全部|所有|整体|总体|总/, "all"],
];

/** The request without its @s and the polite words around a command. */
function commandText(message: LanGroupMessage, members: ReadonlyArray<LanGroupMember>): string {
  let text = message.text;
  for (const span of (message.mentionSpans ?? []).toSorted((a, b) => b.start - a.start)) {
    text = `${text.slice(0, span.start)} ${text.slice(span.end)}`;
  }
  text = text.replace(/@群\s*AI|@group\s*AI/gi, " ");
  for (const mention of message.mentions) {
    if (mention.type === "member") {
      const name = members.find((member) => member.id === mention.memberId)?.name;
      if (name !== undefined) text = text.replaceAll(`@${name}`, " ");
    }
  }
  return text
    .replace(/\s+/g, "")
    .replace(/[。.!！?？~～，,、]+$/g, "")
    .replace(/^(?:请|麻烦|帮忙|帮我|给我|你)+/, "")
    .replace(/(?:一下|吧|呢)$/g, "");
}

const VIEW_VERB = "(?:调出来|调出|打开|查看|显示|列出|列一下|看看|看一下|看下|看|画一下|画个|画)";
const OPEN = VIEW_VERB + "?";
const EVERYONE = /^(?:|群|群里|团队|大家|成员|每个人|各人|所有人|项目)$/;

/**
 * Common requests read without the model, so they work the same every time and with no model at
 * all. Anything else, or a name it cannot pin to one thing, returns null for the model.
 */
export function assistantCommand(context: AssistantContext): AssistantOutcome | null {
  const text = commandText(context.message, context.members).replace(
    /^把(.+?)(?:调出来|调出|打开|显示出来)$/,
    "打开$1",
  );
  const explicitView = new RegExp(`^${VIEW_VERB}`).test(text);
  const view = (fields: Omit<LanGroupAssistantView, "requesterId">) =>
    show({ ...fields, requesterId: context.requesterId }, context);
  const mentioned = context.message.mentions.flatMap((mention) =>
    mention.type === "member" ? [mention.memberId] : [],
  );
  const periodOf = (words: string) => PERIODS.find(([pattern]) => pattern.test(words))?.[1];
  const withoutPeriod = (words: string) =>
    words.replace(/今天|今日|昨天|昨日|本周|这周|这一周|这个星期|全部|所有|整体|总体/g, "");
  /** One requirement named by `name`, or the whole group when `name` is empty. */
  const scoped = (
    name: string,
    then: (requirementId: LanGroupRequirement["id"] | undefined) => AssistantOutcome,
  ): AssistantOutcome | null => {
    const words = name.replace(/的$/, "");
    if (EVERYONE.test(words)) return then(undefined);
    // "我的看板" may mean their own tasks or the group's: the model asks.
    if (/^我/.test(words)) return null;
    const match = findRequirement(words, context, explicitView);
    if ("found" in match) return then(match.found.id);
    return match.candidates.length > 1 ? whichRequirement(match.candidates) : null;
  };
  /** The person named by @ or by name ("我" is the sender), or everyone; undefined: not a member. */
  const personOf = (words: string): LanGroupMemberId | null | undefined => {
    const name = words.replace(/的$/, "");
    if (mentioned.length === 1 && name === "") return mentioned[0];
    if (EVERYONE.test(name)) return null;
    if (name === "我") return context.requesterId;
    return context.members.find((member) => member.name === name)?.id;
  };

  let match: RegExpMatchArray | null;
  // Before the lists: "置顶这个文件" is about the message replied to, not the group's files.
  const replied = context.repliedTo;
  if (
    replied !== null &&
    /^(?:把)?(?:这个|这条|这份|它)?(?:文件|消息|资料|附件|文档)?(?:置顶|固定|钉住|钉一下)(?:这个|这条|这份)?(?:文件|消息|资料|附件|文档)?$/.test(
      text,
    )
  ) {
    return view({ kind: "pin", messageIds: [replied.id] });
  }
  if (
    replied !== null &&
    (match = text.match(
      /^(?:把)?(?:这个|这条|这些|它|上面的?)?(?:讨论|消息|附件|文件|内容|和|及|跟)*(追加|加|放|发|转|整理|新建)(?:到|进|成)?(?:我的?)(?:当前|现在的?|一个新的?)?(?:会话|对话)(?:里|中)?$/,
    ))
  ) {
    return view({
      kind: "handoff",
      messageIds: [replied.id],
      mode: /追加|加|放/.test(match[1]!) ? "existing" : "new",
    });
  }
  if (
    /^(?:打开|调出|查看|显示)?(?:我的?)?(?:个人|本机)的?(?:任务|看板|任务看板|待办)$/.test(text)
  ) {
    return view({ kind: "personal-board" });
  }
  if ((match = text.match(new RegExp(`^${OPEN}(.*?)(?:任务)?看板$`)))) {
    return scoped(match[1]!, (requirementId) =>
      view({ kind: "board", ...(requirementId ? { requirementId } : {}) }),
    );
  }
  if ((match = text.match(new RegExp(`^${OPEN}(.*?)的?流程图?$`))) && text.includes("流程")) {
    const name = match[1]!.replace(/的$/, "");
    if (name === "") return flowWithoutRequirement(context);
    const found = findRequirement(name, context, explicitView);
    if ("found" in found) return view({ kind: "flow", requirementId: found.found.id });
    return found.candidates.length > 1 ? whichRequirement(found.candidates) : null;
  }
  if ((match = text.match(new RegExp(`^${OPEN}(.*?)的?(?:进度|进展)(?:报告|汇报|情况)?$`)))) {
    const period = periodOf(match[1]!);
    return scoped(withoutPeriod(match[1]!), (requirementId) =>
      view({
        kind: "report",
        ...(requirementId ? { requirementId } : {}),
        ...(period ? { period } : {}),
      }),
    );
  }
  if (text === "日报" || text === "周报") {
    return view({ kind: "report", period: text === "日报" ? "today" : "week" });
  }
  if ((match = text.match(new RegExp(`^${OPEN}(.*?)的?工作量$`)))) {
    const period = periodOf(match[1]!);
    const memberId = personOf(withoutPeriod(match[1]!));
    if (memberId === undefined) return null;
    return view({
      kind: "workload",
      ...(memberId === null ? {} : { memberId }),
      ...(period ? { period } : {}),
    });
  }
  if (
    (match = text.match(
      new RegExp(`^${OPEN}(.*?)的?交付(?:了(?:什么|啥|哪些))?(?:情况|记录|内容)?$`),
    ))
  ) {
    const period = periodOf(match[1]!);
    const memberId = personOf(withoutPeriod(match[1]!));
    if (memberId === undefined) return null;
    return view({
      kind: "delivery",
      ...(memberId === null ? {} : { memberId }),
      ...(period ? { period } : {}),
    });
  }
  if (
    (match = text.match(
      new RegExp(`^${OPEN}(.*?)的?(?:文件|文档|资料|附件)(?:和(?:文件|文档|资料|附件))?(?:列表)?$`),
    ))
  ) {
    return scoped(match[1]!, (requirementId) =>
      view({ kind: "resources", ...(requirementId ? { requirementId } : {}) }),
    );
  }
  return null;
}
