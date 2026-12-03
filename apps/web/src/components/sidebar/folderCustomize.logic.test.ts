import { ThreadFolderId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildFolderUpdate,
  type FolderCustomizeDraft,
  folderDirectoryStatus,
} from "./folderCustomize.logic";

const folderId = ThreadFolderId.make("folder-1");
const folder = {
  id: folderId,
  name: "Reviews",
  icon: { kind: "lucide", name: "eye", color: "blue" },
  workspaceRoot: "/code/web",
} as const;
const unchanged: FolderCustomizeDraft = {
  name: folder.name,
  icon: folder.icon,
  workspaceRoot: folder.workspaceRoot,
};

describe("buildFolderUpdate", () => {
  it.each([
    ["nothing changed", unchanged, null],
    ["blank name is ignored", { ...unchanged, name: "  " }, null],
    ["renamed", { ...unchanged, name: " PRs " }, { type: "folder.update", folderId, name: "PRs" }],
    ["icon removed", { ...unchanged, icon: null }, { type: "folder.update", folderId, icon: null }],
    ["directory padded only", { ...unchanged, workspaceRoot: " /code/web " }, null],
    [
      "directory changed",
      { ...unchanged, workspaceRoot: " /code/api " },
      { type: "folder.update", folderId, workspaceRoot: "/code/api" },
    ],
    [
      "directory cleared",
      { ...unchanged, workspaceRoot: "  " },
      { type: "folder.update", folderId, workspaceRoot: null },
    ],
  ] as const)("%s", (_label, draft, expected) => {
    expect(buildFolderUpdate(folder, draft)).toEqual(expected);
  });
});

describe("folderDirectoryStatus", () => {
  it.each([
    ["", false, "none"],
    ["   ", false, "none"],
    ["/code/web", true, "project"],
    ["/code/new-app", false, "new-project"],
    ["~/code/new-app", false, "new-project"],
    ["~", false, "new-project"],
    ["C:\\code\\app", false, "new-project"],
    ["\\\\server\\share\\app", false, "new-project"],
    ["code/new-app", false, "invalid"],
    ["./new-app", false, "invalid"],
    ["~other/app", false, "invalid"],
  ] as const)("reads %j (project: %s) as %s", (directory, hasProject, status) => {
    expect(folderDirectoryStatus({ directory, hasProject })).toBe(status);
  });
});
