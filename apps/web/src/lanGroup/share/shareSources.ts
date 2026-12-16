import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type AssetResource,
  type EnvironmentId,
  EnvironmentRequestInvalidError,
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { m } from "~/i18n/messages";
import { displayThreadTitle } from "~/lib/threadTitle";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { assetEnvironment } from "~/state/assets";
import { readProject, readThreadShell } from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { readPreparedConnection } from "~/state/session";

import { conversationEntries } from "./shareContent.logic";
import type { ShareMaterial, ShareMaterialFile, ShareSources } from "./shareDialogState";

const isRequestInvalid = Schema.is(EnvironmentRequestInvalidError);

/** Reads through the environment's own asset URLs, so its access rules apply. */
async function readAsset(environmentId: EnvironmentId, resource: AssetResource): Promise<Blob> {
  const connection = readPreparedConnection(environmentId);
  if (connection === null) {
    throw new Error(m(msg("The environment it came from is not connected.")));
  }
  const result = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({ environmentId, input: { resource } }),
    { label: "lan-group-share:file-url", reportFailure: false },
  );
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  const url = resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl);
  const response = url === null ? null : await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response?.ok || !response.body) throw new Error(m(msg("The file could not be read.")));
  const name =
    resource._tag === "draft-workspace-file"
      ? resource.path.split(/[\\/]/).at(-1)
      : resource._tag === "attachment"
        ? resource.fileName
        : "";
  const reader = response.body.getReader();
  const tooLarge = async () => {
    await reader.cancel();
    throw new Error(
      m(
        msg("{name} is larger than {size} MiB.", {
          name: name ?? "",
          size: LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024),
        }),
      ),
    );
  };
  if (Number(response.headers.get("content-length")) > LAN_GROUP_ATTACHMENT_MAX_BYTES)
    return tooLarge();
  // A relay may omit Content-Length or report the compressed size.
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LAN_GROUP_ATTACHMENT_MAX_BYTES) return tooLarge();
    chunks.push(value);
  }
  return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}

async function loadThread(threadRef: ScopedThreadRef): Promise<ShareMaterial> {
  const shell = readThreadShell(threadRef);
  const project =
    shell === null ? null : readProject(scopeProjectRef(threadRef.environmentId, shell.projectId));
  const roots = [shell?.worktreePath, project?.workspaceRoot].filter(
    (root): root is string => typeof root === "string" && root !== "",
  );
  const result = await runAtomCommand(
    appAtomRegistry,
    orchestrationEnvironment.threadTranscript,
    { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId } },
    { label: "lan-group-share:thread-transcript", reportFailure: false },
  );
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    return {
      title: shell === null ? "" : displayThreadTitle(shell.title, m),
      entries: [],
      entriesError:
        isRequestInvalid(error) && error.reason === "thread_transcript_too_large"
          ? m(msg("This conversation is too long to read here. Write a summary instead."))
          : (thrownErrorMessage(error, m) ?? m(msg("The conversation could not be read."))),
      files: [],
    };
  }
  const entries = conversationEntries(result.value.items, roots);
  const files = new Map<string, ShareMaterialFile>();
  for (const attachment of entries.flatMap((entry) => entry.attachments)) {
    files.set(attachment.id, {
      key: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    });
  }
  return {
    title: displayThreadTitle(result.value.title, m),
    entries,
    entriesError: null,
    files: [...files.values()],
  };
}

/** The app's own: conversations from their environment, files through its asset URLs. */
export const appShareSources: ShareSources = {
  load: async (request) => {
    if (request.type === "thread") return loadThread(request.threadRef);
    const blob = await readAsset(request.environmentId, {
      _tag: "draft-workspace-file",
      cwd: request.cwd,
      path: request.path,
      disposition: "attachment",
    });
    const name = request.path.split(/[\\/]/).findLast((part) => part !== "") ?? request.path;
    return {
      title: name,
      entries: null,
      entriesError: null,
      files: [{ key: request.path, name, mimeType: blob.type, sizeBytes: blob.size, blob }],
    };
  },
  readFile: (request, file) =>
    request.type === "thread"
      ? readAsset(request.threadRef.environmentId, {
          _tag: "attachment",
          attachmentId: file.key,
          fileName: file.name,
          disposition: "attachment",
        })
      : readAsset(request.environmentId, {
          _tag: "draft-workspace-file",
          cwd: request.cwd,
          path: request.path,
          disposition: "attachment",
        }),
};
