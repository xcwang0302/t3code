import {
  OrchestratorMcpFailure,
  type LanGroupAssignee,
  type LanGroupId,
  type LanGroupMember,
  type LanGroupSummary,
  type LanGroupTaskChange,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { LanGroupJobThreads } from "../../../lanGroup/ai/jobThreads.ts";
import { LanGroupClient } from "../../../lanGroup/ports/LanGroupClient.ts";
import { LanGroupUplink } from "../../../lanGroup/ports/LanGroupUplink.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { LanGroupToolkit } from "./tools.ts";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const MEMBERS_WAIT = Duration.seconds(10);

/** The group's members as this machine sees the group now. */
const membersOf = Effect.fn("mcp.lanGroupMembers")(function* (groupId: LanGroupId) {
  const client = yield* LanGroupClient;
  const head = yield* client.subscribe({ groupId }).pipe(
    Stream.filter((item) => item.type === "snapshot"),
    Stream.map((item) => item.snapshot.members),
    Stream.runHead,
    Effect.timeout(MEMBERS_WAIT),
    Effect.mapError(() => refuse("The group cannot be reached now. Try again later.")),
  );
  return Option.getOrElse(head, (): ReadonlyArray<LanGroupMember> => []);
});

type Target =
  | { readonly type: "group-ai" }
  | { readonly type: "member-ai" | "member"; readonly member: string };

const resolveTarget = Effect.fn("mcp.lanGroupTarget")(function* (
  groupId: LanGroupId,
  target: Target,
) {
  if (target.type === "group-ai") return { type: "group-ai" } satisfies LanGroupAssignee;
  const wanted = target.member.trim().toLowerCase();
  const members = yield* membersOf(groupId);
  const byId = members.find((entry) => entry.id === target.member.trim());
  const byName = members.filter((entry) => entry.name.trim().toLowerCase() === wanted);
  if (byId === undefined && byName.length > 1) {
    return yield* refuse(`Several members are called "${target.member}". Use the member's id.`);
  }
  const found = byId ?? byName[0];
  if (found === undefined) {
    return yield* refuse(
      `No member "${target.member}" in the group. Members: ${members.map((entry) => entry.name).join(", ")}.`,
    );
  }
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

/** A group task's thread: its own group. Others: the group named, else this machine's only one. */
const resolveGroup = Effect.fn("mcp.lanGroupResolveGroup")(function* (named: string | undefined) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  const job =
    threadId === undefined ? null : yield* (yield* LanGroupJobThreads).runningJob(threadId);
  if (job !== null) {
    // The group AI runs on the owner's machine, and what it posts would show as the owner's AI.
    if (job.ai.type === "group-ai") {
      return yield* refuse("The group AI reports through its task, not as a message.");
    }
    if (
      named !== undefined &&
      named !== job.groupId &&
      named.toLowerCase() !== job.groupName.toLowerCase()
    ) {
      return yield* refuse(`A group task posts only to its own group, ${job.groupName}.`);
    }
    return job.groupId;
  }
  const client = yield* LanGroupClient;
  const listed = yield* client.list().pipe(
    Stream.runHead,
    Effect.timeout(MEMBERS_WAIT),
    Effect.mapError(() => refuse("This machine's LAN groups cannot be read now. Try again later.")),
  );
  const groups = Option.match(listed, {
    onNone: (): ReadonlyArray<LanGroupSummary> => [],
    onSome: (result) => result.groups,
  });
  const names = groups.map((group) => group.name).join(", ");
  if (named !== undefined) {
    const wanted = named.toLowerCase();
    const byId = groups.find((group) => group.groupId === named);
    const byName = groups.filter((group) => group.name.trim().toLowerCase() === wanted);
    if (byId === undefined && byName.length > 1) {
      return yield* refuse(`Several groups are called "${named}". Use the group's id.`);
    }
    const found = byId ?? byName[0];
    if (found === undefined) {
      return yield* refuse(`This machine is in no group "${named}". Groups: ${names || "none"}.`);
    }
    return found.groupId;
  }
  const only = groups.length === 1 ? groups[0] : undefined;
  if (only === undefined) {
    return yield* refuse(
      groups.length === 0
        ? "This machine is in no LAN group."
        : `Say which group in \`group\`. Groups: ${names}.`,
    );
  }
  return only.groupId;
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
  lan_group_send_message: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const groupId = yield* resolveGroup(input.group);
        const uplink = yield* LanGroupUplink;
        const result = yield* uplink
          .send(groupId, {
            type: "message.send",
            text: input.text,
            mentions: [],
            replyTo: null,
            fromMyAi: true,
          })
          .pipe(Effect.mapError((error) => refuse(error.message)));
        if (result.messageId === undefined)
          return yield* refuse("The group did not take the message.");
        return { messageId: result.messageId };
      }),
    { refusal: "post to this machine's LAN groups" },
  ),
});
