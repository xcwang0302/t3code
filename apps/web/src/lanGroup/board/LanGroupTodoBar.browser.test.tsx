import "~/index.css";

import type { LanGroupId, LanGroupTaskId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LanGroupMessageCardView } from "../ai/LanGroupMessageCardView";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting, useLanGroupView } from "../client/hooks";
import { readGroupFocus } from "../shell/mentionAlerts";
import { LanGroupTodoList, useTodoItems } from "./LanGroupTodoBar";

const GROUP = "group-export" as LanGroupId;

/** What waits for me beside the chat's cards. */
function GroupPage({ onOpenTask }: { readonly onOpenTask: (taskId: LanGroupTaskId) => void }) {
  const view = useLanGroupView(GROUP);
  const snapshot = view.snapshot;
  const items = useTodoItems(snapshot);
  if (snapshot === null) return null;
  return (
    <div className="flex w-[1100px] flex-col">
      <LanGroupTodoList
        groupId={GROUP}
        snapshot={snapshot}
        items={items}
        onOpen={(selection) => {
          if (selection.type === "task") onOpenTask(selection.taskId);
        }}
      />
      <div className="flex">
        <div className="flex flex-1 flex-col gap-3">
          {snapshot.messages.flatMap((message) =>
            message.card?.type === "task-progress"
              ? [
                  <LanGroupMessageCardView
                    key={message.id}
                    groupId={GROUP}
                    card={message.card}
                    view={view}
                    onOpenTask={onOpenTask}
                  />,
                ]
              : [],
          )}
        </div>
      </div>
    </div>
  );
}

function asMember(who: "zhangsan" | "lisi"): Disposable {
  localStorage.setItem("t3.lanGroup.fakeAs", who);
  setLanGroupClientForTesting(createFakeLanGroupClient());
  return {
    [Symbol.dispose]() {
      setLanGroupClientForTesting(null);
      localStorage.removeItem("t3.lanGroup.fakeAs");
    },
  };
}

it("lists what waits for me and accepts my AI's job from its progress card", async () => {
  using _member = asMember("lisi");
  await page.viewport(1240, 860);
  const onOpenTask = vi.fn();
  await using screen = await render(<GroupPage onOpenTask={onOpenTask} />);

  // My AI waits for my yes on the tests; the click goes to its card in the chat.
  const accept = page.getByRole("button", { name: /^Accept “补导出测试” for your AI/ });
  await accept.click();
  expect(readGroupFocus()).toMatchObject({ groupId: GROUP, messageId: "msg-6" });

  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect
    .element(screen.getByText("Accepted. The AI starts once it has a project to work in."))
    .toBeVisible();
  await expect.element(accept).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Confirm the draft “整理财务部历史 CSV 样本”" }).click();
  expect(readGroupFocus()).toMatchObject({ groupId: GROUP, messageId: "msg-8" });
});

it("shows the owner the draft but no approval for another member's AI", async () => {
  using _member = asMember("zhangsan");
  await page.viewport(1240, 860);
  const onOpenTask = vi.fn();
  await using screen = await render(<GroupPage onOpenTask={onOpenTask} />);

  await screen.getByRole("button", { name: "Confirm the draft “整理财务部历史 CSV 样本”" }).click();
  expect(page.getByRole("button", { name: /for your AI/ }).query()).toBeNull();
  expect(readGroupFocus()).toMatchObject({ groupId: GROUP, messageId: "msg-8" });
});
