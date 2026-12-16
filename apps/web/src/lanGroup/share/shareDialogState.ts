import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

import type { ShareEntry, ShareFileChoice } from "./shareContent.logic";

/** What is being shared to a collaboration group: a thread, or one project file. */
export type LanGroupShareRequest =
  | { readonly type: "thread"; readonly threadRef: ScopedThreadRef }
  | {
      readonly type: "file";
      readonly environmentId: EnvironmentId;
      readonly cwd: string;
      /** Relative to `cwd`. */
      readonly path: string;
    };

/** A file the dialog may send; a project file is read when the dialog opens. */
export interface ShareMaterialFile extends ShareFileChoice {
  readonly blob?: Blob;
}

export interface ShareMaterial {
  readonly title: string;
  /** Null when a file is shared. */
  readonly entries: ReadonlyArray<ShareEntry> | null;
  /** Why the conversation could not be read; a summary can still be written. */
  readonly entriesError: string | null;
  readonly files: ReadonlyArray<ShareMaterialFile>;
}

export interface ShareSources {
  readonly load: (request: LanGroupShareRequest) => Promise<ShareMaterial>;
  readonly readFile: (request: LanGroupShareRequest, file: ShareFileChoice) => Promise<Blob>;
}

/**
 * The share dialog's request. The thread menu, the command palette and the file tree close as
 * their command runs, so the root renders the dialog once.
 */
export const lanGroupShareRequestAtom = Atom.make<LanGroupShareRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("lan-group-share:request"),
);

export function openLanGroupShare(request: LanGroupShareRequest): void {
  appAtomRegistry.set(lanGroupShareRequestAtom, request);
}

export function closeLanGroupShare(): void {
  appAtomRegistry.set(lanGroupShareRequestAtom, null);
}
