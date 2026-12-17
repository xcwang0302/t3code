import type { LanGroupId, LanGroupTaskId } from "@t3tools/contracts";
import { EllipsisIcon, PinIcon, WifiOffIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { GroupViewDialog } from "../assistant/LanGroupAssistantCard";
import { LanGroupBoardTab } from "../board/LanGroupBoardTab";
import { useTodoItems } from "../board/LanGroupTodoBar";
import type { LanGroupViewState } from "../client/reduce";
import type { LanGroupBoardSelection } from "../slots";
import { LanGroupActivity } from "./LanGroupActivity";
import { LanGroupChat } from "./LanGroupChat";
import { LanGroupMembersPanel } from "./LanGroupMembersPanel";
import { LanGroupSettingsTab } from "./LanGroupSettingsTab";
import {
  type GroupFocusRequest,
  clearGroupFocus,
  holdViewedGroup,
  readGroupFocus,
  subscribeGroupFocus,
} from "./mentionAlerts";

type LanGroupTab = "chat" | "activity" | "board" | "settings";

/** Where the group page runs: the app (with its own server) or a browser on the group port. */
export type LanGroupSurface = "app" | "browser";

export function LanGroupNotice({
  title,
  detail,
  action,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center">
      <p className="text-sm font-medium">{title}</p>
      {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      {action}
    </div>
  );
}

function TabButton({
  selected,
  onSelect,
  children,
}: {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        "-mb-px flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        selected && "border-primary text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function LanGroupView({
  groupId,
  view,
  surface,
  onLeave,
}: {
  readonly groupId: LanGroupId;
  readonly view: LanGroupViewState;
  readonly surface: LanGroupSurface;
  /** The app's way out of a group this person was removed from or leaves. */
  readonly onLeave?: () => void;
}) {
  const gt = useGT();
  const todos = useTodoItems(view.snapshot);
  const [tab, setTab] = useState<LanGroupTab>("chat");
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [selected, setSelected] = useState<LanGroupBoardSelection | null>(null);
  const request = useSyncExternalStore(subscribeGroupFocus, readGroupFocus, () => null);
  const [focus, setFocus] = useState<GroupFocusRequest | null>(null);
  if (request?.groupId === groupId && request.token !== focus?.token) {
    setResourcesOpen(false);
    setFocus(request);
    if ("selection" in request) {
      setSelected(request.selection);
      setTab("board");
    } else {
      setTab("chat");
    }
  }
  const focusToken = focus?.token;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume only the notification this group opened
  useEffect(() => {
    if (focusToken !== undefined) clearGroupFocus(focusToken);
  }, [focusToken]);
  const snapshot = view.snapshot;
  const groupName = snapshot?.group.name ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the window title names the open group; the app leaves it to this page
  useEffect(() => {
    if (groupName !== null) document.title = groupName;
  }, [groupName]);
  const discussing = tab === "chat" && !view.removed && view.snapshot !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the message alerts this group's discussion is on screen
  useEffect(() => (discussing ? holdViewedGroup(groupId) : undefined), [discussing, groupId]);

  if (view.removed) {
    return (
      <LanGroupNotice
        title={gt("You were removed from this group")}
        detail={gt("The group owner removed you. Ask them for a new invite link to come back.")}
        action={
          onLeave ? (
            <Button size="sm" variant="outline" onClick={onLeave}>
              <T>Remove it from my list</T>
            </Button>
          ) : null
        }
      />
    );
  }
  if (snapshot === null) {
    return view.connection === "offline" ? (
      <LanGroupNotice
        title={gt("Can't reach the group")}
        detail={gt(
          "The group owner's computer may be asleep or off the network. This page retries on its own.",
        )}
      />
    ) : (
      <LanGroupNotice title={gt("Connecting to the group…")} />
    );
  }

  const settingsLabel = gt("Settings & invite", {
    $context: "LAN group settings and invitation link",
  });
  const openOnBoard = (selection: LanGroupBoardSelection) => {
    setFocus(null);
    setSelected(selection);
    setTab("board");
  };
  const openTask = (taskId: LanGroupTaskId) => openOnBoard({ type: "task", taskId });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="@container flex shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4">
        <div
          role="tablist"
          aria-label={gt("Group page")}
          className="flex min-w-0 items-center gap-3 self-stretch @sm:gap-4"
        >
          <TabButton selected={tab === "chat"} onSelect={() => setTab("chat")}>
            <T context="LAN group tab with the messages">Chat</T>
          </TabButton>
          <TabButton
            selected={tab === "activity"}
            onSelect={() => {
              setTab("activity");
              setFocus(null);
            }}
          >
            <T context="LAN group tab with what waits for the user and the latest changes">
              Activity
            </T>
            {todos.length > 0 ? (
              <>
                <span
                  aria-hidden
                  className="min-w-5 rounded-full bg-secondary px-1.5 text-center text-xs leading-5 text-muted-foreground tabular-nums"
                >
                  {todos.length}
                </span>
                <span className="sr-only">
                  {gt("{count} waiting for you", { count: todos.length })}
                </span>
              </>
            ) : null}
          </TabButton>
          <TabButton
            selected={tab === "board"}
            onSelect={() => {
              setTab("board");
              setFocus(null);
            }}
          >
            <T context="LAN group tab with the group's requirements and tasks">Requirements</T>
          </TabButton>
        </div>
        <div className="ms-auto flex items-center gap-1">
          {snapshot.pinnedMessages?.length ? (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt("Pinned messages")}
              title={gt("Pinned messages")}
              onClick={() => setResourcesOpen(true)}
            >
              <PinIcon />
            </Button>
          ) : null}
          <LanGroupMembersPanel snapshot={snapshot} />
          <Button
            size="icon-sm"
            variant={tab === "settings" ? "secondary" : "ghost-muted"}
            title={settingsLabel}
            aria-label={settingsLabel}
            aria-pressed={tab === "settings"}
            onClick={() => setTab(tab === "settings" ? "chat" : "settings")}
          >
            <EllipsisIcon />
          </Button>
        </div>
      </div>
      {resourcesOpen && (
        <GroupViewDialog
          groupId={groupId}
          title={gt("Group resources")}
          view={{ kind: "resources", requesterId: snapshot.me }}
          snapshot={snapshot}
          onOpenBoard={openOnBoard}
          onClose={() => setResourcesOpen(false)}
        />
      )}
      {view.connection !== "connected" ? (
        <div className="shrink-0 px-4 pt-3">
          <Alert variant="warning">
            <WifiOffIcon />
            <AlertTitle>
              {view.connection === "offline"
                ? gt("Can't reach the group owner's computer")
                : gt("Reconnecting to the group…")}
            </AlertTitle>
            <AlertDescription>
              <T>What you see may be out of date. Messages catch up once the connection is back.</T>
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      {tab === "chat" ? (
        <div className="flex min-h-0 flex-1">
          <LanGroupChat
            groupId={groupId}
            view={view}
            snapshot={snapshot}
            focus={focus && "messageId" in focus ? focus : null}
            onOpenTask={openTask}
            onOpenBoard={openOnBoard}
          />
        </div>
      ) : tab === "activity" ? (
        <LanGroupActivity
          groupId={groupId}
          snapshot={snapshot}
          todos={todos}
          onOpen={openOnBoard}
        />
      ) : tab === "board" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <LanGroupBoardTab
            groupId={groupId}
            view={view}
            selected={selected}
            onSelect={setSelected}
          />
        </div>
      ) : (
        <LanGroupSettingsTab
          groupId={groupId}
          snapshot={snapshot}
          surface={surface}
          {...(onLeave ? { onLeave } : {})}
        />
      )}
    </div>
  );
}
