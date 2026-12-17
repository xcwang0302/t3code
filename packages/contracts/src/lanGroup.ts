import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { BoardColumn } from "./board.ts";
import { ModelSelection } from "./modelSelection.ts";

/**
 * LAN groups (局域网协作): a group lives on its owner's T3 server, see
 * docs/internals/lan-group-design.md. Host, members and browser pages run the same version.
 */

export const LanGroupId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupId"));
export type LanGroupId = typeof LanGroupId.Type;
export const LanGroupMemberId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupMemberId"));
export type LanGroupMemberId = typeof LanGroupMemberId.Type;
export const LanGroupMessageId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupMessageId"));
export type LanGroupMessageId = typeof LanGroupMessageId.Type;
export const LanGroupTaskId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupTaskId"));
export type LanGroupTaskId = typeof LanGroupTaskId.Type;
export const LanGroupDraftId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupDraftId"));
export type LanGroupDraftId = typeof LanGroupDraftId.Type;
/** One offer of one round of an AI task: `${taskId}#${round}`, so a repeated offer is the same job. */
export const LanGroupJobId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupJobId"));
export type LanGroupJobId = typeof LanGroupJobId.Type;
export const LanGroupAttachmentId = TrimmedNonEmptyString.pipe(
  Schema.brand("LanGroupAttachmentId"),
);
export type LanGroupAttachmentId = typeof LanGroupAttachmentId.Type;
export const LanGroupTaskChangeId = TrimmedNonEmptyString.pipe(
  Schema.brand("LanGroupTaskChangeId"),
);
export type LanGroupTaskChangeId = typeof LanGroupTaskChangeId.Type;
/** Chosen by the sender of a command; the host answers a repeated id with the first result. */
export const LanGroupRequestId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupRequestId"));
export type LanGroupRequestId = typeof LanGroupRequestId.Type;
export const LanGroupRequirementId = TrimmedNonEmptyString.pipe(
  Schema.brand("LanGroupRequirementId"),
);
export type LanGroupRequirementId = typeof LanGroupRequirementId.Type;
export const LanGroupDocLinkId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupDocLinkId"));
export type LanGroupDocLinkId = typeof LanGroupDocLinkId.Type;
export const LanGroupAiActionId = TrimmedNonEmptyString.pipe(Schema.brand("LanGroupAiActionId"));
export type LanGroupAiActionId = typeof LanGroupAiActionId.Type;

export const lanGroupJobId = (taskId: LanGroupTaskId, round: number): LanGroupJobId =>
  LanGroupJobId.make(`${taskId}#${round}`);

const REVIEW_JOB_PREFIX = "review:";
/**
 * What an AI reviewer's job carries as its task id: the task or requirement under review, so its
 * job id (`review:${subject}#${reviewRound}`) never meets the work's own job id.
 */
export const lanGroupReviewJobTaskId = (
  subject: LanGroupTaskId | LanGroupRequirementId,
): LanGroupTaskId => LanGroupTaskId.make(`${REVIEW_JOB_PREFIX}${subject}`);
/** The task or requirement a review job is about, or null for a work job's task id. */
export const lanGroupReviewJobSubject = (jobTaskId: string): string | null =>
  jobTaskId.startsWith(REVIEW_JOB_PREFIX) ? jobTaskId.slice(REVIEW_JOB_PREFIX.length) : null;
/** `${taskId}#${round}`, the other way round. */
export const parseLanGroupJobId = (jobId: string) => {
  const hash = jobId.lastIndexOf("#");
  return {
    taskId: LanGroupTaskId.make(jobId.slice(0, Math.max(hash, 1))),
    round: Number(jobId.slice(hash + 1)),
  };
};

export const LAN_GROUP_NAME_MAX_LENGTH = 60;
export const LAN_GROUP_MEMBER_NAME_MAX_LENGTH = 40;
export const LAN_GROUP_MESSAGE_MAX_LENGTH = 8_000;
export const LAN_GROUP_RETURN_REASON_MAX_LENGTH = 4_000;
/** Messages a snapshot carries; older ones are not shown in the first version. */
export const LAN_GROUP_SNAPSHOT_MESSAGE_LIMIT = 300;
export const LAN_GROUP_ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
/** Files one chat message can carry. */
export const LAN_GROUP_MESSAGE_ATTACHMENTS_MAX = 4;
/** All chat files a group keeps, uploaded but not yet sent included. */
export const LAN_GROUP_ATTACHMENTS_TOTAL_MAX_BYTES = 256 * 1024 * 1024;
/** Tasks AIs may hand out under one task a person asked for, and how deep the hand-offs go. */
export const LAN_GROUP_DELEGATION_MAX_TASKS = 8;
export const LAN_GROUP_DELEGATION_MAX_DEPTH = 3;
/** Changes to group tasks one AI job may propose. */
export const LAN_GROUP_TASK_CHANGE_PROPOSALS_MAX = 5;
/** Image types shown inline; every other file is only offered as a download. */
export const LAN_GROUP_INLINE_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const LAN_GROUP_DEFAULT_PORT = 3774;
/** Every host route sits under this prefix on the group port. */
export const LAN_GROUP_HOST_PREFIX = "/lan-group/v1";
/** Browser pages, served by the group port from the web bundle. */
export const LAN_GROUP_BROWSER_JOIN_PATH = "/lan-group/join";
export const LAN_GROUP_BROWSER_APP_PATH = "/lan-group/app";
/**
 * On a member's own T3 server: `${path}/<groupId>/<attachmentId>` reads a group's file for this
 * machine's screens, from its store when it hosts the group, over the member link when it joined.
 */
export const LAN_GROUP_LOCAL_ATTACHMENT_PATH = "/api/lan-group/attachments";
/** One cookie per group a browser joined. */
export const lanGroupSessionCookieName = (groupId: string) => `t3_lan_group_${groupId}`;

export const LanGroupName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LAN_GROUP_NAME_MAX_LENGTH),
);
export const LanGroupMemberName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LAN_GROUP_MEMBER_NAME_MAX_LENGTH),
);

/** A member's job title, set by the member; optional. */
export const LAN_GROUP_MEMBER_PROFILE_FIELD_MAX_LENGTH = 40;
export const LanGroupMemberProfileField = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LAN_GROUP_MEMBER_PROFILE_FIELD_MAX_LENGTH),
);

export const LanGroupMemberRole = Schema.Literals(["owner", "member"]);
export type LanGroupMemberRole = typeof LanGroupMemberRole.Type;
/** desktop: a member's T3 server joined. browser: a person joined from a browser page. */
export const LanGroupMemberClient = Schema.Literals(["desktop", "browser"]);
export type LanGroupMemberClient = typeof LanGroupMemberClient.Type;
export const LanGroupAiStatus = Schema.Literals(["idle", "working", "offline"]);
export type LanGroupAiStatus = typeof LanGroupAiStatus.Type;

export const LanGroupMember = Schema.Struct({
  id: LanGroupMemberId,
  /** The one name shown everywhere; the member can change it, their id stays. */
  name: LanGroupMemberName,
  role: LanGroupMemberRole,
  client: LanGroupMemberClient,
  online: Schema.Boolean,
  joinedAt: IsoDateTime,
  /** Absent until the member fills it in. */
  jobTitle: Schema.optional(LanGroupMemberProfileField),
  /** The last message sequence this member has read; `reads.updated` moves it. */
  readSeq: Schema.optional(NonNegativeInt),
  /** The member's own AI, when their T3 Code offers it to groups. Never for browser members. */
  ai: Schema.NullOr(Schema.Struct({ status: LanGroupAiStatus })),
});
export type LanGroupMember = typeof LanGroupMember.Type;

/** Who can be @-mentioned, and who a task can go to. */
export const LanGroupAssignee = Schema.Union([
  Schema.Struct({ type: Schema.Literal("member"), memberId: LanGroupMemberId }),
  Schema.Struct({ type: Schema.Literal("group-ai") }),
  Schema.Struct({ type: Schema.Literal("member-ai"), memberId: LanGroupMemberId }),
]);
export type LanGroupAssignee = typeof LanGroupAssignee.Type;
export const LanGroupMention = LanGroupAssignee;
export type LanGroupMention = LanGroupAssignee;

/** An AI that takes jobs: the group's, or one member's. */
export const LanGroupAiRef = Schema.Union([
  Schema.Struct({ type: Schema.Literal("group-ai") }),
  Schema.Struct({ type: Schema.Literal("member-ai"), memberId: LanGroupMemberId }),
]);
export type LanGroupAiRef = typeof LanGroupAiRef.Type;

/** Who wrote a message. Only `member` authors can wake an AI. */
export const LanGroupActor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("member"), memberId: LanGroupMemberId }),
  Schema.Struct({ type: Schema.Literal("group-ai") }),
  Schema.Struct({ type: Schema.Literal("member-ai"), memberId: LanGroupMemberId }),
  Schema.Struct({ type: Schema.Literal("system") }),
]);
export type LanGroupActor = typeof LanGroupActor.Type;

export const LanGroupInfo = Schema.Struct({
  id: LanGroupId,
  name: LanGroupName,
  ownerMemberId: LanGroupMemberId,
  createdAt: IsoDateTime,
  groupAi: Schema.Struct({
    /** The host project's name, for members; the project id stays on the host. */
    projectLabel: Schema.NullOr(Schema.String),
    /** Members whose requests the group AI takes without asking the owner. The owner always is. */
    directCommanders: Schema.Array(LanGroupMemberId),
    /** The model and its options (reasoning effort) the owner picked for the group AI; none: defaults. */
    modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
    /** Members whose AI may hand the group AI tasks that start without asking the owner. */
    trustedDispatchers: Schema.optional(Schema.Array(LanGroupMemberId)),
    /** Whether a task's requester may approve the group AI's requests (default true). */
    requesterMayApprove: Schema.optional(Schema.Boolean),
  }),
});
export type LanGroupInfo = typeof LanGroupInfo.Type;

export const LanGroupAttachment = Schema.Struct({
  id: LanGroupAttachmentId,
  name: TrimmedNonEmptyString,
  mimeType: TrimmedNonEmptyString,
  bytes: NonNegativeInt,
});
export type LanGroupAttachment = typeof LanGroupAttachment.Type;

export const LanGroupMessageCard = Schema.Union([
  /** A plan the group AI drafted; its requester or the owner confirms it onto the group board. */
  Schema.Struct({ type: Schema.Literal("task-draft"), draftId: LanGroupDraftId }),
  /** Board changes the group AI made, or asks to make, for the person who asked it. */
  Schema.Struct({ type: Schema.Literal("ai-action"), actionId: LanGroupAiActionId }),
  /** The one card per AI task that updates in place: started, pull request, waiting for review. */
  Schema.Struct({ type: Schema.Literal("task-progress"), taskId: LanGroupTaskId }),
  Schema.Struct({
    type: Schema.Literal("member-event"),
    event: Schema.Literals(["joined", "left", "removed"]),
    memberId: LanGroupMemberId,
  }),
  /** An AI at work needs a person: a command to approve or a question to answer. */
  Schema.Struct({
    type: Schema.Literal("job-request"),
    jobId: LanGroupJobId,
    requestId: TrimmedNonEmptyString,
  }),
  /** An AI at work proposes to change or delete a task; a person agrees or not. */
  Schema.Struct({ type: Schema.Literal("task-change"), proposalId: LanGroupTaskChangeId }),
]);
export type LanGroupMessageCard = typeof LanGroupMessageCard.Type;

/** Where an @ sits in the message text (UTF-16 offsets), so the host strips it in any language. */
export const LanGroupMentionSpan = Schema.Struct({
  mention: LanGroupMention,
  start: NonNegativeInt,
  end: NonNegativeInt,
});
export type LanGroupMentionSpan = typeof LanGroupMentionSpan.Type;

export const LAN_GROUP_SHARE_TITLE_MAX_LENGTH = 200;

/**
 * What a message shares from a member's own T3 Code: a summary, chosen messages, a whole
 * conversation or files. The text says it for readers; long content and files ride as attachments.
 * `requirementId` names a requirement of the same group; `files` carries at least one file.
 */
export const LanGroupShare = Schema.Struct({
  kind: Schema.Literals(["summary", "selection", "conversation", "files"]),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_SHARE_TITLE_MAX_LENGTH)),
  requirementId: Schema.optional(LanGroupRequirementId),
});
export type LanGroupShare = typeof LanGroupShare.Type;

const viewFilters = {
  requirementId: Schema.optional(LanGroupRequirementId),
  taskId: Schema.optional(LanGroupTaskId),
  memberId: Schema.optional(LanGroupMemberId),
  period: Schema.optional(Schema.Literals(["today", "yesterday", "week", "all"])),
};
const publicViews = ["board", "flow", "report", "workload", "delivery", "resources"] as const;

/** Personal AI threads can share a public group view, never a local action or another member's identity. */
export const LanGroupPublicView = Schema.Struct({
  kind: Schema.Literals(publicViews),
  ...viewFilters,
});
export type LanGroupPublicView = typeof LanGroupPublicView.Type;

const tableCell = Schema.String.check(Schema.isMaxLength(500));
export const LanGroupAssistantView = Schema.Struct({
  kind: Schema.Literals([...publicViews, "table", "prototype", "handoff", "personal-board", "pin"]),
  requesterId: LanGroupMemberId,
  ...viewFilters,
  title: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_SHARE_TITLE_MAX_LENGTH)),
  ),
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(LAN_GROUP_MESSAGE_MAX_LENGTH))),
  messageIds: Schema.optional(Schema.Array(LanGroupMessageId).check(Schema.isMaxLength(20))),
  mode: Schema.optional(Schema.Literals(["new", "existing"])),
  columns: Schema.optional(Schema.Array(tableCell).check(Schema.isMaxLength(8))),
  rows: Schema.optional(
    Schema.Array(Schema.Array(tableCell).check(Schema.isMaxLength(8))).check(
      Schema.isMaxLength(40),
    ),
  ),
  html: Schema.optional(Schema.String.check(Schema.isMaxLength(24_000))),
});
export type LanGroupAssistantView = typeof LanGroupAssistantView.Type;
export const LAN_GROUP_PIN_LIMIT = 20;

export const LanGroupMessage = Schema.Struct({
  id: LanGroupMessageId,
  /** The host's event sequence when the message was first written; orders the chat. */
  seq: NonNegativeInt,
  author: LanGroupActor,
  text: Schema.String.check(Schema.isMaxLength(LAN_GROUP_MESSAGE_MAX_LENGTH)),
  mentions: Schema.Array(LanGroupMention),
  replyTo: Schema.NullOr(LanGroupMessageId),
  card: Schema.NullOr(LanGroupMessageCard),
  /** Files sent with the message; a message may carry files and no text. */
  attachments: Schema.optional(Schema.Array(LanGroupAttachment)),
  /** Where the @s sit in `text`, when the sender's client said. */
  mentionSpans: Schema.optional(Schema.Array(LanGroupMentionSpan)),
  share: Schema.optional(LanGroupShare),
  assistant: Schema.optional(LanGroupAssistantView),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LanGroupMessage = typeof LanGroupMessage.Type;

export function canPinGroupMessage(
  message: LanGroupMessage,
  me: LanGroupMemberId,
  owner: LanGroupMemberId,
) {
  return (
    message.author.type !== "system" &&
    message.assistant?.kind !== "handoff" &&
    message.assistant?.kind !== "personal-board" &&
    message.assistant?.kind !== "pin" &&
    (owner === me ||
      ("memberId" in message.author && message.author.memberId === me) ||
      message.assistant?.requesterId === me)
  );
}

export function updateGroupPins(
  pins: readonly LanGroupMessage[] | undefined,
  message: LanGroupMessage,
  pinned: boolean,
) {
  const rest = (pins ?? []).filter((item) => item.id !== message.id);
  return pinned ? [...rest, message].sort((a, b) => b.seq - a.seq) : rest;
}

export const LanGroupJobStage = Schema.Literals([
  "offered",
  "waiting-approval",
  "declined",
  "started",
  "pr-opened",
  "awaiting-review",
  "failed",
]);
export type LanGroupJobStage = typeof LanGroupJobStage.Type;

export const LanGroupChecksState = Schema.Literals(["none", "pending", "passing", "failing"]);
export type LanGroupChecksState = typeof LanGroupChecksState.Type;

/** What the AI doing an AI task last reported, for its round. */
export const LanGroupTaskProgress = Schema.Struct({
  round: NonNegativeInt,
  stage: LanGroupJobStage,
  prUrl: Schema.NullOr(Schema.String),
  prTitle: Schema.NullOr(Schema.String),
  checks: LanGroupChecksState,
  /** The pushed branch, so a task that waits on this one can start from it. */
  branch: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  screenshots: Schema.Array(LanGroupAttachment),
  /** The AI's machine took this round, though it may not have started (no project yet, say). */
  accepted: Schema.optional(Schema.Boolean),
  updatedAt: IsoDateTime,
});
export type LanGroupTaskProgress = typeof LanGroupTaskProgress.Type;

export const LanGroupRoundKind = Schema.Literals(["first", "returned", "retry"]);
export type LanGroupRoundKind = typeof LanGroupRoundKind.Type;

/** An AI handed the task out: who started the chain, and how far down it the task is. */
export const LanGroupTaskOrigin = Schema.Struct({
  /** The AI that handed it out. */
  dispatchedBy: LanGroupAiRef,
  /** The task that AI was working on. */
  parentTaskId: LanGroupTaskId,
  /** The first task in the chain, which a person asked for; limits count against it. */
  rootTaskId: LanGroupTaskId,
  /** 1 for a task handed out by the AI of a task a person asked for. */
  depth: NonNegativeInt,
});
export type LanGroupTaskOrigin = typeof LanGroupTaskOrigin.Type;

export const LAN_GROUP_DOC_LINKS_MAX = 20;
const LAN_GROUP_DOC_LINK_TITLE_MAX_LENGTH = 200;
const LAN_GROUP_DOC_LINK_URL_MAX_LENGTH = 2_000;

const isHttpUrl = Schema.makeFilter(
  (value: string) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  },
  { expected: "an http or https link" },
);
export const LanGroupDocUrl = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LAN_GROUP_DOC_LINK_URL_MAX_LENGTH),
  isHttpUrl,
);

/** A document a requirement or task points at, e.g. a Feishu doc; children show their ancestors'. */
export const LanGroupDocLink = Schema.Struct({
  id: LanGroupDocLinkId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_DOC_LINK_TITLE_MAX_LENGTH)),
  url: LanGroupDocUrl,
  /** Who keeps the document up to date. */
  maintainerId: LanGroupMemberId,
});
export type LanGroupDocLink = typeof LanGroupDocLink.Type;

/**
 * Who checks a task's work once it is delivered. The reviewer is never the one who does the work
 * (a member and that member's AI are different ones).
 */
export const LanGroupTaskReview = Schema.Union([
  /** Its own reviewer passes or returns it. */
  Schema.Struct({ mode: Schema.Literal("reviewer"), reviewer: LanGroupAssignee }),
  /**
   * Reviewed together with its parent: a task an AI handed out with the task it was handed out
   * from, any other in its requirement's whole review once all such tasks there are delivered.
   */
  Schema.Struct({ mode: Schema.Literal("with-parent") }),
  /** Delivered is done. Standalone tasks only. */
  Schema.Struct({ mode: Schema.Literal("none") }),
]);
export type LanGroupTaskReview = typeof LanGroupTaskReview.Type;

/**
 * A requirement (`parentId` null), or a sub-requirement of one; sub-requirements go one level
 * deep. Tasks sit under either, or stand alone.
 */
export const LanGroupRequirement = Schema.Struct({
  id: LanGroupRequirementId,
  groupId: LanGroupId,
  parentId: Schema.NullOr(LanGroupRequirementId),
  title: TrimmedNonEmptyString,
  details: Schema.String,
  requestedBy: LanGroupMemberId,
  /** Answers for it; starts as its requester. */
  ownerId: LanGroupMemberId,
  /** Who new tasks under it go to unless the creator says otherwise; never applied later. */
  defaultAssignee: Schema.NullOr(LanGroupAssignee),
  /** Gives the whole review of its tasks that review with it. */
  reviewer: LanGroupAssignee,
  /** Sub-requirements only: sub-requirements of the same requirement that must pass first. */
  waitsOn: Schema.Array(LanGroupRequirementId),
  /** Its place among its siblings, from 0. */
  order: NonNegativeInt,
  docLinks: Schema.Array(LanGroupDocLink),
  /** Counts the whole reviews: a return, or a change that reopens the review, starts the next. */
  reviewRound: NonNegativeInt,
  /** What an AI reviewer last reported for the whole review's current round. */
  reviewProgress: Schema.NullOr(LanGroupTaskProgress),
  draftId: Schema.NullOr(LanGroupDraftId),
  sourceMessageId: Schema.NullOr(LanGroupMessageId),
  /** Off the board with everything under it, until restored. */
  archivedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LanGroupRequirement = typeof LanGroupRequirement.Type;

export const LanGroupTask = Schema.Struct({
  id: LanGroupTaskId,
  groupId: LanGroupId,
  /** Its requirement or sub-requirement; null for a standalone task. */
  requirementId: Schema.NullOr(LanGroupRequirementId),
  title: TrimmedNonEmptyString,
  details: Schema.String,
  acceptanceCriteria: Schema.Array(Schema.String),
  assignee: LanGroupAssignee,
  review: LanGroupTaskReview,
  /**
   * Tasks that must be done first. One reviewed together with this task only needs delivering,
   * since they pass together.
   */
  waitsOn: Schema.Array(LanGroupTaskId),
  column: BoardColumn,
  requestedBy: LanGroupMemberId,
  /** Starts at 0; a returned review or a retry sends the task to the next round. */
  round: NonNegativeInt,
  returnReason: Schema.NullOr(Schema.String),
  progress: Schema.NullOr(LanGroupTaskProgress),
  /** Its own review's rounds: a return, a reviewer change or a reopened review starts the next. */
  reviewRound: NonNegativeInt,
  /** What an AI reviewer last reported for this task's review in `reviewRound`. */
  reviewProgress: Schema.NullOr(LanGroupTaskProgress),
  /** Its place among the tasks of its parent, from 0; separate from `waitsOn`. */
  order: NonNegativeInt,
  docLinks: Schema.Array(LanGroupDocLink),
  sourceMessageId: Schema.NullOr(LanGroupMessageId),
  /** Images and files that go to the AI with the task, from the message that asked for it. */
  attachments: Schema.optional(Schema.Array(LanGroupAttachment)),
  /** Set when an AI handed this task out while working on another one. */
  origin: Schema.optional(Schema.NullOr(LanGroupTaskOrigin)),
  /**
   * The model (and its options) the assignee picked when handing their own task to their AI;
   * only that member's machine uses it. Null: that machine's settings decide.
   */
  aiModel: Schema.optional(Schema.NullOr(ModelSelection)),
  /** Why the current round started: the first offer, a review sent it back, or a retry. */
  roundKind: Schema.optional(LanGroupRoundKind),
  /**
   * The person whose task this was before they handed it to an AI. Until that AI takes the
   * round, or after it declines, they can take it back or hand it to another AI.
   */
  handedOnBy: Schema.optional(Schema.NullOr(LanGroupMemberId)),
  /** Taken off the board until restored, keeping its rounds; never counts as done. */
  archivedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type LanGroupTask = typeof LanGroupTask.Type;

/** How a draft task is reviewed; a null reviewer is someone the group AI could not tell. */
export const LanGroupDraftReview = Schema.Union([
  /** With its sub-requirement's whole review; directly under the requirement, its requester's. */
  Schema.Struct({ mode: Schema.Literal("with-parent") }),
  Schema.Struct({ mode: Schema.Literal("reviewer"), reviewer: Schema.NullOr(LanGroupAssignee) }),
]);
export type LanGroupDraftReview = typeof LanGroupDraftReview.Type;

export const LanGroupDraftTask = Schema.Struct({
  /** Names the task inside the draft; `waitsOn` uses these. */
  ref: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  details: Schema.String,
  acceptanceCriteria: Schema.Array(Schema.String),
  /** Null: the request did not say who, so a person picks before confirming. */
  assignee: Schema.NullOr(LanGroupAssignee),
  /** Omit to keep the assigned AI's selection, null to return to its defaults. */
  aiModel: Schema.optional(Schema.NullOr(ModelSelection)),
  review: LanGroupDraftReview,
  /** The ref of its sub-requirement; null: directly under the requirement. */
  subRequirement: Schema.NullOr(TrimmedNonEmptyString),
  waitsOn: Schema.Array(TrimmedNonEmptyString),
});
export type LanGroupDraftTask = typeof LanGroupDraftTask.Type;

export const LanGroupDraftSubRequirement = Schema.Struct({
  ref: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  /** Gives the whole review of its tasks; null until someone picks. */
  reviewer: Schema.NullOr(LanGroupAssignee),
  /** Refs of sub-requirements that must pass first. */
  waitsOn: Schema.Array(TrimmedNonEmptyString),
});
export type LanGroupDraftSubRequirement = typeof LanGroupDraftSubRequirement.Type;

/** What the group AI built a draft from, for the card's "根据 …" line. */
export const LanGroupDraftSource = Schema.Struct({
  /** The stretch of chat it summarised; null: only the message that asked. */
  discussion: Schema.NullOr(
    Schema.Struct({
      fromSeq: NonNegativeInt,
      toSeq: NonNegativeInt,
      from: IsoDateTime,
      to: IsoDateTime,
    }),
  ),
  /** Documents it read. */
  docs: Schema.Array(Schema.Struct({ title: TrimmedNonEmptyString, url: TrimmedNonEmptyString })),
});
export type LanGroupDraftSource = typeof LanGroupDraftSource.Type;

export const LanGroupDraftStatus = Schema.Literals(["pending", "confirmed", "discarded"]);
export type LanGroupDraftStatus = typeof LanGroupDraftStatus.Type;

export const LanGroupDraft = Schema.Struct({
  version: Schema.optional(NonNegativeInt),
  id: LanGroupDraftId,
  title: TrimmedNonEmptyString,
  requestedBy: LanGroupMemberId,
  sourceMessageId: Schema.NullOr(LanGroupMessageId),
  source: LanGroupDraftSource,
  subRequirements: Schema.Array(LanGroupDraftSubRequirement),
  tasks: Schema.Array(LanGroupDraftTask),
  status: LanGroupDraftStatus,
  /** confirmed: who and when. */
  confirmedBy: Schema.NullOr(LanGroupMemberId),
  confirmedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type LanGroupDraft = typeof LanGroupDraft.Type;

/** What the requester or owner may change on a pending draft; the rest stays. */
export const LanGroupDraftContent = Schema.Struct({
  title: TrimmedNonEmptyString,
  subRequirements: Schema.Array(LanGroupDraftSubRequirement),
  tasks: Schema.Array(LanGroupDraftTask),
});
export type LanGroupDraftContent = typeof LanGroupDraftContent.Type;

export const LanGroupJob = Schema.Struct({
  id: LanGroupJobId,
  groupId: LanGroupId,
  groupName: LanGroupName,
  taskId: LanGroupTaskId,
  round: NonNegativeInt,
  ai: LanGroupAiRef,
  requestedBy: Schema.Struct({ memberId: LanGroupMemberId, name: LanGroupMemberName }),
  task: Schema.Struct({
    title: TrimmedNonEmptyString,
    details: Schema.String,
    acceptanceCriteria: Schema.Array(Schema.String),
    requirement: Schema.NullOr(Schema.String),
  }),
  /** Why the last round was returned; null on the first round. */
  returnReason: Schema.NullOr(Schema.String),
  /**
   * Set when the job is a review: the work it checks, as delivered. The AI gives its verdict with
   * `job.review`.
   */
  review: Schema.optional(
    Schema.Array(
      Schema.Struct({
        /** What `lan_group_review_verdict` names to send only this item back. */
        taskId: Schema.optional(LanGroupTaskId),
        title: TrimmedNonEmptyString,
        details: Schema.String,
        acceptanceCriteria: Schema.Array(Schema.String),
        prUrl: Schema.NullOr(Schema.String),
        branch: Schema.NullOr(Schema.String),
        summary: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  /** Documents the task and what it sits under point to (its own and its ancestors'). */
  docLinks: Schema.optional(
    Schema.Array(Schema.Struct({ title: TrimmedNonEmptyString, url: TrimmedNonEmptyString })),
  ),
  /** A pushed branch of a task this one waited on, to start from; null starts from the default. */
  baseBranch: Schema.NullOr(Schema.String),
  /** Images and files to hand the AI; the machine fetches them from the host. */
  attachments: Schema.optional(Schema.Array(LanGroupAttachment)),
  /** Set when another AI handed the task out; the approval rules treat that AI as the requester. */
  origin: Schema.optional(Schema.NullOr(LanGroupTaskOrigin)),
  /**
   * With `origin`: the member whose AI handed it out, the group owner for the group AI, which a
   * machine that only joined the group cannot tell by itself.
   */
  dispatcherOwnerId: Schema.optional(LanGroupMemberId),
  /** The assignee's own pick when they handed their task to their AI. */
  aiModel: Schema.optional(Schema.NullOr(ModelSelection)),
  roundKind: Schema.optional(LanGroupRoundKind),
  offeredAt: IsoDateTime,
});
export type LanGroupJob = typeof LanGroupJob.Type;

/** A question the AI asks, simplified from the thread's own request. */
export const LanGroupJobQuestion = Schema.Struct({
  id: TrimmedNonEmptyString,
  question: TrimmedNonEmptyString,
  options: Schema.Array(TrimmedNonEmptyString),
  multiSelect: Schema.Boolean,
  /** Whether an answer outside `options` is accepted. */
  allowCustom: Schema.Boolean,
});
export type LanGroupJobQuestion = typeof LanGroupJobQuestion.Type;

export const LanGroupJobRequestStatus = Schema.Literals([
  "pending",
  "approved",
  "declined",
  "answered",
  /** Settled in the thread itself, or no longer needed. */
  "closed",
]);
export type LanGroupJobRequestStatus = typeof LanGroupJobRequestStatus.Type;

/**
 * Something an AI at work waits on a person for, mirrored into the group: approve a command (or
 * another action) or answer questions. The AI's owner can always settle it; the task's requester
 * too unless the owner turned that off for the group.
 */
export const LanGroupJobRequest = Schema.Struct({
  jobId: LanGroupJobId,
  taskId: LanGroupTaskId,
  /** The thread's own request id, unique within the job. */
  requestId: TrimmedNonEmptyString,
  kind: Schema.Literals(["approval", "question"]),
  /** approval: what the AI wants to do, e.g. the command line. */
  title: Schema.String,
  /** approval: the AI's reason or the tool's details, as plain text. */
  detail: Schema.String,
  /** question only. */
  questions: Schema.Array(LanGroupJobQuestion),
  /** Members who may settle it, decided by the AI's machine. */
  deciders: Schema.Array(LanGroupMemberId),
  status: LanGroupJobRequestStatus,
  resolvedBy: Schema.NullOr(LanGroupMemberId),
  /** declined: the reason given. */
  reason: Schema.NullOr(Schema.String),
  /** answered: question id → chosen or typed answers. */
  answers: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LanGroupJobRequest = typeof LanGroupJobRequest.Type;

/** A person settling a job request, passed on to the AI's machine. */
export const LanGroupJobRequestAnswer = Schema.Struct({
  jobId: LanGroupJobId,
  requestId: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "decline", "answer"]),
  reason: Schema.NullOr(Schema.String),
  answers: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  by: Schema.Struct({ memberId: LanGroupMemberId, name: LanGroupMemberName }),
});
export type LanGroupJobRequestAnswer = typeof LanGroupJobRequestAnswer.Type;

/** A group reply to a task's progress card, passed into the AI's thread. */
export const LanGroupJobMessage = Schema.Struct({
  jobId: LanGroupJobId,
  messageId: LanGroupMessageId,
  from: Schema.Struct({ memberId: LanGroupMemberId, name: LanGroupMemberName }),
  text: Schema.String,
  attachments: Schema.Array(LanGroupAttachment),
});
export type LanGroupJobMessage = typeof LanGroupJobMessage.Type;

/** What changes on a task; the fields left out stay as they are. */
export const LanGroupTaskEdit = Schema.Struct({
  appendAcceptanceCriteria: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  title: Schema.optional(TrimmedNonEmptyString),
  details: Schema.optional(Schema.String),
  acceptanceCriteria: Schema.optional(Schema.Array(Schema.String)),
  assignee: Schema.optional(LanGroupAssignee),
});
export type LanGroupTaskEdit = typeof LanGroupTaskEdit.Type;

export const LanGroupTaskChange = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("update"), fields: LanGroupTaskEdit }),
  Schema.Struct({ kind: Schema.Literal("delete") }),
]);
export type LanGroupTaskChange = typeof LanGroupTaskChange.Type;

export const LanGroupTaskChangeStatus = Schema.Literals([
  "pending",
  "approved",
  "declined",
  /** Approved, but the task could no longer be changed that way (it started, say). */
  "stale",
]);
export type LanGroupTaskChangeStatus = typeof LanGroupTaskChangeStatus.Type;

/**
 * An AI at work proposes to change or delete a group task. The task's requester or the group
 * owner agrees or not; an agreed change is made as that person, by the same rules.
 */
export const LanGroupTaskChangeProposal = Schema.Struct({
  id: LanGroupTaskChangeId,
  /** The job of the AI that proposed it; that AI hears how it was settled. */
  jobId: LanGroupJobId,
  proposedBy: LanGroupAiRef,
  taskId: LanGroupTaskId,
  change: LanGroupTaskChange,
  /** The task as it was when proposed, so the card shows before and after. */
  before: Schema.Struct({
    title: TrimmedNonEmptyString,
    details: Schema.String,
    acceptanceCriteria: Schema.Array(Schema.String),
    assignee: LanGroupAssignee,
  }),
  reason: Schema.String,
  /** The task's requester and the group owner. */
  deciders: Schema.Array(LanGroupMemberId),
  status: LanGroupTaskChangeStatus,
  resolvedBy: Schema.NullOr(LanGroupMemberId),
  /** declined: the reason given, if any. */
  declineReason: Schema.NullOr(Schema.String),
  /** stale: why the change could not be made. */
  staleReason: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LanGroupTaskChangeProposal = typeof LanGroupTaskChangeProposal.Type;

export const LanGroupJobDecision = Schema.Literals(["accept", "decline"]);
export type LanGroupJobDecision = typeof LanGroupJobDecision.Type;

export const LanGroupJobReport = Schema.Struct({
  jobId: LanGroupJobId,
  stage: LanGroupJobStage,
  prUrl: Schema.optional(Schema.NullOr(Schema.String)),
  prTitle: Schema.optional(Schema.NullOr(Schema.String)),
  checks: Schema.optional(LanGroupChecksState),
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  summary: Schema.optional(Schema.NullOr(Schema.String)),
  screenshots: Schema.optional(Schema.Array(LanGroupAttachmentId)),
  /**
   * Counts up with each new report of the job; a retry repeats it. The host applies a report only
   * when it is newer than the last one it applied.
   */
  seq: Schema.optional(NonNegativeInt),
});
export type LanGroupJobReport = typeof LanGroupJobReport.Type;

const LanGroupAttachmentIds = Schema.Array(LanGroupAttachmentId).check(
  Schema.isMaxLength(LAN_GROUP_MESSAGE_ATTACHMENTS_MAX),
);

/** One item a review sends back, with why. */
export const LanGroupReviewReturn = Schema.Struct({
  taskId: LanGroupTaskId,
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
});

/** What a doc link hangs on. */
export const LanGroupDocLinkTarget = Schema.Union([
  Schema.Struct({ type: Schema.Literal("requirement"), requirementId: LanGroupRequirementId }),
  Schema.Struct({ type: Schema.Literal("task"), taskId: LanGroupTaskId }),
]);
export type LanGroupDocLinkTarget = typeof LanGroupDocLinkTarget.Type;

export const LanGroupCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("message.send"),
    /** May be empty when the message carries attachments. */
    text: TrimmedString.check(Schema.isMaxLength(LAN_GROUP_MESSAGE_MAX_LENGTH)),
    mentions: Schema.Array(LanGroupMention),
    replyTo: Schema.NullOr(LanGroupMessageId),
    /** Files uploaded with `attachment.upload` (purpose `message`) by the sender. */
    attachmentIds: Schema.optional(LanGroupAttachmentIds),
    mentionSpans: Schema.optional(Schema.Array(LanGroupMentionSpan)),
    share: Schema.optional(LanGroupShare),
    /** Written by one of the sender's own threads (`lan_group_send_message`): shown as their AI's. */
    fromMyAi: Schema.optional(Schema.Boolean),
    view: Schema.optional(LanGroupPublicView),
  }),
  Schema.Struct({
    type: Schema.Literal("message.pin"),
    messageId: LanGroupMessageId,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("read.mark"), seq: NonNegativeInt }),
  // A pending draft: its requester or the group owner. Confirming again puts nothing new up.
  Schema.Struct({
    type: Schema.Literal("draft.confirm"),
    draftId: LanGroupDraftId,
    expectedVersion: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({ type: Schema.Literal("draft.discard"), draftId: LanGroupDraftId }),
  /** Whoever may confirm it rewrites what it says, e.g. picks who does a task. */
  Schema.Struct({
    type: Schema.Literal("draft.update"),
    expectedVersion: Schema.optional(NonNegativeInt),
    draftId: LanGroupDraftId,
    ...LanGroupDraftContent.fields,
  }),
  /**
   * A button on a group AI card: run one of its options as the clicker (`option` 0 to confirm).
   * Only its deciders; nothing runs when what it touches changed since the card was made.
   */
  Schema.Struct({
    type: Schema.Literal("ai-action.apply"),
    actionId: LanGroupAiActionId,
    option: NonNegativeInt,
  }),
  /** Its deciders drop a card that waits for them. */
  Schema.Struct({ type: Schema.Literal("ai-action.cancel"), actionId: LanGroupAiActionId }),
  /**
   * Who it ran as reverses what it did. Refused when what it touched changed since, unless
   * `force` after the warning.
   */
  Schema.Struct({
    type: Schema.Literal("ai-action.undo"),
    actionId: LanGroupAiActionId,
    force: Schema.optional(Schema.Boolean),
  }),
  // Owner
  Schema.Struct({
    type: Schema.Literal("group.update"),
    name: Schema.optional(LanGroupName),
    /** A project on the host. Only the owner's own client can name one. */
    groupAiProjectId: Schema.optional(Schema.NullOr(ProjectId)),
    directCommanders: Schema.optional(Schema.Array(LanGroupMemberId)),
    /** Only the owner's own client: a model on the host. */
    groupAiModel: Schema.optional(Schema.NullOr(ModelSelection)),
    groupAiTrustedDispatchers: Schema.optional(Schema.Array(LanGroupMemberId)),
    groupAiRequesterMayApprove: Schema.optional(Schema.Boolean),
  }),
  // Any member; under a requirement, only who may edit it
  Schema.Struct({
    type: Schema.Literal("task.create"),
    title: TrimmedNonEmptyString,
    details: Schema.String,
    acceptanceCriteria: Schema.Array(Schema.String),
    /** Left out: its requirement's default assignee, which it must then have. */
    assignee: Schema.optional(LanGroupAssignee),
    /** e.g. "做完后交给…": the new task waits on these. */
    waitsOn: Schema.Array(LanGroupTaskId),
    attachmentIds: Schema.optional(LanGroupAttachmentIds),
    /** Its requirement or sub-requirement; left out or null: a standalone task. */
    requirementId: Schema.optional(Schema.NullOr(LanGroupRequirementId)),
    /**
     * Left out: with its sub-requirement inside one, its requester directly under a
     * requirement, none for a standalone task.
     */
    review: Schema.optional(LanGroupTaskReview),
  }),
  /** The assignee of a person's work task hands it to their own AI. Older clients send it. */
  Schema.Struct({
    type: Schema.Literal("task.assignToMyAi"),
    taskId: LanGroupTaskId,
    aiModel: Schema.NullOr(ModelSelection),
  }),
  /**
   * The assignee of a person's work task hands it to an AI: their own, the group AI or another
   * member's. A model can only be picked for their own AI.
   */
  Schema.Struct({
    type: Schema.Literal("task.handToAi"),
    taskId: LanGroupTaskId,
    ai: LanGroupAiRef,
    aiModel: Schema.NullOr(ModelSelection),
  }),
  /**
   * An AI task's current round that failed or was declined, offered again: its AI's owner, its
   * requester or the group owner.
   */
  Schema.Struct({
    type: Schema.Literal("task.retry"),
    taskId: LanGroupTaskId,
    expectedRound: NonNegativeInt,
  }),
  /** A failed or declined task nothing waits on, off the board: its requester or the group owner. */
  Schema.Struct({ type: Schema.Literal("task.remove"), taskId: LanGroupTaskId }),
  /**
   * Its requester or the group owner changes a task that has not started or that failed; who it
   * is for only before it starts.
   */
  Schema.Struct({
    type: Schema.Literal("task.update"),
    taskId: LanGroupTaskId,
    ...LanGroupTaskEdit.fields,
  }),
  /**
   * Who may edit the task archives it (restorable), when nothing on the board waits on it and it
   * is not under way or under review.
   */
  Schema.Struct({ type: Schema.Literal("task.delete"), taskId: LanGroupTaskId }),
  // Who may edit the task: its requester, its requirement's owner or requester, or the group owner
  Schema.Struct({ type: Schema.Literal("task.restore"), taskId: LanGroupTaskId }),
  /** Under another requirement or sub-requirement, or standalone (null). */
  Schema.Struct({
    type: Schema.Literal("task.move"),
    taskId: LanGroupTaskId,
    requirementId: Schema.NullOr(LanGroupRequirementId),
  }),
  /** Right after `afterId` among its parent's tasks; null puts it first. */
  Schema.Struct({
    type: Schema.Literal("task.reorder"),
    taskId: LanGroupTaskId,
    afterId: Schema.NullOr(LanGroupTaskId),
  }),
  Schema.Struct({
    type: Schema.Literal("task.setReview"),
    taskId: LanGroupTaskId,
    review: LanGroupTaskReview,
  }),
  Schema.Struct({
    type: Schema.Literal("task.setWaitsOn"),
    taskId: LanGroupTaskId,
    waitsOn: Schema.Array(LanGroupTaskId),
  }),
  /** Any member makes a requirement; a sub-requirement only who may edit its requirement. */
  Schema.Struct({
    type: Schema.Literal("requirement.create"),
    parentId: Schema.NullOr(LanGroupRequirementId),
    title: TrimmedNonEmptyString,
    details: Schema.String,
    /** Left out: the caller. */
    ownerId: Schema.optional(LanGroupMemberId),
    defaultAssignee: Schema.optional(Schema.NullOr(LanGroupAssignee)),
    /** Left out: the caller. */
    reviewer: Schema.optional(LanGroupAssignee),
    waitsOn: Schema.optional(Schema.Array(LanGroupRequirementId)),
  }),
  // Who may edit it: its requester or owner, its requirement's, or the group owner
  Schema.Struct({
    type: Schema.Literal("requirement.update"),
    requirementId: LanGroupRequirementId,
    title: Schema.optional(TrimmedNonEmptyString),
    details: Schema.optional(Schema.String),
    ownerId: Schema.optional(LanGroupMemberId),
    defaultAssignee: Schema.optional(Schema.NullOr(LanGroupAssignee)),
    reviewer: Schema.optional(LanGroupAssignee),
    waitsOn: Schema.optional(Schema.Array(LanGroupRequirementId)),
  }),
  /** Right after `afterId` among its siblings; null puts it first. */
  Schema.Struct({
    type: Schema.Literal("requirement.reorder"),
    requirementId: LanGroupRequirementId,
    afterId: Schema.NullOr(LanGroupRequirementId),
  }),
  /** Off the board with everything under it, when nothing outside it waits on it. */
  Schema.Struct({
    type: Schema.Literal("requirement.archive"),
    requirementId: LanGroupRequirementId,
  }),
  Schema.Struct({
    type: Schema.Literal("requirement.restore"),
    requirementId: LanGroupRequirementId,
  }),
  /**
   * Its reviewer's whole review, once every task reviewing with it is delivered: the tasks named
   * in `returns` go back with their reason, every other delivered one passes.
   */
  Schema.Struct({
    type: Schema.Literal("requirement.review"),
    requirementId: LanGroupRequirementId,
    returns: Schema.Array(LanGroupReviewReturn),
    /** The review round the verdict is about. */
    expectedRound: Schema.optional(NonNegativeInt),
  }),
  /** Who may edit the requirement or task. */
  Schema.Struct({
    type: Schema.Literal("docLink.add"),
    target: LanGroupDocLinkTarget,
    title: LanGroupDocLink.fields.title,
    url: LanGroupDocUrl,
    /** Left out: the caller. */
    maintainerId: Schema.optional(LanGroupMemberId),
  }),
  Schema.Struct({
    type: Schema.Literal("docLink.remove"),
    target: LanGroupDocLinkTarget,
    docLinkId: LanGroupDocLinkId,
  }),
  /** A decider agrees to an AI's proposed task change, which is then made as them, or not. */
  Schema.Struct({
    type: Schema.Literal("task-change.answer"),
    proposalId: LanGroupTaskChangeId,
    decision: Schema.Literals(["approve", "decline"]),
    reason: Schema.optional(
      Schema.NullOr(TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH))),
    ),
  }),
  /** A member settling an AI's request in the group; the host passes it to the AI's machine. */
  Schema.Struct({
    type: Schema.Literal("job-request.answer"),
    jobId: LanGroupJobId,
    requestId: TrimmedNonEmptyString,
    decision: Schema.Literals(["approve", "decline", "answer"]),
    reason: Schema.NullOr(
      TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
    ),
    answers: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  }),
  Schema.Struct({ type: Schema.Literal("invite.renew") }),
  Schema.Struct({ type: Schema.Literal("member.remove"), memberId: LanGroupMemberId }),
  // Any member, about itself: its name, and its job title (null clears it)
  Schema.Struct({
    type: Schema.Literal("profile.set"),
    name: LanGroupMemberName,
    jobTitle: Schema.NullOr(LanGroupMemberProfileField),
  }),
  // `review.*`: its reviewer, or in the stead of an AI or a departed reviewer its requester or
  // the group owner. A task reviewing with its parent task is settled with it; one in a whole
  // review alone. `expectedRound`: the task's round the verdict is about.
  Schema.Struct({ type: Schema.Literal("task.complete"), taskId: LanGroupTaskId }),
  Schema.Struct({
    type: Schema.Literal("review.pass"),
    taskId: LanGroupTaskId,
    expectedRound: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    type: Schema.Literal("review.return"),
    taskId: LanGroupTaskId,
    reason: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
    expectedRound: Schema.optional(NonNegativeInt),
  }),
  // A member's T3 server, about the AI it runs
  Schema.Struct({
    type: Schema.Literal("ai.presence"),
    offered: Schema.Boolean,
    status: LanGroupAiStatus,
  }),
  Schema.Struct({
    type: Schema.Literal("job.decide"),
    jobId: LanGroupJobId,
    decision: LanGroupJobDecision,
  }),
  Schema.Struct({ type: Schema.Literal("job.report"), report: LanGroupJobReport }),
  /**
   * The AI running a review job passes the work or sends it back (the `lan_group_review_verdict`
   * tool). The host checks the job is that machine's and its round is the review's current one.
   */
  Schema.Struct({
    type: Schema.Literal("job.review"),
    jobId: LanGroupJobId,
    verdict: Schema.Literals(["pass", "return"]),
    reason: TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
    /** With `return`: only these items go back, each with its reason; the rest pass. */
    returns: Schema.optional(Schema.Array(LanGroupReviewReturn)),
  }),
  /** The machine mirrors (or updates) a request its AI waits on into the group. */
  Schema.Struct({ type: Schema.Literal("job-request.upsert"), request: LanGroupJobRequest }),
  /**
   * The AI working on `parentJobId` hands out a task (the `lan_group_delegate` tool). The host
   * checks the job is that machine's, current and running, and the chain's limits.
   */
  Schema.Struct({
    type: Schema.Literal("job.delegate"),
    parentJobId: LanGroupJobId,
    /** Stable per tool call, so a retried call creates one task. */
    callId: TrimmedNonEmptyString,
    assignee: LanGroupAssignee,
    title: TrimmedNonEmptyString,
    details: Schema.String,
    acceptanceCriteria: Schema.Array(Schema.String),
    /** true: wait until the parent task is done. false: start now, alongside it. */
    afterParent: Schema.Boolean,
    /** Attachments of the parent task to pass on. */
    attachmentIds: Schema.optional(LanGroupAttachmentIds),
  }),
  /**
   * The AI working on `parentJobId` proposes to change or delete a task (the
   * `lan_group_propose_task_change` tool); a person settles it with `task-change.answer`.
   */
  Schema.Struct({
    type: Schema.Literal("task-change.propose"),
    parentJobId: LanGroupJobId,
    /** Stable per tool call, so a retried call files one proposal. */
    callId: TrimmedNonEmptyString,
    taskId: LanGroupTaskId,
    change: LanGroupTaskChange,
    reason: TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
  }),
  Schema.Struct({
    type: Schema.Literal("attachment.upload"),
    name: TrimmedNonEmptyString,
    mimeType: TrimmedNonEmptyString,
    /** Base64 of at most LAN_GROUP_ATTACHMENT_MAX_BYTES bytes. */
    base64: Schema.String,
    /**
     * message: any member, for a message they send next; kept 24 h until sent.
     * screenshot (default): an AI's screenshot, only from a member whose AI has a job running.
     */
    purpose: Schema.optional(Schema.Literals(["message", "screenshot"])),
  }),
]);
export type LanGroupCommand = typeof LanGroupCommand.Type;
export type LanGroupCommandType = LanGroupCommand["type"];

/** Board commands the group AI may run for the person who asked it; never a review verdict. */
const LAN_GROUP_AI_OPERATION_TYPES = [
  "requirement.update",
  "requirement.reorder",
  "requirement.archive",
  "requirement.restore",
  "task.update",
  "task.move",
  "task.reorder",
  "task.setWaitsOn",
  "task.setReview",
  "task.delete",
  "task.restore",
  "task.retry",
  "docLink.add",
  "docLink.remove",
] as const satisfies ReadonlyArray<LanGroupCommandType>;
export type LanGroupAiOperation = Extract<
  LanGroupCommand,
  { readonly type: (typeof LAN_GROUP_AI_OPERATION_TYPES)[number] }
>;
const isLanGroupAiOperation = (command: LanGroupCommand): command is LanGroupAiOperation =>
  (LAN_GROUP_AI_OPERATION_TYPES as ReadonlyArray<string>).includes(command.type);
export const LanGroupAiOperation = LanGroupCommand.pipe(
  Schema.refine(isLanGroupAiOperation, { expected: "a board operation" }),
);

// Earlier releases stored creation commands in cards. Keep their receipts readable.
const StoredAiOperation = Schema.Union([
  LanGroupAiOperation,
  LanGroupCommand.pipe(
    Schema.refine(
      (
        command,
      ): command is Extract<LanGroupCommand, { type: "task.create" | "requirement.create" }> =>
        command.type === "task.create" || command.type === "requirement.create",
    ),
  ),
]);
export type LanGroupStoredAiOperation = typeof StoredAiOperation.Type;

/** A requirement or task a group AI card touches, as it was when the card was last written. */
export const LanGroupAiActionItem = Schema.Struct({
  target: LanGroupDocLinkTarget,
  title: Schema.String,
  /** Its `updatedAt` then; another value now means someone changed it since. */
  updatedAt: IsoDateTime,
});
export type LanGroupAiActionItem = typeof LanGroupAiActionItem.Type;

export const LanGroupAiActionStatus = Schema.Literals([
  "pending",
  "applied",
  "cancelled",
  /** What it touches changed before anyone clicked; nothing ran. */
  "stale",
  /** Its first operation was refused; nothing ran. */
  "failed",
  "undone",
]);
export type LanGroupAiActionStatus = typeof LanGroupAiActionStatus.Type;

/**
 * Board changes the group AI made, or asks to make, for one request. `applied`: plain edits it
 * made at once as the sender, undoable. `confirm`: archiving, or several items, waiting for the
 * sender. `choose`: the request was unclear (display order or what waits on what); nothing runs
 * until the sender picks. `proposal`: the sender may not make the change; one of `deciders` may.
 */
export const LanGroupAiAction = Schema.Struct({
  id: LanGroupAiActionId,
  kind: Schema.Literals(["applied", "confirm", "choose", "proposal"]),
  requestedBy: LanGroupMemberId,
  sourceMessageId: LanGroupMessageId,
  options: Schema.Array(
    Schema.Struct({
      choice: Schema.Literals(["do", "display-order", "waits-on"]),
      operations: Schema.Array(StoredAiOperation),
    }),
  ),
  items: Schema.Array(LanGroupAiActionItem),
  /** Who may click: the sender, or for a proposal those who may make the change. */
  deciders: Schema.Array(LanGroupMemberId),
  status: LanGroupAiActionStatus,
  applied: Schema.NullOr(
    Schema.Struct({
      option: NonNegativeInt,
      by: LanGroupMemberId,
      at: IsoDateTime,
      /** How many of the option's operations ran; fewer when one was refused. */
      ran: NonNegativeInt,
      /** What reverses it, in order; null when something it did cannot be reversed. */
      undo: Schema.NullOr(Schema.Array(StoredAiOperation)),
    }),
  ),
  /** Why an operation was refused, or what changed and made it stale. */
  problem: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LanGroupAiAction = typeof LanGroupAiAction.Type;

export const LanGroupSnapshot = Schema.Struct({
  group: LanGroupInfo,
  me: LanGroupMemberId,
  members: Schema.Array(LanGroupMember),
  /** The newest messages, oldest first. */
  messages: Schema.Array(LanGroupMessage),
  pinnedMessages: Schema.optional(
    Schema.Array(LanGroupMessage).check(Schema.isMaxLength(LAN_GROUP_PIN_LIMIT)),
  ),
  requirements: Schema.Array(LanGroupRequirement),
  tasks: Schema.Array(LanGroupTask),
  drafts: Schema.Array(LanGroupDraft),
  /** Requests of AIs at work that are pending or were settled recently. */
  jobRequests: Schema.optional(Schema.Array(LanGroupJobRequest)),
  /** Task changes AIs proposed that are pending or were settled recently. */
  taskChanges: Schema.optional(Schema.Array(LanGroupTaskChangeProposal)),
  /** Group AI cards that wait for someone, or were settled recently. */
  aiActions: Schema.optional(Schema.Array(LanGroupAiAction)),
  /** The last event sequence the snapshot includes; subscribe after it. */
  lastSeq: NonNegativeInt,
  /** The last message sequence `me` has read. */
  readSeq: NonNegativeInt,
  /** Owner only: the current invite link. */
  inviteUrl: Schema.NullOr(Schema.String),
});
export type LanGroupSnapshot = typeof LanGroupSnapshot.Type;

export const LanGroupEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("group.updated"), group: LanGroupInfo }),
  Schema.Struct({ type: Schema.Literal("member.upserted"), member: LanGroupMember }),
  Schema.Struct({ type: Schema.Literal("member.removed"), memberId: LanGroupMemberId }),
  Schema.Struct({ type: Schema.Literal("message.upserted"), message: LanGroupMessage }),
  Schema.Struct({
    type: Schema.Literal("message.pinned"),
    message: LanGroupMessage,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("requirement.upserted"),
    requirement: LanGroupRequirement,
  }),
  Schema.Struct({ type: Schema.Literal("task.upserted"), task: LanGroupTask }),
  Schema.Struct({ type: Schema.Literal("draft.upserted"), draft: LanGroupDraft }),
  /** Only to the member it is about. */
  Schema.Struct({ type: Schema.Literal("read.updated"), readSeq: NonNegativeInt }),
  /** Members' read positions that moved, gathered into one event a short while apart. */
  Schema.Struct({
    type: Schema.Literal("reads.updated"),
    reads: Schema.Array(Schema.Struct({ memberId: LanGroupMemberId, readSeq: NonNegativeInt })),
  }),
  /** Only to the member whose machine runs that AI (the host itself for the group AI). */
  Schema.Struct({ type: Schema.Literal("job.offered"), job: LanGroupJob }),
  Schema.Struct({ type: Schema.Literal("job.withdrawn"), jobId: LanGroupJobId }),
  /** Only to the machine running the job's AI: a person settled one of its requests. */
  Schema.Struct({ type: Schema.Literal("job.answered"), answer: LanGroupJobRequestAnswer }),
  /** Only to the machine running the job's AI: someone replied to the task's progress card. */
  Schema.Struct({ type: Schema.Literal("job.message"), message: LanGroupJobMessage }),
  Schema.Struct({ type: Schema.Literal("job-request.upserted"), request: LanGroupJobRequest }),
  Schema.Struct({
    type: Schema.Literal("task-change.upserted"),
    proposal: LanGroupTaskChangeProposal,
  }),
  Schema.Struct({ type: Schema.Literal("ai-action.upserted"), action: LanGroupAiAction }),
  /** Only to the removed member; the connection closes after it. */
  Schema.Struct({ type: Schema.Literal("you.removed") }),
  /** The host no longer has the events after the subscriber's position: take a new snapshot. */
  Schema.Struct({ type: Schema.Literal("resync.required") }),
]);
export type LanGroupEvent = typeof LanGroupEvent.Type;

export const LanGroupEventEnvelope = Schema.Struct({
  seq: NonNegativeInt,
  event: LanGroupEvent,
});
export type LanGroupEventEnvelope = typeof LanGroupEventEnvelope.Type;

export const LanGroupCommandEnvelope = Schema.Struct({
  requestId: LanGroupRequestId,
  command: LanGroupCommand,
});
export type LanGroupCommandEnvelope = typeof LanGroupCommandEnvelope.Type;

export const LanGroupCommandResult = Schema.Struct({
  /** invite.renew */
  inviteUrl: Schema.optional(Schema.String),
  /** attachment.upload */
  attachmentId: Schema.optional(LanGroupAttachmentId),
  /** message.send */
  messageId: Schema.optional(LanGroupMessageId),
  /** task.create and job.delegate: the tasks created. */
  taskIds: Schema.optional(Schema.Array(LanGroupTaskId)),
  requirementId: Schema.optional(LanGroupRequirementId),
  docLinkId: Schema.optional(LanGroupDocLinkId),
  /** task-change.propose */
  proposalId: Schema.optional(LanGroupTaskChangeId),
});
export type LanGroupCommandResult = typeof LanGroupCommandResult.Type;

export const LanGroupJoinRequest = Schema.Struct({
  /** The code in the invite link's fragment. */
  inviteCode: TrimmedNonEmptyString,
  name: LanGroupMemberName,
  client: LanGroupMemberClient,
  /** desktop: whether this member's T3 Code offers its AI to the group. */
  offersAi: Schema.Boolean,
});
export type LanGroupJoinRequest = typeof LanGroupJoinRequest.Type;

export const LanGroupJoinResult = Schema.Struct({
  groupId: LanGroupId,
  memberId: LanGroupMemberId,
  /** desktop: the bearer credential for later requests. browser: empty; a cookie carries it. */
  credential: Schema.String,
  snapshot: LanGroupSnapshot,
});
export type LanGroupJoinResult = typeof LanGroupJoinResult.Type;

/** What an invite link carries in its fragment, so it never reaches a server log. */
export interface LanGroupInviteParts {
  readonly hostUrl: string;
  readonly code: string;
  /** SHA-256 of the host certificate's public key (SPKI DER), hex; a desktop member pins it. */
  readonly certFingerprint: string;
}

export function formatLanGroupInviteUrl(parts: LanGroupInviteParts): string {
  const fragment = new URLSearchParams({ code: parts.code, fp: parts.certFingerprint });
  return `${parts.hostUrl.replace(/\/+$/, "")}${LAN_GROUP_BROWSER_JOIN_PATH}#${fragment.toString()}`;
}

export function parseLanGroupInviteUrl(url: string): LanGroupInviteParts | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.pathname !== LAN_GROUP_BROWSER_JOIN_PATH) return null;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const code = fragment.get("code")?.trim() ?? "";
  const certFingerprint = fragment.get("fp")?.trim().toLowerCase() ?? "";
  if (code === "" || !/^[0-9a-f]{64}$/.test(certFingerprint)) return null;
  return { hostUrl: parsed.origin, code, certFingerprint };
}

export const LanGroupConnectionState = Schema.Literals(["connected", "reconnecting", "offline"]);
export type LanGroupConnectionState = typeof LanGroupConnectionState.Type;

export const LanGroupSummary = Schema.Struct({
  groupId: LanGroupId,
  name: LanGroupName,
  role: LanGroupMemberRole,
  connection: LanGroupConnectionState,
  unread: NonNegativeInt,
  /** Unread messages that mention me. */
  mentions: NonNegativeInt,
});
export type LanGroupSummary = typeof LanGroupSummary.Type;

export const LanGroupListInput = Schema.Struct({});
export type LanGroupListInput = typeof LanGroupListInput.Type;
export const LanGroupListResult = Schema.Struct({
  groups: Schema.Array(LanGroupSummary),
  /** Job requests on this machine waiting for my yes or no. */
  pendingAiRequests: NonNegativeInt,
});
export type LanGroupListResult = typeof LanGroupListResult.Type;

export const LanGroupCreateInput = Schema.Struct({
  name: LanGroupName,
  ownerName: LanGroupMemberName,
});
export type LanGroupCreateInput = typeof LanGroupCreateInput.Type;
export const LanGroupJoinInput = Schema.Struct({
  inviteUrl: TrimmedNonEmptyString,
  name: LanGroupMemberName,
});
export type LanGroupJoinInput = typeof LanGroupJoinInput.Type;
export const LanGroupRef = Schema.Struct({ groupId: LanGroupId });
export type LanGroupRef = typeof LanGroupRef.Type;
export const LanGroupEmptyResult = Schema.Struct({});
export type LanGroupEmptyResult = typeof LanGroupEmptyResult.Type;

export const LanGroupStreamItem = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), snapshot: LanGroupSnapshot }),
  Schema.Struct({ type: Schema.Literal("event"), envelope: LanGroupEventEnvelope }),
  Schema.Struct({ type: Schema.Literal("connection"), state: LanGroupConnectionState }),
]);
export type LanGroupStreamItem = typeof LanGroupStreamItem.Type;

export const LanGroupClientCommandInput = Schema.Struct({
  groupId: LanGroupId,
  requestId: LanGroupRequestId,
  command: LanGroupCommand,
});
export type LanGroupClientCommandInput = typeof LanGroupClientCommandInput.Type;

export const LanGroupAutoAcceptEntry = Schema.Struct({
  groupId: LanGroupId,
  memberId: LanGroupMemberId,
  /** Shown in settings; refreshed from the group when it changes. */
  name: TrimmedString,
  groupName: TrimmedString,
});
export type LanGroupAutoAcceptEntry = typeof LanGroupAutoAcceptEntry.Type;

export const LanGroupPersonalAiGroupSettings = Schema.Struct({
  groupId: LanGroupId,
  projectId: Schema.NullOr(ProjectId),
  modelSelection: Schema.NullOr(ModelSelection),
  /** Whether the person who asked for a task may approve my AI's requests in the group. */
  requesterMayApprove: Schema.Boolean,
  /** Members whose AI may hand my AI tasks that start without asking me. */
  trustedDispatchers: Schema.Array(LanGroupMemberId),
});
export type LanGroupPersonalAiGroupSettings = typeof LanGroupPersonalAiGroupSettings.Type;

export const LanGroupPersonalAiSettings = Schema.Struct({
  /** Offer my AI to the groups I joined. */
  enabled: Schema.Boolean,
  /** The project my AI works in; jobs wait until one is set. */
  projectId: Schema.NullOr(ProjectId),
  /** Requests from these members start without asking me. */
  autoAcceptFrom: Schema.Array(LanGroupAutoAcceptEntry),
  /** My AI's model and its options (reasoning effort); null: the project's default for new threads. */
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  /** What differs in one group; each null field falls back to the values above. */
  groups: Schema.optional(Schema.Array(LanGroupPersonalAiGroupSettings)),
});
export type LanGroupPersonalAiSettings = typeof LanGroupPersonalAiSettings.Type;

export const LanGroupAiRequestStatus = Schema.Literals([
  "pending",
  "declined",
  "running",
  "awaiting-review",
  "done",
  "failed",
  "withdrawn",
]);
export type LanGroupAiRequestStatus = typeof LanGroupAiRequestStatus.Type;

/** A job this machine received, for the group AI (on the host) or my AI. */
export const LanGroupAiRequest = Schema.Struct({
  job: LanGroupJob,
  status: LanGroupAiRequestStatus,
  threadId: Schema.NullOr(ThreadId),
  decidedAt: Schema.NullOr(IsoDateTime),
});
export type LanGroupAiRequest = typeof LanGroupAiRequest.Type;

export const LanGroupPersonalAiState = Schema.Struct({
  settings: LanGroupPersonalAiSettings,
  /** Newest first. */
  requests: Schema.Array(LanGroupAiRequest),
  /** People in the groups I joined, to pick from for `autoAcceptFrom`. */
  knownMembers: Schema.Array(LanGroupAutoAcceptEntry),
});
export type LanGroupPersonalAiState = typeof LanGroupPersonalAiState.Type;

export const LanGroupPersonalAiDecideInput = Schema.Struct({
  jobId: LanGroupJobId,
  decision: LanGroupJobDecision,
});
export type LanGroupPersonalAiDecideInput = typeof LanGroupPersonalAiDecideInput.Type;

/**
 * The AI's owner settling a request of their own AI's job on their own machine, which answers the
 * thread without asking the host: only the requester's answers come through the group.
 */
export const LanGroupPersonalAiAnswerInput = Schema.Struct({
  jobId: LanGroupJobId,
  requestId: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "decline", "answer"]),
  reason: Schema.NullOr(
    TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
  ),
  answers: Schema.Record(Schema.String, Schema.Array(Schema.String)),
});
export type LanGroupPersonalAiAnswerInput = typeof LanGroupPersonalAiAnswerInput.Type;

/**
 * Derived board state, the same for the host's rules, the web board and the group AI's prompt.
 * Build the index once per snapshot; it caches each task's review unit.
 */
export interface LanGroupBoardIndex {
  readonly tasks: ReadonlyMap<string, LanGroupTask>;
  readonly requirements: ReadonlyMap<string, LanGroupRequirement>;
  /** When known, a status can say a task's person left or its AI is not offered. */
  readonly members: ReadonlyArray<LanGroupMember> | null;
  readonly units: Map<string, LanGroupReviewUnit>;
}

export function lanGroupBoardIndex(board: {
  readonly tasks: ReadonlyArray<LanGroupTask>;
  readonly requirements: ReadonlyArray<LanGroupRequirement>;
  readonly members?: ReadonlyArray<LanGroupMember> | undefined;
}): LanGroupBoardIndex {
  return {
    tasks: new Map(board.tasks.map((task) => [task.id, task])),
    requirements: new Map(board.requirements.map((entry) => [entry.id, entry])),
    members: board.members ?? null,
    units: new Map(),
  };
}

export const lanGroupAssigneeKey = (assignee: LanGroupAssignee) =>
  assignee.type === "group-ai" ? "group-ai" : `${assignee.type}:${assignee.memberId}`;

/** Whether a requirement is off the board, by itself or with the requirement above it. */
export function lanGroupRequirementArchived(
  requirementId: string,
  index: LanGroupBoardIndex,
): boolean {
  const requirement = index.requirements.get(requirementId);
  if (requirement === undefined) return false;
  if (requirement.archivedAt !== null) return true;
  return (
    requirement.parentId !== null &&
    (index.requirements.get(requirement.parentId)?.archivedAt ?? null) !== null
  );
}

export const lanGroupTaskArchived = (task: LanGroupTask, index: LanGroupBoardIndex) =>
  task.archivedAt != null ||
  (task.requirementId !== null && lanGroupRequirementArchived(task.requirementId, index));

/** Who reviews a task, and so which tasks pass together; `none`: delivered is done. */
export type LanGroupReviewUnit =
  | { readonly type: "none" }
  | {
      readonly type: "task";
      readonly taskId: LanGroupTaskId;
      readonly reviewer: LanGroupAssignee;
    }
  | {
      readonly type: "requirement";
      readonly requirementId: LanGroupRequirementId;
      readonly reviewer: LanGroupAssignee;
    };

export const lanGroupReviewUnitKey = (unit: LanGroupReviewUnit) =>
  unit.type === "none"
    ? "none"
    : unit.type === "task"
      ? `task:${unit.taskId}`
      : `requirement:${unit.requirementId}`;

export function lanGroupReviewUnit(
  task: LanGroupTask,
  index: LanGroupBoardIndex,
): LanGroupReviewUnit {
  const cached = index.units.get(task.id);
  if (cached !== undefined) return cached;
  let current = task;
  let unit: LanGroupReviewUnit | null = null;
  // Hand-off chains are at most LAN_GROUP_DELEGATION_MAX_DEPTH long.
  for (let depth = 0; unit === null && depth <= LAN_GROUP_DELEGATION_MAX_DEPTH; depth++) {
    const review = current.review;
    if (review.mode === "none") unit = { type: "none" };
    else if (review.mode === "reviewer") {
      unit = { type: "task", taskId: current.id, reviewer: review.reviewer };
    } else {
      const parent =
        current.origin == null ? undefined : index.tasks.get(current.origin.parentTaskId);
      if (parent !== undefined && parent.archivedAt == null) {
        current = parent;
        continue;
      }
      const requirement =
        current.requirementId === null ? undefined : index.requirements.get(current.requirementId);
      if (requirement === undefined) break;
      unit = {
        type: "requirement",
        requirementId: requirement.id,
        reviewer: requirement.reviewer,
      };
    }
  }
  // Reviewing with a parent that is gone still needs a reviewer, never done unchecked.
  const resolved = unit ?? {
    type: "task",
    taskId: current.id,
    reviewer: { type: "member", memberId: current.requestedBy },
  };
  index.units.set(task.id, resolved);
  return resolved;
}

/** The tasks still on the board that a review settles together. */
export function lanGroupReviewUnitTasks(
  unit: LanGroupReviewUnit,
  index: LanGroupBoardIndex,
): Array<LanGroupTask> {
  if (unit.type === "none") return [];
  const key = lanGroupReviewUnitKey(unit);
  return [...index.tasks.values()].filter(
    (task) =>
      !lanGroupTaskArchived(task, index) &&
      lanGroupReviewUnitKey(lanGroupReviewUnit(task, index)) === key,
  );
}

const isDelivered = (task: LanGroupTask) => task.column === "review" || task.column === "done";

/** Whether the reviewer can give a verdict: everything it settles together is delivered. */
export function lanGroupReviewOpen(unit: LanGroupReviewUnit, index: LanGroupBoardIndex): boolean {
  if (unit.type === "requirement" && lanGroupRequirementArchived(unit.requirementId, index)) {
    return false;
  }
  const tasks = lanGroupReviewUnitTasks(unit, index);
  const waiting = tasks.filter((task) => task.column === "review");
  // Work delivered before what it waits on is done is not ready to pass yet.
  return (
    tasks.every(isDelivered) &&
    waiting.length > 0 &&
    waiting.every((task) => lanGroupTaskWaits(task, index).length === 0)
  );
}

/**
 * Whether a task's wait on another lets it go ahead: that one is done, or delivered and reviewed
 * together with this one, which would otherwise wait for a review that waits for it.
 */
function lanGroupWaitMet(task: LanGroupTask, waitedId: string, index: LanGroupBoardIndex): boolean {
  const other = index.tasks.get(waitedId);
  if (other === undefined || other.column === "done") return true;
  if (other.column !== "review" || lanGroupTaskArchived(other, index)) return false;
  const unit = lanGroupReviewUnit(task, index);
  return (
    unit.type !== "none" &&
    lanGroupReviewUnitKey(unit) === lanGroupReviewUnitKey(lanGroupReviewUnit(other, index))
  );
}

/** The tasks under a requirement and its sub-requirements, or under one sub-requirement. */
export function lanGroupRequirementTasks(
  requirementId: string,
  index: LanGroupBoardIndex,
): Array<LanGroupTask> {
  return [...index.tasks.values()]
    .filter(
      (task) =>
        task.requirementId !== null &&
        (task.requirementId === requirementId ||
          index.requirements.get(task.requirementId)?.parentId === requirementId),
    )
    .sort((a, b) => a.order - b.order);
}

/** A requirement passes once every task under it is done; waiting on it ends then. */
const lanGroupRequirementPassed = (requirementId: string, index: LanGroupBoardIndex) =>
  lanGroupRequirementTasks(requirementId, index).every(
    (task) => task.column === "done" || lanGroupTaskArchived(task, index),
  );

export type LanGroupWaitRef =
  | { readonly type: "task"; readonly taskId: LanGroupTaskId }
  | { readonly type: "requirement"; readonly requirementId: LanGroupRequirementId };

/** What still holds a task back: its own waits, and its sub-requirement's. */
export function lanGroupTaskWaits(
  task: LanGroupTask,
  index: LanGroupBoardIndex,
): Array<LanGroupWaitRef> {
  const waits: Array<LanGroupWaitRef> = task.waitsOn
    .filter((id) => !lanGroupWaitMet(task, id, index))
    .map((taskId) => ({ type: "task", taskId }));
  const requirement =
    task.requirementId === null ? undefined : index.requirements.get(task.requirementId);
  for (const requirementId of requirement?.waitsOn ?? []) {
    if (!lanGroupRequirementPassed(requirementId, index)) {
      waits.push({ type: "requirement", requirementId });
    }
  }
  return waits;
}

export type LanGroupBlockReason =
  /** Its person left the group, or its AI's owner left or does not offer the AI. */
  | { readonly type: "cannot-start"; readonly who: LanGroupAssignee }
  | { readonly type: "failed"; readonly summary: string | null }
  | { readonly type: "declined" }
  | { readonly type: "waits"; readonly on: ReadonlyArray<LanGroupWaitRef> };

export type LanGroupTaskStatus =
  /** Its AI has not taken the round yet, or its person has not done it yet. */
  | { readonly type: "waiting-accept"; readonly by: LanGroupAssignee }
  | { readonly type: "doing"; readonly by: LanGroupAssignee }
  | { readonly type: "blocked"; readonly reason: LanGroupBlockReason }
  /** open: everything reviewed with it is delivered, so the reviewer can give a verdict. */
  | { readonly type: "awaiting-review"; readonly by: LanGroupAssignee; readonly open: boolean }
  | { readonly type: "done" }
  | { readonly type: "archived" };

const roundStage = (progress: LanGroupTaskProgress | null, round: number) =>
  progress !== null && progress.round === round ? progress.stage : null;

const cannotStart = (assignee: LanGroupAssignee, index: LanGroupBoardIndex) => {
  if (index.members === null || assignee.type === "group-ai") return false;
  const member = index.members.find((entry) => entry.id === assignee.memberId);
  return member === undefined || (assignee.type === "member-ai" && member.ai === null);
};

export function lanGroupTaskStatus(
  task: LanGroupTask,
  index: LanGroupBoardIndex,
): LanGroupTaskStatus {
  if (lanGroupTaskArchived(task, index)) return { type: "archived" };
  switch (task.column) {
    case "done":
      return { type: "done" };
    case "review": {
      const unit = lanGroupReviewUnit(task, index);
      return unit.type === "none"
        ? { type: "done" }
        : { type: "awaiting-review", by: unit.reviewer, open: lanGroupReviewOpen(unit, index) };
    }
    case "doing":
      return { type: "doing", by: task.assignee };
  }
  const stage = roundStage(task.progress, task.round);
  if (stage === "failed") {
    return { type: "blocked", reason: { type: "failed", summary: task.progress?.summary ?? null } };
  }
  if (stage === "declined") return { type: "blocked", reason: { type: "declined" } };
  if (cannotStart(task.assignee, index)) {
    return { type: "blocked", reason: { type: "cannot-start", who: task.assignee } };
  }
  const waits = lanGroupTaskWaits(task, index);
  if (waits.length > 0) return { type: "blocked", reason: { type: "waits", on: waits } };
  if (task.assignee.type !== "member" && task.progress?.round === task.round) {
    if (task.progress.accepted === true) return { type: "doing", by: task.assignee };
  }
  return { type: "waiting-accept", by: task.assignee };
}

/** The one thing a requirement waits on most, as its card's "waiting on whom" line. */
export type LanGroupWaitingOn =
  | {
      readonly type: "blocked";
      readonly taskId: LanGroupTaskId;
      readonly reason: Exclude<LanGroupBlockReason, { readonly type: "waits" }>;
    }
  | { readonly type: "review"; readonly by: LanGroupAssignee; readonly taskId: LanGroupTaskId }
  | { readonly type: "accept"; readonly by: LanGroupAssignee; readonly taskId: LanGroupTaskId }
  | { readonly type: "doing"; readonly by: LanGroupAssignee; readonly taskId: LanGroupTaskId }
  | { readonly type: "waits"; readonly on: LanGroupWaitRef; readonly taskId: LanGroupTaskId };

export interface LanGroupRollup {
  /** Tasks still on the board, and how many are in each state. */
  readonly total: number;
  readonly waitingAccept: number;
  readonly doing: number;
  readonly blocked: number;
  readonly awaitingReview: number;
  readonly done: number;
  /** Where its card goes on a four-column board. */
  readonly column: BoardColumn;
  readonly waitingOn: LanGroupWaitingOn | null;
}

/** A rollup of some tasks, e.g. `lanGroupRequirementTasks` of a requirement, or only mine. */
export function lanGroupRollup(
  tasks: ReadonlyArray<LanGroupTask>,
  index: LanGroupBoardIndex,
): LanGroupRollup {
  const statuses = tasks.flatMap((task) => {
    const status = lanGroupTaskStatus(task, index);
    return status.type === "archived" ? [] : [{ task, status }];
  });
  const count = (type: LanGroupTaskStatus["type"]) =>
    statuses.filter((entry) => entry.status.type === type).length;
  const rollup = {
    total: statuses.length,
    waitingAccept: count("waiting-accept"),
    doing: count("doing"),
    blocked: count("blocked"),
    awaitingReview: count("awaiting-review"),
    done: count("done"),
  };
  const column: BoardColumn =
    rollup.total === 0
      ? "todo"
      : rollup.done === rollup.total
        ? "done"
        : rollup.done + rollup.awaitingReview === rollup.total
          ? "review"
          : rollup.doing + rollup.awaitingReview + rollup.done > 0
            ? "doing"
            : "todo";
  const waitingOn = (): LanGroupWaitingOn | null => {
    for (const { task, status } of statuses) {
      if (status.type === "blocked" && status.reason.type !== "waits") {
        return { type: "blocked", taskId: task.id, reason: status.reason };
      }
    }
    for (const { task, status } of statuses) {
      if (status.type === "awaiting-review" && status.open) {
        return { type: "review", by: status.by, taskId: task.id };
      }
    }
    for (const { task, status } of statuses) {
      if (status.type === "waiting-accept")
        return { type: "accept", by: status.by, taskId: task.id };
    }
    for (const { task, status } of statuses) {
      if (status.type === "doing") return { type: "doing", by: status.by, taskId: task.id };
    }
    for (const { task, status } of statuses) {
      if (status.type === "blocked" && status.reason.type === "waits") {
        const on = status.reason.on[0];
        if (on !== undefined) return { type: "waits", on, taskId: task.id };
      }
    }
    return null;
  };
  return { ...rollup, column, waitingOn: waitingOn() };
}

/** "订单支持 Excel 导出 · 导出功能": a requirement's title, after its requirement's for a sub-requirement. */
export function lanGroupRequirementPath(
  requirementId: string | null,
  index: LanGroupBoardIndex,
): string | null {
  const requirement = requirementId === null ? undefined : index.requirements.get(requirementId);
  if (requirement === undefined) return null;
  const parent =
    requirement.parentId === null ? undefined : index.requirements.get(requirement.parentId);
  return parent === undefined ? requirement.title : `${parent.title} · ${requirement.title}`;
}

export interface LanGroupInheritedDocLink {
  readonly link: LanGroupDocLink;
  readonly from: LanGroupDocLinkTarget;
}

/**
 * The doc links of what a requirement or task sits under, outermost first: the requirement, the
 * sub-requirement, then for a task an AI handed out the tasks it came from.
 */
export function lanGroupInheritedDocLinks(
  target: LanGroupDocLinkTarget,
  index: LanGroupBoardIndex,
): Array<LanGroupInheritedDocLink> {
  const fromTasks: Array<LanGroupInheritedDocLink> = [];
  let requirementId: string | null = null;
  if (target.type === "task") {
    let task = index.tasks.get(target.taskId);
    requirementId = task?.requirementId ?? null;
    for (let depth = 0; task?.origin != null && depth < LAN_GROUP_DELEGATION_MAX_DEPTH; depth++) {
      task = index.tasks.get(task.origin.parentTaskId);
      if (task === undefined) break;
      const from = { type: "task", taskId: task.id } as const;
      fromTasks.unshift(...task.docLinks.map((link) => ({ link, from })));
    }
  } else {
    requirementId = index.requirements.get(target.requirementId)?.parentId ?? null;
  }
  const fromRequirements: Array<LanGroupInheritedDocLink> = [];
  for (let depth = 0; requirementId !== null && depth < 2; depth++) {
    const requirement = index.requirements.get(requirementId);
    if (requirement === undefined) break;
    const from = { type: "requirement", requirementId: requirement.id } as const;
    fromRequirements.unshift(...requirement.docLinks.map((link) => ({ link, from })));
    requirementId = requirement.parentId;
  }
  return [...fromRequirements, ...fromTasks];
}

export class LanGroupError extends Schema.TaggedError<LanGroupError>()("LanGroupError", {
  message: Schema.String,
  /** not-found, forbidden, unreachable, invalid, conflict */
  code: Schema.optional(Schema.String),
}) {}
