import {
  canPinGroupMessage,
  type LanGroupId,
  type LanGroupMessage,
  type LanGroupSnapshot,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { sendLanGroupCommand } from "../client/hooks";
import { toastLanGroupFailure } from "../shell/feedback";

export function PinAction({
  groupId,
  snapshot,
  message,
  proposal = false,
}: {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly message: LanGroupMessage;
  readonly proposal?: boolean;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const pinned = snapshot.pinnedMessages?.some((item) => item.id === message.id) ?? false;
  if (!canPinGroupMessage(message, snapshot.me, snapshot.group.ownerMemberId)) {
    return proposal ? (
      <span className="text-xs text-muted-foreground">
        {pinned
          ? gt("Pinned", { $context: "pinned group resources" })
          : gt("Only the sender or group owner can pin this message.")}
      </span>
    ) : null;
  }
  const label = pinned ? gt("Unpin from group resources") : gt("Pin to group resources");
  const Icon = pinned ? PinOffIcon : PinIcon;
  const toggle = async () => {
    setBusy(true);
    await sendLanGroupCommand(groupId, {
      type: "message.pin",
      messageId: message.id,
      pinned: !pinned,
    }).catch((error: unknown) =>
      toastLanGroupFailure(gt("Could not update pinned messages"), error),
    );
    setBusy(false);
  };
  return (
    <Button
      size={proposal ? "xs" : "icon-xs"}
      variant={proposal ? "outline" : "ghost-muted"}
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <Icon />
      {proposal ? label : null}
    </Button>
  );
}
