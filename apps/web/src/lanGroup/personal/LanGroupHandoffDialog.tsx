import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { LanGroupId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PaperclipIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { formatBytes } from "../../lib/formatBytes";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { toastLanGroupFailure } from "../shell/feedback";
import { addHandoffToDraft, loadHandoffFiles } from "./handoffDraft";
import { type HandoffMaterial, handoffPrompt, recentThreads } from "./personalTools.logic";

const THREAD_CHOICES = 40;

export interface LanGroupHandoffDialogProps {
  /** The group the files come from; without it only the text is offered. */
  readonly groupId: LanGroupId | null;
  readonly material: HandoffMaterial;
  readonly mode: "new" | "existing";
  readonly onClose: () => void;
}

/**
 * Group content into a draft of one of my threads on this computer, for me to edit and send.
 * It never sends, never touches the thread's run, and adds below any text already in the draft.
 */
export function LanGroupHandoffDialog({
  groupId,
  material,
  mode: initialMode,
  onClose,
}: LanGroupHandoffDialogProps) {
  const gt = useGT();
  const formId = useId();
  const navigate = useNavigate();
  const openDraft = useNewThreadHandler();
  const primary = usePrimaryEnvironmentId();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === primary && !project.isScratch && project.archivedAt == null,
  );
  const shells = useVisibleThreadShells();
  const threads = primary === null ? [] : recentThreads(shells, primary, THREAD_CHOICES);
  const [mode, setMode] = useState(initialMode);
  const [projectId, setProjectId] = useState<string | null>(
    projects.length === 1 ? projects[0]!.id : null,
  );
  const [threadId, setThreadId] = useState<string | null>(null);
  const [title, setTitle] = useState(material.title);
  const [text, setText] = useState(material.text);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const project = projects.find((entry) => entry.id === projectId);
  const thread = threads.find((entry) => entry.id === threadId);
  const files = groupId === null ? [] : material.attachments;
  const prompt = handoffPrompt(title, text);
  const ready =
    !busy &&
    (prompt !== "" || chosen.size > 0) &&
    (mode === "new" ? project !== undefined : thread !== undefined);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    const picked = files.filter((file) => chosen.has(file.id));
    const loaded =
      groupId === null || picked.length === 0
        ? { files: [], failed: [] }
        : await loadHandoffFiles(groupId, picked);
    let target: ComposerThreadTarget | null;
    try {
      if (mode === "new") {
        const opened = await openDraft(scopeProjectRef(project!.environmentId, project!.id));
        target = opened?.draftId ?? null;
      } else {
        target = scopeThreadRef(thread!.environmentId, thread!.id);
      }
    } catch (error) {
      toastLanGroupFailure(gt("Could not open the draft"), error);
      setBusy(false);
      return;
    }
    if (target === null) {
      setBusy(false);
      return;
    }
    const added = await addHandoffToDraft(target, prompt, loaded.files);
    if (typeof target !== "string") {
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
    }
    const missing = [...loaded.failed, ...added.refused];
    if (missing.length > 0) {
      toastManager.add({
        type: "warning",
        title: gt("Some files were not added"),
        description: missing.join(", "),
      });
    }
    if (added.hadContent) {
      toastManager.add({
        type: "info",
        title: gt("Added below the draft you had not sent"),
      });
    }
    onClose();
  };

  const toggleFile = (id: string, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(id);
    else next.delete(id);
    setChosen(next);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Continue in my thread</T>
          </DialogTitle>
          <DialogDescription>
            {gt(
              "This goes into a thread's draft on this computer and is not sent. Nothing here is shared with the group.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel scrollFade={false}>
          <form
            className="flex flex-col gap-4"
            id={formId}
            onSubmit={(event) => void submit(event)}
          >
            <fieldset className="contents" disabled={busy}>
              <ToggleGroup
                aria-label={gt("Where it goes")}
                className="w-full *:flex-1"
                value={[mode]}
                onValueChange={(next) => {
                  if (next[0] === "new" || next[0] === "existing") setMode(next[0]);
                }}
              >
                <Toggle value="new">{gt("New thread")}</Toggle>
                <Toggle value="existing" disabled={threads.length === 0}>
                  {gt("Existing thread")}
                </Toggle>
              </ToggleGroup>
              {mode === "new" ? (
                <div className="flex flex-col gap-1.5 text-sm font-medium">
                  {gt("Project")}
                  <Select value={project?.id ?? null} onValueChange={(next) => setProjectId(next)}>
                    <SelectTrigger aria-label={gt("Project for the new thread")}>
                      <SelectValue>
                        {project?.title ??
                          (projects.length ? gt("Choose a project") : gt("No projects available"))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {projects.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 text-sm font-medium">
                  {gt("Thread")}
                  <Select value={thread?.id ?? null} onValueChange={(next) => setThreadId(next)}>
                    <SelectTrigger aria-label={gt("Thread to add to")}>
                      <SelectValue>{thread?.title ?? gt("Choose a thread")}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {threads.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs font-normal text-muted-foreground">
                    {gt(
                      "A thread that is working keeps working. You send this when you are ready.",
                    )}
                  </p>
                </div>
              )}
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {gt("Title")}
                <Input value={title} onChange={(event) => setTitle(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {gt("Text")}
                <Textarea rows={6} value={text} onChange={(event) => setText(event.target.value)} />
              </label>
              {files.length > 0 ? (
                <fieldset className="flex flex-col gap-1.5 text-sm">
                  <legend className="mb-1.5 font-medium">
                    {gt("Files from the group (only the ones you tick are added)")}
                  </legend>
                  <ul className="flex flex-col gap-1">
                    {files.map((file) => (
                      <li key={file.id}>
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <Checkbox
                            checked={chosen.has(file.id)}
                            onCheckedChange={(checked) => toggleFile(file.id, checked)}
                          />
                          <PaperclipIcon aria-hidden className="size-3.5 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">{file.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {formatBytes(file.bytes)}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>
              ) : null}
            </fieldset>
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!ready}>
            {busy ? <Spinner size="sm" aria-hidden="true" /> : null}
            <T context="button, puts group content into a thread's unsent draft">Add to draft</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
