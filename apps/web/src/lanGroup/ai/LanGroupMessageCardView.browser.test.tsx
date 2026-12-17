import type { LanGroupId, LanGroupTaskId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting, useLanGroupView } from "../client/hooks";
import { LanGroupMessageCardView } from "./LanGroupMessageCardView";

const GROUP = "group-export" as LanGroupId;

/** The chat's card messages, as the group page renders them. */
function Cards({ onOpenTask }: { readonly onOpenTask: (taskId: LanGroupTaskId) => void }) {
  const view = useLanGroupView(GROUP);
  return (
    <div className="flex flex-col gap-3">
      {view.snapshot?.messages.flatMap((message) =>
        message.card === null
          ? []
          : [
              <LanGroupMessageCardView
                key={message.id}
                groupId={GROUP}
                card={message.card}
                view={view}
                onOpenTask={onOpenTask}
              />,
            ],
      )}
    </div>
  );
}

it("has the person left to pick chosen, confirms the draft into one line, and opens its tasks", async () => {
  setLanGroupClientForTesting(createFakeLanGroupClient());
  using _client = { [Symbol.dispose]: () => setLanGroupClientForTesting(null) };
  const onOpenTask = vi.fn();
  await using screen = await render(<Cards onOpenTask={onOpenTask} />);

  await expect.element(screen.getByText(/Sent out 6 tasks · confirmed by 张三 at/)).toBeVisible();
  await expect.element(screen.getByText("整理财务部历史 CSV 样本")).toBeVisible();
  // 李四 asked for it; 张三, the owner, may confirm it too.
  await expect.element(screen.getByText("Waiting for 李四 to confirm")).toBeVisible();
  await expect.element(screen.getByText("样本整理")).toBeVisible();
  // Who each task waits for, and who passes it, before anyone confirms.
  await expect.element(screen.getByText("Waits for 1 (小王) to be done")).toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Who reviews 对比新旧格式差异" }))
    .toHaveTextContent("With its sub-requirement · 李四");
  // What each task tells whoever does it is in view before anyone confirms.
  await expect.element(screen.getByText("列出所有不一致的字段")).toBeVisible();
  const confirm = screen.getByRole("button", { name: "Confirm and send out 3 tasks" });
  await expect.element(confirm).toBeDisabled();
  await expect.element(screen.getByText("Pick 1 more person before confirming")).toBeVisible();

  // 李四 reviews that task, so they cannot also do it.
  await userEvent.click(screen.getByRole("combobox", { name: "Who does 写一份差异说明" }));
  await userEvent.click(screen.getByRole("option", { name: "李四", exact: true }));
  await expect
    .element(screen.getByText("The one who does it would review it. Pick another reviewer."))
    .toBeVisible();
  await expect.element(confirm).toBeDisabled();
  await userEvent.click(screen.getByRole("combobox", { name: "Who does 写一份差异说明" }));
  await userEvent.click(screen.getByRole("option", { name: "小王", exact: true }));
  await expect.element(confirm).toBeEnabled();
  await userEvent.click(confirm);
  await expect.element(screen.getByText(/Sent out 3 tasks · confirmed by 张三 at/)).toBeVisible();
  await expect.element(screen.getByText("列出所有不一致的字段")).not.toBeInTheDocument();
  await userEvent.click(
    screen
      .getByRole("group", { name: "整理财务部历史 CSV 样本" })
      .getByRole("button", { name: "View" }),
  );
  expect(onOpenTask).toHaveBeenCalledWith("task-draft-csv-samples-collect");
});
