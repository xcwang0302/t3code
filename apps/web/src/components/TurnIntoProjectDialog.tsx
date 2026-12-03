import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { m } from "../i18n/messages";
import { readThreadShell } from "../state/entities";
import {
  initializeGitRepository,
  requestTurnThreadIntoProject,
  toastProjectWithoutGit,
  turnIntoProjectRequestAtom,
  useCreateGitRepositoryChoice,
  useSupportsProjectCreateOptions,
} from "../state/projectSetup";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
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

const MAX_NAME_LENGTH = 200;

/** Turns a No project thread's own folder into a project, once its name and Git are chosen. */
export function TurnIntoProjectDialog() {
  const request = useAtomValue(turnIntoProjectRequestAtom);
  const close = () => requestTurnThreadIntoProject(null);
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="w-full sm:w-[30rem]">
        {request === null ? null : <TurnIntoProjectBody threadRef={request} onClose={close} />}
      </DialogPopup>
    </Dialog>
  );
}

function TurnIntoProjectBody({
  threadRef,
  onClose,
}: {
  threadRef: ScopedThreadRef;
  onClose: () => void;
}) {
  const gt = useGT();
  // Read once: the dialog is about the thread as it was when the menu was used.
  const [thread] = useState(() => readThreadShell(threadRef));
  const [name, setName] = useState(() => thread?.title ?? "");
  const [createGit, setCreateGit] = useCreateGitRepositoryChoice();
  const [saving, setSaving] = useState(false);
  const canName = useSupportsProjectCreateOptions(threadRef.environmentId);
  const createFromThread = useAtomCommand(projectEnvironment.createFromThread, {
    reportFailure: false,
  });
  const folder = thread?.worktreePath ?? null;
  const title = name.trim();
  const canSubmit = !saving && thread !== null && folder !== null && (!canName || title !== "");

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    const result = await createFromThread({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, ...(canName ? { title } : {}) },
    });
    if (result._tag === "Failure") {
      setSaving(false);
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not turn thread into a project"),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
          }),
        );
      }
      return;
    }
    const projectName = canName ? title : thread.title;
    const gitError = createGit
      ? await initializeGitRepository(threadRef.environmentId, folder)
      : null;
    if (gitError !== null) {
      toastProjectWithoutGit(projectName, gitError);
    } else {
      toastManager.add({ type: "success", title: gt("Project created"), description: projectName });
    }
    setSaving(false);
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Turn into project</T>
        </DialogTitle>
        <DialogDescription>
          {folder === null ? (
            <T>This thread has no folder of its own, so it cannot become a project.</T>
          ) : (
            <T>
              The folder this thread works in becomes a project, and other threads without a project
              in that folder move into it too. The folder stays at{" "}
              <code>
                <Var>{folder}</Var>
              </code>
              .
            </T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {canName ? (
          <div className="space-y-1.5">
            <Label htmlFor="turn-into-project-name">
              {gt("Name", { $context: "project name field" })}
            </Label>
            <Input
              id="turn-into-project-name"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              aria-invalid={title === ""}
              autoComplete="off"
              disabled={saving}
              onChange={(event) => setName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void submit();
              }}
            />
          </div>
        ) : null}
        <label className="flex cursor-pointer items-center gap-2 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-64">
          <Checkbox
            checked={createGit}
            disabled={saving}
            onCheckedChange={(checked) => setCreateGit(checked === true)}
          />
          <span>
            <T>Create a Git repository</T>
          </span>
        </label>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          <T>Cancel</T>
        </Button>
        <Button onClick={() => void submit()} disabled={!canSubmit}>
          {saving ? <T>Creating…</T> : <T>Turn into project</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
