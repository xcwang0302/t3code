import type {
  LanGroupEvent,
  LanGroupId,
  LanGroupMemberId,
  LanGroupMessage,
  LanGroupMessageId,
  LanGroupStreamItem,
  LanGroupSnapshot,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { groupSnapshot, groupTask, jobRequest } from "../ai/jobRequests.testkit";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting } from "../client/hooks";
import { LanGroupMentionNotifier } from "./LanGroupMentionNotifier";
import { LanGroupSidebarSection } from "./LanGroupSidebarSection";
import { holdViewedGroup, readGroupFocus } from "./mentionAlerts";

const GROUP = "group-export" as LanGroupId;
const ZHANGSAN = "member-zhangsan" as LanGroupMemberId;
const LISI = "member-lisi" as LanGroupMemberId;

vi.mock(import("../../hooks/useSettings"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    getClientSettings: () => ({
      ...actual.getClientSettings(),
      notificationMode: "off" as const,
      inAppNotificationsEnabled: true,
    }),
  };
});

// Alerts remember message ids across mounts, so each test's messages get their own.
let groupsMade = 0;

/** The prototype group as 张三, with a hand on its stream to send events in. */
function liveGroup() {
  groupsMade += 1;
  const prefix = `msg-live-${groupsMade}`;
  const fake = createFakeLanGroupClient();
  let onItem: (item: LanGroupStreamItem) => void = () => undefined;
  let seq = 0;
  let initial: LanGroupSnapshot;
  setLanGroupClientForTesting({
    ...fake,
    subscribeGroup: (groupId, next, onError) => {
      onItem = (item) => {
        if (item.type === "snapshot") {
          seq = item.snapshot.lastSeq;
          initial = item.snapshot;
        }
        next(item);
      };
      return fake.subscribeGroup(groupId, onItem, onError);
    },
  });
  const send = (item: LanGroupStreamItem) => act(() => onItem(item));
  return {
    send,
    snapshot: () => initial,
    emit: (event: LanGroupEvent) => send({ type: "event", envelope: { seq: ++seq, event } }),
    post: async (text: string, extra: Partial<LanGroupMessage> = {}) => {
      seq += 1;
      const message: LanGroupMessage = {
        id: `${prefix}-${seq}` as LanGroupMessageId,
        seq,
        author: { type: "member", memberId: LISI },
        text,
        mentions: [],
        replyTo: null,
        card: null,
        createdAt: "2026-12-04T02:00:00.000Z",
        updatedAt: "2026-12-04T02:00:00.000Z",
        ...extra,
      };
      await send({
        type: "event",
        envelope: { seq, event: { type: "message.upserted", message } },
      });
      return message.id;
    },
    [Symbol.dispose]: () => {
      setLanGroupClientForTesting(null);
      localStorage.removeItem("t3code:lan-group:mentions-only");
      localStorage.removeItem("t3code:lan-group:all-messages");
      localStorage.removeItem("t3code:sidebar:lan-groups-collapsed");
    },
  };
}

/** The app window has focus, so alerts show in the app rather than on the desktop. */
function windowInFront() {
  const spy = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  return { [Symbol.dispose]: () => spy.mockRestore() };
}

/**
 * Runs `run` as if a few seconds ago, so a stream it connects has been live for a while: what
 * arrives in the first moments after (re)connecting is the host catching up.
 */
async function backdated<T>(run: () => Promise<T>): Promise<T> {
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 5_000);
  try {
    return await run();
  } finally {
    now.mockRestore();
  }
}

const toasts = () => page.getByRole("region", { name: "Group messages" }).getByRole("dialog");

describe("LanGroupMentionNotifier", () => {
  it("only groups ordinary messages into alerts after opting in", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    const onOpen = vi.fn();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={onOpen} />),
    );
    await group.post("No alert by default");
    expect(toasts().elements()).toHaveLength(0);
    localStorage.setItem("t3code:lan-group:all-messages", JSON.stringify([GROUP]));
    const first = await group.post("Shipped the **export**, see [the PR](https://example.test)");
    await expect
      .element(toasts())
      .toHaveTextContent("李四导出改造小组Shipped the export, see the PR");
    await group.post("", {
      attachments: [
        {
          id: "att-1" as never,
          name: "orders.xlsx",
          mimeType: "application/vnd.ms-excel",
          bytes: 10,
        },
      ],
    });
    // A progress card moving on is not news.
    await group.post("", {
      author: { type: "member-ai", memberId: LISI },
      card: { type: "task-progress", taskId: "task-tests" as LanGroupTaskId },
    });
    await expect
      .element(toasts())
      .toHaveTextContent("2 new messages导出改造小组李四: [File] orders.xlsx");
    expect(toasts().elements()).toHaveLength(1);
    await toasts()
      .getByRole("button", { name: /2 new messages/ })
      .click();
    expect(onOpen).toHaveBeenCalledWith(GROUP);
    expect(readGroupFocus()).toMatchObject({ groupId: GROUP, messageId: first });
    await expect.element(toasts()).not.toBeInTheDocument();
  });

  it("only alerts the AI request's deciders and opens the request outside ordinary chat bursts", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={() => undefined} />),
    );
    const requestCard = async (request: ReturnType<typeof jobRequest>) => {
      await group.emit({ type: "job-request.upserted", request });
      return group.post("", {
        author: { type: "member-ai", memberId: LISI },
        card: { type: "job-request", jobId: request.jobId, requestId: request.requestId },
      });
    };
    await requestCard(jobRequest({ requestId: "theirs", deciders: [LISI] }));
    await requestCard(jobRequest({ requestId: "closed", status: "approved" }));
    expect(toasts().elements()).toHaveLength(0);
    const id = await requestCard(jobRequest());
    await expect.element(toasts()).toBeVisible();
    await toasts().getByRole("button", { name: /李四/ }).click();
    expect(readGroupFocus()).toMatchObject({ groupId: GROUP, messageId: id });
  });

  it("alerts the group owner about a pending draft in quiet mode", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={() => undefined} />),
    );
    const draft = group.snapshot().drafts.find((entry) => entry.status === "pending")!;
    await group.post("Check this draft", {
      author: { type: "group-ai" },
      card: { type: "task-draft", draftId: draft.id },
    });
    expect(toasts().elements()).toHaveLength(1);
  });

  it("waits for redelivery when a review round advances ahead of its task updates", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={() => undefined} />),
    );
    const requirement = group.snapshot().requirements.find((entry) => entry.id === "req-excel")!;
    const task = groupTask({
      column: "review",
      requirementId: requirement.id,
      review: { mode: "with-parent" },
    });
    await group.send({
      type: "snapshot",
      snapshot: groupSnapshot({ tasks: [task], requirements: [requirement] }),
    });
    await group.emit({
      type: "requirement.upserted",
      requirement: { ...requirement, reviewRound: 1 },
    });
    expect(toasts().elements()).toHaveLength(0);
    await group.emit({ type: "task.upserted", task: { ...task, column: "todo", round: 1 } });
    await group.emit({ type: "task.upserted", task: { ...task, round: 1 } });
    expect(toasts().elements()).toHaveLength(1);
  });

  it("opens the board at the review even when the chat has a progress card", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    const onOpen = vi.fn();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={onOpen} />),
    );
    const task = groupTask({
      id: "task-review" as LanGroupTaskId,
      column: "review",
      review: { mode: "reviewer", reviewer: { type: "member", memberId: ZHANGSAN } },
    });
    await group.send({ type: "snapshot", snapshot: groupSnapshot({ tasks: [task] }) });
    expect(toasts().elements()).toHaveLength(0);
    await group.post("", { card: { type: "task-progress", taskId: task.id } });
    await group.emit({ type: "task.upserted", task: { ...task, column: "todo" } });
    const next = { ...task, reviewRound: task.reviewRound + 1 };
    await group.emit({ type: "task.upserted", task: next });
    await group.emit({ type: "task.upserted", task: { ...next, updatedAt: "later" } });
    expect(toasts().elements()).toHaveLength(1);
    await toasts()
      .getByRole("button", { name: /Review/ })
      .click();
    expect(onOpen).toHaveBeenCalledWith(GROUP);
    expect(readGroupFocus()).toMatchObject({
      groupId: GROUP,
      selection: { type: "task", taskId: task.id },
    });
  });

  it("alerts once per round about a risk I can act on, in place of the turn it comes with", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={() => undefined} />),
    );
    const report = (fields: Partial<NonNullable<LanGroupTask["progress"]>>) => ({
      round: 0,
      stage: "awaiting-review" as const,
      prUrl: null,
      prTitle: null,
      checks: "pending" as const,
      branch: null,
      summary: null,
      screenshots: [],
      updatedAt: "2026-12-04T02:00:00.000Z",
      ...fields,
    });
    const delivered = groupTask({
      id: "task-red" as LanGroupTaskId,
      title: "Red",
      column: "review",
      review: { mode: "reviewer", reviewer: { type: "member", memberId: ZHANGSAN } },
      progress: report({}),
    });
    const stuck = groupTask({ id: "task-stuck" as LanGroupTaskId, title: "Stuck", column: "todo" });
    const next = groupTask({
      id: "task-next" as LanGroupTaskId,
      column: "todo",
      waitsOn: [stuck.id],
    });
    await group.send({
      type: "snapshot",
      snapshot: groupSnapshot({ tasks: [delivered, stuck, next] }),
    });
    expect(toasts().elements()).toHaveLength(0);

    const red = { ...delivered, progress: report({ checks: "failing" }) };
    await group.emit({ type: "task.upserted", task: red });
    await expect
      .element(page.getByText("“Red” waits for your review, but its checks failed"))
      .toBeVisible();
    await group.emit({
      type: "task.upserted",
      task: { ...red, progress: report({ checks: "failing", updatedAt: "later" }) },
    });
    await group.emit({
      type: "task.upserted",
      task: { ...stuck, progress: report({ stage: "failed" }) },
    });
    await expect.element(page.getByText("“Stuck” failed and holds up 1 task")).toBeVisible();
    expect(toasts().elements()).toHaveLength(2);
  });

  it("stays quiet for the group on screen, for caught-up messages, and outside @ when asked", async () => {
    using _focus = windowInFront();
    using group = liveGroup();
    await using _screen = await backdated(() =>
      render(<LanGroupMentionNotifier groupIds={[GROUP]} onOpen={() => undefined} />),
    );
    const release = holdViewedGroup(GROUP);
    const mention = { mentions: [{ type: "member" as const, memberId: ZHANGSAN }] };
    await group.post("Seen on screen", mention);
    release();
    await group.send({ type: "connection", state: "reconnecting" });
    await group.send({ type: "connection", state: "connected" });
    await group.post("Caught up after the reconnect", mention);
    await group.send({ type: "connection", state: "reconnecting" });
    await backdated(() => group.send({ type: "connection", state: "connected" }));
    await group.post("Live again", mention);
    await expect.element(toasts()).toHaveTextContent("李四 mentioned you导出改造小组Live again");
    expect(toasts().elements()).toHaveLength(1);
    await toasts().getByRole("button", { name: "Dismiss notification" }).click();
    await expect.element(toasts()).not.toBeInTheDocument();

    localStorage.setItem("t3code:lan-group:mentions-only", JSON.stringify([GROUP]));
    await group.post("Not for me");
    await group.post("@张三 can you check?", {
      mentions: [{ type: "member", memberId: ZHANGSAN }],
    });
    await expect
      .element(toasts())
      .toHaveTextContent("李四 mentioned you导出改造小组@张三 can you check?");
    expect(toasts().elements()).toHaveLength(1);
  });
});

describe("LanGroupSidebarSection folding", () => {
  it("folds the groups away, keeps their marks on the title, and remembers it", async () => {
    using _group = liveGroup();
    const ui = (
      <SidebarProvider defaultOpen>
        <LanGroupSidebarSection />
      </SidebarProvider>
    );
    const screen = await render(ui);
    const toggle = screen.getByRole("button", { name: "LAN groups", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    const folded = screen.getByRole("button", {
      name: "LAN groups, 3 unread, you were mentioned, one AI request waits for you",
    });
    await expect.element(folded).toHaveAttribute("aria-expanded", "false");
    await expect.element(folded).toHaveTextContent("LAN groups@31");
    expect(screen.getByRole("button", { name: /导出改造小组/ }).elements()).toHaveLength(0);

    // The + menu works without unfolding.
    await screen.getByRole("button", { name: "Create or join a group" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Create a group" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(folded).toHaveAttribute("aria-expanded", "false");

    await screen.unmount();
    await screen[Symbol.asyncDispose]();
    await using again = await render(ui);
    const stillFolded = again.getByRole("button", { name: /^LAN groups, / });
    await expect.element(stillFolded).toHaveAttribute("aria-expanded", "false");
    stillFolded.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(again.getByRole("button", { name: "LAN groups", exact: true }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(again.getByRole("button", { name: "导出改造小组, 3 unread, you were mentioned" }))
      .toBeVisible();
  });
});
