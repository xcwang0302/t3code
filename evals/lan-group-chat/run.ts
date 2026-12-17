import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { chatPrompt, parseChatAnswer } from "../../apps/server/src/lanGroup/ai/logic.ts";
import { makeCodexTextGeneration } from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import { cases, group, members, viewCases } from "./cases.ts";
import { grade } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
  },
});
const { out, model } = values;
const samples = Number(values.samples);
const fixtures = [...cases, ...viewCases].filter(
  (fixture) => !values.case || values.case.includes(fixture.id),
);
if (!out || !model || !fixtures.length || !Number.isSafeInteger(samples) || samples < 1) {
  throw new Error(
    "Use --out <directory> --model <configured model> [--case <id>] [--samples <count>].",
  );
}
const encodeRows = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeSettings = Schema.decodeEffect(CodexSettings);

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lan-group-chat-eval-" });
    const service = yield* makeCodexTextGeneration(yield* decodeSettings({}));
    const results = [];
    const summary = [];
    for (const fixture of fixtures) {
      const prompt = chatPrompt({
        group,
        members,
        history: fixture.history,
        tasks: fixture.tasks,
        requirements: fixture.requirements ?? [],
        drafts: [],
        docs: [],
        message: fixture.message,
        images: "none",
        now: fixture.message.createdAt,
      });
      let failed = 0;
      for (let sample = 1; sample <= samples; sample++) {
        const { transcription } = yield* service.generateTranscriptionPostProcessing({
          cwd,
          prompt,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model },
        });
        const answer = parseChatAnswer(transcription, members);
        const graded = grade(fixture.expect, answer);
        if (!graded.pass) failed += 1;
        results.push({ id: fixture.id, sample, ...graded, answer });
      }
      // A case fails when half or more of its samples fail.
      summary.push(
        `- ${fixture.id}: ${failed * 2 >= samples ? "FAIL" : "pass"} (${samples - failed}/${samples})`,
      );
    }
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encodeRows(results));
    yield* fs.writeFileString(
      path.join(out, "summary.md"),
      [`# lan-group-chat on ${model}`, "", ...summary, ""].join("\n"),
    );
    yield* Effect.log(summary.join("\n"));
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-lan-group-chat-eval-state-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  ),
);
