import type {
  EnvironmentId,
  LanGroupCommand,
  LanGroupId,
  LanGroupListResult,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting } from "../client/hooks";
import { LanGroupShareDialog } from "./LanGroupShareDialog";
import type { ShareSources } from "./shareDialogState";

const request = {
  type: "thread",
  threadRef: { environmentId: "env-1" as EnvironmentId, threadId: "thread-1" as ThreadId },
} as const;

const sources: ShareSources = {
  load: async () => ({
    title: "Export chat",
    entriesError: null,
    entries: [
      {
        id: "u1",
        author: "user",
        fromThread: null,
        text: "How to export?",
        attachments: [
          { type: "file", id: "att-a", name: "a.txt", mimeType: "text/plain", sizeBytes: 2 },
        ],
        unfinished: false,
      },
      {
        id: "a1",
        author: "ai",
        fromThread: null,
        text: "Use the export button.",
        attachments: [],
        unfinished: false,
      },
    ],
    files: [{ key: "att-a", name: "a.txt", mimeType: "text/plain", sizeBytes: 2 }],
  }),
  readFile: async () => new Blob(["hi"], { type: "text/plain" }),
};

/** The prototype's groups, with uploads and messages answered here and never sent anywhere. */
function simulatedGroup(loseFirstReply = false) {
  const fake = createFakeLanGroupClient();
  const command = vi.fn(
    async (_groupId: LanGroupId, next: LanGroupCommand, _requestId?: string) => {
      if (loseFirstReply && next.type === "message.send") {
        loseFirstReply = false;
        throw new Error("Lost response");
      }
      return next.type === "attachment.upload" ? { attachmentId: "att-up" as never } : {};
    },
  );
  let update: (list: LanGroupListResult) => void;
  setLanGroupClientForTesting({
    ...fake,
    command,
    subscribeList: (notify) => {
      update = notify;
      return fake.subscribeList(notify);
    },
  });
  return {
    update: (list: LanGroupListResult) => act(() => update(list)),
    ids: () => command.mock.calls.map(([, , id]) => id),
    sent: () => command.mock.calls.map(([, next]) => next),
    [Symbol.dispose]: () => setLanGroupClientForTesting(null),
  };
}

const shareButton = () => page.getByRole("button", { name: "Share", exact: true });

describe("LanGroupShareDialog", () => {
  it("retries the same file-only share with the same IDs and no text from the thread", async () => {
    using group = simulatedGroup(true);
    const onShared = vi.fn();
    await using _screen = await render(
      <LanGroupShareDialog
        request={request}
        sources={sources}
        onClose={vi.fn()}
        onShared={onShared}
      />,
    );
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect.element(shareButton()).toBeDisabled();
    await page.getByRole("checkbox", { name: /a\.txt/ }).click();
    await shareButton().click();
    await expect.element(page.getByText("Lost response")).toBeVisible();
    await shareButton().click();
    await vi.waitFor(() => expect(onShared).toHaveBeenCalledTimes(1));
    expect(group.ids().slice(0, 2)).toEqual(group.ids().slice(2));
    expect(new Set(group.ids()).size).toBe(2);
    expect(group.ids()).not.toContain(undefined);
    expect(group.sent().at(-1)).toMatchObject({
      type: "message.send",
      text: "",
      share: { kind: "files" },
    });
  });

  it("does not silently change the destination when the original group disappears", async () => {
    using group = simulatedGroup();
    await using _screen = await render(
      <LanGroupShareDialog
        request={request}
        sources={sources}
        onClose={vi.fn()}
        onShared={vi.fn()}
      />,
    );
    await expect.element(shareButton()).toBeEnabled();
    await group.update({
      groups: [
        {
          groupId: "other" as LanGroupId,
          name: "Another group",
          role: "member",
          connection: "connected",
          unread: 0,
          mentions: 0,
        },
      ],
      pendingAiRequests: 0,
    });
    await expect.element(shareButton()).toBeDisabled();
    expect(group.sent()).toEqual([]);
  });

  it("starts from the AI's last answer with no files, and shares only that", async () => {
    using group = simulatedGroup();
    const onShared = vi.fn();
    await using _screen = await render(
      <LanGroupShareDialog
        request={request}
        sources={sources}
        onClose={vi.fn()}
        onShared={onShared}
      />,
    );
    await expect
      .element(page.getByRole("textbox", { name: "Summary" }))
      .toHaveValue("Use the export button.");
    await expect.element(page.getByRole("checkbox", { name: /a\.txt/ })).not.toBeChecked();
    await shareButton().click();
    await vi.waitFor(() => expect(onShared).toHaveBeenCalledTimes(1));
    expect(group.sent()).toEqual([
      {
        type: "message.send",
        text: "Use the export button.",
        mentions: [],
        replyTo: null,
        share: { kind: "summary", title: "Export chat" },
      },
    ]);
  });

  it("shares messages and files only once they are chosen", async () => {
    using group = simulatedGroup();
    const onShared = vi.fn();
    await using _screen = await render(
      <LanGroupShareDialog
        request={request}
        sources={sources}
        onClose={vi.fn()}
        onShared={onShared}
      />,
    );
    await page.getByRole("button", { name: "Chosen messages" }).click();
    await expect.element(page.getByText("Choose at least one message.")).toBeVisible();
    await expect.element(shareButton()).toBeDisabled();
    await page.getByRole("checkbox", { name: /How to export/ }).click();
    await page.getByRole("checkbox", { name: /a\.txt/ }).click();
    await shareButton().click();
    await vi.waitFor(() => expect(onShared).toHaveBeenCalledTimes(1));
    const [upload, message] = group.sent();
    expect(upload).toMatchObject({ type: "attachment.upload", name: "a.txt", purpose: "message" });
    expect(message).toMatchObject({
      type: "message.send",
      mentions: [],
      attachmentIds: ["att-up"],
      share: { kind: "selection", title: "Export chat" },
    });
    expect(message?.type === "message.send" ? message.text : "").toContain(
      "## User\n\nHow to export?\n\n_Attached: a.txt_",
    );
    expect(message?.type === "message.send" ? message.text : "").not.toContain(
      "Use the export button.",
    );
  });
});
