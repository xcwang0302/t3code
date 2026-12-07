import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_IMAGE_MIME_TYPES,
  LAN_GROUP_MESSAGE_MAX_IMAGES,
  LAN_GROUP_MESSAGE_MAX_LENGTH,
  type LanGroupAttachmentId,
  type LanGroupId,
  type LanGroupInfo,
  type LanGroupMember,
  type LanGroupMessageId,
  type ProjectId,
} from "@t3tools/contracts";
import {
  ArrowUpIcon,
  AtSignIcon,
  BotIcon,
  ImagePlusIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";

import { ComposerControl, ComposerControlIcon } from "../../components/chat/ComposerControl";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { cn } from "../../lib/utils";
import { sendLanGroupCommand } from "../client/hooks";
import { errorText } from "./feedback";
import { acceptImages, bytesToBase64, firstRejection, type ImageRejection } from "./images.logic";
import { groupAiName, memberAiName, memberName } from "./names";
import {
  aiProjectChoices,
  aiProjectsToSend,
  chosenProject,
  type AiProjectChoice,
} from "./projects.logic";
import {
  activeMentionQuery,
  carryPickedMentions,
  filterMentionCandidates,
  insertMention,
  mentionsToSend,
  type MentionCandidate,
  type PickedMention,
} from "./mentions";

interface Draft {
  readonly text: string;
  readonly picked: ReadonlyArray<PickedMention>;
}

const EMPTY_DRAFT: Draft = { text: "", picked: [] };

/** An image waiting to go with the message; once uploaded, a retry reuses its id. */
interface PendingImage {
  readonly key: string;
  readonly file: File;
  readonly previewUrl: string;
}

let nextImageKey = 0;
const IMAGE_ACCEPT = LAN_GROUP_IMAGE_MIME_TYPES.join(",");
const MAX_IMAGE_MB = Math.round(LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024));

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** For each AI the message asks for work: which project, from those its owner opened. */
function AiProjectRows({
  choices,
  picked,
  members,
  onPick,
}: {
  readonly choices: ReadonlyArray<AiProjectChoice>;
  readonly picked: Readonly<Record<string, ProjectId>>;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly onPick: (key: string, projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <ul className="flex flex-col gap-1">
      {choices.map((choice) => {
        const name =
          choice.ai.type === "group-ai"
            ? groupAiName(resolve)
            : memberAiName(memberName(members, choice.ai.memberId, resolve), resolve);
        const current = chosenProject(choice, picked);
        return (
          <li key={choice.key} className="flex min-w-0 items-center gap-2 text-xs">
            <BotIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
            {choice.projects.length === 0 ? (
              <span className="min-w-0 text-warning-foreground">
                {gt(
                  "{name} has no project open to the group yet. The work waits until its owner opens one.",
                  { name },
                )}
              </span>
            ) : (
              <>
                <span className="shrink-0 text-muted-foreground">
                  {gt("Project for {name}", { name })}
                </span>
                <Select
                  value={current?.id ?? null}
                  onValueChange={(value) => {
                    if (value !== null) onPick(choice.key, value as ProjectId);
                  }}
                >
                  <SelectTrigger
                    size="compact"
                    className="w-auto max-w-56 min-w-32"
                    aria-label={gt("Project for {name}", { name })}
                  >
                    <SelectValue>{() => current?.label ?? gt("Choose a project")}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start" alignItemWithTrigger={false}>
                    {choice.projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The group's message box: Enter sends, Shift+Enter adds a line. Typing @ (or the @ button)
 * lists people and AIs to mention; a picked mention counts while its text stays as inserted.
 */
export function LanGroupComposer({
  groupId,
  group,
  members,
  candidates,
  replyTo,
  onCancelReply,
  onSent,
}: {
  readonly groupId: LanGroupId;
  /** Where the projects each AI offers come from. */
  readonly group: LanGroupInfo;
  readonly members: ReadonlyArray<LanGroupMember>;
  /** Who can be mentioned from here: everyone but me. */
  readonly candidates: ReadonlyArray<MentionCandidate>;
  readonly replyTo: { readonly id: LanGroupMessageId; readonly label: string } | null;
  readonly onCancelReply: () => void;
  /** The message went out, answering `replyTo` as it was when sent. */
  readonly onSent: (repliedTo: LanGroupMessageId | null) => void;
}) {
  const gt = useGT();
  const listId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<ReadonlyArray<PendingImage>>([]);
  const [dragging, setDragging] = useState(false);
  const [pickedProjects, setPickedProjects] = useState<Readonly<Record<string, ProjectId>>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Images already on the host, by key, so a retry after a failed send does not upload again.
  const uploadedRef = useRef(new Map<string, LanGroupAttachmentId>());
  // Previews made and not yet freed, freed when the composer goes away.
  const previewUrlsRef = useRef(new Set<string>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees the previews of images still waiting when the composer goes away
  useEffect(() => {
    const previewUrls = previewUrlsRef.current;
    return () => {
      for (const url of previewUrls) URL.revokeObjectURL(url);
      previewUrls.clear();
    };
  }, []);

  const freePreview = (url: string) => {
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(url);
  };

  const text = draft.text;
  const query = activeMentionQuery(text, caret);
  const options =
    query === null || query.start === dismissedAt
      ? []
      : filterMentionCandidates(candidates, query.query);
  const picking = options.length > 0;
  const activeIndex = Math.min(active, options.length - 1);
  const replyId = replyTo?.id ?? null;
  const mentions = mentionsToSend(draft.picked, text);
  const projectChoices = aiProjectChoices(mentions, group, members);
  const canSend = !sending && (text.trim() !== "" || images.length > 0);

  const rejectionText = (reason: ImageRejection) =>
    reason === "count"
      ? gt("A message can carry up to {count} images.", { count: LAN_GROUP_MESSAGE_MAX_IMAGES })
      : reason === "size"
        ? gt("Each image can be up to {size} MB.", { size: MAX_IMAGE_MB })
        : gt("Only PNG, JPEG, GIF and WebP images can be sent.");

  const addFiles = (files: ReadonlyArray<File>) => {
    if (files.length === 0) return;
    const { accepted, rejected } = acceptImages(images.length, files);
    const reason = firstRejection(rejected);
    setError(reason === null ? null : rejectionText(reason));
    if (accepted.length === 0) return;
    setImages((current) => [
      ...current,
      ...accepted.map((file) => {
        nextImageKey += 1;
        const previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.add(previewUrl);
        return { key: `image-${nextImageKey}`, file, previewUrl };
      }),
    ]);
  };

  const removeImage = (key: string) => {
    setImages((current) => {
      const removed = current.find((image) => image.key === key);
      if (removed !== undefined) freePreview(removed.previewUrl);
      return current.filter((image) => image.key !== key);
    });
    uploadedRef.current.delete(key);
    setError(null);
  };

  const upload = async (image: PendingImage): Promise<LanGroupAttachmentId> => {
    const known = uploadedRef.current.get(image.key);
    if (known !== undefined) return known;
    const base64 = bytesToBase64(new Uint8Array(await image.file.arrayBuffer()));
    const result = await sendLanGroupCommand(groupId, {
      type: "attachment.upload",
      name: image.file.name.trim() === "" ? "image" : image.file.name,
      mimeType: image.file.type,
      base64,
    });
    if (result.attachmentId === undefined) throw new Error(gt("The image could not be uploaded."));
    uploadedRef.current.set(image.key, result.attachmentId);
    return result.attachmentId;
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    addFiles(files);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves keyboard focus to the message box when a reply is chosen
  useEffect(() => {
    if (replyId !== null) textareaRef.current?.focus();
  }, [replyId]);

  const replaceText = (
    next: { readonly text: string; readonly caret: number },
    added?: PickedMention,
  ) => {
    const picked = carryPickedMentions(draft.picked, text, next.text);
    flushSync(() => {
      setDraft({ text: next.text, picked: added ? [...picked, added] : picked });
      setCaret(next.caret);
      setActive(0);
    });
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(next.caret, next.caret);
  };

  const pick = (candidate: MentionCandidate) => {
    if (query === null) return;
    const inserted = insertMention(text, { start: query.start, end: caret }, candidate);
    replaceText(inserted, inserted.picked);
  };

  const startMention = () => {
    const at = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const prefix = before === "" || /\s$/.test(before) ? "@" : " @";
    setDismissedAt(null);
    replaceText({ text: `${before}${prefix}${text.slice(at)}`, caret: at + prefix.length });
  };

  const send = async () => {
    const trimmed = text.trim();
    if (!canSend) return;
    const repliedTo = replyId;
    const sentImages = images;
    const aiProjects = aiProjectsToSend(projectChoices, pickedProjects);
    setSending(true);
    setError(null);
    const failure = await (async () => {
      const attachments: Array<LanGroupAttachmentId> = [];
      for (const image of sentImages) attachments.push(await upload(image));
      await sendLanGroupCommand(groupId, {
        type: "message.send",
        text: trimmed,
        mentions,
        replyTo: repliedTo,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(aiProjects.length > 0 ? { aiProjects } : {}),
      });
    })().then(
      () => null,
      (cause: unknown) => errorText(cause),
    );
    setSending(false);
    if (failure !== null) {
      setError(failure);
      return;
    }
    // Keep anything typed or added while the message was on its way.
    setDraft((current) => (current.text.trim() === trimmed ? EMPTY_DRAFT : current));
    const sentKeys = new Set(sentImages.map((image) => image.key));
    for (const image of sentImages) {
      freePreview(image.previewUrl);
      uploadedRef.current.delete(image.key);
    }
    setImages((current) => current.filter((image) => !sentKeys.has(image.key)));
    setPickedProjects({});
    setCaret(0);
    onSent(repliedTo);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (picking) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((activeIndex + step + options.length) % options.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const candidate = options[activeIndex];
        if (candidate) pick(candidate);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedAt(query?.start ?? null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <form
      className={cn(
        "relative flex flex-col gap-2 rounded-3xl border border-border bg-card px-4 pt-3 pb-2.5 shadow-composer dark:shadow-composer-dark",
        dragging && "border-primary ring-2 ring-primary/30",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        addFiles([...event.dataTransfer.files]);
      }}
    >
      {picking ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={gt("People and AIs to mention")}
          className="absolute start-3 bottom-full mb-2 flex max-h-64 w-64 flex-col overflow-y-auto rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg"
        >
          {options.map((candidate, index) => (
            <li
              key={candidate.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5",
                index === activeIndex && "bg-accent",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(candidate)}
            >
              {candidate.mention.type === "member" ? (
                <UserRoundIcon aria-hidden className="size-4 text-muted-foreground" />
              ) : (
                <BotIcon aria-hidden className="size-4 text-primary" />
              )}
              <span className="min-w-0 truncate">{candidate.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {replyTo !== null ? (
        <div className="flex items-center gap-2 border-s-2 border-input ps-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{replyTo.label}</span>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Cancel reply")}
            onClick={onCancelReply}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      {images.length > 0 ? (
        <ul aria-label={gt("Images to send")} className="flex flex-wrap gap-2">
          {images.map((image) => (
            <li key={image.key} className="group/image relative size-16">
              <img
                src={image.previewUrl}
                alt={image.file.name}
                className="size-full rounded-lg border border-border object-cover"
              />
              <Button
                size="icon-xs"
                variant="media-close"
                aria-label={gt("Remove image {name}", { name: image.file.name })}
                disabled={sending}
                onClick={() => removeImage(image.key)}
                className="absolute end-1 top-1"
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {projectChoices.length > 0 ? (
        <AiProjectRows
          choices={projectChoices}
          picked={pickedProjects}
          members={members}
          onPick={(key, projectId) =>
            setPickedProjects((current) => ({ ...current, [key]: projectId }))
          }
        />
      ) : null}
      <textarea
        ref={textareaRef}
        aria-label={gt("Group message")}
        placeholder={gt("Message the group. Type @ to mention someone or an AI.")}
        rows={2}
        maxLength={LAN_GROUP_MESSAGE_MAX_LENGTH}
        value={text}
        aria-autocomplete="list"
        aria-controls={picking ? listId : undefined}
        aria-activedescendant={picking ? `${listId}-${activeIndex}` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setDraft({ text: next, picked: carryPickedMentions(draft.picked, text, next) });
          setCaret(event.target.selectionStart);
          setActive(0);
          setError(null);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => setDismissedAt(query?.start ?? null)}
        onFocus={() => setDismissedAt(null)}
        className="max-h-60 min-h-12 w-full resize-none bg-transparent text-sm outline-none field-sizing-content placeholder:text-placeholder"
      />
      <div className="flex items-center gap-3">
        <ComposerControl aria-label={gt("Mention someone")} onClick={startMention}>
          <ComposerControlIcon icon={AtSignIcon} />
        </ComposerControl>
        <ComposerControl
          aria-label={gt("Add images")}
          disabled={sending || images.length >= LAN_GROUP_MESSAGE_MAX_IMAGES}
          onClick={() => fileInputRef.current?.click()}
        >
          <ComposerControlIcon icon={ImagePlusIcon} />
        </ComposerControl>
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(event) => {
            addFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = "";
          }}
        />
        {error !== null ? (
          <p role="alert" className="min-w-0 flex-1 text-xs text-destructive-foreground">
            {error}
          </p>
        ) : (
          <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            <T>Everyone in the group sees this</T>
          </p>
        )}
        <button
          type="submit"
          aria-label={gt("Send", { $context: "verb, sends the message" })}
          disabled={!canSend}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs hover:bg-message-action-hover focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-64"
        >
          <ArrowUpIcon aria-hidden className="size-4" />
        </button>
      </div>
    </form>
  );
}
