import {
  LAN_GROUP_ATTACHMENT_MAX_BYTES,
  LAN_GROUP_MESSAGE_ATTACHMENTS_MAX,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeIsServerInternalPath } from "../../../auth/serverInternalPaths.ts";
import { isWithinRoot } from "../../../workspace/KnownWorkspaces.ts";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

// Obvious credentials only; a workspace file the agent may read is otherwise the user's to share.
const PRIVATE_FOLDERS = new Set([".git", ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker"]);
const PRIVATE_NAMES = new Set([
  ".envrc",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".pgpass",
  ".git-credentials",
  "credentials",
  "credentials.json",
  "settings.local.json",
]);
const PRIVATE_PATTERN =
  /^(\.env(?!\.(example|sample|template)$)(\..*)?|id_(rsa|dsa|ecdsa|ed25519)(?!\.pub$).*|.*\.(pem|key|p12|pfx|jks|keystore|kdbx))$/i;

const isPrivate = (segments: ReadonlyArray<string>) => {
  const name = segments.at(-1)?.toLowerCase() ?? "";
  return (
    segments.slice(0, -1).some((segment) => PRIVATE_FOLDERS.has(segment.toLowerCase())) ||
    PRIVATE_NAMES.has(name) ||
    PRIVATE_PATTERN.test(name)
  );
};

export interface SharedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

/**
 * Reads files a thread shares from its workspace: regular files under `root`, reached without a
 * symlink anywhere on the way, within the group's size limits, and not obvious credentials or
 * the server's own state. All are checked before any is read, so a refusal uploads nothing.
 */
export const readSharedFiles = Effect.fn("mcp.lanGroupReadSharedFiles")(function* (
  root: string,
  requested: ReadonlyArray<string>,
) {
  if (requested.length > LAN_GROUP_MESSAGE_ATTACHMENTS_MAX) {
    return yield* refuse(`A message carries at most ${LAN_GROUP_MESSAGE_ATTACHMENTS_MAX} files.`);
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const canonicalRoot = yield* fileSystem
    .realPath(root)
    .pipe(Effect.mapError(() => refuse("This thread's workspace cannot be read now.")));
  const lexicalRoot = path.resolve(root);

  const checked = yield* Effect.forEach(requested, (wanted) =>
    Effect.gen(function* () {
      const outside = refuse(`${wanted} is not a file in this thread's workspace.`);
      // An absolute path may name the workspace by its link or by its real place.
      const relative = !path.isAbsolute(wanted)
        ? wanted
        : isWithinRoot(path, path.resolve(wanted), lexicalRoot)
          ? path.relative(lexicalRoot, path.resolve(wanted))
          : path.relative(canonicalRoot, path.resolve(wanted));
      const lexical = path.resolve(canonicalRoot, relative);
      if (lexical === canonicalRoot || !isWithinRoot(path, lexical, canonicalRoot)) {
        return yield* outside;
      }
      // Any link on the way would resolve elsewhere, so a path that moves is refused.
      const canonical = yield* fileSystem
        .realPath(lexical)
        .pipe(
          Effect.mapError(() => refuse(`${wanted} does not exist in this thread's workspace.`)),
        );
      if (path.relative(lexical, canonical) !== "") {
        return yield* refuse(
          `${wanted} is or goes through a symbolic link; share the file itself.`,
        );
      }
      if (isPrivate(path.relative(canonicalRoot, canonical).split(path.sep))) {
        return yield* refuse(
          `${wanted} may hold credentials or private settings; it is not shared.`,
        );
      }
      if (yield* isServerInternalPath(canonical)) return yield* outside;
      const info = yield* fileSystem.stat(canonical).pipe(Effect.mapError(() => outside));
      if (info.type !== "File") return yield* refuse(`${wanted} is not a file.`);
      if (Number(info.size) > LAN_GROUP_ATTACHMENT_MAX_BYTES) {
        return yield* refuse(
          `${wanted} is larger than ${LAN_GROUP_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MiB.`,
        );
      }
      return canonical;
    }),
  );
  if (new Set(checked).size !== checked.length) {
    return yield* refuse("The same file is named twice.");
  }

  return yield* Effect.forEach(checked, (file) =>
    Effect.gen(function* () {
      const data = yield* fileSystem
        .readFile(file)
        .pipe(Effect.mapError(() => refuse(`${path.basename(file)} could not be read.`)));
      // A file that grew past the limit since it was checked is still refused.
      if (data.byteLength > LAN_GROUP_ATTACHMENT_MAX_BYTES) {
        return yield* refuse(`${path.basename(file)} is too large.`);
      }
      return {
        name: path.basename(file),
        mimeType:
          hostPreviewMimeTypeFromExtension(path.extname(file)) ?? "application/octet-stream",
        base64: Base64.encode(data),
      } satisfies SharedFile;
    }),
  );
});
