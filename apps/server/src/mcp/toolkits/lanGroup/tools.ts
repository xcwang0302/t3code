import {
  IsoDateTime,
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_MESSAGE_ATTACHMENTS_MAX,
  LAN_GROUP_MESSAGE_MAX_LENGTH,
  LAN_GROUP_RETURN_REASON_MAX_LENGTH,
  LAN_GROUP_SHARE_TITLE_MAX_LENGTH,
  LAN_GROUP_SNAPSHOT_MESSAGE_LIMIT,
  LAN_GROUP_TASK_CHANGE_PROPOSALS_MAX,
  LanGroupAttachmentId,
  LanGroupChecksState,
  LanGroupId,
  LanGroupMessageId,
  LanGroupPublicView,
  LanGroupRequirementId,
  LanGroupReviewReturn,
  LanGroupShare,
  NonNegativeInt,
  LanGroupTaskChangeId,
  LanGroupTaskId,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
  TrimmedString,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { LanGroupJobThreads } from "../../../lanGroup/ai/jobThreads.ts";
import { LanGroupClient } from "../../../lanGroup/ports/LanGroupClient.ts";
import { LanGroupUplink } from "../../../lanGroup/ports/LanGroupUplink.ts";
import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const member = Schema.String.annotate({ description: "The member's name as the group shows it." });

const LanGroupDelegateTarget = Schema.Union([
  Schema.Struct({ type: Schema.Literal("group-ai") }),
  Schema.Struct({ type: Schema.Literal("member-ai"), member }),
  Schema.Struct({ type: Schema.Literal("member"), member }),
]);

const LanGroupDelegateTool = Tool.make("lan_group_delegate", {
  description:
    "Hand part of your LAN group task to someone in the group as a new task: the group AI (`group-ai`), a member's own AI (`member-ai`), or a person (`member`). Say what to do and how to check it is done. `afterParent: true` waits until your task is done; false starts now. `attachmentIds` passes on files of your task. Returns the new task's id, or why the group refused.",
  parameters: Schema.Struct({
    target: LanGroupDelegateTarget,
    title: TrimmedNonEmptyString,
    details: Schema.optionalKey(Schema.String),
    acceptanceCriteria: Schema.optionalKey(Schema.Array(Schema.String)),
    afterParent: Schema.Boolean,
    attachmentIds: Schema.optionalKey(Schema.Array(LanGroupAttachmentId)),
  }),
  success: Schema.Struct({ taskId: LanGroupTaskId }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LanGroupJobThreads,
    LanGroupClient,
    LanGroupUplink,
    Digest.Digest,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideLanGroupJobThreads);

const LanGroupProposeTaskChangeTool = Tool.make("lan_group_propose_task_change", {
  description: `Propose to change or delete a task on your LAN group's board, e.g. one you handed out with \`lan_group_delegate\`. \`change.kind: "update"\` names only the fields to change (\`assignee\` as in \`lan_group_delegate\`); \`"delete"\` takes the task off the board. Say why in \`reason\`. The task's requester or the group owner agrees or not in the group chat; you hear how it went in this thread. Only a task that has not started, or whose AI failed, can change. At most ${LAN_GROUP_TASK_CHANGE_PROPOSALS_MAX} proposals per round of your own task. Returns the proposal's id, or why the group refused.`,
  parameters: Schema.Struct({
    taskId: LanGroupTaskId,
    change: Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("update"),
        title: Schema.optionalKey(TrimmedNonEmptyString),
        details: Schema.optionalKey(Schema.String),
        acceptanceCriteria: Schema.optionalKey(Schema.Array(Schema.String)),
        assignee: Schema.optionalKey(LanGroupDelegateTarget),
      }),
      Schema.Struct({ kind: Schema.Literal("delete") }),
    ]),
    reason: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
  }),
  success: Schema.Struct({ proposalId: LanGroupTaskChangeId }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LanGroupJobThreads,
    LanGroupClient,
    LanGroupUplink,
    Digest.Digest,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideLanGroupJobThreads);

const LanGroupReviewVerdictTool = Tool.make("lan_group_review_verdict", {
  description:
    "Give your verdict on the LAN group review you are doing: `pass` when all the work meets what it should, or `return` with a `reason` saying what is missing; that goes to whoever did the work for their next round. When only some items fall short, use `return` with `returns`: one `{ taskId, reason }` per item that goes back (task ids are listed in the review); every other item passes. Only for a review task, once per round. Returns nothing, or why the group refused.",
  parameters: Schema.Struct({
    verdict: Schema.Literals(["pass", "return"]),
    reason: Schema.optionalKey(
      TrimmedString.check(Schema.isMaxLength(LAN_GROUP_RETURN_REASON_MAX_LENGTH)),
    ),
    returns: Schema.optionalKey(Schema.Array(LanGroupReviewReturn)),
  }),
  success: Schema.Struct({}),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LanGroupJobThreads,
    LanGroupUplink,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideLanGroupJobThreads);

const LanGroupReadMessagesTool = Tool.make("lan_group_read_messages", {
  description: `Read the newest chat messages of a LAN group this machine is in, oldest first. \`group\` is the group's name or id; leave it out in a LAN group task (it reads only its own group) or when there is only one group. \`limit\` defaults to 50, at most ${LAN_GROUP_SNAPSHOT_MESSAGE_LIMIT}. Returns each message's author as the group names them, its text as sent, and the titles of files and shares it carries, or why the group cannot be read.`,
  parameters: Schema.Struct({
    group: Schema.optionalKey(TrimmedNonEmptyString),
    limit: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: LAN_GROUP_SNAPSHOT_MESSAGE_LIMIT })),
    ),
  }),
  success: Schema.Struct({
    group: Schema.Struct({ id: LanGroupId, name: Schema.String }),
    messages: Schema.Array(
      Schema.Struct({
        id: LanGroupMessageId,
        seq: NonNegativeInt,
        author: Schema.String,
        text: Schema.String,
        files: Schema.optionalKey(Schema.Array(Schema.String)),
        shared: Schema.optionalKey(LanGroupShare.mapFields(({ kind, title }) => ({ kind, title }))),
        replyTo: Schema.optionalKey(LanGroupMessageId),
        createdAt: IsoDateTime,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, LanGroupJobThreads, LanGroupClient],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BoardCounts = Schema.Struct({
  total: NonNegativeInt,
  done: NonNegativeInt,
  awaitingReview: NonNegativeInt,
  doing: NonNegativeInt,
  waitingAccept: NonNegativeInt,
  blocked: NonNegativeInt,
});
const BoardLink = Schema.Struct({ title: Schema.String, url: Schema.String });

const LanGroupReadBoardTool = Tool.make("lan_group_read_board", {
  description: `Read the board of a LAN group this machine is in: how its requirements and tasks stand, who does and reviews each, what each waits on, who the group waits on to review, approve or answer, delivery risks, pull requests and their checks, and files shared in recent chat. Read-only. \`group\` is the group's name or id; leave it out in a LAN group task or when there is only one group. \`requirement\` (id or title) narrows it to one requirement and its sub-requirements; \`task\` (id or title) to one task with its details, acceptance criteria and the tasks it waits on or that wait on it. Long boards list open work first and say what was left out in \`omitted\`. An AI's \`report\` is its own claim, not checked by anyone. Returns the view, or why the group cannot be read.`,
  parameters: Schema.Struct({
    group: Schema.optionalKey(TrimmedNonEmptyString),
    requirement: Schema.optionalKey(TrimmedNonEmptyString),
    task: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: Schema.Struct({
    group: Schema.Struct({ id: LanGroupId, name: Schema.String }),
    totals: BoardCounts,
    requirements: Schema.Array(
      Schema.Struct({
        id: LanGroupRequirementId,
        title: Schema.String,
        parent: Schema.optionalKey(LanGroupRequirementId),
        owner: Schema.String,
        reviewer: Schema.String,
        progress: BoardCounts,
        waitingOn: Schema.optionalKey(Schema.String),
        waitsOn: Schema.optionalKey(Schema.Array(LanGroupRequirementId)),
        docs: Schema.optionalKey(Schema.Array(BoardLink)),
        source: Schema.optionalKey(LanGroupMessageId),
      }),
    ),
    tasks: Schema.Array(
      Schema.Struct({
        id: LanGroupTaskId,
        title: Schema.String,
        requirement: Schema.optionalKey(LanGroupRequirementId),
        assignee: Schema.String,
        status: Schema.Literals(["waiting-accept", "doing", "blocked", "awaiting-review", "done"]),
        note: Schema.String,
        waitsOn: Schema.optionalKey(Schema.Array(LanGroupTaskId)),
        reviewer: Schema.optionalKey(Schema.String),
        round: NonNegativeInt,
        pr: Schema.optionalKey(
          Schema.Struct({
            url: Schema.String,
            title: Schema.optionalKey(Schema.String),
            checks: LanGroupChecksState,
          }),
        ),
        updatedAt: IsoDateTime,
        requestedBy: Schema.optionalKey(Schema.String),
        details: Schema.optionalKey(Schema.String),
        acceptanceCriteria: Schema.optionalKey(Schema.Array(Schema.String)),
        returnReason: Schema.optionalKey(Schema.String),
        branch: Schema.optionalKey(Schema.String),
        report: Schema.optionalKey(Schema.String),
        waitedOnBy: Schema.optionalKey(Schema.Array(LanGroupTaskId)),
        docs: Schema.optionalKey(Schema.Array(BoardLink)),
        files: Schema.optionalKey(Schema.Array(Schema.String)),
        source: Schema.optionalKey(LanGroupMessageId),
      }),
    ),
    waiting: Schema.Array(
      Schema.Struct({
        who: Schema.String,
        for: Schema.Literals(["review", "approve", "answer", "change", "draft"]),
        taskId: Schema.optionalKey(LanGroupTaskId),
        title: Schema.String,
      }),
    ),
    risks: Schema.Array(
      Schema.Struct({
        taskId: LanGroupTaskId,
        title: Schema.String,
        risk: Schema.Literals([
          "failed",
          "declined",
          "cannot-start",
          "checks-failing",
          "unreviewed",
        ]),
      }),
    ),
    resources: Schema.Array(
      Schema.Struct({
        messageId: LanGroupMessageId,
        pinned: Schema.optionalKey(Schema.Boolean),
        title: Schema.String,
        kind: Schema.optionalKey(LanGroupShare.fields.kind),
        author: Schema.String,
        files: Schema.optionalKey(Schema.Array(Schema.String)),
        requirement: Schema.optionalKey(LanGroupRequirementId),
        createdAt: IsoDateTime,
      }),
    ),
    omitted: Schema.optionalKey(Schema.Record(Schema.String, NonNegativeInt)),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, LanGroupJobThreads, LanGroupClient],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const LanGroupSendMessageTool = Tool.make("lan_group_send_message", {
  description: `Post to the chat of a LAN group this machine is in. Only when the user asks you to share something there, such as this conversation's conclusion, files from it, or a live view of the group's work. Everyone in the group sees it as from the user's AI. \`title\` names what is shared. \`text\` is what readers see: write it for people who did not follow this conversation; put long material in a file and share that. \`files\` are paths in this thread's workspace: at most ${LAN_GROUP_MESSAGE_ATTACHMENTS_MAX}, ${LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MiB each, full-access threads only, no symbolic links or credential files. \`requirement\` ties it to a requirement on the group's board, by id or title. \`view\` attaches a view of the group's own board that stays up to date for readers: \`board\`, \`flow\` (what waits on what), \`report\` (progress), \`workload\` (who does what), \`delivery\` (pull requests, checks and reviews) or \`resources\` (shared files and documents); it covers \`requirement\` when given, and \`task\` (id or title), \`member\` (name or id) and \`period\` narrow it. Add a view only when the user asks to share one. \`group\` is the group's name or id; leave it out when there is only one group. A LAN group task's thread posts only to its own group, and a group AI task's thread not at all. Returns the message's id, or why the group refused.`,
  parameters: Schema.Struct({
    group: Schema.optionalKey(TrimmedNonEmptyString),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_SHARE_TITLE_MAX_LENGTH)),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(LAN_GROUP_MESSAGE_MAX_LENGTH)),
    files: Schema.optionalKey(
      Schema.Array(TrimmedNonEmptyString).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(LAN_GROUP_MESSAGE_ATTACHMENTS_MAX),
      ),
    ),
    requirement: Schema.optionalKey(TrimmedNonEmptyString),
    view: Schema.optionalKey(
      Schema.Struct({
        kind: LanGroupPublicView.fields.kind,
        task: Schema.optionalKey(TrimmedNonEmptyString),
        member: Schema.optionalKey(TrimmedNonEmptyString),
        period: Schema.optionalKey(LanGroupPublicView.fields.period.schema),
      }),
    ),
  }),
  success: Schema.Struct({ messageId: LanGroupMessageId }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    LanGroupJobThreads,
    LanGroupClient,
    LanGroupUplink,
    FileSystem.FileSystem,
    Path.Path,
    Digest.Digest,
    ServerConfig.ServerConfig,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const LanGroupToolkit = Toolkit.make(
  LanGroupDelegateTool,
  LanGroupProposeTaskChangeTool,
  LanGroupReviewVerdictTool,
  LanGroupReadMessagesTool,
  LanGroupReadBoardTool,
  LanGroupSendMessageTool,
);
