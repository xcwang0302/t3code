import type { LanGroupId, LanGroupSnapshot } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { LockIcon, MessageSquarePlusIcon, PaperclipIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { getLanGroupClient } from "../client/hooks";
import { LanGroupHandoffDialog } from "./LanGroupHandoffDialog";
import { LanGroupPersonalBoard } from "./LanGroupPersonalBoard";
import {
  handoffMaterial,
  type LanGroupPersonalView,
  mayUsePersonalTools,
} from "./personalTools.logic";

export interface LanGroupPersonalToolsProps {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly view: LanGroupPersonalView;
}

/**
 * The group AI's answer to "take this to my own T3 Code": a handoff into one of my threads, or my
 * board. Shown only to the member who asked, on their full T3 Code; other kinds are not ours.
 */
export function LanGroupPersonalTools({ groupId, snapshot, view }: LanGroupPersonalToolsProps) {
  if (!mayUsePersonalTools(getLanGroupClient().kind, snapshot.me, view.requesterId)) return null;
  if (view.kind !== "handoff" && view.kind !== "personal-board") return null;
  return <PersonalTools groupId={groupId} snapshot={snapshot} view={view} />;
}

function PersonalTools({ groupId, snapshot, view }: LanGroupPersonalToolsProps) {
  const gt = useGT();
  const resolve = useMessages();
  const [open, setOpen] = useState(false);
  const material = handoffMaterial(snapshot, view, resolve);
  return (
    <section
      aria-label={view.kind === "handoff" ? gt("Continue in my thread") : gt("My board")}
      className="flex w-full max-w-lg min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm leading-relaxed [overflow-wrap:anywhere]"
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LockIcon aria-hidden className="size-3.5 shrink-0" />
        {gt("Only you see this, on this computer.")}
      </p>
      {view.kind === "handoff" ? (
        <>
          {material.title === "" ? null : <h3 className="font-medium">{material.title}</h3>}
          {material.text === "" ? null : (
            <p className="line-clamp-3 whitespace-pre-wrap">{material.text}</p>
          )}
          {material.attachments.length > 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <PaperclipIcon aria-hidden className="size-3.5" />
              {gt("{count, plural, one {{count} file} other {{count} files}}", {
                count: material.attachments.length,
              })}
            </p>
          ) : null}
          <div>
            <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
              <MessageSquarePlusIcon />
              {view.mode === "existing"
                ? gt("Add to one of my threads")
                : gt("Start a thread of my own")}
            </Button>
          </div>
          {open ? (
            <LanGroupHandoffDialog
              groupId={groupId}
              material={material}
              mode={view.mode ?? "new"}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </>
      ) : (
        <LanGroupPersonalBoard material={material} />
      )}
    </section>
  );
}
