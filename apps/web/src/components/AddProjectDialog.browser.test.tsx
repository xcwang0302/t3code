import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const environmentId = EnvironmentId.make("environment:add");
const projectId = ProjectId.make("project:added");

const state = vi.hoisted(() => ({
  added: [] as unknown[],
  opened: [] as unknown[],
  palette: [] as unknown[],
  closed: 0,
}));

vi.mock(import("@effect/atom-react"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAtomValue: ((atom: unknown) =>
      atom === "request"
        ? { environmentId, draftId: null }
        : actual.useAtomValue(atom as never)) as never,
  };
});
vi.mock(
  import("../state/projectSetup"),
  () =>
    ({
      addProjectRequestAtom: "request",
      closeAddProjectDialog: () => {
        state.closed += 1;
      },
      addDirectoryAsProject: async (input: { directory: string }) => {
        state.added.push(input);
        return {
          projectRef: { environmentId, projectId },
          workspaceRoot: input.directory,
        };
      },
      useCreateGitRepositoryChoice: () => useState(false),
    }) as never,
);
vi.mock(
  import("../state/entities"),
  () =>
    ({
      useProjects: () => [
        {
          environmentId,
          id: ProjectId.make("project:existing"),
          workspaceRoot: "/home/me/existing",
          archivedAt: null,
        },
      ],
      waitForProject: async () => null,
    }) as never,
);
vi.mock(
  import("../state/environments"),
  () => ({ usePrimaryEnvironmentId: () => environmentId }) as never,
);
vi.mock(
  import("../hooks/useHandleNewThread"),
  () =>
    ({
      useNewThreadHandler: () => async (projectRef: unknown) => {
        state.opened.push(projectRef);
      },
    }) as never,
);
vi.mock(
  import("../state/use-orchestration-command"),
  () => ({ useOrchestrationCommand: () => async () => ({ _tag: "Success" }) }) as never,
);
vi.mock(
  import("../commandPaletteBus"),
  () => ({ openCommandPalette: (detail: unknown) => state.palette.push(detail) }) as never,
);

import { render } from "../../test/render";
import { AddProjectDialog } from "./AddProjectDialog";

const reset = () => {
  state.added = [];
  state.opened = [];
  state.palette = [];
  state.closed = 0;
};

describe("AddProjectDialog", () => {
  it("adds a typed folder with the Git choice and opens it", async () => {
    reset();
    await using _screen = await render(<AddProjectDialog />);
    const add = page.getByRole("button", { name: "Add", exact: true });
    await expect.element(add).toBeDisabled();

    await page.getByLabelText("Folder").fill("relative/app");
    await expect.element(page.getByText("Enter a full path, such as ~/code/app.")).toBeVisible();
    await expect.element(add).toBeDisabled();

    await page.getByLabelText("Folder").fill("~/code/app");
    await page.getByRole("checkbox", { name: /Create a Git repository/ }).click();
    await userEvent.click(add);

    await expect.poll(() => state.closed).toBe(1);
    expect(state.added).toEqual([{ environmentId, directory: "~/code/app", initializeGit: true }]);
    expect(state.opened).toEqual([{ environmentId, projectId }]);
  });

  it("opens a folder that is already a project instead of adding it again", async () => {
    reset();
    await using _screen = await render(<AddProjectDialog />);
    await page.getByLabelText("Folder").fill("/home/me/existing");

    await expect.element(page.getByText("This folder is already a project.")).toBeVisible();
    await expect
      .element(page.getByRole("checkbox", { name: /Create a Git repository/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Open", exact: true }));

    await expect.poll(() => state.closed).toBe(1);
    expect(state.added).toEqual([]);
    expect(state.opened).toEqual([
      { environmentId, projectId: ProjectId.make("project:existing") },
    ]);
  });

  it("sends cloning to the command palette", async () => {
    reset();
    await using _screen = await render(<AddProjectDialog />);
    await userEvent.click(page.getByRole("button", { name: "Clone a repository…" }));

    expect(state.closed).toBe(1);
    expect(state.palette).toEqual([{ open: "add-project", draftId: null }]);
  });
});
