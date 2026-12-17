import {
  lanGroupBoardIndex,
  LanGroupRequestId,
  lanGroupTaskArchived,
  OrchestratorMcpFailure,
  type LanGroupAssignee,
  type LanGroupAttachmentId,
  type LanGroupCommand,
  type LanGroupId,
  type LanGroupMember,
  type LanGroupRequirementId,
  type LanGroupSnapshot,
  type LanGroupTaskChange,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import {
  LAN_GROUP_JOB_THREAD_PREFIX,
  LanGroupJobThreads,
} from "../../../lanGroup/ai/jobThreads.ts";
import { actorName } from "../../../lanGroup/ai/logic.ts";
import { LanGroupClient } from "../../../lanGroup/ports/LanGroupClient.ts";
import { LanGroupUplink } from "../../../lanGroup/ports/LanGroupUplink.ts";
import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { readBoard, type BoardScope } from "./board.ts";
import { readSharedFiles } from "./sharedFiles.ts";
import { LanGroupToolkit } from "./tools.ts";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const GROUP_WAIT = Duration.seconds(10);
const unreachable = () => refuse("The group cannot be reached now. Try again later.");

/** The group as this machine sees it now. */
const snapshotOf = Effect.fn("mcp.lanGroupSnapshot")(function* (groupId: LanGroupId) {
  const client = yield* LanGroupClient;
  const head = yield* client.subscribe({ groupId }).pipe(
    Stream.filter((item) => item.type === "snapshot"),
    Stream.map((item) => item.snapshot),
    Stream.runHead,
    Effect.timeout(GROUP_WAIT),
    Effect.mapError(unreachable),
  );
  return Option.getOrNull(head);
});

/** The group's members as this machine sees the group now. */
const membersOf = Effect.fn("mcp.lanGroupMembers")(function* (groupId: LanGroupId) {
  const snapshot = yield* snapshotOf(groupId);
  return snapshot?.members ?? ([] as ReadonlyArray<LanGroupMember>);
});

/**
 * The group a call is about. A group task's thread keeps to its own group, and its group AI's
 * thread does not post: that would show as the owner's AI. Other threads: the group named, else
 * this machine's only one.
 */
const resolveGroup = Effect.fn("mcp.lanGroupResolveGroup")(function* (
  named: string | undefined,
  use: "read" | "post",
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  const job =
    threadId === undefined ? null : yield* (yield* LanGroupJobThreads).runningJob(threadId);
  if (job !== null) {
    if (use === "post" && job.ai.type === "group-ai") {
      return yield* refuse("The group AI reports through its task, not as a message.");
    }
    if (
      named !== undefined &&
      named !== job.groupId &&
      named.toLowerCase() !== job.groupName.toLowerCase()
    ) {
      return yield* refuse(`A group task's thread keeps to its own group, ${job.groupName}.`);
    }
    return job.groupId;
  }
  if (threadId?.startsWith(LAN_GROUP_JOB_THREAD_PREFIX)) {
    return yield* refuse("This group job is no longer running.");
  }
  const client = yield* LanGroupClient;
  const listed = yield* client
    .list()
    .pipe(Stream.runHead, Effect.timeout(GROUP_WAIT), Effect.mapError(unreachable));
  const groups = Option.isSome(listed) ? listed.value.groups : [];
  const names = groups.map((group) => `${group.name} (id: ${group.groupId})`).join(", ");
  if (named !== undefined) {
    const wanted = named.toLowerCase();
    const byId = groups.find((group) => group.groupId === named);
    const byName = groups.filter((group) => group.name.trim().toLowerCase() === wanted);
    if (byId === undefined && byName.length > 1) {
      return yield* refuse(`Several groups are called "${named}". Use the group's id.`);
    }
    const found = byId ?? byName[0];
    if (found !== undefined) return found.groupId;
    return yield* refuse(
      groups.length === 0
        ? "This machine is in no LAN group."
        : `This machine is in no group "${named}". Groups: ${names}.`,
    );
  }
  const only = groups.length === 1 ? groups[0] : undefined;
  if (only !== undefined) return only.groupId;
  return yield* refuse(
    groups.length === 0
      ? "This machine is in no LAN group."
      : `Say which group in \`group\`. Groups: ${names}.`,
  );
});

/** A requirement on the group's board, by id or by its title. */
const resolveRequirement = Effect.fn("mcp.lanGroupRequirement")(function* (
  snapshot: LanGroupSnapshot,
  named: string,
) {
  const wanted = named.toLowerCase();
  const active = snapshot.requirements.filter((requirement) => requirement.archivedAt === null);
  const byId = active.find((requirement) => requirement.id === named);
  const byTitle = active.filter((requirement) => requirement.title.trim().toLowerCase() === wanted);
  if (byId === undefined && byTitle.length > 1) {
    return yield* refuse(`Several requirements are called "${named}". Use the requirement's id.`);
  }
  const found = byId ?? byTitle[0];
  if (found !== undefined) return found.id;
  const open = active
    .slice(0, 30)
    .map((requirement) => `${requirement.title} (id: ${requirement.id})`);
  return yield* refuse(
    `No requirement "${named}" on the group's board.${open.length === 0 ? "" : ` Requirements: ${open.join(", ")}.`}`,
  );
});

/** A task on the group's board, by id or by its title; archived ones are off the board. */
const resolveTask = Effect.fn("mcp.lanGroupTask")(function* (
  snapshot: LanGroupSnapshot,
  named: string,
) {
  const wanted = named.toLowerCase();
  const index = lanGroupBoardIndex(snapshot);
  const live = snapshot.tasks.filter((task) => !lanGroupTaskArchived(task, index));
  const byId = live.find((task) => task.id === named);
  const byTitle = live.filter((task) => task.title.trim().toLowerCase() === wanted);
  if (byId === undefined && byTitle.length > 1) {
    return yield* refuse(`Several tasks are called "${named}". Use the task's id.`);
  }
  const found = byId ?? byTitle[0];
  if (found !== undefined) return found.id;
  const open = live.slice(0, 30).map((task) => `${task.title} (id: ${task.id})`);
  return yield* refuse(
    `No task "${named}" on the group's board.${open.length === 0 ? "" : ` Tasks: ${open.join(", ")}.`}`,
  );
});

/** A member of the group, by id or by the name the group shows. */
const resolveMember = Effect.fn("mcp.lanGroupMember")(function* (
  members: ReadonlyArray<LanGroupMember>,
  named: string,
) {
  const wanted = named.trim().toLowerCase();
  const byId = members.find((entry) => entry.id === named.trim());
  const byName = members.filter((entry) => entry.name.trim().toLowerCase() === wanted);
  if (byId === undefined && byName.length > 1) {
    return yield* refuse(`Several members are called "${named}". Use the member's id.`);
  }
  const found = byId ?? byName[0];
  if (found === undefined) {
    return yield* refuse(
      `No member "${named}" in the group. Members: ${members.map((entry) => entry.name).join(", ")}.`,
    );
  }
  return found;
});

/** The files a thread shares, read from its own workspace; only a full-access thread may. */
const filesToShare = Effect.fn("mcp.lanGroupFilesToShare")(function* (
  paths: ReadonlyArray<string>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "Sharing files");
  // The server reads the files for the caller, so only a thread that reads without asking may.
  const { limits } = yield* loadCaller();
  if (limits.runtimeMode !== "full-access") {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        "Only a full-access thread may share files. Put what matters in `text`, or ask the user to attach the files in the group.",
    });
  }
  const root = yield* threadWorkspaceRoot(thread.threadId);
  if (root === undefined) return yield* refuse("This thread has no workspace to share from.");
  return yield* readSharedFiles(root, paths);
});

type Target =
  | { readonly type: "group-ai" }
  | { readonly type: "member-ai" | "member"; readonly member: string };

const resolveTarget = Effect.fn("mcp.lanGroupTarget")(function* (
  groupId: LanGroupId,
  target: Target,
) {
  if (target.type === "group-ai") return { type: "group-ai" } satisfies LanGroupAssignee;
  const found = yield* resolveMember(yield* membersOf(groupId), target.member);
  if (target.type === "member-ai" && found.ai === null) {
    return yield* refuse(`${found.name} has no AI in this group; hand it to them as a person.`);
  }
  return { type: target.type, memberId: found.id } satisfies LanGroupAssignee;
});

/** The group job this thread runs now, and the thread, or a refusal saying the tool is only for those. */
const runningJob = Effect.fn("mcp.lanGroupRunningJob")(function* (refusal: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const jobThreads = yield* LanGroupJobThreads;
  const threadId = scope.thread?.threadId;
  const job = threadId === undefined ? null : yield* jobThreads.runningJob(threadId);
  if (threadId === undefined || job === null) return yield* refuse(refusal);
  return { job, threadId };
});

// How many calls with the same content each thread made that the group took. MCP gives a tool no
// id of its call, so the id is the content (the parent job, round included) and this count: a
// call retried after it failed sends the same id and is done once; the same call made again after
// one went through is a new one.
const madeCalls = new Map<string, number>();

const callIdOf = Effect.fn("mcp.lanGroupCallId")(function* (threadId: string, command: unknown) {
  const digest = yield* Digest.Digest;
  // @effect-diagnostics-next-line globalJsonInEffect:off - plain data the schema already checked.
  const bytes = new TextEncoder().encode(JSON.stringify(command));
  const hash = Hex.encode(
    yield* digest
      .digest(Digest.sha256, bytes)
      .pipe(Effect.mapError(() => refuse("The group could not be asked. Try again."))),
  );
  const key = `${threadId}:${hash}`;
  return {
    callId: `${hash}:${madeCalls.get(key) ?? 0}`,
    made: Effect.sync(() => madeCalls.set(key, (madeCalls.get(key) ?? 0) + 1)),
  };
});

export const layer = McpToolAccess.toLayer(LanGroupToolkit, {
  lan_group_delegate: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { job, threadId } = yield* runningJob(
        "This thread is not working on a LAN group task now, so it cannot hand out group work.",
      );
      const assignee = yield* resolveTarget(job.groupId, input.target);
      const attachmentIds = input.attachmentIds ?? [];
      const own = new Set((job.attachments ?? []).map((attachment) => attachment.id));
      if (attachmentIds.some((id) => !own.has(id))) {
        return yield* refuse("Only files of your own task can be passed on.");
      }
      const command = {
        type: "job.delegate" as const,
        parentJobId: job.id,
        assignee,
        title: input.title,
        details: input.details ?? "",
        acceptanceCriteria: input.acceptanceCriteria ?? [],
        afterParent: input.afterParent,
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      };
      const { callId, made } = yield* callIdOf(threadId, command);
      const uplink = yield* LanGroupUplink;
      const result = yield* uplink
        .send(job.groupId, { ...command, callId })
        .pipe(Effect.mapError((error) => refuse(error.message)));
      yield* made;
      const taskId = result.taskIds?.[0];
      if (taskId === undefined) return yield* refuse("The group did not create the task.");
      return { taskId };
    }),
  ),
  lan_group_propose_task_change: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { job, threadId } = yield* runningJob(
        "This thread is not working on a LAN group task now, so it cannot propose task changes.",
      );
      let change: LanGroupTaskChange = { kind: "delete" };
      if (input.change.kind === "update") {
        const { kind: _kind, assignee, ...fields } = input.change;
        change = {
          kind: "update",
          fields: {
            ...fields,
            ...(assignee === undefined
              ? {}
              : { assignee: yield* resolveTarget(job.groupId, assignee) }),
          },
        };
      }
      const command = {
        type: "task-change.propose" as const,
        parentJobId: job.id,
        taskId: input.taskId,
        change,
        reason: input.reason,
      };
      const { callId, made } = yield* callIdOf(threadId, command);
      const uplink = yield* LanGroupUplink;
      const result = yield* uplink
        .send(job.groupId, { ...command, callId })
        .pipe(Effect.mapError((error) => refuse(error.message)));
      yield* made;
      if (result.proposalId === undefined) {
        return yield* refuse("The group did not take the proposal.");
      }
      return { proposalId: result.proposalId };
    }),
  ),
  lan_group_review_verdict: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { job } = yield* runningJob(
        "This thread is not reviewing a LAN group task now, so it has no verdict to give.",
      );
      if (job.review === undefined) {
        return yield* refuse("This thread's LAN group task is work, not a review.");
      }
      const reason = input.reason ?? "";
      const returns = input.returns ?? [];
      if (input.verdict === "return" && reason === "" && returns.length === 0) {
        return yield* refuse("Say in `reason` what is missing, so the work can be fixed.");
      }
      const uplink = yield* LanGroupUplink;
      yield* uplink
        .send(job.groupId, {
          type: "job.review",
          jobId: job.id,
          verdict: input.verdict,
          reason,
          ...(returns.length === 0 ? {} : { returns }),
        })
        .pipe(Effect.mapError((error) => refuse(error.message)));
      return {};
    }),
  ),
  lan_group_read_messages: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const groupId = yield* resolveGroup(input.group, "read");
      const snapshot = yield* snapshotOf(groupId);
      if (snapshot === null) return yield* unreachable();
      const messages = snapshot.messages.slice(-(input.limit ?? 50)).map((message) => {
        const files = (message.attachments ?? []).map((attachment) => attachment.name);
        return {
          id: message.id,
          seq: message.seq,
          author: actorName(message.author, snapshot.members),
          text: message.text,
          ...(files.length === 0 ? {} : { files }),
          ...(message.share === undefined
            ? {}
            : { shared: { kind: message.share.kind, title: message.share.title } }),
          ...(message.replyTo === null ? {} : { replyTo: message.replyTo }),
          createdAt: message.createdAt,
        };
      });
      return { group: { id: snapshot.group.id, name: snapshot.group.name }, messages };
    }),
  ),
  lan_group_read_board: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const groupId = yield* resolveGroup(input.group, "read");
      const snapshot = yield* snapshotOf(groupId);
      if (snapshot === null) return yield* unreachable();
      const scope: BoardScope =
        input.task !== undefined
          ? { type: "task", id: yield* resolveTask(snapshot, input.task) }
          : input.requirement !== undefined
            ? { type: "requirement", id: yield* resolveRequirement(snapshot, input.requirement) }
            : { type: "board" };
      return readBoard(snapshot, scope);
    }),
  ),
  lan_group_send_message: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const groupId = yield* resolveGroup(input.group, "post");
        let requirementId: LanGroupRequirementId | undefined;
        let view: Extract<LanGroupCommand, { type: "message.send" }>["view"];
        if (input.requirement !== undefined || input.view !== undefined) {
          const snapshot = yield* snapshotOf(groupId);
          if (snapshot === null) return yield* unreachable();
          if (input.requirement !== undefined) {
            requirementId = yield* resolveRequirement(snapshot, input.requirement);
          }
          // Only ids of this group's own board go out; the host draws the view for each reader.
          if (input.view !== undefined) {
            const { kind, task, member, period } = input.view;
            const taskId = task === undefined ? undefined : yield* resolveTask(snapshot, task);
            const memberId =
              member === undefined
                ? undefined
                : (yield* resolveMember(snapshot.members, member)).id;
            view = {
              kind,
              ...(requirementId === undefined ? {} : { requirementId }),
              ...(taskId === undefined ? {} : { taskId }),
              ...(memberId === undefined ? {} : { memberId }),
              ...(period === undefined ? {} : { period }),
            };
          }
        }
        const files = input.files === undefined ? [] : yield* filesToShare(input.files);
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const { thread } = yield* McpInvocationContext.requireThreadScope(
          scope,
          "Posting to a group",
        );
        const { callId, made } = yield* callIdOf(thread.threadId, [
          scope.requestNamespace,
          thread.threadId,
          groupId,
          requirementId,
          view,
          input.title,
          input.text,
          files,
        ]);
        const client = yield* LanGroupClient;
        const sendCommand = (command: LanGroupCommand, step: string) =>
          client
            .command({
              groupId,
              command,
              requestId: LanGroupRequestId.make(`share:${callId}:${step}`),
            })
            .pipe(Effect.mapError((error) => refuse(error.message)));
        const attachmentIds: Array<LanGroupAttachmentId> = [];
        for (const file of files) {
          const uploaded = yield* sendCommand(
            {
              type: "attachment.upload",
              ...file,
              purpose: "message",
            },
            String(attachmentIds.length),
          );
          if (uploaded.attachmentId === undefined) {
            return yield* refuse(`The group did not take ${file.name}.`);
          }
          attachmentIds.push(uploaded.attachmentId);
        }
        const result = yield* sendCommand(
          {
            type: "message.send",
            text: input.text,
            mentions: [],
            replyTo: null,
            ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
            share: {
              kind: attachmentIds.length === 0 ? "summary" : "files",
              title: input.title,
              ...(requirementId === undefined ? {} : { requirementId }),
            },
            ...(view === undefined ? {} : { view }),
            fromMyAi: true,
          },
          "message",
        );
        if (result.messageId === undefined) {
          return yield* refuse("The group did not take the message.");
        }
        yield* made;
        return { messageId: result.messageId };
      }),
    { refusal: "post to this machine's LAN groups" },
  ),
});
