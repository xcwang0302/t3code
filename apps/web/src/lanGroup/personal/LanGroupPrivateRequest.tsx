import type { LanGroupId, LanGroupMessage, LanGroupSnapshot } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { LanGroupHandoffDialog } from "./LanGroupHandoffDialog";
import { LanGroupPersonalBoard } from "./LanGroupPersonalBoard";
import { handoffMaterial } from "./personalTools.logic";

/** The text after a local @My AI never becomes a group command. */
export function LanGroupPrivateRequest({
  groupId,
  snapshot,
  request,
  replyTo,
  onClose,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly request: string;
  readonly replyTo: LanGroupMessage | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const target =
    replyTo ??
    (/这条|这个|这份|刚才的|上一条|last message/i.test(request)
      ? snapshot.messages.findLast((item) => item.author.type !== "system" && !item.card)
      : null);
  const source = handoffMaterial(snapshot, { messageIds: target ? [target.id] : [] }, resolve);
  if (
    /^(?:打开|查看|列出|显示|看下|看看)?(?:我的|个人|我的个人)?(?:任务看板|看板|任务|待办)[。！!？?]?$|^(?:(?:open|show) )?(?:my )?(?:board|tasks|to-?dos)$/i.test(
      request,
    )
  ) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{gt("My board")}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <LanGroupPersonalBoard material={source} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    );
  }
  return (
    <LanGroupHandoffDialog
      groupId={groupId}
      material={{ ...source, text: [source.text, request].filter(Boolean).join("\n\n") }}
      mode={/追加|已有|放进|放到|加到|existing|append/i.test(request) ? "existing" : "new"}
      onClose={onClose}
    />
  );
}
