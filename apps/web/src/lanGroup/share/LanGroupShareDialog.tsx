import { useAtomValue } from "@effect/atom-react";
import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_MESSAGE_ATTACHMENTS_MAX,
  LAN_GROUP_MESSAGE_MAX_LENGTH,
  LAN_GROUP_SHARE_TITLE_MAX_LENGTH,
  type LanGroupId,
  type LanGroupRequirementId,
  type LanGroupSummary,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CloudOffIcon, FileTextIcon, PaperclipIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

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
import { formatBytes } from "../../lib/formatBytes";
import { sendLanGroupCommand, useLanGroupList, useLanGroupView } from "../client/hooks";
import { newLanGroupRequestId } from "../client/LanGroupClient";
import { errorText } from "../shell/feedback";
import { LanGroupMarkdown } from "../shell/LanGroupMarkdown";
import { isUnreachableError, LanGroupUnreachableHelp } from "../shell/LanGroupUnreachableHelp";
import {
  authorLabel,
  conversationMarkdown,
  defaultSummary,
  planShare,
  sendLanGroupShare,
  SHARE_NOTE_MAX_LENGTH,
  type ShareKind,
  type SharePlan,
} from "./shareContent.logic";
import {
  closeLanGroupShare,
  type LanGroupShareRequest,
  lanGroupShareRequestAtom,
  type ShareMaterial,
  type ShareSources,
} from "./shareDialogState";
import { appShareSources } from "./shareSources";

const NOT_LINKED = "none";
const MAX_MIB = LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024);
/** The preview shows the start of a long conversation file; the file itself is whole. */
const PREVIEW_CHARS = 20_000;

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly material: ShareMaterial }
  | { readonly status: "failed"; readonly message: string };

/** The requirement the share is linked to, from the chosen group's board. */
function RequirementPicker({
  groupId,
  value,
  onChange,
}: {
  readonly groupId: LanGroupId;
  readonly value: LanGroupRequirementId | null;
  readonly onChange: (value: LanGroupRequirementId | null) => void;
}) {
  const gt = useGT();
  const view = useLanGroupView(groupId);
  const requirements = (view.snapshot?.requirements ?? []).filter(
    (entry) => entry.archivedAt === null,
  );
  const labelOf = (id: string | null) => {
    const entry = requirements.find((candidate) => candidate.id === id);
    if (entry === undefined) return gt("Not linked", { $context: "no requirement is linked" });
    const parent = requirements.find((candidate) => candidate.id === entry.parentId);
    return parent === undefined ? entry.title : `${parent.title} / ${entry.title}`;
  };
  return (
    <Select
      value={value ?? NOT_LINKED}
      onValueChange={(next) =>
        onChange(next === null || next === NOT_LINKED ? null : (next as LanGroupRequirementId))
      }
    >
      <SelectTrigger aria-label={gt("Requirement it belongs to")}>
        <SelectValue>{labelOf(value)}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={NOT_LINKED}>{labelOf(null)}</SelectItem>
        {requirements.map((entry) => (
          <SelectItem key={entry.id} value={entry.id}>
            {labelOf(entry.id)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function usePlanProblem(plan: SharePlan): string | null {
  const gt = useGT();
  if (plan.ok) return null;
  switch (plan.reason) {
    case "no-title":
      return gt("Give it a title.");
    case "empty":
      return gt("Write something or choose a file to share.");
    case "no-files":
      return gt("Choose a file to share.");
    case "no-messages":
      return gt("Choose at least one message.");
    case "too-many-files":
      return gt("A message can carry up to {count} files.", {
        count: LAN_GROUP_MESSAGE_ATTACHMENTS_MAX,
      });
    case "file-too-large":
      return gt("{name} is larger than {size} MiB.", { name: plan.file ?? "", size: MAX_MIB });
    case "conversation-too-large":
      return gt(
        "The conversation is larger than {size} MiB even as a file. Choose fewer messages or write a summary.",
        { size: MAX_MIB },
      );
  }
}

/**
 * Shares a thread or a project file to a collaboration group, as me. A thread starts as an
 * editable summary with no files; its messages, the whole conversation and its attachments go
 * only once chosen. The preview shows exactly what the group gets.
 */
export function LanGroupShareDialog({
  request,
  sources,
  onClose,
  onShared,
}: {
  readonly request: LanGroupShareRequest;
  readonly sources: ShareSources;
  readonly onClose: () => void;
  readonly onShared: (group: LanGroupSummary) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const formId = useId();
  const { groups } = useLanGroupList();
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [pickedGroup, setPickedGroup] = useState<LanGroupId | null>();
  const [requirement, setRequirement] = useState<{
    readonly groupId: LanGroupId;
    readonly id: LanGroupRequirementId | null;
  } | null>(null);
  const [kind, setKind] = useState<ShareKind>(request.type === "file" ? "files" : "summary");
  const [title, setTitle] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [chosenEntries, setChosenEntries] = useState<ReadonlySet<string>>(() => new Set());
  const [chosenFiles, setChosenFiles] = useState<ReadonlySet<string> | null>(null);
  const [sending, setSending] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const [error, setError] = useState<{ readonly text: string; readonly unreachable: boolean }>();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the conversation or file from its environment once the dialog opens
  useEffect(() => {
    let live = true;
    sources.load(request).then(
      (material) => {
        if (live) setLoaded({ status: "ready", material });
      },
      (cause: unknown) => {
        if (live) setLoaded({ status: "failed", message: errorText(cause) });
      },
    );
    return () => {
      live = false;
    };
  }, [request, sources]);

  const material = loaded.status === "ready" ? loaded.material : null;
  const entries = material?.entries ?? [];
  const isThread = request.type === "thread";
  // Only preselect on the first list. A subscription update must never redirect a share.
  if (pickedGroup === undefined && groups.length > 0) {
    setPickedGroup(groups.length === 1 ? groups[0]!.groupId : null);
  }
  const group = groups.find((entry) => entry.groupId === pickedGroup) ?? null;
  const groupLabel = (entry: LanGroupSummary) =>
    groups.some((other) => other.groupId !== entry.groupId && other.name === entry.name)
      ? `${entry.name} · ${entry.groupId.slice(-8)}`
      : entry.name;
  const requirementId =
    requirement !== null && requirement.groupId === group?.groupId ? requirement.id : null;
  const titleValue =
    title ??
    Array.from(material?.title ?? "")
      .slice(0, LAN_GROUP_SHARE_TITLE_MAX_LENGTH)
      .join("");
  const summaryValue = summary ?? defaultSummary(entries, resolve);
  const allFiles = material?.files ?? [];
  const fileKeys =
    chosenFiles ?? new Set(request.type === "file" ? allFiles.map((file) => file.key) : []);
  const files = allFiles.filter((file) => fileKeys.has(file.key));
  const sharesMessages = kind === "selection" || kind === "conversation";
  const sharedEntries =
    kind === "conversation"
      ? entries
      : kind === "selection"
        ? entries.filter((entry) => chosenEntries.has(entry.id))
        : [];
  const markdown = sharesMessages
    ? {
        text: conversationMarkdown(
          {
            title: titleValue.trim(),
            entries: sharedEntries,
            whole: kind === "conversation",
            sharedAttachmentIds: fileKeys,
          },
          resolve,
        ),
        count: sharedEntries.length,
      }
    : null;
  const plan = planShare(
    {
      kind,
      title: titleValue,
      body: kind === "summary" ? summaryValue : note,
      markdown,
      files,
    },
    resolve,
  );
  const problem = usePlanProblem(plan);
  const canShare = group !== null && material !== null && plan.ok && !sending;
  const canPickMessages = entries.length > 0;
  const attachmentRoom =
    LAN_GROUP_MESSAGE_ATTACHMENTS_MAX - (plan.ok && plan.markdown !== null ? 1 : 0);

  const toggleFile = (key: string, checked: boolean) => {
    const next = new Set(fileKeys);
    if (checked) next.add(key);
    else next.delete(key);
    setChosenFiles(next);
  };

  const toggleEntry = (id: string, checked: boolean) => {
    const next = new Set(chosenEntries);
    if (checked) next.add(id);
    else next.delete(id);
    setChosenEntries(next);
  };

  const share = async () => {
    if (!canShare || !plan.ok || group === null || material === null) return;
    setSending(true);
    setError(undefined);
    // A lost reply must not post again, but edited text or a different recipient is a new send.
    const key = JSON.stringify([
      group.groupId,
      requirementId,
      kind,
      titleValue,
      plan.text,
      plan.markdown,
      plan.files.map((file) => file.key),
    ]);
    if (attempt.current?.key !== key) attempt.current = { key, id: newLanGroupRequestId() };
    const failure = await sendLanGroupShare({
      requestId: attempt.current.id,
      groupId: group.groupId,
      kind,
      title: titleValue,
      requirementId,
      plan,
      readFile: (file) => {
        const read = material.files.find((candidate) => candidate.key === file.key)?.blob;
        return read === undefined ? sources.readFile(request, file) : Promise.resolve(read);
      },
      command: sendLanGroupCommand,
    }).then(
      () => null,
      (cause: unknown) => ({ text: errorText(cause), unreachable: isUnreachableError(cause) }),
    );
    setSending(false);
    if (failure !== null) {
      setError(failure);
      return;
    }
    onShared(group);
  };

  const kindLabel = (value: ShareKind) => {
    switch (value) {
      case "summary":
        return gt("Summary", { $context: "share a summary of a conversation" });
      case "selection":
        return gt("Chosen messages");
      case "conversation":
        return gt("Whole conversation");
      case "files":
        return gt("Files", { $context: "share files" });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Share to a collaboration group</T>
          </DialogTitle>
          <DialogDescription>
            {gt(
              "Shared under your name, without mentions. Everyone in the group can read the full contents of the selected files.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            inert={sending}
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void share();
            }}
          >
            {groups.length === 0 ? (
              <p role="alert" className="text-sm text-muted-foreground">
                {gt(
                  "You are not in a collaboration group yet. Create or join one from the sidebar, then share again.",
                )}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
                  {gt("Group", { $context: "the collaboration group to share to" })}
                  <Select
                    value={group?.groupId ?? null}
                    onValueChange={(next) => {
                      if (next !== null) {
                        setPickedGroup(next as LanGroupId);
                        setRequirement(null);
                        setError(undefined);
                      }
                    }}
                  >
                    <SelectTrigger aria-label={gt("Group to share to")}>
                      <SelectValue>
                        {group ? groupLabel(group) : gt("Group to share to")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {groups.map((entry) => (
                        <SelectItem key={entry.groupId} value={entry.groupId}>
                          <span className="flex items-center gap-1.5">
                            {groupLabel(entry)}
                            {entry.connection === "offline" ? (
                              <CloudOffIcon
                                aria-label={gt("Offline")}
                                className="size-3.5 text-icon-muted"
                              />
                            ) : null}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
                  {gt("Requirement (optional)")}
                  {group === null ? null : (
                    <RequirementPicker
                      key={group.groupId}
                      groupId={group.groupId}
                      value={requirementId}
                      onChange={(id) => setRequirement({ groupId: group.groupId, id })}
                    />
                  )}
                </div>
              </div>
            )}
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {gt("Title")}
              <Input
                value={titleValue}
                maxLength={LAN_GROUP_SHARE_TITLE_MAX_LENGTH}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            {loaded.status === "loading" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" aria-hidden="true" />
                {isThread ? gt("Reading the conversation…") : gt("Reading the file…")}
              </p>
            ) : loaded.status === "failed" ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {loaded.message}
              </p>
            ) : null}
            {isThread ? (
              <ToggleGroup
                aria-label={gt("What to share")}
                className="w-full flex-wrap *:flex-1"
                value={[kind]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (
                    value === "summary" ||
                    value === "selection" ||
                    value === "conversation" ||
                    value === "files"
                  ) {
                    setKind(value);
                  }
                }}
              >
                <Toggle value="summary">{kindLabel("summary")}</Toggle>
                <Toggle value="selection" disabled={!canPickMessages}>
                  {kindLabel("selection")}
                </Toggle>
                <Toggle value="conversation" disabled={!canPickMessages}>
                  {kindLabel("conversation")}
                </Toggle>
                {allFiles.length > 0 && <Toggle value="files">{kindLabel("files")}</Toggle>}
              </ToggleGroup>
            ) : null}
            {material?.entriesError ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {material.entriesError}
              </p>
            ) : null}
            {kind === "summary" ? (
              <div className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1.5 text-sm font-medium">
                  {gt("Summary", { $context: "share a summary of a conversation" })}
                  <Textarea
                    rows={4}
                    maxLength={LAN_GROUP_MESSAGE_MAX_LENGTH}
                    aria-describedby={`${formId}-summary-hint`}
                    value={summaryValue}
                    onChange={(event) => setSummary(event.target.value)}
                  />
                </label>
                <p id={`${formId}-summary-hint`} className="text-xs text-muted-foreground">
                  {isThread && entries.length > 0
                    ? gt("Starts from the AI's last answer. Edit it before you share.")
                    : gt("Write what the group should know.")}
                </p>
              </div>
            ) : null}
            {kind === "selection" ? (
              <fieldset className="flex flex-col gap-1.5 text-sm">
                <legend className="mb-1.5 font-medium">
                  {gt("Messages to share ({count} chosen)", { count: chosenEntries.size })}
                </legend>
                <ul className="flex max-h-64 flex-col overflow-y-auto rounded-xl border border-border">
                  {entries.map((entry) => (
                    <li key={entry.id} className="border-b border-border last:border-b-0">
                      <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2">
                        <Checkbox
                          className="mt-0.5"
                          checked={chosenEntries.has(entry.id)}
                          onCheckedChange={(checked) => toggleEntry(entry.id, checked)}
                        />
                        <span className="flex min-w-0 flex-col">
                          <span className="font-medium">{authorLabel(entry, resolve)}</span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">
                            {entry.text === ""
                              ? gt(
                                  "{count, plural, one {{count} attachment} other {{count} attachments}}",
                                  {
                                    count: entry.attachments.length,
                                  },
                                )
                              : entry.text}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ) : null}
            {kind !== "summary" ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {gt("Note (optional)")}
                <Textarea
                  rows={2}
                  maxLength={sharesMessages ? SHARE_NOTE_MAX_LENGTH : LAN_GROUP_MESSAGE_MAX_LENGTH}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            ) : null}
            {allFiles.length > 0 ? (
              <fieldset className="flex flex-col gap-1.5 text-sm">
                <legend className="mb-1.5 font-medium">
                  {isThread
                    ? gt("Files from the conversation (none are shared unless you choose them)")
                    : gt("File to share")}
                </legend>
                <ul className="flex flex-col gap-1">
                  {allFiles.map((file) => {
                    const checked = fileKeys.has(file.key);
                    const tooLarge =
                      file.sizeBytes !== null && file.sizeBytes > LAN_GROUP_ATTACHMENT_MAX_BYTES;
                    return (
                      <li key={file.key}>
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <Checkbox
                            checked={checked}
                            disabled={!checked && (tooLarge || fileKeys.size >= attachmentRoom)}
                            onCheckedChange={(next) => toggleFile(file.key, next)}
                          />
                          <PaperclipIcon aria-hidden className="size-3.5 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">{file.name}</span>
                          {file.sizeBytes === null ? null : (
                            <span
                              className={
                                tooLarge
                                  ? "text-xs text-destructive-foreground"
                                  : "text-xs text-muted-foreground"
                              }
                            >
                              {tooLarge
                                ? gt("Larger than {size} MiB", { size: MAX_MIB })
                                : formatBytes(file.sizeBytes)}
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ) : null}
            {plan.ok && material !== null ? (
              <section aria-label={gt("Preview")} className="flex flex-col gap-1.5 text-sm">
                <h3 className="font-medium">
                  <T>Preview</T>
                </h3>
                <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
                  <p className="text-xs text-muted-foreground">
                    {kindLabel(kind)} · {titleValue.trim()}
                  </p>
                  {plan.text === "" ? null : (
                    <div className="max-h-72 overflow-y-auto text-sm break-words">
                      <LanGroupMarkdown text={plan.text} mentions={[]} candidates={[]} myKey="" />
                    </div>
                  )}
                  {plan.markdown !== null ? (
                    <details className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                      <summary className="flex cursor-pointer items-center gap-1.5 text-xs">
                        <FileTextIcon aria-hidden className="size-3.5 text-muted-foreground" />
                        <span className="min-w-0 truncate">{plan.markdown.name}</span>
                        <span className="text-muted-foreground">
                          {formatBytes(new TextEncoder().encode(plan.markdown.text).length)}
                        </span>
                      </summary>
                      <pre className="mt-1.5 max-h-64 overflow-auto text-xs whitespace-pre-wrap">
                        {plan.markdown.text.slice(0, PREVIEW_CHARS)}
                      </pre>
                      {plan.markdown.text.length > PREVIEW_CHARS ? (
                        <p className="text-xs text-muted-foreground">
                          {gt("The preview shows the start. The file holds all of it.")}
                        </p>
                      ) : null}
                    </details>
                  ) : null}
                  {plan.files.map((file) => (
                    <p key={file.key} className="flex items-center gap-1.5 text-xs">
                      <PaperclipIcon aria-hidden className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 truncate">{file.name}</span>
                    </p>
                  ))}
                </div>
              </section>
            ) : null}
            {error?.unreachable ? <LanGroupUnreachableHelp /> : null}
            {error !== undefined && !error.unreachable ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {error.text}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          {problem !== null && material !== null ? (
            <p className="me-auto self-center text-xs text-muted-foreground">{problem}</p>
          ) : null}
          <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!canShare}>
            {sending ? <Spinner size="sm" aria-hidden="true" /> : null}
            <T context="button, shares to a collaboration group">Share</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const requestKey = (request: LanGroupShareRequest) =>
  request.type === "thread"
    ? `thread:${request.threadRef.environmentId}:${request.threadRef.threadId}`
    : `file:${request.environmentId}:${request.cwd}:${request.path}`;

export function LanGroupShareDialogHost() {
  const gt = useGT();
  const navigate = useNavigate();
  const request = useAtomValue(lanGroupShareRequestAtom);
  if (request === null) return null;
  return (
    <LanGroupShareDialog
      key={requestKey(request)}
      request={request}
      sources={appShareSources}
      onClose={closeLanGroupShare}
      onShared={(group) => {
        closeLanGroupShare();
        toastManager.add({
          type: "success",
          title: gt("Shared to {group}", { group: group.name }),
          actionProps: {
            children: gt("Open group"),
            onClick: () => {
              void navigate({ to: "/lan-group/$groupId", params: { groupId: group.groupId } });
            },
          },
        });
      }}
    />
  );
}
