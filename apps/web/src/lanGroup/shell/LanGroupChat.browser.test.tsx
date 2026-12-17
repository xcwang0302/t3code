import {
  type LanGroupAttachmentId,
  type LanGroupCommand,
  type LanGroupCommandResult,
  LanGroupError,
  type LanGroupId,
  type LanGroupMessage,
  type LanGroupMessageId,
  type LanGroupSnapshot,
} from "@t3tools/contracts";
import { assert, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting } from "../client/hooks";
import { useLanGroupStream } from "./groupStreams";
import { LanGroupView } from "./LanGroupView";
import { requestMessageFocus } from "./mentionAlerts";

const GROUP = "group-export" as LanGroupId;

const withFiles: LanGroupMessage = {
  id: "msg-files" as LanGroupMessageId,
  seq: 5,
  author: { type: "member", memberId: "member-lisi" as never },
  text: "**导出** 看 [文档](https://example.com/doc)",
  mentions: [],
  replyTo: null,
  card: null,
  attachments: [
    {
      id: "att-shot" as LanGroupAttachmentId,
      name: "shot.png",
      mimeType: "image/png",
      bytes: 2048,
    },
    { id: "att-log" as LanGroupAttachmentId, name: "log.txt", mimeType: "text/plain", bytes: 10 },
  ],
  createdAt: "2026-12-04T01:21:00.000Z",
  updatedAt: "2026-12-04T01:21:00.000Z",
};

type Handler = (
  command: LanGroupCommand,
  requestId: string | undefined,
) => Promise<LanGroupCommandResult> | null;

/** The prototype's group as 张三, on the browser page, with `handle` answering some commands. */
function group(
  handle: Handler = () => null,
  prepare = (snapshot: LanGroupSnapshot) => snapshot,
  kind: "rpc" | "browser" = "browser",
) {
  const fake = createFakeLanGroupClient();
  const command = vi.fn(
    (groupId: LanGroupId, next: LanGroupCommand, requestId?: string) =>
      handle(next, requestId) ?? fake.command(groupId, next),
  );
  setLanGroupClientForTesting({
    ...fake,
    kind,
    command,
    subscribeGroup: (groupId, onItem, onError) =>
      fake.subscribeGroup(
        groupId,
        (item) =>
          onItem(
            item.type === "snapshot"
              ? {
                  ...item,
                  snapshot: prepare({
                    ...item.snapshot,
                    messages: [...item.snapshot.messages, withFiles].toSorted(
                      (a, b) => a.seq - b.seq,
                    ),
                  }),
                }
              : item,
          ),
        onError,
      ),
  });
  return {
    sent: (type: LanGroupCommand["type"]) =>
      command.mock.calls.filter(([, next]) => next.type === type),
    [Symbol.dispose]: () => {
      setLanGroupClientForTesting(null);
      localStorage.clear();
    },
  };
}

function Group() {
  const { view } = useLanGroupStream(GROUP);
  return (
    <div className="flex h-[720px] w-[1100px] flex-col">
      <LanGroupView groupId={GROUP} view={view} surface="browser" />
    </div>
  );
}

const textbox = () => page.getByRole("textbox", { name: "Group message" });
const fileInput = () =>
  document.querySelector<HTMLInputElement>('form[aria-label="Write a message"] input[type=file]')!;

describe("LanGroupChat", () => {
  it("opens an embedded flow without navigating anyone else and follows a sub-requirement", async () => {
    using client = group(undefined, (snapshot) => ({
      ...snapshot,
      messages: [
        {
          ...withFiles,
          attachments: [],
          author: { type: "group-ai" },
          text: "Group flow",
          assistant: {
            kind: "flow",
            requesterId: snapshot.me,
            requirementId: snapshot.requirements[0]!.id,
          },
        },
      ],
    }));
    await using screen = await render(<Group />);
    await screen.getByRole("button", { name: "Dependency flow", exact: true }).click();
    await expect.element(screen.getByRole("group", { name: "Flow" })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Expand Dependency flow" }).click();
    const dialog = page.getByRole("dialog", { name: "Dependency flow" });
    await dialog.getByRole("button", { name: /^导出功能 ·/ }).click();
    await expect
      .element(screen.getByRole("heading", { name: "导出功能", exact: true }))
      .toBeVisible();
    expect(client.sent("message.send")).toHaveLength(0);
  });

  it("keeps pinning explicit, with an unpin action in group resources", async () => {
    using client = group();
    await using screen = await render(<Group />);
    await expect.element(textbox()).toBeVisible();
    expect(client.sent("message.pin")).toHaveLength(0);
    await screen.getByRole("button", { name: "Pin to group resources" }).first().click();
    await screen.getByRole("button", { name: "Pinned messages" }).click();
    const panel = page.getByRole("dialog", { name: "Group resources" });
    await panel.getByRole("button", { name: "Unpin from group resources" }).click();
    await expect
      .element(panel.getByRole("button", { name: "Unpin from group resources" }))
      .not.toBeInTheDocument();
    expect(client.sent("message.pin").map(([, command]) => command)).toMatchObject([
      { pinned: true },
      { pinned: false },
    ]);
  });

  it("keeps the local AI request private across edits and remounts, even after editing the mention", async () => {
    using sent = group(undefined, undefined, "rpc");
    await using screen = await render(<Group />);
    await userEvent.type(textbox(), "@My");
    await screen.getByRole("option", { name: /My AI/ }).click();
    await userEvent.type(textbox(), "private memo");
    await userEvent.keyboard("{Home} ");
    await expect.element(screen.getByRole("button", { name: "Open privately" })).toBeEnabled();
    await textbox().fill("private memo");
    await screen.unmount();
    await using again = await render(<Group />);
    await expect.element(again.getByRole("button", { name: "Open privately" })).toBeEnabled();
    await textbox().click();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog", { name: "Continue in my thread" })).toBeVisible();
    expect(sent.sent("message.send")).toHaveLength(0);
    await userEvent.keyboard("{Escape}");
    await textbox().fill("");
    await textbox().fill("@我的AI 我的看板");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog", { name: "My board" })).toBeVisible();
    expect(sent.sent("message.send")).toHaveLength(0);
  });

  it("keeps a private action out of another member's UI but renders a receipt", async () => {
    using _group = group(undefined, (snapshot) => ({
      ...snapshot,
      messages: [
        {
          ...withFiles,
          author: { type: "group-ai" },
          text: "Only the requester can open this board.",
          assistant: {
            kind: "personal-board",
            requesterId: snapshot.members.find((m) => m.id !== snapshot.me)!.id,
          },
        },
      ],
    }));
    await using screen = await render(<Group />);
    await expect.element(screen.getByText("Only the requester can open this board.")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Open my board" }))
      .not.toBeInTheDocument();
  });

  it("opens a shared transcript on demand without loading its markup and goes to its requirement", async () => {
    const text = "A shared decision\n".repeat(30) + "End of discussion";
    using _group = group(undefined, (snapshot) => ({
      ...snapshot,
      messages: [
        {
          ...withFiles,
          text,
          share: {
            kind: "selection",
            title: "Export review",
            requirementId: snapshot.requirements[0]!.id,
          },
        },
      ],
    }));
    await using screen = await render(<Group />);
    await expect.element(screen.getByText("Export review")).toBeVisible();
    await expect.element(screen.getByText(/End of discussion/)).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Show shared text" }).click();
    await expect.element(screen.getByText(/End of discussion/)).toBeVisible();
    using request = vi
      .spyOn(window, "fetch")
      .mockResolvedValueOnce(new Response("<b>Shared log</b>"));
    await screen.getByRole("button", { name: "Preview log.txt" }).click();
    const preview = page.getByRole("dialog", { name: "log.txt" });
    await expect.element(preview.getByText("<b>Shared log</b>")).toBeVisible();
    expect(request.mock.calls[0]?.[0]).toBe("/lan-group/v1/attachments/att-log?group=group-export");
    await userEvent.keyboard("{Escape}");
    await screen.getByRole("button", { name: "订单支持 Excel 导出", exact: true }).click();
    await expect
      .element(screen.getByRole("heading", { name: "订单支持 Excel 导出", exact: true }))
      .toBeVisible();
  });

  it("counts delivered work, replies to one AI update and reveals the precise update from a notification", async () => {
    using sent = group(undefined, (snapshot) => ({
      ...snapshot,
      readSeq: 4,
      messages: snapshot.messages.filter(
        (message) => message.seq <= 6 && message.id !== withFiles.id,
      ),
    }));
    await using screen = await render(<Group />);
    await expect.element(screen.getByText("3/6 delivered")).toBeVisible();
    await textbox().click();
    await vi.waitFor(() =>
      expect(sent.sent("read.mark").at(-1)?.[1]).toEqual({ type: "read.mark", seq: 6 }),
    );
    expect(screen.container.querySelector('[data-message-id="msg-5"]')).toBeNull();
    await screen.getByRole("button", { name: "Show task updates" }).click();
    await screen.getByRole("button", { name: "Reply to 李四's AI", exact: true }).click();
    await userEvent.type(textbox(), "再检查一次{Enter}");
    await vi.waitFor(() =>
      expect(sent.sent("message.send")[0]?.[1]).toMatchObject({ replyTo: "msg-6" }),
    );
    await screen.getByRole("button", { name: "Hide task updates" }).click();
    await act(() => requestMessageFocus(GROUP, "msg-5" as LanGroupMessageId));
    await vi.waitFor(() =>
      expect(
        screen.container.querySelector('[data-message-id="msg-5"][data-highlighted]')?.textContent,
      ).toContain("改导出代码"),
    );
    await expect.element(screen.getByText(/加入了 Excel 导出/)).not.toBeInTheDocument();
  });

  it("advances read receipts through visible discussion before a later summary", async () => {
    using sent = group(undefined, (snapshot) => ({
      ...snapshot,
      readSeq: 4,
      messages: [
        snapshot.messages.find((m) => m.id === "msg-5")!,
        ...Array.from({ length: 20 }, (_, i) => ({
          ...snapshot.messages[1]!,
          id: ("discussion-" + i) as LanGroupMessageId,
          seq: 6 + i,
        })),
        { ...snapshot.messages.find((m) => m.id === "msg-6")!, seq: 26 },
      ],
    }));
    await using _screen = await render(<Group />);
    await textbox().click();
    await vi.waitFor(() => expect(sent.sent("read.mark").length).toBeGreaterThan(0));
    expect(sent.sent("read.mark").at(-1)?.[1]).not.toMatchObject({ seq: 26 });
  });

  it("shows the outstanding dependency when an entire delivery is waiting", async () => {
    using _group = group(undefined, (snapshot) => ({
      ...snapshot,
      tasks: snapshot.tasks.map((task) =>
        task.requirementId?.startsWith("req-excel") && task.column !== "done"
          ? {
              ...task,
              column: "review" as const,
              waitsOn: [snapshot.tasks.find((t) => t.id === "task-login")!.id],
            }
          : task,
      ),
      requirements: snapshot.requirements.map((entry) => ({ ...entry, waitsOn: [] })),
    }));
    await using screen = await render(<Group />);
    await expect
      .element(
        screen.getByRole("region", { name: "订单支持 Excel 导出" }).getByText(/按新设计稿改登录页/),
      )
      .toBeVisible();
  });

  it("keeps direct tasks behind the disclosure on a large plan, including tasks without AI updates", async () => {
    using _group = group(undefined, (snapshot) => ({
      ...snapshot,
      tasks: snapshot.tasks.map((task) =>
        task.requirementId === "req-excel-export"
          ? { ...task, requirementId: snapshot.requirements[0]!.id }
          : task,
      ),
    }));
    await using screen = await render(<Group />);
    const task = screen.getByRole("button", { name: "确认导出字段", exact: true });
    await expect.element(task).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Show task updates" }).click();
    await task.click();
    await expect.element(screen.getByRole("heading", { name: "确认导出字段" })).toBeVisible();
  });

  it("opens the sub-requirement from its summary and the top-level requirement from its draft", async () => {
    using _group = group();
    await using screen = await render(<Group />);
    await screen.getByRole("button", { name: "导出功能 5 tasks" }).click();
    await expect
      .element(screen.getByRole("heading", { name: "导出功能", exact: true }))
      .toBeVisible();
    await screen.getByRole("tab", { name: "Chat" }).click();
    await screen
      .getByRole("group", { name: "订单支持 Excel 导出" })
      .getByRole("button", { name: "View" })
      .click();
    await expect
      .element(screen.getByRole("heading", { name: "订单支持 Excel 导出", exact: true }))
      .toBeVisible();
  });

  it("points each delivered group to its own reviewer and opens my whole review", async () => {
    using _group = group(undefined, (snapshot) => ({
      ...snapshot,
      requirements: snapshot.requirements.map((entry) => ({ ...entry, waitsOn: [] })),
      tasks: snapshot.tasks.map((task) =>
        task.requirementId?.startsWith("req-excel") && task.column !== "done"
          ? { ...task, column: "review" }
          : task,
      ),
    }));
    await using screen = await render(<Group />);
    await expect
      .element(screen.getByRole("button", { name: "导出功能 Waits for 李四's review" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "上线 Waits for your review" }).click();
    await expect
      .element(screen.getByRole("heading", { name: "上线 · Whole review" }))
      .toBeVisible();
  });

  it("shows Markdown with safe links, image thumbnails that open large, and files to download", async () => {
    using _group = group();
    await using screen = await render(<Group />);
    const article = screen.container.querySelector('[data-message-id="msg-files"]')!;
    await vi.waitFor(() => expect(article.querySelector("strong")?.textContent).toBe("导出"));
    const link = article.querySelector("a")!;
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual([
      "_blank",
      "noopener noreferrer",
    ]);
    await expect.element(screen.getByRole("button", { name: "Download log.txt" })).toBeVisible();
    await screen.getByRole("button", { name: "Enlarge shot.png" }).click();
    const dialog = page.getByRole("dialog", { name: "shot.png" });
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().querySelector("img")?.getAttribute("src")).toBe(
      "/lan-group/v1/attachments/att-shot?group=group-export",
    );
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
  });
});

describe("LanGroupComposer", () => {
  it("uploads a picked file, retries it with the same request id, and sends it alone", async () => {
    let uploads = 0;
    using sent = group((command) => {
      if (command.type !== "attachment.upload") return null;
      uploads += 1;
      return uploads === 1
        ? Promise.reject(new Error("The connection dropped."))
        : Promise.resolve({ attachmentId: "att-new" as LanGroupAttachmentId });
    });
    await using screen = await render(<Group />);
    await expect.element(textbox()).toBeVisible();
    await userEvent.upload(fileInput(), new File(["hello"], "notes.txt", { type: "text/plain" }));
    await screen.getByRole("button", { name: "Try uploading notes.txt again" }).click();
    await vi.waitFor(() => expect(sent.sent("attachment.upload")).toHaveLength(2));
    const [first, second] = sent.sent("attachment.upload");
    expect(first?.[1]).toMatchObject({
      type: "attachment.upload",
      name: "notes.txt",
      mimeType: "text/plain",
      base64: btoa("hello"),
      purpose: "message",
    });
    expect(second?.[2]).toBe(first?.[2]);
    await expect.element(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await textbox().click();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(sent.sent("message.send").map(([, command]) => command)).toEqual([
        { type: "message.send", text: "", mentions: [], replyTo: null, attachmentIds: ["att-new"] },
      ]),
    );
    await expect
      .element(screen.getByRole("list", { name: "Files to send" }))
      .not.toBeInTheDocument();
  });

  it("keeps the draft for the group when the chat closes and opens again, until it is sent", async () => {
    using sent = group();
    const first = await render(<Group />);
    await userEvent.type(textbox(), "Hi @Gro");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(textbox(), "look at this");
    await first.unmount();

    await using screen = await render(<Group />);
    await expect.element(textbox()).toHaveValue("Hi @Group AI look at this");
    await textbox().click();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(sent.sent("message.send").map(([, command]) => command)).toEqual([
        {
          type: "message.send",
          text: "Hi @Group AI look at this",
          mentions: [{ type: "group-ai" }],
          replyTo: null,
          mentionSpans: [{ mention: { type: "group-ai" }, start: 3, end: 12 }],
        },
      ]),
    );
    await expect.element(textbox()).toHaveValue("");
    await screen.unmount();
    await using again = await render(<Group />);
    await expect.element(again.getByRole("textbox", { name: "Group message" })).toHaveValue("");
  });

  it("sends a message that @s AIs and people as it is, with nothing to confirm", async () => {
    using sent = group();
    await using _screen = await render(<Group />);
    await userEvent.type(textbox(), "@李四's");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(textbox(), "改导出代码，做完后 @小");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(textbox(), "验收");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(sent.sent("message.send")).toHaveLength(1));
    const command = sent.sent("message.send")[0]![1];
    assert(command.type === "message.send");
    expect(command).toEqual({
      type: "message.send",
      text: "@李四's AI 改导出代码，做完后 @小王 验收",
      mentions: [
        { type: "member-ai", memberId: "member-lisi" },
        { type: "member", memberId: "member-xiaowang" },
      ],
      replyTo: null,
      mentionSpans: command.mentionSpans,
    });
    expect(command.mentionSpans?.map((span) => command.text.slice(span.start, span.end))).toEqual([
      "@李四's AI",
      "@小王",
    ]);
    await expect.element(textbox()).toHaveValue("");
  });

  it("explains an unreachable group owner and keeps the message to send again", async () => {
    using _group = group((command) =>
      command.type === "message.send"
        ? Promise.reject(
            new LanGroupError({
              message: "The group's computer could not be reached.",
              code: "unreachable",
            }),
          )
        : null,
    );
    await using screen = await render(<Group />);
    await userEvent.type(textbox(), "Anyone there?{Enter}");
    await expect
      .element(screen.getByText(/Could not reach the group owner's computer/))
      .toBeVisible();
    await expect.element(screen.getByText(/different Wi-Fi or network/)).toBeVisible();
    await expect
      .element(screen.getByText(/open the group's invite link in a browser/))
      .toBeVisible();
    await expect.element(textbox()).toHaveValue("Anyone there?");
  });
});
