import type { LanGroupAssistantView, LanGroupId, LanGroupSnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, Maximize2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { getLanGroupClient } from "../client/hooks";
import { LanGroupPersonalTools } from "../personal/LanGroupPersonalTools";
import { readGroupFocus, requestBoardFocus, subscribeGroupFocus } from "../shell/mentionAlerts";
import type { LanGroupBoardSelection } from "../slots";
import { LanGroupContentView } from "./LanGroupContentView";
import { LanGroupLiveView } from "./LanGroupLiveView";
import { PinAction } from "./LanGroupPins";

interface ViewProps {
  readonly groupId: LanGroupId;
  readonly snapshot: LanGroupSnapshot;
  readonly view: LanGroupAssistantView;
  readonly onOpenBoard?: ((selection: LanGroupBoardSelection) => void) | undefined;
}

function ViewBody({
  groupId,
  snapshot,
  view,
  expanded,
  onOpenBoard,
}: ViewProps & { readonly expanded: boolean }) {
  const props = {
    groupId,
    snapshot,
    view,
    expanded,
    onOpenBoard:
      onOpenBoard ?? ((selection: LanGroupBoardSelection) => requestBoardFocus(groupId, selection)),
  };
  return view.kind === "table" || view.kind === "resources" || view.kind === "prototype" ? (
    <LanGroupContentView {...props} />
  ) : (
    <LanGroupLiveView {...props} />
  );
}

export function GroupViewDialog({
  title,
  onClose,
  ...props
}: ViewProps & { readonly title: string; readonly onClose: () => void }) {
  const groupId = props.groupId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- following a source message or notification must reveal the chat behind the dialog
  useEffect(
    () =>
      subscribeGroupFocus(() => {
        if (readGroupFocus()?.groupId === groupId) onClose();
      }),
    [groupId, onClose],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-6xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <ViewBody
            {...props}
            expanded
            onOpenBoard={(selection) => {
              onClose();
              if (props.onOpenBoard) props.onOpenBoard(selection);
              else requestBoardFocus(props.groupId, selection);
            }}
          />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function LanGroupAssistantCard(props: ViewProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState(false);
  const { groupId, snapshot, view } = props;
  if (view.kind === "handoff" || view.kind === "personal-board") {
    if (snapshot.me !== view.requesterId) return null;
    if (getLanGroupClient().kind === "browser")
      return (
        <p className="text-xs text-muted-foreground">
          {gt("Open T3 Code on your computer to use your own threads and board.")}
        </p>
      );
    return <LanGroupPersonalTools groupId={groupId} snapshot={snapshot} view={view} />;
  }
  if (view.kind === "pin") {
    const id = view.messageIds?.[0];
    const message =
      snapshot.messages.find((item) => item.id === id) ??
      snapshot.pinnedMessages?.find((item) => item.id === id);
    if (!message)
      return (
        <p className="text-xs text-muted-foreground">
          {gt("This message is no longer available.")}
        </p>
      );
    return <PinAction groupId={groupId} snapshot={snapshot} message={message} proposal />;
  }
  const label =
    view.title ??
    {
      board: gt("Group board"),
      flow: gt("Dependency flow"),
      report: gt("Progress report"),
      workload: gt("Workload"),
      delivery: gt("Deliveries"),
      resources: gt("Group resources"),
      table: gt("Comparison"),
      prototype: gt("Prototype", { $context: "a static mockup of a screen" }),
    }[view.kind];
  const DisclosureIcon = folded ? ChevronRightIcon : ChevronDownIcon;
  return (
    <section
      aria-label={label}
      className="flex w-full min-w-0 flex-col rounded-xl border border-border bg-card"
    >
      <header className="flex min-w-0 items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-start text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => setFolded(!folded)}
          aria-expanded={!folded}
        >
          <DisclosureIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{label}</span>
        </button>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Expand {title}", { title: label })}
          onClick={() => setOpen(true)}
        >
          <Maximize2Icon />
        </Button>
      </header>
      {!folded && (
        <div className="min-w-0 px-3 pb-3">
          <ViewBody {...props} expanded={false} />
        </div>
      )}
      {open && <GroupViewDialog {...props} title={label} onClose={() => setOpen(false)} />}
    </section>
  );
}
