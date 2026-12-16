import "~/index.css";

import type {
  LanGroupCommand,
  LanGroupEvent,
  LanGroupId,
  LanGroupMemberId,
  LanGroupRequirement,
  LanGroupStreamItem,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { createFakeLanGroupClient } from "../client/fakeClient";
import { setLanGroupClientForTesting, useLanGroupView } from "../client/hooks";
import type { LanGroupClient } from "../client/LanGroupClient";
import type { LanGroupBoardSelection } from "../slots";
import { LanGroupBoardTab } from "./LanGroupBoardTab";

const GROUP = "group-export" as LanGroupId;
const TESTS = "task-tests" as LanGroupTaskId;
const RELEASE = "task-release" as LanGroupTaskId;

/**
 * Prototype 02 on its own: fields and export done, 李四's AI on the tests (李四 reviews them),
 * and 小王's release waiting on the tests, all asked for by 张三.
 */
const prototype02 = (tasks: ReadonlyArray<LanGroupTask>): ReadonlyArray<LanGroupTask> => {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const base = byId.get(TESTS)!;
  const fields = byId.get("task-fields" as LanGroupTaskId)!;
  const exporting = byId.get("task-export" as LanGroupTaskId)!;
  const standalone = { requirementId: null, review: { mode: "none" } } as const;
  return [
    { ...fields, ...standalone },
    { ...exporting, ...standalone },
    {
      ...base,
      requirementId: null,
      docLinks: [],
      review: {
        mode: "reviewer",
        reviewer: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
      },
    },
    {
      ...base,
      ...standalone,
      id: RELEASE,
      title: "验收 Excel 导出",
      details: "核对文件、字段和金额格式。",
      acceptanceCriteria: [
        "下载的 .xlsx 文件能用 Excel 打开",
        "表头依次为订单号、金额、下单时间",
        "金额保留两位小数，空数据只导出表头",
      ],
      assignee: { type: "member", memberId: "member-xiaowang" as LanGroupMemberId },
      waitsOn: [TESTS],
      docLinks: [],
      column: "todo",
      progress: null,
    },
  ];
};

/** Prototype 03: 李四's AI finished the tests and they wait for 李四's review. */
const readyForReview = (task: LanGroupTask): LanGroupTask =>
  task.id === TESTS && task.progress !== null
    ? {
        ...task,
        column: "review",
        progress: {
          ...task.progress,
          stage: "awaiting-review",
          checks: "passing",
          summary: "补齐了空数据、中文表头、金额格式三组测试。",
          screenshots: [
            { id: "att-sheet" as never, name: "订单导出.png", mimeType: "image/png", bytes: 1 },
          ],
        },
      }
    : task;

interface FakeGroup extends Disposable {
  /** The task as the page last heard of it. */
  readonly task: (taskId: LanGroupTaskId) => LanGroupTask;
  readonly requirement: (id: string) => LanGroupRequirement;
  /** Delivers a change as if the host had made it. */
  readonly push: (event: LanGroupEvent) => Promise<void>;
  /** Commands the fake host does not act on, as the page sent them. */
  readonly sent: Array<LanGroupCommand>;
  /** Every command the page sent, acted on or not. */
  readonly seen: Array<LanGroupCommand>;
}

/** The fake host leaves these to the test: it records them, and adds a task for task.create. */
const RECORDED = new Set([
  "task.create",
  "task.handToAi",
  "task.retry",
  "task.remove",
  "task.update",
  "task.delete",
]);

/**
 * The prototypes' fake group as `who` sees it, the page's client for one test; `atReview` starts
 * it where prototype 03 is, or `shape` changes its tasks some other way.
 */
function fakeGroup(
  who: "zhangsan" | "lisi",
  atReview: boolean,
  shape: (tasks: ReadonlyArray<LanGroupTask>) => ReadonlyArray<LanGroupTask> = (tasks) => tasks,
  base = prototype02,
  handleLink?: (title: string) => void,
): FakeGroup {
  localStorage.setItem("t3.lanGroup.fakeAs", who);
  const client = createFakeLanGroupClient();
  const tasks = new Map<string, LanGroupTask>();
  const requirements = new Map<string, LanGroupRequirement>();
  const listeners = new Set<(item: LanGroupStreamItem) => void>();
  const sent: Array<LanGroupCommand> = [];
  const seen: Array<LanGroupCommand> = [];
  let seq = 1_000;
  const push = (event: LanGroupEvent) =>
    act(() => {
      seq += 1;
      for (const listener of listeners) listener({ type: "event", envelope: { seq, event } });
    });
  const watched: LanGroupClient = {
    ...client,
    command: async (groupId, command) => {
      seen.push(command);
      if (command.type === "docLink.add" && handleLink) {
        handleLink(command.title);
        return {};
      }
      if (!RECORDED.has(command.type)) return client.command(groupId, command);
      sent.push(command);
      if (command.type !== "task.create") return {};
      const created: LanGroupTask = {
        ...tasks.get(TESTS)!,
        id: `task-new-${sent.length}` as LanGroupTaskId,
        title: command.title,
        details: command.details,
        acceptanceCriteria: command.acceptanceCriteria,
        assignee: command.assignee ?? { type: "group-ai" },
        waitsOn: command.waitsOn,
        column: "todo",
        progress: null,
        review: { mode: "none" },
      };
      await push({ type: "task.upserted", task: created });
      return { taskIds: [created.id] };
    },
    subscribeGroup: (groupId, onItem, onError) => {
      const deliver = (item: LanGroupStreamItem) => {
        const shown: LanGroupStreamItem =
          item.type === "snapshot"
            ? {
                ...item,
                snapshot: {
                  ...item.snapshot,
                  tasks: shape(
                    atReview
                      ? base(item.snapshot.tasks).map(readyForReview)
                      : base(item.snapshot.tasks),
                  ),
                },
              }
            : item;
        if (shown.type === "snapshot")
          for (const req of shown.snapshot.requirements) requirements.set(req.id, req);
        if (shown.type === "snapshot")
          for (const task of shown.snapshot.tasks) tasks.set(task.id, task);
        if (shown.type === "event" && shown.envelope.event.type === "task.upserted") {
          tasks.set(shown.envelope.event.task.id, shown.envelope.event.task);
        }
        onItem(shown);
      };
      listeners.add(deliver);
      const unsubscribe = client.subscribeGroup(groupId, deliver, onError);
      return () => {
        listeners.delete(deliver);
        unsubscribe();
      };
    },
  };
  setLanGroupClientForTesting(watched);
  return {
    requirement: (id) => requirements.get(id)!,
    task: (taskId) => tasks.get(taskId) as LanGroupTask,
    push,
    sent,
    seen,
    [Symbol.dispose]() {
      setLanGroupClientForTesting(null);
      localStorage.removeItem("t3.lanGroup.fakeAs");
    },
  };
}

function Board({ initial }: { readonly initial: LanGroupTaskId | LanGroupBoardSelection | null }) {
  const view = useLanGroupView(GROUP);
  const [selected, setSelected] = useState<LanGroupBoardSelection | null>(
    typeof initial === "string" ? { type: "task", taskId: initial } : initial,
  );
  return (
    <div className="flex h-[820px] w-[1180px] max-w-full">
      <LanGroupBoardTab groupId={GROUP} view={view} selected={selected} onSelect={setSelected} />
    </div>
  );
}

/** The fake group's own board: requirements with sub-requirements, and standalone tasks. */
const asIs = (tasks: ReadonlyArray<LanGroupTask>) => tasks;

/** 导出功能's tasks all delivered, so 李四 can give its whole review. */
const exportDelivered = (tasks: ReadonlyArray<LanGroupTask>) =>
  tasks.map((task) =>
    task.requirementId === "req-excel-export" && task.column !== "done"
      ? {
          ...task,
          column: "review" as const,
          progress:
            task.id === TESTS && task.progress !== null
              ? {
                  ...task.progress,
                  stage: "awaiting-review" as const,
                  checks: "passing" as const,
                  summary: "补齐了三组测试。",
                }
              : task.progress,
        }
      : task,
  );

const detail = () => page.getByRole("complementary", { name: "Details" });
/** The open requirement's title, which lists the board's requirements to switch to. */
const openPicker = () => page.getByRole("button", { name: /, switch requirement$/ }).click();
const picker = () => page.getByRole("dialog");

describe("LanGroupBoardTab", () => {
  it("draws the board of prototype 02 and opens a task's detail", async () => {
    using _group = fakeGroup("zhangsan", false);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    await openPicker();
    await expect.element(picker().getByText("Waiting for 李四's AI to deliver")).toBeVisible();
    await expect.element(picker().getByText("Waits for “补导出测试”")).toBeVisible();

    await picker().getByText("补导出测试", { exact: true }).click();
    await expect.element(screen.getByRole("heading", { name: /^Standalone tasks/ })).toBeVisible();
    await expect.element(screen.getByText("Waits for “补导出测试”")).toBeVisible();
    await expect.element(screen.getByText("Task details")).toBeVisible();
    await expect.element(screen.getByText("#43 · 补导出测试")).toBeVisible();
    await expect.element(screen.getByText("Checks running")).toBeVisible();
    await expect.element(screen.getByText("三组测试都通过")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Pass");
  });

  it("takes a requirement's tasks off the board once it is archived", async () => {
    using group = fakeGroup("zhangsan", false, (tasks) =>
      tasks.map((task) =>
        task.id === RELEASE ? { ...task, requirementId: "req-login" as never } : task,
      ),
    );
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);
    await openPicker();
    await picker().getByText("登录页改版", { exact: true }).click();
    await expect.element(screen.getByText("验收 Excel 导出", { exact: true })).toBeVisible();
    await group.push({
      type: "requirement.upserted",
      requirement: {
        id: "req-login" as never,
        groupId: GROUP,
        parentId: null,
        title: "登录页改版",
        details: "",
        requestedBy: "member-lisi" as LanGroupMemberId,
        ownerId: "member-lisi" as LanGroupMemberId,
        defaultAssignee: null,
        reviewer: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
        waitsOn: [],
        order: 1,
        docLinks: [],
        reviewRound: 0,
        reviewProgress: null,
        draftId: null,
        sourceMessageId: null,
        archivedAt: "2026-12-04T03:00:00.000Z",
        createdAt: "2026-12-04T01:00:00.000Z",
        updatedAt: "2026-12-04T03:00:00.000Z",
      },
    });
    await expect
      .element(screen.getByText("验收 Excel 导出", { exact: true }))
      .not.toBeInTheDocument();
  });

  it("lets the reviewer pass the delivered work of prototype 03", async () => {
    using _group = fakeGroup("lisi", true);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={TESTS} />);

    await expect.element(screen.getByText("Delivered · waiting for your review")).toBeVisible();
    await expect.element(screen.getByText("Checks passed")).toBeVisible();
    await expect.element(detail().getByText("订单导出.png")).not.toBeInTheDocument();
    await detail().getByText("Delivery details").click();
    await expect.element(detail().getByText("三组测试都通过")).toBeVisible();
    // The demo data has no files, so the screenshot shows by name, as in the chat.
    await expect.element(screen.getByText("订单导出.png")).toBeVisible();
    await page.getByRole("button", { name: "Pass", exact: true }).click();

    await expect.element(detail().getByText("Done", { exact: true }).first()).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Pass", exact: true }))
      .not.toBeInTheDocument();
  });

  it("asks the reviewer for a reason before sending the work back", async () => {
    using group = fakeGroup("lisi", true);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={TESTS} />);

    await page.getByRole("button", { name: "Send back with a reason…" }).click();
    const send = page.getByRole("button", { name: "Send back", exact: true });
    await expect.element(send).toBeDisabled();
    await page.getByRole("textbox").fill("金额没有保留两位小数。");
    await send.click();

    await expect
      .element(
        screen.getByText("Sent back. Whoever did the work gets your reason for their next round."),
      )
      .toBeVisible();
    // The AI's work goes back to do with the reason for its next round.
    await expect.element(screen.getByText("Round 2")).toBeVisible();
    await expect.element(screen.getByText("Why it was sent back")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Pass", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();

    // The AI finishes its next round: the review opens again with a fresh form.
    const tests = group.task(TESTS);
    await group.push({
      type: "task.upserted",
      task: {
        ...tests,
        requirementId: null,
        review: {
          mode: "reviewer",
          reviewer: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
        },
        column: "review",
        progress: tests.progress && { ...tests.progress, stage: "awaiting-review" },
      },
    });
    await expect.element(page.getByRole("button", { name: "Pass", exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain(
      "Sent back. Whoever did the work gets your reason",
    );
    await page.getByRole("button", { name: "Send back with a reason…" }).click();
    await expect.element(page.getByRole("textbox")).toHaveValue("");
  });

  it("adds a task from the board, and one that comes after it", async () => {
    using group = fakeGroup("zhangsan", false);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    await page.getByRole("button", { name: "New" }).click();
    await page.getByRole("menuitem", { name: "Task…" }).click();
    await page.getByRole("textbox", { name: "Title" }).fill("发布 Excel 导出");
    await page.getByRole("textbox", { name: "Done when" }).fill("打好标签\n\n通知财务");
    await page.getByRole("button", { name: "Add task" }).click();
    // Standalone tasks default to no review.
    expect(group.sent[0]).toEqual({
      type: "task.create",
      title: "发布 Excel 导出",
      details: "",
      acceptanceCriteria: ["打好标签", "通知财务"],
      assignee: { type: "group-ai" },
      waitsOn: [],
      requirementId: null,
      review: { mode: "none" },
    });
    // The new task's detail opens.
    await expect.element(screen.getByRole("heading", { name: "发布 Excel 导出" })).toBeVisible();

    await page.getByRole("button", { name: "Hand on when done…" }).click();
    await expect
      .element(page.getByText("The new task starts once “发布 Excel 导出” is done."))
      .toBeVisible();
    await page.getByRole("textbox", { name: "Title" }).fill("通知财务");
    await page.getByRole("button", { name: "Add task" }).click();
    expect(group.sent[1]).toMatchObject({
      type: "task.create",
      title: "通知财务",
      waitsOn: ["task-new-1"],
    });
    await expect.element(screen.getByRole("heading", { name: "通知财务" })).toBeVisible();
  });

  it("names who accepts a new task's work, never the one who does it", async () => {
    using group = fakeGroup("zhangsan", false);
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={null} />);

    await page.getByRole("button", { name: "New" }).click();
    await page.getByRole("menuitem", { name: "Task…" }).click();
    await page.getByRole("textbox", { name: "Title" }).fill("写发布说明");
    await page.getByRole("combobox", { name: "Who accepts the work" }).click();
    await expect.element(page.getByRole("option", { name: "Group AI" })).not.toBeInTheDocument();
    await page.getByRole("option", { name: "李四", exact: true }).click();
    await page.getByRole("button", { name: "Add task" }).click();
    expect(group.sent[0]).toMatchObject({
      type: "task.create",
      title: "写发布说明",
      assignee: { type: "group-ai" },
      review: { mode: "reviewer", reviewer: { type: "member", memberId: "member-lisi" } },
    });
  });

  it("shows why an AI's round failed and lets its requester retry it", async () => {
    using group = fakeGroup("zhangsan", false, (tasks) =>
      tasks.map((task) =>
        task.id === TESTS && task.progress !== null
          ? {
              ...task,
              column: "todo",
              progress: { ...task.progress, stage: "failed", summary: "测试编译不过。" },
            }
          : task,
      ),
    );
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={TESTS} />);

    // What the AI said when it stopped is its round's summary.
    await expect.element(screen.getByText("测试编译不过。")).toBeVisible();
    await expect
      .element(
        screen.getByText(
          "The AI could not finish this round. It waits for a retry or to be removed.",
        ),
      )
      .toBeVisible();
    // The review still waits on it, so it cannot be removed.
    await expect
      .element(page.getByRole("button", { name: "Remove", exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    expect(group.sent).toEqual([{ type: "task.retry", taskId: TESTS, expectedRound: 0 }]);
  });

  it("hands my own task to the AI I pick", async () => {
    using group = fakeGroup("lisi", false, (tasks) => [
      ...tasks,
      {
        ...tasks.find((task) => task.id === RELEASE)!,
        id: "task-sign-off" as LanGroupTaskId,
        title: "确认金额格式",
        assignee: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
        waitsOn: [],
      },
    ]);
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={"task-sign-off" as LanGroupTaskId} />);

    await page.getByRole("button", { name: "Hand to an AI…" }).click();
    // My own AI comes first, with its model settings.
    await expect
      .element(
        page.getByText("Your AI's settings for this group pick the model and reasoning effort."),
      )
      .toBeVisible();
    await page.getByRole("combobox", { name: "Which AI does the task" }).click();
    await page.getByRole("option", { name: "Group AI" }).click();
    await expect
      .element(
        page.getByText(
          "The group AI's settings pick the model. The group owner may have to accept the task first.",
        ),
      )
      .toBeVisible();
    await page.getByRole("button", { name: "Hand over", exact: true }).click();
    expect(group.sent).toEqual([
      { type: "task.handToAi", taskId: "task-sign-off", ai: { type: "group-ai" }, aiModel: null },
    ]);
  });

  it("takes back a task I handed to an AI that has not taken it", async () => {
    using group = fakeGroup("lisi", false, (tasks) => [
      ...tasks,
      {
        ...tasks.find((task) => task.id === RELEASE)!,
        id: "task-sign-off" as LanGroupTaskId,
        title: "确认金额格式",
        assignee: { type: "group-ai" },
        handedOnBy: "member-lisi" as LanGroupMemberId,
        waitsOn: [],
        progress: null,
      },
    ]);
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={"task-sign-off" as LanGroupTaskId} />);

    await page.getByRole("button", { name: "Take back", exact: true }).click();
    expect(group.sent).toEqual([
      {
        type: "task.update",
        taskId: "task-sign-off",
        assignee: { type: "member", memberId: "member-lisi" },
      },
    ]);
  });

  it("lets the task's requester edit and delete it before it starts, and nobody else", async () => {
    using group = fakeGroup("zhangsan", false);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={RELEASE} />);

    await page.getByRole("button", { name: "Edit…" }).click();
    const title = page.getByRole("textbox", { name: "Title" });
    await expect.element(title).toHaveValue("验收 Excel 导出");
    await title.fill("验收 Excel 和 CSV 导出");
    await page.getByRole("button", { name: "Save" }).click();
    expect(group.sent[0]).toEqual({
      type: "task.update",
      taskId: RELEASE,
      title: "验收 Excel 和 CSV 导出",
      details: "核对文件、字段和金额格式。",
      acceptanceCriteria: [
        "下载的 .xlsx 文件能用 Excel 打开",
        "表头依次为订单号、金额、下单时间",
        "金额保留两位小数，空数据只导出表头",
      ],
    });

    await page.getByRole("button", { name: "Delete…" }).click();
    await expect
      .element(page.getByText(/^It leaves the group board and never counts as done/))
      .toBeVisible();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    expect(group.sent[1]).toEqual({ type: "task.delete", taskId: RELEASE });
    await expect.element(screen.getByText("Deleted. The task is off the board.")).toBeVisible();
  });

  it("offers no editing once the AI is at work, nor to someone else's task", async () => {
    {
      using _group = fakeGroup("zhangsan", false);
      await page.viewport(1240, 860);
      await using screen = await render(<Board initial={TESTS} />);
      await expect.element(screen.getByText("Checks running")).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Edit…" })).not.toBeInTheDocument();
    }
    // 李四 neither asked for the release nor owns the group.
    using _group = fakeGroup("lisi", false);
    await using screen = await render(<Board initial={RELEASE} />);
    await expect.element(screen.getByText("Task details")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Edit…" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Delete…" })).not.toBeInTheDocument();
  });

  it("names what waits on a failed task before deleting it, and keeps who it is for", async () => {
    using group = fakeGroup("zhangsan", false, (tasks) =>
      tasks.map((task) =>
        task.id === TESTS && task.progress !== null
          ? { ...task, column: "todo", progress: { ...task.progress, stage: "failed" } }
          : task,
      ),
    );
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={TESTS} />);

    await page.getByRole("button", { name: "Delete…" }).click();
    await expect
      .element(
        page.getByText("It cannot be deleted while other tasks wait on it: “验收 Excel 导出”."),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Delete", exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Edit…" }).click();
    await expect
      .element(page.getByRole("combobox", { name: "Who the task is for" }))
      .toBeDisabled();
    await expect
      .element(page.getByText("Who it is for can only change before it starts."))
      .toBeVisible();
    expect(group.sent).toEqual([]);
  });

  it("lists every requirement in the picker, with what matters most on its face", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    // The first open requirement opens by itself.
    await expect
      .element(screen.getByRole("heading", { name: /^订单支持 Excel 导出/ }))
      .toBeVisible();
    await openPicker();
    const list = picker();
    await expect.element(list.getByText("3/6 delivered")).toBeVisible();
    await expect.element(list.getByText("2/6 accepted")).toBeVisible();
    await expect.element(list.getByText("1 doc")).not.toBeInTheDocument();
    await expect.element(list.getByText("Waiting for Group AI to accept it")).toBeVisible();
    // 小王 offers no AI, so the login page is stuck: one red line.
    await expect.element(list.getByText("登录页改版", { exact: true })).toBeVisible();
    await expect.element(list.getByText("小王's AI can't start work")).toBeVisible();
    await expect.element(page.getByText("整理财务部历史 CSV 样本")).not.toBeInTheDocument();
    await expect.element(list.getByText("修复 CSV 表头乱码")).not.toBeInTheDocument();
    await list.getByRole("button", { name: "Show completed cards" }).click();
    await expect.element(list.getByText("修复 CSV 表头乱码")).toBeVisible();
    await list.getByRole("button", { name: "Hide completed cards" }).click();
    await expect.element(list.getByText("修复 CSV 表头乱码")).not.toBeInTheDocument();
  });

  it("counts all six deliveries before the first verdict and updates both counts on return", async () => {
    using group = fakeGroup(
      "lisi",
      false,
      (tasks) =>
        tasks.map((task) =>
          task.requirementId?.startsWith("req-excel")
            ? { ...task, column: "review", waitsOn: [], completedAt: null }
            : task,
        ),
      asIs,
    );
    await using screen = await render(<Board initial={null} />);
    await expect.element(screen.getByText("6/6 delivered")).toBeVisible();
    await expect.element(screen.getByText("0/6 accepted")).toBeVisible();
    await group.push({
      type: "task.upserted",
      task: { ...group.task(TESTS), column: "todo", round: 1 },
    });
    await expect.element(screen.getByText("5/6 delivered")).toBeVisible();
  });

  it("filters to my cards and to what waits for my review, which opens the whole review", async () => {
    using _group = fakeGroup("lisi", false, exportDelivered, asIs);
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={null} />);

    await openPicker();
    await picker().getByRole("button", { name: "Show completed cards" }).click();
    await expect.element(picker().getByText("修复 CSV 表头乱码")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await page.getByRole("button", { name: "Mine" }).click();
    await openPicker();
    await expect.element(picker().getByText("登录页改版", { exact: true })).toBeVisible();
    await expect.element(picker().getByText("修复 CSV 表头乱码")).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await page.getByRole("button", { name: "For my review 1" }).click();
    await openPicker();
    await expect.element(picker().getByText("登录页改版", { exact: true })).not.toBeInTheDocument();
    await expect.element(picker().getByText("Waits for “导出功能”")).not.toBeInTheDocument();
    await picker().getByText("订单支持 Excel 导出", { exact: true }).click();
    await expect
      .element(detail().getByRole("heading", { name: "导出功能 · Whole review" }))
      .toBeVisible();
  });

  it("opens each pending review of the open requirement independently", async () => {
    using _group = fakeGroup(
      "lisi",
      false,
      (tasks) =>
        exportDelivered(tasks).map((task) =>
          task.id === TESTS
            ? {
                ...task,
                review: {
                  mode: "reviewer",
                  reviewer: { type: "member", memberId: "member-lisi" as LanGroupMemberId },
                },
              }
            : task,
        ),
      asIs,
    );
    await using screen = await render(<Board initial={null} />);
    await expect.element(screen.getByText("2 reviews waiting for you")).toBeVisible();
    await screen.getByRole("button", { name: "For my review 2" }).click();
    await screen.getByRole("button", { name: "补导出测试", exact: true }).click();
    await expect.element(detail().getByRole("heading", { name: "补导出测试" })).toBeVisible();
    await screen.getByRole("button", { name: "导出功能", exact: true }).click();
    await expect
      .element(detail().getByRole("heading", { name: "导出功能 · Whole review" }))
      .toBeVisible();
  });

  it("passes a sub-requirement's whole review, and shows it to others without the buttons", async () => {
    const review: LanGroupBoardSelection = {
      type: "review",
      requirementId: "req-excel-export" as never,
    };
    {
      using _group = fakeGroup("zhangsan", false, exportDelivered, asIs);
      await page.viewport(1240, 860);
      await using screen = await render(<Board initial={review} />);
      await expect.element(screen.getByText("Waiting for 李四's review")).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "Send this back" }))
        .not.toBeInTheDocument();
    }
    using group = fakeGroup("lisi", false, exportDelivered, asIs);
    await using screen = await render(<Board initial={review} />);
    const panel = detail();
    await expect.element(panel.getByText("#43 · 补导出测试")).toBeVisible();
    await expect.element(panel.getByText("Checks passed")).toBeVisible();
    await expect.element(panel.getByText("补齐了三组测试。")).not.toBeInTheDocument();
    await expect.element(panel.getByText("三组测试都通过")).not.toBeInTheDocument();
    await panel.getByText("Delivery details").first().click();
    await expect.element(panel.getByText("补齐了三组测试。")).toBeVisible();
    await expect.element(panel.getByText("三组测试都通过")).toBeVisible();
    await expect.element(panel.getByText("导出测试用例")).toBeVisible();
    await expect.element(panel.getByText("From the requirement")).not.toBeVisible();
    await panel.getByText("Documents", { exact: true }).click();
    await expect.element(panel.getByText("From the requirement")).toBeVisible();

    await page.getByRole("button", { name: "Pass 3" }).click();
    expect(group.seen).toContainEqual({
      type: "requirement.review",
      requirementId: "req-excel-export",
      returns: [],
      expectedRound: 0,
    });
    await expect.element(screen.getByText("Passed. Everything here is done.")).toBeVisible();
  });

  it("opens a report when checks fail even without a PR and ignores a prior round", async () => {
    using group = fakeGroup("lisi", false, exportDelivered, asIs);
    await using screen = await render(
      <Board initial={{ type: "review", requirementId: "req-excel-export" as never }} />,
    );
    const task = group.task(TESTS);
    const progress = { ...task.progress!, checks: "failing" as const, prUrl: null };
    await group.push({ type: "task.upserted", task: { ...task, progress } });
    await expect.element(screen.getByText("Checks failed")).toBeVisible();
    await expect.element(screen.getByText("补齐了三组测试。")).toBeVisible();
    await detail().getByRole("button", { name: "补导出测试", exact: true }).click();
    await expect.element(detail().getByText("补齐了三组测试。")).toBeVisible();
    await group.push({
      type: "task.upserted",
      task: { ...task, progress, round: 1, column: "todo" },
    });
    await expect.element(detail().getByText("Checks failed")).not.toBeInTheDocument();
    await expect.element(detail().getByText("补齐了三组测试。")).not.toBeInTheDocument();
  });

  it.each(["round", "items"])("clears a return when the review %s changes", async (change) => {
    using group = fakeGroup("lisi", false, exportDelivered, asIs);
    await using screen = await render(
      <Board initial={{ type: "review", requirementId: "req-excel-export" as never }} />,
    );
    const notes = page.getByRole("listitem", { name: "写导出使用说明" });
    await notes.getByRole("button", { name: "Send this back" }).click();
    await notes.getByRole("textbox").fill("Old reason");
    const requirement = group.requirement("req-excel-export");
    if (change === "round")
      await group.push({
        type: "requirement.upserted",
        requirement: { ...requirement, reviewRound: 1 },
      });
    else
      await group.push({ type: "task.upserted", task: { ...group.task(TESTS), column: "done" } });
    await expect.element(screen.getByRole("textbox")).not.toBeInTheDocument();
    await expect
      .element(screen.getByText("The review scope changed. Please review it again."))
      .toBeVisible();
    await detail()
      .getByRole("button", { name: /^Pass / })
      .click();
    expect(group.seen.at(-1)).toMatchObject({
      returns: [],
      expectedRound: change === "round" ? 1 : 0,
    });
  });

  it("only offers the whole review from a delivered item's detail", async () => {
    using _group = fakeGroup("lisi", false, exportDelivered, asIs);
    await using screen = await render(<Board initial={TESTS} />);
    await expect
      .element(screen.getByRole("button", { name: "Open the whole review" }))
      .toBeVisible();
    await expect
      .element(detail().getByRole("button", { name: "Pass", exact: true }))
      .not.toBeInTheDocument();
  });

  it("reuses the task index across chat updates and board selection", async () => {
    let scans = 0;
    using group = fakeGroup("lisi", false, (tasks) => {
      const tracked = [...tasks];
      Object.defineProperty(tracked, "toSorted", {
        value: (compare: (a: LanGroupTask, b: LanGroupTask) => number) => {
          scans++;
          return tasks.toSorted(compare);
        },
      });
      return tracked;
    });
    await using screen = await render(<Board initial={TESTS} />);
    await expect.element(detail().getByRole("heading", { name: "补导出测试" })).toBeVisible();
    const initial = scans;
    await group.push({ type: "read.updated", readSeq: 9 });
    await screen.getByText("验收 Excel 导出", { exact: true }).click();
    await expect.element(detail().getByRole("heading", { name: "验收 Excel 导出" })).toBeVisible();
    expect(scans).toBe(initial);
  });

  it("keeps the open requirement readable beside the open detail", async () => {
    using _group = fakeGroup("lisi", false, asIs, asIs);
    await page.viewport(1280, 800);
    await using screen = await render(
      <div style={{ width: 1024 }}>
        <Board initial={TESTS} />
      </div>,
    );
    await expect.element(detail()).toBeVisible();
    const title = screen.getByRole("heading", { name: /^订单支持 Excel 导出/ }).element();
    expect(title.clientWidth).toBeGreaterThanOrEqual(title.scrollWidth);
    const flow = screen.getByRole("group", { name: "Flow" }).element();
    expect(flow.getBoundingClientRect().right).toBeLessThanOrEqual(
      detail().element().getBoundingClientRect().left,
    );
    const main = flow.closest(".overflow-y-auto")!;
    expect(main.scrollWidth).toBe(main.clientWidth);
  });

  it("shows task and sub-requirement names in the narrow board's plan", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1280, 800);
    await using screen = await render(
      <div style={{ width: 1024 }}>
        <Board initial={null} />
      </div>,
    );
    await screen.getByRole("button", { name: "Details", exact: true }).click();
    for (const name of ["导出功能", "上线", "确认导出字段", "改导出代码"]) {
      const title = detail().getByText(name, { exact: true });
      await expect.element(title).toBeVisible();
      expect(title.element().clientWidth, name).toBeGreaterThanOrEqual(title.element().scrollWidth);
    }
  });

  it("resumes attaching documents to the created task after a failure", async () => {
    let fail = true;
    using group = fakeGroup("zhangsan", false, asIs, asIs, (title) => {
      if (title === "B" && fail) {
        fail = false;
        throw new Error("Offline");
      }
    });
    await using screen = await render(<Board initial={null} />);
    await page.getByRole("button", { name: "New" }).click();
    await page.getByRole("menuitem", { name: "Task…" }).click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Release");
    const add = page.getByRole("button", { name: "Add link" });
    await page.getByRole("textbox", { name: "Document title" }).fill("x".repeat(201));
    await page.getByRole("textbox", { name: "Document link" }).fill("https://example.org");
    await expect.element(add).toBeDisabled();
    await page.getByRole("textbox", { name: "Document title" }).fill("A");
    await page
      .getByRole("textbox", { name: "Document link" })
      .fill("https://example.org/" + "x".repeat(2000));
    await expect.element(add).toBeDisabled();
    for (const name of ["A", "B"]) {
      await page.getByRole("textbox", { name: "Document title" }).fill(name);
      await page
        .getByRole("textbox", { name: "Document link" })
        .fill("https://example.com/" + name);
      await page.getByRole("button", { name: "Add link" }).click();
    }
    await page.getByRole("button", { name: "Add task" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Offline");
    await page.getByRole("button", { name: /Add task|Retry/ }).click();
    await expect.element(screen.getByRole("heading", { name: "Release" })).toBeVisible();
    expect(
      group.seen.map((cmd) => (cmd.type === "docLink.add" ? [cmd.title, cmd.target] : cmd.type)),
    ).toEqual([
      "task.create",
      ...["A", "B", "B"].map((title) => [title, { type: "task", taskId: "task-new-1" }]),
    ]);
  });

  it("keeps descendants read-only while their parent is archived", async () => {
    using group = fakeGroup("zhangsan", false, asIs, asIs);
    await using screen = await render(<Board initial={TESTS} />);
    const parent = group.requirement("req-excel");
    await group.push({
      type: "requirement.upserted",
      requirement: { ...parent, archivedAt: parent.updatedAt },
    });
    await expect
      .element(detail().getByRole("button", { name: "Add link" }))
      .not.toBeInTheDocument();
    await detail()
      .getByRole("button", { name: /订单支持 Excel 导出/ })
      .click();
    await expect
      .element(screen.getByRole("button", { name: "Add a task…" }))
      .not.toBeInTheDocument();
  });

  it("identifies the missing delivery on an incomplete whole review", async () => {
    using group = fakeGroup(
      "lisi",
      false,
      (tasks) =>
        exportDelivered(tasks).map((task) =>
          task.id === TESTS ? { ...task, column: "doing" } : task,
        ),
      asIs,
    );
    await using _screen = await render(
      <Board initial={{ type: "review", requirementId: "req-excel-export" as never }} />,
    );
    await expect.element(detail().getByText("Waiting for 李四's AI to deliver")).toBeVisible();
    await expect.element(detail().getByText(/starts once it passes/)).not.toBeInTheDocument();
    await group.push({
      type: "task.upserted",
      task: { ...group.task(TESTS), column: "review", waitsOn: ["task-login" as LanGroupTaskId] },
    });
    await expect.element(detail().getByText("Waits for “按新设计稿改登录页”")).toBeVisible();
    await expect.element(detail().getByRole("button", { name: "Pass 3" })).not.toBeInTheDocument();
  });

  it("shows inherited archives and restricts restoration to editors", async () => {
    using group = fakeGroup("lisi", false, asIs, asIs);
    await using screen = await render(<Board initial={null} />);
    const parent = group.requirement("req-excel");
    await group.push({
      type: "requirement.upserted",
      requirement: { ...parent, archivedAt: parent.updatedAt },
    });
    await page.getByRole("button", { name: /^Archived \(/ }).click();
    await expect
      .element(screen.getByText("Restores with its parent requirement").first())
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });

  it("sends one item of a whole review back with its reason and passes the rest", async () => {
    using group = fakeGroup("lisi", false, exportDelivered, asIs);
    await page.viewport(1240, 860);
    await using _screen = await render(
      <Board initial={{ type: "review", requirementId: "req-excel-export" as never }} />,
    );

    const notes = page.getByRole("listitem", { name: "写导出使用说明" });
    await notes.getByRole("button", { name: "Send this back" }).click();
    const submit = page.getByRole("button", { name: "Submit: 2 pass, 1 sent back" });
    await expect.element(submit).toBeDisabled();
    await notes.getByRole("textbox").fill("少了空数据的说明。");
    await submit.click();
    expect(group.seen).toContainEqual({
      type: "requirement.review",
      requirementId: "req-excel-export",
      returns: [{ taskId: "task-notes", reason: "少了空数据的说明。" }],
      expectedRound: 0,
    });
  });

  it("lists a requirement's plan with who does and reviews each task", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    await screen.getByRole("button", { name: "Details", exact: true }).click();
    const panel = detail();
    await expect.element(panel.getByText("Asked by 张三 in the chat")).toBeVisible();
    await expect.element(panel.getByText("3/6 delivered")).toBeVisible();
    await expect.element(panel.getByText("2/6 accepted")).toBeVisible();
    await expect.element(panel.getByText("Sub-requirement · waits for “导出功能”")).toBeVisible();
    // The task 李四's AI handed out sits under the task it came from, reviewed with it.
    await expect.element(panel.getByRole("img", { name: "Handed out by an AI" })).toBeVisible();
    await expect.element(panel.getByText("With the task above")).toBeVisible();
    await expect.element(panel.getByText("With its sub-requirement").first()).toBeVisible();
    await panel.getByRole("button", { name: /补空数据导出用例/ }).click();
    await expect.element(screen.getByText("Task details")).toBeVisible();
  });

  it("adds and removes a task's documents and shows those it gets from above", async () => {
    using group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using _screen = await render(<Board initial={TESTS} />);

    const panel = detail();
    await expect.element(panel.getByText("From the requirement")).toBeVisible();
    await expect.element(panel.getByText("From the sub-requirement")).toBeVisible();
    // Only its own documents come off here.
    await expect
      .element(panel.getByRole("button", { name: "Remove the link “导出接口设计”" }))
      .not.toBeInTheDocument();

    await panel.getByRole("button", { name: "Add link" }).click();
    await panel.getByRole("textbox", { name: "Document title" }).fill("导出样例");
    await panel
      .getByRole("textbox", { name: "Document link" })
      .fill("https://example.feishu.cn/docx/sample");
    await panel.getByRole("button", { name: "Add", exact: true }).click();
    await expect
      .element(panel.getByRole("link", { name: "导出样例" }))
      .toHaveAttribute("target", "_blank");

    await panel.getByRole("button", { name: "Remove the link “导出测试用例”" }).click();
    await expect.element(panel.getByText("导出测试用例")).not.toBeInTheDocument();
    expect(group.seen.map((command) => command.type)).toEqual(["docLink.add", "docLink.remove"]);
  });

  it("moves a task up among its sub-requirement's tasks", async () => {
    using group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using _screen = await render(
      <Board initial={{ type: "requirement", requirementId: "req-excel-export" as never }} />,
    );

    const panel = detail();
    // The last one can only go up.
    await expect
      .element(panel.getByRole("button", { name: "Move “写导出使用说明” down" }))
      .not.toBeInTheDocument();
    await expect
      .element(panel.getByRole("button", { name: "Move “写导出使用说明” up" }))
      .not.toBeInTheDocument();
    await panel.getByRole("button", { name: "写导出使用说明", exact: true }).hover();
    await panel.getByRole("button", { name: "Move “写导出使用说明” up" }).click();
    expect(group.seen).toEqual([
      { type: "task.reorder", taskId: "task-notes", afterId: "task-export" },
    ]);
    await panel.getByRole("button", { name: "写导出使用说明", exact: true }).hover();
    await expect
      .element(panel.getByRole("button", { name: "Move “写导出使用说明” down" }))
      .toBeVisible();
  });

  it("draws the sub-requirements as a flow and opens the one picked beside it", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    const flow = screen.getByRole("group", { name: "Flow" });
    const exporting = flow.getByRole("button", { name: /^导出功能 · / });
    const launch = flow.getByRole("button", { name: "上线 · Waits for “导出功能”" });
    await expect.element(exporting).toBeVisible();
    // 上线 waits for 导出功能, so it sits below it.
    expect(launch.element().getBoundingClientRect().top).toBeGreaterThan(
      exporting.element().getBoundingClientRect().bottom,
    );
    await launch.click();
    await expect.element(detail().getByRole("heading", { name: "上线" })).toBeVisible();
    await expect.element(launch).toHaveAttribute("aria-pressed", "true");
  });

  it("folds each sub-requirement's tasks open in the list, keeping delivered apart from accepted", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={null} />);

    await screen.getByRole("button", { name: "List", exact: true }).click();
    await expect.element(screen.getByText("改导出代码")).not.toBeInTheDocument();
    await screen.getByRole("button", { name: /^导出功能/, expanded: false }).click();
    await expect
      .element(screen.getByRole("button", { name: /^改导出代码.*Accepted$/ }))
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: /^写导出使用说明.*Delivered · reviewed with the rest$/,
        }),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("img", { name: "Handed out by an AI" })).toBeVisible();
    await expect.element(screen.getByText("Reviewed by 李四")).toBeVisible();
    await screen.getByRole("button", { name: "Expand all" }).click();
    await screen.getByRole("button", { name: /^发布到生产环境/ }).click();
    await expect.element(detail().getByRole("heading", { name: "发布到生产环境" })).toBeVisible();
    await screen.getByRole("button", { name: "Collapse all" }).click();
    await expect.element(screen.getByText("改导出代码")).not.toBeInTheDocument();
  });

  it("opens a linked task's requirement with its sub-requirement picked and folded open", async () => {
    using _group = fakeGroup("zhangsan", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(<Board initial={TESTS} />);

    await expect
      .element(
        screen.getByRole("group", { name: "Flow" }).getByRole("button", { name: /^导出功能 · / }),
      )
      .toHaveAttribute("aria-pressed", "true");
    await screen.getByRole("button", { name: "List", exact: true }).click();
    await expect
      .element(screen.getByRole("button", { name: /^导出功能/, expanded: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /^补导出测试/ }))
      .toHaveAttribute("aria-current", "true");
  });

  it("shows a requirement without sub-requirements as a plain task list", async () => {
    using _group = fakeGroup("lisi", false, asIs, asIs);
    await page.viewport(1240, 860);
    await using screen = await render(
      <Board initial={{ type: "requirement", requirementId: "req-login" as never }} />,
    );

    await expect
      .element(screen.getByRole("heading", { name: "登录页改版, switch requirement" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "List", exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(
        screen.getByRole("button", { name: /^按新设计稿改登录页.*小王's AI can't start work$/ }),
      )
      .toBeVisible();
  });
});
