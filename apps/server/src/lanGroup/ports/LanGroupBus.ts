import type {
  LanGroupActor,
  LanGroupAiProject,
  LanGroupAttachment,
  LanGroupError,
  LanGroupEvent,
  LanGroupId,
  LanGroupInfo,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupMention,
  LanGroupMessage,
  LanGroupMessageCard,
  LanGroupMessageId,
  LanGroupProjectRef,
  ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * The store and event log of the groups this machine hosts. Implemented by the host line
 * (`../host/`); the board and AI lines call it to publish what they change. Each line may add
 * methods to the port it implements, never to another line's port.
 */
export interface LanGroupPostMessageInput {
  readonly author: LanGroupActor;
  readonly text: string;
  readonly mentions?: ReadonlyArray<LanGroupMention>;
  readonly replyTo?: LanGroupMessageId | null;
  readonly card?: LanGroupMessageCard | null;
  readonly attachments?: ReadonlyArray<LanGroupAttachment>;
  readonly aiProjects?: ReadonlyArray<LanGroupAiProject>;
}

export class LanGroupBus extends Context.Service<
  LanGroupBus,
  {
    readonly isHosted: (groupId: LanGroupId) => Effect.Effect<boolean>;
    readonly getGroup: (groupId: LanGroupId) => Effect.Effect<LanGroupInfo, LanGroupError>;
    /** The group AI's default host project; null until the owner picks one. */
    readonly getGroupAiProjectId: (
      groupId: LanGroupId,
    ) => Effect.Effect<ProjectId | null, LanGroupError>;
    /** The host projects the owner opened to the group AI, the default first. */
    readonly getGroupAiProjects: (
      groupId: LanGroupId,
    ) => Effect.Effect<ReadonlyArray<LanGroupProjectRef>, LanGroupError>;
    readonly listMembers: (
      groupId: LanGroupId,
    ) => Effect.Effect<ReadonlyArray<LanGroupMember>, LanGroupError>;
    /** The member this machine is in a group it hosts (the owner). */
    readonly ownerMemberId: (groupId: LanGroupId) => Effect.Effect<LanGroupMemberId, LanGroupError>;
    /**
     * Appends an event to the group's log and delivers it; returns its sequence. `to` delivers
     * it to one member only (read.updated, job.offered, job.withdrawn, you.removed).
     */
    readonly publish: (
      groupId: LanGroupId,
      event: LanGroupEvent,
      options?: { readonly to?: LanGroupMemberId },
    ) => Effect.Effect<number, LanGroupError>;
    /** Writes a message and publishes it. */
    readonly postMessage: (
      groupId: LanGroupId,
      input: LanGroupPostMessageInput,
    ) => Effect.Effect<LanGroupMessage, LanGroupError>;
    /** The message showing this card, if one was posted. */
    readonly findMessageByCard: (
      groupId: LanGroupId,
      card: LanGroupMessageCard,
    ) => Effect.Effect<LanGroupMessage | null, LanGroupError>;
  }
>()("t3/lanGroup/ports/LanGroupBus") {}
