import type { LanGroupAttachment, LanGroupId } from "@t3tools/contracts";

import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  readComposerImageBytes,
} from "../../components/chat/composerAttachmentFiles";
import { serializeComposerImages } from "../../components/chat/composerImagePersistence";
import {
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { randomUUID } from "../../lib/utils";
import { loadLanGroupFile } from "../shell/attachments";
import { appendToPrompt } from "./personalTools.logic";

/** Reads the chosen group files; the names of any that could not be read come back apart. */
export async function loadHandoffFiles(
  groupId: LanGroupId,
  attachments: ReadonlyArray<LanGroupAttachment>,
): Promise<{ readonly files: File[]; readonly failed: string[] }> {
  const results = await Promise.all(
    attachments.map(async (attachment) => {
      try {
        const response = await fetch(await loadLanGroupFile(groupId, attachment.id));
        if (!response.ok) throw new Error(response.statusText);
        const blob = await response.blob();
        return new File([blob], attachment.name, { type: attachment.mimeType });
      } catch {
        return attachment.name;
      }
    }),
  );
  return {
    files: results.filter((result) => result instanceof File),
    failed: results.filter((result) => typeof result === "string"),
  };
}

/**
 * Adds the text and files to a thread's draft, after whatever the user already has there. Nothing
 * is sent: the user sends it from the thread. Resolves to whether the draft had content before,
 * and the names of files the draft did not take.
 */
export async function addHandoffToDraft(
  target: ComposerThreadTarget,
  prompt: string,
  files: ReadonlyArray<File>,
): Promise<{ readonly hadContent: boolean; readonly refused: string[] }> {
  const store = useComposerDraftStore.getState();
  const before = store.getComposerDraft(target);
  const hadContent = composerDraftHasUserContent(before);
  if (prompt !== "") store.setPrompt(target, appendToPrompt(before?.prompt ?? "", prompt));
  const refused: string[] = [];
  for (const file of files) {
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "unsupported-image") {
      refused.push(file.name);
      continue;
    }
    if (kind === "image") {
      await readComposerImageBytes(file);
      const image: ComposerImageAttachment = {
        type: "image",
        id: randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: URL.createObjectURL(file),
        file,
      };
      if (!store.addImages(target, [image]).includes(image.id)) {
        refused.push(file.name);
        continue;
      }
      await store.appendPersistedAttachments(
        target,
        [image],
        await serializeComposerImages([image], []),
      );
      continue;
    }
    const id = randomUUID();
    const added = store.addFiles(target, [
      {
        type: "file",
        id,
        name: file.name,
        mimeType: composerFileAttachmentMimeType(file),
        sizeBytes: file.size,
        file,
      },
    ]);
    if (!added.includes(id)) refused.push(file.name);
  }
  return { hadContent, refused };
}
