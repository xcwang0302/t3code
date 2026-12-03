import { EnvironmentId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { DraftId } from "../composerDraftStore";

const environmentId = EnvironmentId.make("environment:setup");

const state = vi.hoisted(() => ({
  primary: null as string | null,
  isRepo: false,
  commands: [] as Array<{ command: string; input: unknown }>,
  requests: [] as unknown[],
  palette: [] as unknown[],
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (_registry: unknown, command: string, value: { input: unknown }) => {
    state.commands.push({ command, input: value.input });
    return command === "status"
      ? { _tag: "Success", value: { isRepo: state.isRepo } }
      : { _tag: "Success", value: undefined };
  }) as never,
}));
vi.mock(import("./projects"), () => ({ projectEnvironment: { create: "create" } }) as never);
vi.mock(
  import("./vcs"),
  () => ({ vcsEnvironment: { init: "init", refreshLocalStatusForPicker: "status" } }) as never,
);
vi.mock(
  import("./entities"),
  () => ({ waitForProject: async () => ({ workspaceRoot: "/home/me/app" }) }) as never,
);
vi.mock(
  import("./environments"),
  () => ({ readPrimaryEnvironmentId: () => state.primary }) as never,
);
vi.mock(import("./server"), () => ({ environmentServerConfigsAtom: "configs" }) as never);
vi.mock(
  import("../rpc/atomRegistry"),
  () =>
    ({
      appAtomRegistry: { set: (_atom: unknown, value: unknown) => state.requests.push(value) },
    }) as never,
);
vi.mock(
  import("../commandPaletteBus"),
  () => ({ openCommandPalette: (detail: unknown) => state.palette.push(detail) }) as never,
);
vi.mock(
  import("../components/ui/toast"),
  () =>
    ({
      stackedThreadToast: (toast: unknown) => toast,
      toastManager: { add: vi.fn() },
    }) as never,
);
vi.mock(import("../hooks/useLocalStorage"), () => ({ useLocalStorage: vi.fn() }) as never);

const { addDirectoryAsProject, openAddProjectDialog } = await import("./projectSetup");

beforeEach(() => {
  state.primary = null;
  state.isRepo = false;
  state.commands = [];
  state.requests = [];
  state.palette = [];
});

describe("addDirectoryAsProject", () => {
  it("adds the folder and starts Git where the server put it", async () => {
    const added = await addDirectoryAsProject({
      environmentId,
      directory: "~/app",
      initializeGit: true,
    });

    expect(added?.workspaceRoot).toBe("/home/me/app");
    expect(added?.projectRef.environmentId).toBe(environmentId);
    expect(state.commands.map((entry) => entry.command)).toEqual(["create", "status", "init"]);
    expect(state.commands[2]?.input).toEqual({ cwd: "/home/me/app" });
  });

  it("leaves a folder already inside a repository alone", async () => {
    state.isRepo = true;
    await addDirectoryAsProject({ environmentId, directory: "/home/me/app", initializeGit: true });

    expect(state.commands.map((entry) => entry.command)).toEqual(["create", "status"]);
  });

  it("does not look for Git when none was asked for", async () => {
    await addDirectoryAsProject({ environmentId, directory: "/home/me/app", initializeGit: false });

    expect(state.commands.map((entry) => entry.command)).toEqual(["create"]);
  });
});

describe("openAddProjectDialog", () => {
  it("opens on the primary environment with the asking draft", () => {
    state.primary = environmentId;
    openAddProjectDialog({ draftId: "draft-1" as DraftId });

    expect(state.requests).toEqual([{ environmentId, draftId: "draft-1" }]);
    expect(state.palette).toEqual([]);
  });

  it("sends the palette's Add project view when no environment is connected", () => {
    openAddProjectDialog();

    expect(state.requests).toEqual([]);
    expect(state.palette).toEqual([{ open: "add-project", draftId: null }]);
  });
});
