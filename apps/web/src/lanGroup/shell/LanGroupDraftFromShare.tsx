import type { LanGroupAttachment, LanGroupId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { getLanGroupClient } from "../client/hooks";
import { LanGroupHandoffDialog } from "../personal/LanGroupHandoffDialog";
import type { HandoffMaterial } from "../personal/personalTools.logic";

type SharedText = {
  readonly title: string;
  readonly text: string;
  /** With the group, the message's files are offered too; none is added unless ticked. */
  readonly groupId?: LanGroupId;
  readonly attachments?: ReadonlyArray<LanGroupAttachment>;
  readonly compact?: boolean;
  readonly capture?: (() => HandoffMaterial) | undefined;
};

/** Takes group text (and files) into a draft of one of my threads, the way a handoff does. */
export function LanGroupDraftFromShare({
  title,
  text,
  groupId,
  attachments,
  compact,
  capture,
}: SharedText) {
  const gt = useGT();
  const [material, setMaterial] = useState<HandoffMaterial | null>(null);
  if (getLanGroupClient().kind !== "rpc") return null;
  return (
    <div>
      <Button
        variant="ghost-muted"
        size={compact ? "icon-xs" : "xs"}
        onClick={() => setMaterial(capture?.() ?? { title, text, attachments: attachments ?? [] })}
        aria-label={gt("Continue in my thread")}
        title={gt("Continue in my thread")}
      >
        <MessageSquarePlusIcon />
        {compact ? null : gt("Continue in my thread")}
      </Button>
      {material ? (
        <LanGroupHandoffDialog
          groupId={groupId ?? null}
          material={material}
          mode="new"
          onClose={() => setMaterial(null)}
        />
      ) : null}
    </div>
  );
}
