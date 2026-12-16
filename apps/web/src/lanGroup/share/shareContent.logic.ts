import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_MESSAGE_ATTACHMENTS_MAX,
  LAN_GROUP_MESSAGE_MAX_LENGTH,
  type ChatAttachment,
  type LanGroupAttachmentId,
  type LanGroupCommand,
  type LanGroupCommandResult,
  type LanGroupId,
  type LanGroupRequirementId,
  type LanGroupShare,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

/** The note above a conversation leaves room for the line that names its file. */
export const SHARE_NOTE_MAX_LENGTH = 2_000;

export type ShareKind = LanGroupShare["kind"];

/** Who wrote a shared message. The sharer's own name is never put on anything. */
export type ShareAuthor = "user" | "ai" | "agent" | "thread" | "scheduled";

export interface ShareEntry {
  readonly id: string;
  readonly author: ShareAuthor;
  /** The thread that sent it, when another thread did. */
  readonly fromThread: string | null;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** The AI was still writing it. */
  readonly unfinished: boolean;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Writes the thread's own folders as `.`, so a shared message does not show where they are. */
export function redactWorkspacePaths(text: string, roots: ReadonlyArray<string>): string {
  const variants = new Set<string>();
  for (const root of roots) {
    const trimmed = root.replace(/[\\/]+$/, "");
    // A drive or filesystem root would rewrite every path.
    if (trimmed.length < 3) continue;
    variants.add(trimmed);
    variants.add(trimmed.replaceAll("\\", "/"));
    variants.add(trimmed.replaceAll("/", "\\"));
  }
  let result = text;
  for (const variant of [...variants].toSorted((a, b) => b.length - a.length)) {
    result = result.replace(new RegExp(`${escapeRegExp(variant)}(?![\\w.-])`, "g"), ".");
  }
  return result;
}

/**
 * The messages a person sees in the thread, in order: what was sent and the AI's answers. Tool
 * activity, reasoning, progress notes, workflow scripts, automatic compaction and items T3 Code
 * made up are left out.
 */
export function conversationEntries(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  roots: ReadonlyArray<string>,
): ReadonlyArray<ShareEntry> {
  return items.flatMap((row): ReadonlyArray<ShareEntry> => {
    if (row.visibility === "synthetic") return [];
    const item = row.item;
    if (item.type === "user_message") {
      if (item.workflowScript === true || item.idleCompaction !== undefined) return [];
      const author: ShareAuthor =
        item.linkedSender !== undefined || item.senderThreadId !== undefined
          ? "thread"
          : item.scheduledTaskId !== undefined
            ? "scheduled"
            : item.createdBy === "agent"
              ? "agent"
              : item.createdBy === "system"
                ? "scheduled"
                : "user";
      const text = redactWorkspacePaths(item.text, roots).trim();
      if (text === "" && item.attachments.length === 0) return [];
      return [
        {
          id: row.sourceItemId,
          author,
          fromThread: item.linkedSender?.title ?? null,
          text,
          attachments: item.attachments,
          unfinished: false,
        },
      ];
    }
    if (item.type === "assistant_message") {
      if (item.phase === "commentary") return [];
      const text = redactWorkspacePaths(item.text, roots).trim();
      const attachments = item.attachments ?? [];
      if (text === "" && attachments.length === 0) return [];
      return [
        {
          id: row.sourceItemId,
          author: "ai",
          fromThread: null,
          text,
          attachments,
          unfinished: item.streaming,
        },
      ];
    }
    return [];
  });
}

export function authorLabel(entry: ShareEntry, resolve: MessageResolver = m): string {
  switch (entry.author) {
    case "user":
      return resolve(msg("User", { $context: "who wrote a message in a shared conversation" }));
    case "ai":
      return resolve(msg("AI", { $context: "who wrote a message in a shared conversation" }));
    case "agent":
      return resolve(msg("Another agent"));
    case "scheduled":
      return resolve(msg("Sent automatically"));
    case "thread":
      return entry.fromThread === null
        ? resolve(msg("Another thread"))
        : resolve(msg("Thread “{title}”", { title: entry.fromThread }));
  }
}

/**
 * The AI's last finished answer, to start the summary from. One too long for a message is cut
 * and says so, so it never reads as the whole answer.
 */
export function defaultSummary(
  entries: ReadonlyArray<ShareEntry>,
  resolve: MessageResolver = m,
): string {
  const last = entries.findLast(
    (entry) => entry.author === "ai" && !entry.unfinished && entry.text !== "",
  );
  if (last === undefined) return "";
  if (last.text.length <= LAN_GROUP_MESSAGE_MAX_LENGTH) return last.text;
  const marker = `\n\n${resolve(msg("[Excerpt: the AI's full answer is longer.]"))}`;
  const cut = last.text.slice(0, LAN_GROUP_MESSAGE_MAX_LENGTH - marker.length);
  // Never end on half of a character.
  return `${(/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd()}${marker}`;
}

/** The chosen messages as one Markdown document, saying what it holds and what it leaves out. */
export function conversationMarkdown(
  input: {
    readonly title: string;
    readonly entries: ReadonlyArray<ShareEntry>;
    /** Every message of the conversation, not a choice of them. */
    readonly whole: boolean;
    /** Attachments sent along; any other is only counted. */
    readonly sharedAttachmentIds: ReadonlySet<string>;
  },
  resolve: MessageResolver = m,
): string {
  const count = input.entries.length;
  const scope = input.whole
    ? resolve(
        msg(
          "{count, plural, one {The whole conversation: {count} message.} other {The whole conversation: {count} messages.}}",
          { count },
        ),
      )
    : resolve(
        msg(
          "{count, plural, one {{count} chosen message from the conversation.} other {{count} chosen messages from the conversation.}}",
          { count },
        ),
      );
  const scopeNote = resolve(
    msg("Only messages are included: no tool activity, reasoning or hidden messages."),
  );
  const blocks = [`# ${input.title}`, `> ${scope} ${scopeNote}`];
  for (const entry of input.entries) {
    const lines = [`## ${authorLabel(entry, resolve)}`];
    if (entry.text !== "") lines.push(entry.text);
    if (entry.unfinished)
      lines.push(`_${resolve(msg("Still being written when it was shared."))}_`);
    const shared = entry.attachments.filter((file) => input.sharedAttachmentIds.has(file.id));
    const kept = entry.attachments.length - shared.length;
    if (shared.length > 0) {
      lines.push(
        `_${resolve(msg("Attached: {names}", { names: shared.map((file) => file.name).join(", ") }))}_`,
      );
    }
    if (kept > 0) {
      lines.push(
        `_${resolve(
          msg(
            "{count, plural, one {{count} attachment not shared.} other {{count} attachments not shared.}}",
            { count: kept },
          ),
        )}_`,
      );
    }
    blocks.push(lines.join("\n\n"));
  }
  return `${blocks.join("\n\n")}\n`;
}

function markdownFileName(title: string): string {
  const safe = Array.from(title.replace(/[^\p{L}\p{N}._ -]/gu, "_").trim())
    .slice(0, 80)
    .join("")
    .trim();
  return `${safe === "" ? "conversation" : safe}.md`;
}

export interface ShareFileChoice {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  /** Unknown until read, for a project file. */
  readonly sizeBytes: number | null;
}

export type SharePlan =
  | {
      readonly ok: true;
      readonly text: string;
      /** A conversation too long for the message itself goes as this file. */
      readonly markdown: { readonly name: string; readonly text: string } | null;
      readonly files: ReadonlyArray<ShareFileChoice>;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "no-title"
        | "empty"
        | "no-files"
        | "no-messages"
        | "too-many-files"
        | "file-too-large"
        | "conversation-too-large";
      readonly file?: string;
    };

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * What goes to the group, within its limits. A conversation that fits rides in the message; a
 * longer one goes whole as a Markdown file under a short line that names it. Nothing is cut.
 */
export function planShare(
  input: {
    readonly kind: ShareKind;
    readonly title: string;
    /** The summary, or the note above a conversation or files. */
    readonly body: string;
    /** The chosen messages, for `selection` and `conversation`. */
    readonly markdown: { readonly text: string; readonly count: number } | null;
    readonly files: ReadonlyArray<ShareFileChoice>;
  },
  resolve: MessageResolver = m,
): SharePlan {
  if (input.title.trim() === "") return { ok: false, reason: "no-title" };
  const tooLarge = input.files.find(
    (file) => file.sizeBytes !== null && file.sizeBytes > LAN_GROUP_ATTACHMENT_MAX_BYTES,
  );
  if (tooLarge !== undefined) return { ok: false, reason: "file-too-large", file: tooLarge.name };
  const body = input.body.trim();
  if (input.kind === "summary" || input.kind === "files") {
    if (input.files.length > LAN_GROUP_MESSAGE_ATTACHMENTS_MAX) {
      return { ok: false, reason: "too-many-files" };
    }
    if (input.kind === "files" && input.files.length === 0)
      return { ok: false, reason: "no-files" };
    if (body === "" && input.files.length === 0) return { ok: false, reason: "empty" };
    return { ok: true, text: body, markdown: null, files: input.files };
  }
  if (input.markdown === null || input.markdown.count === 0) {
    return { ok: false, reason: "no-messages" };
  }
  const inline =
    body === "" ? input.markdown.text.trim() : `${body}\n\n${input.markdown.text.trim()}`;
  if (inline.length <= LAN_GROUP_MESSAGE_MAX_LENGTH) {
    if (input.files.length > LAN_GROUP_MESSAGE_ATTACHMENTS_MAX) {
      return { ok: false, reason: "too-many-files" };
    }
    return { ok: true, text: inline, markdown: null, files: input.files };
  }
  if (input.files.length + 1 > LAN_GROUP_MESSAGE_ATTACHMENTS_MAX) {
    return { ok: false, reason: "too-many-files" };
  }
  if (utf8Bytes(input.markdown.text) > LAN_GROUP_ATTACHMENT_MAX_BYTES) {
    return { ok: false, reason: "conversation-too-large" };
  }
  const name = markdownFileName(input.title.trim());
  const count = input.markdown.count;
  const line =
    input.kind === "conversation"
      ? resolve(
          msg(
            "{count, plural, one {The whole conversation, {count} message, is in the attached file {file}.} other {The whole conversation, {count} messages, is in the attached file {file}.}}",
            { count, file: name },
          ),
        )
      : resolve(
          msg(
            "{count, plural, one {{count} chosen message is in the attached file {file}.} other {{count} chosen messages are in the attached file {file}.}}",
            { count, file: name },
          ),
        );
  return {
    ok: true,
    text: body === "" ? line : `${body}\n\n${line}`,
    markdown: { name, text: input.markdown.text },
    files: input.files,
  };
}

/** The file's bytes as base64, as `attachment.upload` carries them. */
async function blobBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

/**
 * Uploads the files, then sends one message as me with what it shares. It mentions nobody and
 * answers nothing. Throws the group's own error when a step fails; nothing is sent then.
 */
export async function sendLanGroupShare(input: {
  readonly requestId: string;
  readonly groupId: LanGroupId;
  readonly kind: ShareKind;
  readonly title: string;
  readonly requirementId: LanGroupRequirementId | null;
  readonly plan: Extract<SharePlan, { readonly ok: true }>;
  readonly readFile: (file: ShareFileChoice) => Promise<Blob>;
  readonly command: (
    groupId: LanGroupId,
    command: LanGroupCommand,
    requestId?: string,
  ) => Promise<LanGroupCommandResult>;
}): Promise<void> {
  const { plan } = input;
  const markdown = plan.markdown;
  const uploads = [
    ...(markdown === null
      ? []
      : [
          {
            name: markdown.name,
            mimeType: "text/markdown",
            read: () => Promise.resolve(new Blob([markdown.text], { type: "text/markdown" })),
          },
        ]),
    ...plan.files.map((file) => ({
      name: file.name,
      mimeType: file.mimeType,
      read: () => input.readFile(file),
    })),
  ];
  const attachmentIds: LanGroupAttachmentId[] = [];
  for (const upload of uploads) {
    const blob = await upload.read();
    if (blob.size > LAN_GROUP_ATTACHMENT_MAX_BYTES) {
      throw new Error(
        m(
          msg("{name} is larger than {size} MiB.", {
            name: upload.name,
            size: LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024),
          }),
        ),
      );
    }
    const result = await input.command(
      input.groupId,
      {
        type: "attachment.upload",
        name: upload.name,
        mimeType: upload.mimeType || blob.type || "application/octet-stream",
        base64: await blobBase64(blob),
        purpose: "message",
      },
      `${input.requestId}:${attachmentIds.length}`,
    );
    if (result.attachmentId === undefined) {
      throw new Error(m(msg("The group did not keep the file.")));
    }
    attachmentIds.push(result.attachmentId);
  }
  const share: LanGroupShare = {
    kind: input.kind,
    title: input.title.trim(),
    ...(input.requirementId === null ? {} : { requirementId: input.requirementId }),
  };
  await input.command(
    input.groupId,
    {
      type: "message.send",
      text: plan.text,
      mentions: [],
      replyTo: null,
      ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      share,
    },
    input.requestId,
  );
}
