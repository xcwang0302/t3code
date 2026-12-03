import { useAtomValue } from "@effect/atom-react";
import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { createThreadFolderWithThreads } from "../../hooks/threadFolderMenu";
import { addDirectoryAsProject, useCreateGitRepositoryChoice } from "../../state/projectSetup";
import {
  requestThreadFolderCreate,
  type ThreadFolderCreateRequest,
  threadFolderCreateRequestAtom,
} from "../../state/threadFolders";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { FolderDirectoryField, useFolderDirectoryStatus } from "./FolderDirectoryField";

const MAX_NAME_LENGTH = 80;

/** The New folder dialog, open while a menu has asked for one. */
export function FolderCreateDialog() {
  const request = useAtomValue(threadFolderCreateRequestAtom);
  const close = () => requestThreadFolderCreate(null);
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="w-full sm:w-[30rem]">
        {/* The popup mounts per open, so each request starts from empty fields. */}
        {request === null ? null : <FolderCreateBody request={request} onClose={close} />}
      </DialogPopup>
    </Dialog>
  );
}

function FolderCreateBody({
  request,
  onClose,
}: {
  request: ThreadFolderCreateRequest;
  onClose: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState("");
  const [createGit, setCreateGit] = useCreateGitRepositoryChoice();
  const [saving, setSaving] = useState(false);
  const directoryStatus = useFolderDirectoryStatus(request.environmentId, directory);
  const canCreate = !saving && directoryStatus !== "invalid";

  const create = async () => {
    if (!canCreate) return;
    setSaving(true);
    let workspaceRoot: string | null = directory.trim() === "" ? null : directory.trim();
    if (directoryStatus === "new-project") {
      const added = await addDirectoryAsProject({
        environmentId: request.environmentId,
        directory,
        initializeGit: createGit,
      });
      if (added === null) {
        setSaving(false);
        return;
      }
      workspaceRoot = added.workspaceRoot;
    }
    // An unnamed folder with a directory takes the directory's name.
    const typedName = name.trim();
    const folderName =
      typedName !== ""
        ? typedName
        : workspaceRoot === null
          ? undefined
          : inferProjectTitleFromPath(workspaceRoot).slice(0, MAX_NAME_LENGTH);
    const id = await createThreadFolderWithThreads({
      environmentId: request.environmentId,
      threadIds: request.threadIds,
      ...(folderName === undefined || folderName === "" ? {} : { name: folderName }),
      workspaceRoot,
    });
    setSaving(false);
    if (id !== null) onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>New folder</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            A folder groups threads in the sidebar. Give it a directory to start its threads there.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-1.5">
          <Label htmlFor="folder-create-name">
            {gt("Name", { $context: "folder name field" })}
          </Label>
          <Input
            id="folder-create-name"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            placeholder={gt("New folder", { $context: "default name of a new thread folder" })}
            autoComplete="off"
            autoFocus
            disabled={saving}
            onChange={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void create();
            }}
          />
        </div>
        <FolderDirectoryField
          id="folder-create-workspace-root"
          environmentId={request.environmentId}
          value={directory}
          status={directoryStatus}
          createGit={createGit}
          disabled={saving}
          onChange={setDirectory}
          onCreateGitChange={setCreateGit}
        />
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          <T>Cancel</T>
        </Button>
        <Button onClick={() => void create()} disabled={!canCreate}>
          {saving ? <T>Creating…</T> : <T>Create</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
