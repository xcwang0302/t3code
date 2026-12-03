import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { openCommandPalette } from "../commandPaletteBus";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { reportProjectFailure } from "../hooks/useProjectGroupUpdate";
import { m } from "../i18n/messages";
import { moveDraftToProject } from "../lib/moveDraftToProject";
import { useProjects, waitForProject } from "../state/entities";
import {
  addDirectoryAsProject,
  type AddProjectRequest,
  addProjectRequestAtom,
  closeAddProjectDialog,
  useCreateGitRepositoryChoice,
} from "../state/projectSetup";
import { projectEnvironment } from "../state/projects";
import { findThreadFolderProject } from "../state/threadFolderLaunch";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useDirectoryPicker, useFolderDirectoryStatus } from "./sidebar/FolderDirectoryField";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { stackedThreadToast, toastManager } from "./ui/toast";

/**
 * The one place a project is added: a folder on disk, picked or typed, made when it is missing,
 * and whether it starts as a Git repository. Cloning stays in the command palette.
 */
export function AddProjectDialog() {
  const request = useAtomValue(addProjectRequestAtom);
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) closeAddProjectDialog();
      }}
    >
      <DialogPopup className="w-full sm:w-[30rem]">
        {/* The popup mounts per open, so each request starts from an empty field. */}
        {request === null ? null : <AddProjectBody request={request} />}
      </DialogPopup>
    </Dialog>
  );
}

function AddProjectBody({ request }: { request: AddProjectRequest }) {
  const { environmentId, draftId } = request;
  const gt = useGT();
  const navigate = useNavigate();
  const [directory, setDirectory] = useState("");
  const [createGit, setCreateGit] = useCreateGitRepositoryChoice();
  const [saving, setSaving] = useState(false);
  const status = useFolderDirectoryStatus(environmentId, directory);
  const projects = useProjects();
  const pickDirectory = useDirectoryPicker(environmentId);
  const handleNewThread = useNewThreadHandler();
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project unarchive",
  });
  const existing =
    status === "project"
      ? findThreadFolderProject({ environmentId, workspaceRoot: directory.trim() }, projects)
      : null;
  const canSubmit = !saving && (status === "new-project" || existing !== null);

  /** Moves the asking draft into the project, or starts a thread there. */
  const openProject = async (
    projectRef: ScopedProjectRef,
    project: EnvironmentProject | null,
  ): Promise<boolean> => {
    if (draftId !== null) {
      // A moved draft is keyed from the project record, so wait for it to reach this client.
      const record = project ?? (await waitForProject(projectRef, 3_000).catch(() => null));
      if (record !== null && moveDraftToProject(draftId, record)) {
        await navigate({ to: "/draft/$draftId", params: { draftId } });
        return true;
      }
    }
    const opened = await settlePromise(() => handleNewThread(projectRef));
    if (opened._tag === "Success") return true;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt("Failed to open project"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(opened), m) ?? gt("An error occurred."),
      }),
    );
    return false;
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    let projectRef: ScopedProjectRef | null;
    if (existing !== null) {
      // Adding an archived project's folder again brings the project back.
      if (existing.archivedAt != null) {
        void updateProject({
          environmentId,
          input: { projectId: existing.id, archived: false },
        }).then((result) => reportProjectFailure(gt("Failed to unarchive project"), result));
      }
      projectRef = scopeProjectRef(environmentId, existing.id);
    } else {
      const added = await addDirectoryAsProject({
        environmentId,
        directory,
        initializeGit: createGit,
      });
      projectRef = added?.projectRef ?? null;
    }
    const opened = projectRef !== null && (await openProject(projectRef, existing));
    setSaving(false);
    if (opened) closeAddProjectDialog();
  };

  const openClone = () => {
    closeAddProjectDialog();
    openCommandPalette({ open: "add-project", draftId });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Add project</T>
        </DialogTitle>
        <DialogDescription>
          <T>A project is a folder that threads work in.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-1.5">
          <Label htmlFor="add-project-directory">
            {gt("Folder", { $context: "the folder a new project is added from" })}
          </Label>
          <div className="flex gap-2">
            <Input
              id="add-project-directory"
              className="min-w-0 flex-1"
              value={directory}
              placeholder="~/code/my-app"
              spellCheck={false}
              autoComplete="off"
              autoFocus
              disabled={saving}
              aria-invalid={status === "invalid"}
              onChange={(event) => setDirectory(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void submit();
              }}
            />
            {pickDirectory ? (
              <Button
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => {
                  void pickDirectory(directory).then((picked) => {
                    if (picked) setDirectory(picked);
                  });
                }}
              >
                <T>Choose…</T>
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs">
            {status === "invalid" ? (
              <T>Enter a full path, such as ~/code/app.</T>
            ) : existing !== null ? (
              <T>This folder is already a project.</T>
            ) : (
              <T>Choose a folder, or type a path to make a new one.</T>
            )}
          </p>
        </div>
        {existing === null ? (
          <label className="flex cursor-pointer items-start gap-2 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-64">
            <Checkbox
              className="mt-0.5"
              checked={createGit}
              disabled={saving}
              onCheckedChange={(checked) => setCreateGit(checked === true)}
            />
            <span className="flex flex-col gap-0.5">
              <T>Create a Git repository</T>
              <span className="text-muted-foreground text-xs">
                <T>Skipped when the folder is already in one.</T>
              </span>
            </span>
          </label>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" className="sm:me-auto" onClick={openClone} disabled={saving}>
          <T>Clone a repository…</T>
        </Button>
        <Button variant="outline" onClick={closeAddProjectDialog} disabled={saving}>
          <T>Cancel</T>
        </Button>
        <Button onClick={() => void submit()} disabled={!canSubmit}>
          {saving ? <T>Adding…</T> : existing !== null ? <T>Open</T> : <T>Add</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
