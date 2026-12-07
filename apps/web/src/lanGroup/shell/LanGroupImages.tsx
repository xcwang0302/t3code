import type { LanGroupAttachment, LanGroupAttachmentId, LanGroupId } from "@t3tools/contracts";
import { ImageIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { ExpandedImageDialog } from "../../components/chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../../components/chat/ExpandedImagePreview";
import { cn } from "../../lib/utils";
import { attachmentUrl } from "../board/lanGroupBoard.logic";
import { isLanGroupBrowserPage } from "../browserPage";
import { getLanGroupClient } from "../client/hooks";
import { base64ToBytes } from "./images.logic";

/** Images read through this app's server, kept for the session; images never change. */
const BLOB_CACHE_LIMIT = 120;
const blobs = new Map<string, Promise<Blob>>();

function readBlob(groupId: LanGroupId, attachmentId: LanGroupAttachmentId): Promise<Blob> {
  const key = `${groupId}/${attachmentId}`;
  const cached = blobs.get(key);
  if (cached !== undefined) return cached;
  const read = getLanGroupClient().readAttachment;
  const loading =
    read === undefined
      ? Promise.reject(new Error("This client cannot read images."))
      : read(groupId, attachmentId).then(
          (result) => new Blob([base64ToBytes(result.base64)], { type: result.mimeType }),
        );
  // A failed read is tried again next time.
  loading.catch(() => blobs.delete(key));
  blobs.set(key, loading);
  if (blobs.size > BLOB_CACHE_LIMIT) {
    const oldest = blobs.keys().next().value;
    if (oldest !== undefined) blobs.delete(oldest);
  }
  return loading;
}

/** Where each image loads from: an address, null while loading, or "failed". */
type ImageSources = ReadonlyMap<string, string | null | "failed">;

/**
 * Sources for a group's images. The group port's page loads them by address; the desktop app
 * reads them through its own server and shows object URLs, revoked when they leave the screen.
 */
function useLanGroupImageSources(
  groupId: LanGroupId,
  attachments: ReadonlyArray<Pick<LanGroupAttachment, "id">>,
): ImageSources {
  const onGroupPort = isLanGroupBrowserPage();
  const ids = attachments.map((attachment) => attachment.id);
  const idsKey = ids.join("\n");
  const [loaded, setLoaded] = useState<ReadonlyMap<string, string | "failed">>(new Map());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the images through this app's server and frees their object URLs when unmounted
  useEffect(() => {
    if (onGroupPort || idsKey === "") return;
    let live = true;
    const urls: Array<string> = [];
    for (const id of idsKey.split("\n") as Array<LanGroupAttachmentId>) {
      readBlob(groupId, id).then(
        (blob) => {
          if (!live) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setLoaded((current) => new Map(current).set(id, url));
        },
        () => {
          if (live) setLoaded((current) => new Map(current).set(id, "failed"));
        },
      );
    }
    return () => {
      live = false;
      for (const url of urls) URL.revokeObjectURL(url);
      setLoaded(new Map());
    };
  }, [groupId, idsKey, onGroupPort]);

  return new Map(
    ids.map((id) => [id, onGroupPort ? attachmentUrl(id, true) : (loaded.get(id) ?? null)]),
  );
}

/** A message's images as a grid of thumbnails; clicking one opens them large. */
export function LanGroupImageGrid({
  groupId,
  attachments,
  className,
}: {
  readonly groupId: LanGroupId;
  readonly attachments: ReadonlyArray<LanGroupAttachment>;
  readonly className?: string;
}) {
  const gt = useGT();
  const sources = useLanGroupImageSources(groupId, attachments);
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const single = attachments.length === 1;
  const open = (index: number) =>
    setPreview({
      images: attachments.map((attachment) => {
        const src = sources.get(attachment.id) ?? null;
        return {
          src: src === "failed" ? null : src,
          name: attachment.name,
          mimeType: attachment.mimeType,
        };
      }),
      index,
    });
  return (
    <>
      <div
        className={cn(
          "grid gap-1.5",
          single ? "grid-cols-1" : attachments.length === 2 ? "grid-cols-2" : "grid-cols-3",
          className,
        )}
      >
        {attachments.map((attachment, index) => {
          const src = sources.get(attachment.id) ?? null;
          return (
            <button
              key={attachment.id}
              type="button"
              aria-label={gt("Open image {name}", { name: attachment.name })}
              onClick={() => open(index)}
              className={cn(
                "flex cursor-zoom-in items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                single ? "max-h-72 min-h-24" : "aspect-square",
              )}
            >
              {src === null ? (
                <span className="size-full animate-pulse bg-muted/60" aria-hidden />
              ) : src === "failed" ? (
                <span className="flex min-w-0 flex-col items-center gap-1 p-2 text-xs text-muted-foreground">
                  <ImageIcon aria-hidden className="size-4 shrink-0" />
                  <span className="max-w-full truncate">{attachment.name}</span>
                </span>
              ) : (
                <img
                  src={src}
                  alt={attachment.name}
                  className={cn(
                    "block",
                    single ? "max-h-72 w-auto max-w-full object-contain" : "size-full object-cover",
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
      {preview !== null ? (
        <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
      ) : null}
    </>
  );
}
