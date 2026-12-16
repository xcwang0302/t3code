import type { LanGroupAttachment, LanGroupId } from "@t3tools/contracts";
import { DownloadIcon, EyeIcon, FileIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { formatBytes } from "../../lib/formatBytes";
import { isInlineImageType, loadLanGroupFile } from "./attachments";
import { toastLanGroupFailure } from "./feedback";
import { LanGroupDraftFromShare } from "./LanGroupDraftFromShare";

const PREVIEW_CHARS = 20_000;

async function loadTextPreview(groupId: LanGroupId, attachmentId: string) {
  const response = await fetch(await loadLanGroupFile(groupId, attachmentId));
  if (!response.ok || !response.body) throw new Error(response.statusText);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (text.length <= PREVIEW_CHARS) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += value;
  }
  await reader.cancel();
  return text.slice(0, PREVIEW_CHARS + 1);
}

/** A group file's URL once loaded; null while loading, "failed" when it cannot be read. */
export function useLanGroupFileUrl(
  groupId: LanGroupId,
  attachmentId: string | null,
): string | null | "failed" {
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly url: string | "failed" }>();
  const key = `${groupId}/${attachmentId ?? ""}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file from the host (or this app's server) when it is first shown
  useEffect(() => {
    if (attachmentId === null) return;
    let live = true;
    loadLanGroupFile(groupId, attachmentId).then(
      (url) => live && setLoaded({ key, url }),
      () => live && setLoaded({ key, url: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [groupId, attachmentId, key]);
  return loaded?.key === key ? loaded.url : null;
}

/** Saves a group file under its name. */
async function saveFile(groupId: LanGroupId, attachment: LanGroupAttachment) {
  const url = await loadLanGroupFile(groupId, attachment.id);
  const link = document.createElement("a");
  link.href = url;
  link.download = attachment.name;
  link.rel = "noopener";
  link.click();
}

function FileRow({
  groupId,
  attachment,
}: {
  readonly groupId: LanGroupId;
  readonly attachment: LanGroupAttachment;
}) {
  const gt = useGT();
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const showText = async () => {
    setLoading(true);
    try {
      setPreview(await loadTextPreview(groupId, attachment.id));
    } catch (error) {
      toastLanGroupFailure(gt("Could not preview the file"), error);
    }
    setLoading(false);
  };
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5 text-sm">
      <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatBytes(attachment.bytes)}
      </span>
      {attachment.mimeType.startsWith("text/") ||
      /\.(?:md|txt|log|json|csv)$/i.test(attachment.name) ? (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Preview {name}", { name: attachment.name })}
          disabled={loading}
          onClick={() => void showText()}
        >
          <EyeIcon />
        </Button>
      ) : null}
      {preview !== null && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{attachment.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <pre className="text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
                {preview.slice(0, PREVIEW_CHARS)}
              </pre>
              {preview.length > PREVIEW_CHARS ? (
                <p className="text-xs text-muted-foreground">
                  {gt("The preview shows the start. The file holds all of it.")}
                </p>
              ) : preview ? (
                <LanGroupDraftFromShare title={attachment.name} text={preview} />
              ) : null}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt("Download {name}", { name: attachment.name })}
        onClick={() =>
          void saveFile(groupId, attachment).catch((error: unknown) =>
            toastLanGroupFailure(gt("Could not download the file"), error),
          )
        }
      >
        <DownloadIcon />
      </Button>
    </div>
  );
}

function ImageThumb({
  groupId,
  attachment,
}: {
  readonly groupId: LanGroupId;
  readonly attachment: LanGroupAttachment;
}) {
  const gt = useGT();
  const url = useLanGroupFileUrl(groupId, attachment.id);
  const [open, setOpen] = useState(false);
  // An image that cannot be shown here is still offered as a file.
  if (url === "failed") return <FileRow groupId={groupId} attachment={attachment} />;
  return (
    <>
      <button
        type="button"
        aria-label={gt("Enlarge {name}", { name: attachment.name })}
        className="size-28 cursor-zoom-in overflow-hidden rounded-xl border border-border bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => setOpen(true)}
      >
        {url === null ? null : (
          <img src={url} alt={attachment.name} className="size-full object-cover" />
        )}
      </button>
      {open && url !== null ? (
        <Dialog open onOpenChange={(next) => setOpen(next)}>
          <DialogPopup variant="media">
            <DialogTitle className="sr-only">{attachment.name}</DialogTitle>
            <img
              src={url}
              alt={attachment.name}
              className="max-h-[80dvh] max-w-[90vw] rounded-lg object-contain"
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

/** A message's images as thumbnails that open large, and its other files as rows to download. */
export function LanGroupMessageFiles({
  groupId,
  attachments,
}: {
  readonly groupId: LanGroupId;
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
}) {
  const images = attachments.filter((attachment) => isInlineImageType(attachment.mimeType));
  const files = attachments.filter((attachment) => !isInlineImageType(attachment.mimeType));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {images.map((attachment) => (
            <ImageThumb key={attachment.id} groupId={groupId} attachment={attachment} />
          ))}
        </div>
      ) : null}
      {files.map((attachment) => (
        <FileRow key={attachment.id} groupId={groupId} attachment={attachment} />
      ))}
    </div>
  );
}
