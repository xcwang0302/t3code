import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { useComposerDraftStore } from "../../composerDraftStore";
import { addHandoffToDraft } from "./handoffDraft";

describe("addHandoffToDraft", () => {
  it("adds below the unsent draft and keeps its files", async () => {
    const ref = scopeThreadRef(EnvironmentId.make("env-handoff"), ThreadId.make("thread-handoff"));
    const store = useComposerDraftStore.getState();
    store.setPrompt(ref, "my own words");
    const notes = new File(["hello"], "notes.txt", { type: "text/plain" });

    const result = await addHandoffToDraft(ref, "> group text\n\n", [notes]);

    const draft = useComposerDraftStore.getState().getComposerDraft(ref);
    expect(result).toEqual({ hadContent: true, refused: [] });
    expect(draft?.prompt).toBe("my own words\n\n> group text\n\n");
    expect(draft?.files.map((file) => file.name)).toEqual(["notes.txt"]);
  });
});
