import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { readLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { findThreadFolderProject } from "../../state/threadFolderLaunch";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { type FolderDirectoryStatus, folderDirectoryStatus } from "./folderCustomize.logic";

/** Where the folder's directory field stands, from what is typed and the projects already added. */
export function useFolderDirectoryStatus(
  environmentId: EnvironmentId,
  directory: string,
): FolderDirectoryStatus {
  const projects = useProjects();
  const typed = directory.trim();
  return folderDirectoryStatus({
    directory: typed,
    hasProject:
      typed !== "" &&
      findThreadFolderProject({ environmentId, workspaceRoot: typed }, projects) !== null,
  });
}

/**
 * The native folder picker, which can also make a new folder. It browses this machine, so it is
 * null for other environments and outside the desktop app.
 */
export function useDirectoryPicker(
  environmentId: EnvironmentId,
): ((current: string) => Promise<string | null>) | null {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  if (
    typeof window === "undefined" ||
    window.desktopBridge === undefined ||
    environmentId !== primaryEnvironmentId
  ) {
    return null;
  }
  return async (current) => {
    const api = readLocalApi();
    if (!api) return null;
    const typed = current.trim();
    return api.dialogs.pickFolder(typed ? { initialPath: typed } : undefined).catch(() => null);
  };
}

/**
 * A folder's working directory: optional, typed or picked. A directory that is not a project yet
 * is added as one when the folder is saved, with a Git repository when `createGit` is on.
 */
export function FolderDirectoryField(props: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly value: string;
  readonly status: FolderDirectoryStatus;
  readonly createGit: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly onCreateGitChange: (createGit: boolean) => void;
}) {
  const gt = useGT();
  const pickDirectory = useDirectoryPicker(props.environmentId);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>
        {gt("Working directory", { $context: "folder directory field" })}
      </Label>
      <div className="flex gap-2">
        <Input
          id={props.id}
          className="min-w-0 flex-1"
          value={props.value}
          placeholder={gt("None: threads open in their own project")}
          spellCheck={false}
          autoComplete="off"
          disabled={props.disabled}
          aria-invalid={props.status === "invalid"}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        />
        {pickDirectory ? (
          <Button
            variant="outline"
            size="sm"
            disabled={props.disabled}
            onClick={() => {
              void pickDirectory(props.value).then((picked) => {
                if (picked) props.onChange(picked);
              });
            }}
          >
            <T>Choose…</T>
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">
        {props.status === "none" ? (
          <T>Optional. Without one, the folder only groups threads.</T>
        ) : props.status === "invalid" ? (
          <T>Enter a full path, such as ~/code/app.</T>
        ) : props.status === "project" ? (
          <T>New threads started from this folder work in this directory.</T>
        ) : (
          <T>
            This directory is not a project yet. Saving adds it as a project, and creates the
            directory if it is missing.
          </T>
        )}
      </p>
      {props.status === "new-project" ? (
        <label className="flex cursor-pointer items-center gap-2 pt-1 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-64">
          <Checkbox
            checked={props.createGit}
            disabled={props.disabled}
            onCheckedChange={(checked) => props.onCreateGitChange(checked === true)}
          />
          <span>
            <T>Create a Git repository</T>
          </span>
        </label>
      ) : null}
    </div>
  );
}
