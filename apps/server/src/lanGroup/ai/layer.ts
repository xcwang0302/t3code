import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../../processRunner.ts";
import {
  LanGroupAiActions,
  LanGroupAiChat,
  LanGroupJobRequests,
  LanGroupJobs,
  LanGroupPersonalAi,
  LanGroupTaskChanges,
} from "../ports/LanGroupAi.ts";
import { makeAiActions } from "./actions.ts";
import * as Attachments from "./attachments.ts";
import * as Background from "./background.ts";
import { makeChat } from "./chat.ts";
import { makeExecutor } from "./executor.ts";
import { LanGroupJobThreads } from "./jobThreads.ts";
import { makeOffers } from "./offers.ts";
import { LanGroupAiQuestions, makeQuestions } from "./questions.ts";
import * as LarkDocs from "./larkDocs.ts";
import { makeJobRequests } from "./requests.ts";
import { makeTaskChanges } from "./taskChanges.ts";
import * as ThreadDefaults from "./threadDefaults.ts";

/** Questions to a member's AI travel with the jobs: same events, commands and reconnects. */
export const questionRoutes = (
  executor: Effect.Success<typeof makeExecutor>,
  offers: Effect.Success<ReturnType<typeof makeOffers>>,
  questions: Effect.Success<ReturnType<typeof makeQuestions>>,
) =>
  ({
    resendPending: Effect.fn("LanGroupJobs.resendPending")(function* (groupId, memberId) {
      yield* offers.resendPending(groupId, memberId);
      yield* questions.resendPending(groupId, memberId);
    }),
    handleCommand: Effect.fn("LanGroupJobs.handleCommand")(function* (caller, command) {
      return command.type === "ai.answer"
        ? yield* questions.handleAnswer(caller, command)
        : yield* offers.handleCommand(caller, command);
    }),
    receive: Effect.fn("LanGroupJobs.receive")(function* (groupId, event) {
      if (event.type === "ai.question") return yield* questions.receive(groupId, event.question);
      return yield* executor.receive(groupId, event);
    }),
  }) satisfies Pick<LanGroupJobs["Service"], "resendPending" | "handleCommand" | "receive">;

const layerJobs = Layer.effectContext(
  Effect.gen(function* () {
    const executor = yield* makeExecutor;
    const offers = yield* makeOffers(executor);
    const questions = yield* makeQuestions(executor);
    return Context.make(
      LanGroupJobs,
      LanGroupJobs.of({
        offerReady: offers.offerReady,
        ...questionRoutes(executor, offers, questions),
      }),
    ).pipe(
      Context.add(LanGroupAiQuestions, questions.service),
      Context.add(LanGroupPersonalAi, LanGroupPersonalAi.of(executor.personalAi)),
      Context.add(LanGroupJobRequests, yield* makeJobRequests),
      Context.add(LanGroupTaskChanges, yield* makeTaskChanges(offers)),
      Context.add(LanGroupJobThreads, LanGroupJobThreads.of({ runningJob: executor.runningJob })),
    );
  }),
);

const layerChat = Layer.effectContext(
  Effect.gen(function* () {
    const actions = yield* makeAiActions;
    return Context.make(LanGroupAiActions, actions.service).pipe(
      Context.add(LanGroupAiChat, yield* makeChat(actions)),
    );
  }),
);

const layerServices = layerChat.pipe(Layer.provideMerge(layerJobs));

/**
 * AI line ④: LanGroupJobs, LanGroupAiChat, LanGroupAiActions, LanGroupPersonalAi,
 * LanGroupJobRequests and LanGroupTaskChanges, using LanGroupBus,
 * LanGroupBoard, LanGroupUplink and the orchestration services runtimeLayer.ts provides; also
 * LanGroupJobThreads for the `lan_group_delegate` tool.
 */
export const layerAi = layerServices.pipe(
  Layer.provide(
    Layer.mergeAll(
      Background.layer,
      ThreadDefaults.layer,
      Attachments.layer,
      LarkDocs.layer.pipe(Layer.provide(ProcessRunner.layer)),
    ),
  ),
);
