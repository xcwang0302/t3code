import {
  type ChatAttachment,
  type LanGroupAiAction,
  type LanGroupDraft,
  type LanGroupDraftSource,
  type LanGroupId,
  type LanGroupInfo,
  lanGroupBoardIndex,
  lanGroupInheritedDocLinks,
  type LanGroupMember,
  type LanGroupMemberId,
  type LanGroupMessage,
  type LanGroupRequirement,
  type LanGroupTask,
  type ModelSelection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { createPendingAttachmentId, resolveAttachmentPath } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { LanGroupAiChat } from "../ports/LanGroupAi.ts";
import { LanGroupBoard } from "../ports/LanGroupBoard.ts";
import { type LanGroupAttachmentData, LanGroupBus } from "../ports/LanGroupBus.ts";
import { LanGroupUplink } from "../ports/LanGroupUplink.ts";
import type { makeAiActions } from "./actions.ts";
import { LanGroupAiBackground } from "./background.ts";
import { feishuLinks, type LarkDoc, LarkDocs } from "./larkDocs.ts";
import { LanGroupAiQuestions } from "./questions.ts";
import {
  chatPrompt,
  type ChatDraft,
  messageImages,
  parseChatAnswer,
  type PromptDoc,
} from "./logic.ts";

const GENERATE_TIMEOUT = Duration.seconds(90);
/** Documents read for one request, at most. */
const DOCS_MAX = 4;
/** Pending drafts the prompt shows for changing, newest first. */
const DRAFTS_SHOWN = 3;

const DOC_PROBLEMS: Record<Extract<LarkDoc, { readonly ok: false }>["problem"], string> = {
  missing:
    "lark-cli is not installed on the group owner's computer, so Feishu documents cannot be read.",
  "not-logged-in":
    "lark-cli on the group owner's computer is not logged in to Feishu (log in there with `lark-cli auth login`).",
  "no-permission": "the group owner's Feishu account has no access to this document.",
  timeout: "reading it took too long.",
  "too-large": "it is too large to read.",
  failed: "lark-cli could not read it.",
};

/** Only the card being replied to identifies a requirement. */
function requirementsAsked(
  repliedTo: LanGroupMessage | null,
  actions: ReadonlyArray<LanGroupAiAction>,
  board: {
    readonly tasks: ReadonlyArray<LanGroupTask>;
    readonly requirements: ReadonlyArray<LanGroupRequirement>;
  },
): Array<LanGroupRequirement> {
  const card = repliedTo?.card ?? null;
  const fromReply =
    card?.type === "task-progress"
      ? board.tasks.find((task) => task.id === card.taskId)?.requirementId
      : card?.type === "task-draft"
        ? board.requirements.find(
            (entry) => entry.draftId === card.draftId && entry.parentId === null,
          )?.id
        : undefined;
  const selected = new Set([fromReply]);
  if (card?.type === "ai-action") {
    const action = actions.find((entry) => entry.id === card.actionId);
    for (const { target } of action?.items ?? []) {
      selected.add(
        target.type === "task"
          ? board.tasks.find((task) => task.id === target.taskId)?.requirementId
          : target.requirementId,
      );
    }
  }
  return board.requirements.filter((entry) => entry.archivedAt === null && selected.has(entry.id));
}

/**
 * The group AI in the chat, on the host. It answers only a person who @-ed it: a reply, a task
 * draft when they asked for work, or board changes made as them through `actions`. Nothing else in
 * the chat creates tasks.
 */
export const makeChat = Effect.fn("LanGroupAiChat.make")(function* (
  actions: Pick<Effect.Success<typeof makeAiActions>, "fromAnswer" | "service">,
) {
  const bus = yield* LanGroupBus;
  const board = yield* LanGroupBoard;
  const uplink = yield* LanGroupUplink;
  const larkDocs = yield* LarkDocs;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const background = yield* LanGroupAiBackground;
  const questions = yield* LanGroupAiQuestions;

  /** The images as attachment files the text generators read, removed when the scope closes. */
  const imageFiles = Effect.fn("LanGroupAiChat.imageFiles")(function* (
    images: ReadonlyArray<LanGroupAttachmentData>,
  ) {
    if (images.length === 0) return [];
    yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
    return yield* Effect.forEach(images, ({ attachment, data }) => {
      const file: ChatAttachment = {
        type: "image",
        id: createPendingAttachmentId(attachment.mimeType.split("/")[1]),
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: data.byteLength,
      };
      const path = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment: file,
      });
      if (path === null) return Effect.succeed([]);
      return Effect.acquireRelease(fs.writeFile(path, data).pipe(Effect.as([file])), () =>
        fs.remove(path, { force: true }).pipe(Effect.ignore),
      );
    }).pipe(Effect.map((files) => files.flat()));
  });

  const ask = Effect.fn("LanGroupAiChat.ask")(function* (
    prompt: string,
    images: ReadonlyArray<LanGroupAttachmentData>,
    chosen: ModelSelection | null,
  ) {
    const settings = yield* serverSettings.getSettings;
    // Providers run in a working directory; a chat answer must not read a checkout.
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-group-ai-" });
    const attachments = yield* imageFiles(images);
    const generated = yield* textGeneration
      .generateTranscriptionPostProcessing({
        cwd,
        prompt,
        // The owner's pick for this group's AI, else this machine's setting for such answers.
        modelSelection: chosen ?? settings.textGenerationModelSelection,
        ...(attachments.length === 0 ? {} : { attachments }),
      })
      .pipe(Effect.timeout(GENERATE_TIMEOUT));
    return generated.transcription;
  }, Effect.scoped);

  const fetchDoc = (link: { readonly title: string; readonly url: string }) =>
    larkDocs.fetch(link.url).pipe(
      Effect.map((doc): PromptDoc =>
        doc.ok
          ? {
              title: link.title,
              url: link.url,
              ok: true,
              content: doc.content,
              truncated: doc.truncated,
            }
          : {
              title: link.title,
              url: link.url,
              ok: false,
              problem: `${DOC_PROBLEMS[doc.problem]}${doc.detail === null ? "" : ` (${doc.detail})`}`,
            },
      ),
    );

  /**
   * The Feishu documents the request links to and those of the requirement it is about, read on
   * this machine. A document that cannot be read says why, for the reply to pass on.
   */
  const readDocs = Effect.fn("LanGroupAiChat.readDocs")(function* (
    groupId: LanGroupId,
    message: LanGroupMessage,
    repliedTo: LanGroupMessage | null,
    snapshot: {
      readonly tasks: ReadonlyArray<LanGroupTask>;
      readonly requirements: ReadonlyArray<LanGroupRequirement>;
    },
  ) {
    const cards = repliedTo?.card?.type === "ai-action" ? yield* actions.service.list(groupId) : [];
    const index = lanGroupBoardIndex(snapshot);
    const links = [
      ...feishuLinks(message.text).map((url) => ({ title: url, url })),
      ...requirementsAsked(repliedTo, cards, snapshot).flatMap((requirement) => [
        ...lanGroupInheritedDocLinks(
          { type: "requirement", requirementId: requirement.id },
          index,
        ).map(({ link }) => link),
        ...requirement.docLinks,
      ]),
    ].filter((link) => feishuLinks(link.url).includes(link.url));
    const unique = [...new Map(links.map((link) => [link.url, link])).values()].slice(0, DOCS_MAX);
    return yield* Effect.forEach(unique, fetchDoc);
  });

  /** Everything the answer is made from: history before the message, board, drafts, docs, images. */
  const askAbout = Effect.fn("LanGroupAiChat.askAbout")(function* (
    group: LanGroupInfo,
    message: LanGroupMessage,
    authorId: LanGroupMemberId,
    members: ReadonlyArray<LanGroupMember>,
  ) {
    const groupId = group.id;
    const history = yield* bus.readMessages(groupId, message.seq);
    const snapshot = yield* board.snapshot(groupId);
    const reply = message.replyTo === null ? null : yield* bus.getMessage(groupId, message.replyTo);
    const card = reply?.card;
    const target = card?.type === "task-draft" ? card.draftId : null;
    const drafts = snapshot.drafts
      .filter(
        (draft) =>
          (target === null || draft.id === target) &&
          draft.status === "pending" &&
          (draft.requestedBy === authorId || authorId === group.ownerMemberId),
      )
      .slice(-DRAFTS_SHOWN);
    if (
      target !== null &&
      drafts.length === 0 &&
      !message.mentions.some((mention) => mention.type === "group-ai")
    )
      return null;
    const editing = drafts.find((draft) => draft.id === target)?.id ?? null;
    const docs = yield* readDocs(groupId, message, reply, snapshot);
    const wanted = messageImages(message);
    const read = yield* Effect.forEach(wanted, (attachment) =>
      bus.readAttachment(groupId, attachment.id).pipe(Effect.option),
    );
    const images = read.flatMap((image) => (image._tag === "Some" ? [image.value] : []));
    const now = DateTime.formatIso(yield* DateTime.now);
    const promptWith = (shown: "attached" | "missing" | "none") =>
      chatPrompt({
        group,
        members,
        history,
        tasks: snapshot.tasks,
        requirements: snapshot.requirements,
        drafts,
        targetDraftId: editing,
        docs,
        message,
        images: shown,
        now,
      });
    const chosen = group.groupAi.modelSelection ?? null;
    const generate = () =>
      wanted.length === 0
        ? ask(promptWith("none"), [], chosen)
        : images.length < wanted.length
          ? ask(promptWith("missing"), [], chosen)
          : // A model that cannot take images says so by failing: it answers without them, told so.
            ask(promptWith("attached"), images, chosen).pipe(
              Effect.catch(() => ask(promptWith("missing"), [], chosen)),
            );
    const text = yield* generate();
    const answer = parseChatAnswer(text, members);
    const first = answer.draft;
    const range = first?.source;
    if (target === null && range && docs.length < DOCS_MAX) {
      const covered = history.filter(
        (entry) =>
          entry.seq >= range.fromSeq && entry.seq <= range.toSeq && entry.seq < message.seq,
      );
      const urls = [...new Set(covered.flatMap((entry) => feishuLinks(entry.text)))]
        .filter((url) => !docs.some((doc) => doc.url === url))
        .slice(0, DOCS_MAX - docs.length);
      if (urls.length) {
        docs.push(...(yield* Effect.forEach(urls, (url) => fetchDoc({ title: url, url }))));
        const refined = parseChatAnswer(yield* generate(), members);
        // The second pass may refine this draft only, using the discussion that selected its documents.
        if (refined.draft !== null)
          return {
            answer: {
              ...refined,
              draft: { ...refined.draft, source: range, revises: first?.revises ?? null },
            },
            history,
            drafts,
            docs,
            target,
          };
      }
    }
    return { answer, history, drafts, docs, target: editing };
  });

  /** The stretch of chat a draft says it summarised, when those messages exist. */
  const sourceOf = (
    draft: ChatDraft,
    history: ReadonlyArray<LanGroupMessage>,
    docs: ReadonlyArray<PromptDoc>,
  ): LanGroupDraftSource => {
    const range = draft.source;
    const covered =
      range === null
        ? []
        : history.filter((entry) => entry.seq >= range.fromSeq && entry.seq <= range.toSeq);
    const first = covered[0];
    const last = covered.at(-1);
    return {
      discussion:
        first === undefined || last === undefined
          ? null
          : { fromSeq: first.seq, toSeq: last.seq, from: first.createdAt, to: last.createdAt },
      docs: docs.map(({ title, url }) => ({ title, url })),
    };
  };

  /** A draft the request changed, or a new one; the card is posted with the reply. */
  const saveDraft = Effect.fn("LanGroupAiChat.saveDraft")(function* (
    groupId: LanGroupId,
    message: LanGroupMessage,
    authorId: LanGroupMemberId,
    draft: ChatDraft,
    known: {
      readonly drafts: ReadonlyArray<LanGroupDraft>;
      readonly history: ReadonlyArray<LanGroupMessage>;
      readonly target: string | null;
      readonly docs: ReadonlyArray<PromptDoc>;
    },
  ) {
    const content = {
      title: draft.title,
      subRequirements: draft.subRequirements,
      tasks: draft.tasks,
    };
    const revised = known.drafts.find((entry) => entry.id === (known.target ?? draft.revises));
    if (revised !== undefined) {
      // As the sender, so only who may change the draft changes it.
      yield* uplink.sendAs(groupId, authorId, `ai-draft:${message.id}`, {
        type: "draft.update",
        draftId: revised.id,
        expectedVersion: revised.version ?? 0,
        ...content,
      });
      return null;
    }
    return yield* board.createDraft(groupId, {
      ...content,
      requestedBy: authorId,
      sourceMessageId: message.id,
      source: sourceOf(draft, known.history, known.docs),
    });
  });

  const answer = Effect.fn("LanGroupAiChat.answer")(function* (
    group: LanGroupInfo,
    message: LanGroupMessage,
    authorId: LanGroupMemberId,
    members: ReadonlyArray<LanGroupMember>,
  ) {
    const groupId = group.id;
    const author = { type: "group-ai" } as const;
    const sorry = (cause: unknown) =>
      Effect.logWarning("LAN group AI could not answer", { cause }).pipe(
        Effect.andThen(
          bus.postMessage(groupId, {
            author,
            text: "Sorry, I could not answer just now. Please ask again in a moment.",
            replyTo: message.id,
          }),
        ),
        Effect.asVoid,
      );
    const asked = yield* askAbout(group, message, authorId, members).pipe(Effect.result);
    if (asked._tag === "Failure") return yield* sorry(asked.failure);
    if (asked.success === null) return;
    const { reply: generatedReply, askAi, draft, operations, orderQuestion } = asked.success.answer;
    // Only someone who @-ed the group AI sends a question on, never a reply to a draft card alone.
    if (askAi !== null && message.mentions.some((mention) => mention.type === "group-ai")) {
      return yield* passOn(group, message, authorId, members, askAi, generatedReply);
    }
    const reply = asked.success.docs.some((doc) => doc.ok)
      ? [generatedReply, "文档由群主的飞书账号读取。"].filter(Boolean).join("\n")
      : generatedReply;
    const made =
      draft === null
        ? null
        : yield* saveDraft(groupId, message, authorId, draft, asked.success).pipe(Effect.result);
    if (made?._tag === "Failure") {
      yield* bus.postMessage(groupId, { author, text: made.failure.message, replyTo: message.id });
      return;
    }
    const created = made?._tag === "Success" ? made.success : null;
    const action = yield* actions
      .fromAnswer(
        groupId,
        message.id,
        authorId,
        asked.success.target === null
          ? { operations, orderQuestion }
          : { operations: [], orderQuestion: null },
      )
      .pipe(Effect.result);
    if (action._tag === "Failure") {
      yield* Effect.logWarning("LAN group AI could not change the board", {
        cause: action.failure,
      });
    }
    const card = action._tag === "Success" ? action.success : null;
    if (created !== null) {
      yield* bus.postMessage(groupId, {
        author,
        text: reply,
        replyTo: message.id,
        card: { type: "task-draft", draftId: created.id },
      });
    }
    if (card !== null) {
      yield* bus.postMessage(groupId, {
        author,
        text: created === null ? reply : "",
        replyTo: message.id,
        card: { type: "ai-action", actionId: card.id },
      });
    }
    if (created === null && card === null && reply !== "") {
      yield* bus.postMessage(groupId, { author, text: reply, replyTo: message.id });
    }
  });

  /** Sends a question to a member's own AI; its answer replies to `message` later. */
  const passOn = Effect.fn("LanGroupAiChat.passOn")(function* (
    group: LanGroupInfo,
    message: LanGroupMessage,
    authorId: LanGroupMemberId,
    members: ReadonlyArray<LanGroupMember>,
    askAi: { readonly memberId: string; readonly question: string },
    reply: string,
  ) {
    const author = { type: "group-ai" } as const;
    const post = (text: string) =>
      bus.postMessage(group.id, { author, text, replyTo: message.id }).pipe(Effect.asVoid);
    const to = members.find((member) => member.id === askAi.memberId);
    const askedBy = members.find((member) => member.id === authorId);
    if (askedBy === undefined) return;
    // Whether its AI is on is the member's machine's to say: it answers that it is off.
    if (to === undefined || to.client !== "desktop") {
      return yield* post(
        `${to?.name ?? "That member"} has no AI of their own in this group, so I could not ask it.`,
      );
    }
    const sent = yield* questions
      .ask(group.id, { message, askedBy, to, question: askAi.question })
      .pipe(Effect.result);
    if (sent._tag === "Failure") {
      yield* Effect.logWarning("LAN group AI could not pass a question on", {
        cause: sent.failure,
      });
      return yield* post(`Sorry, I could not pass the question to ${to.name}'s AI just now.`);
    }
    const offline = to.online
      ? ""
      : `\n${to.name}'s computer is offline; their AI gets the question when it is back.`;
    yield* post(`${reply === "" ? `I asked ${to.name}'s AI.` : reply}${offline}`);
  });

  const handle = Effect.fn("LanGroupAiChat.handle")(function* (
    groupId: LanGroupId,
    message: LanGroupMessage,
    authorId: LanGroupMemberId,
  ) {
    // Plain chat, @someone and @someone's AI are messages, nothing more.
    if (!message.mentions.some((mention) => mention.type === "group-ai")) {
      if (message.replyTo === null) return;
      const reply = yield* bus.getMessage(groupId, message.replyTo);
      if (reply?.card?.type !== "task-draft") return;
    }
    const members = yield* bus.listMembers(groupId);
    if (!members.some((member) => member.id === authorId)) return;
    yield* answer(yield* bus.getGroup(groupId), message, authorId, members);
  });

  const onHumanMessage = Effect.fn("LanGroupAiChat.onHumanMessage")(function* (
    groupId: LanGroupId,
    message: LanGroupMessage,
  ) {
    // AI and system messages never wake an AI, even if one reaches here.
    const author = message.author;
    if (author.type !== "member") return;
    yield* background.run("chat", handle(groupId, message, author.memberId));
  });

  return LanGroupAiChat.of({ onHumanMessage });
});
