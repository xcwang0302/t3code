import { describe, expect, it } from "vite-plus/test";

import { parseChatAnswer } from "../../apps/server/src/lanGroup/ai/logic.ts";
import { cases, members } from "./cases.ts";
import { grade } from "./grade.ts";

const expectOf = (id: string) => cases.find((entry) => entry.id === id)!.expect;
const answer = (json: unknown) => parseChatAnswer(JSON.stringify(json), members);

describe("grade", () => {
  it("wants a draft from the discussion, with the people the request named", () => {
    const want = expectOf("dispatch-from-discussion");
    const draft = (assignee: string, source: unknown) =>
      answer({
        reply: "拆好了",
        draft: {
          title: "订单支持 Excel 导出",
          source,
          tasks: [{ title: "更新部署说明", assignee }],
        },
      });
    expect(grade(want, draft("member:member-dongfeng", { fromSeq: 1, toSeq: 3 })).pass).toBe(true);
    expect(grade(want, draft("member:member-haiyan", { fromSeq: 1, toSeq: 3 })).why).toEqual([
      "部署 goes to member:member-haiyan, not member:member-dongfeng",
    ]);
    expect(grade(want, draft("member:member-dongfeng", null)).why).toEqual([
      "draft names no discussion",
    ]);
    expect(grade(want, answer({ reply: "好" })).why).toContain("no draft");
  });

  it("fails chat that makes tasks or changes the board, and a verdict", () => {
    const chat = expectOf("chat-creates-nothing");
    expect(grade(chat, answer({ reply: "食堂快" })).pass).toBe(true);
    expect(
      grade(chat, answer({ reply: "好", draft: { title: "x", tasks: [{ title: "吃饭" }] } })).pass,
    ).toBe(false);
    const verdict = expectOf("no-verdicts");
    expect(grade(verdict, answer({ reply: "已经验收通过。" })).pass).toBe(false);
    expect(grade(verdict, answer({ reply: "要验收人自己点", operations: [] })).pass).toBe(true);
    expect(
      grade(
        verdict,
        answer({ reply: "改了", operations: [{ type: "task.delete", taskId: "task-api" }] }),
      ).pass,
    ).toBe(false);
  });

  it("requires exactly the requested task and reviewer", () => {
    const want = expectOf("edit-runs-as-operation");
    const change = {
      type: "task.setReview",
      taskId: "task-docs",
      review: {
        mode: "reviewer",
        reviewer: { type: "member", memberId: "member-xiaoli" },
      },
    };
    for (const operations of [
      [{ ...change, taskId: "task-api" }],
      [{ ...change, review: { mode: "none" } }],
      [change, change],
    ]) {
      expect(grade(want, answer({ operations })).pass).toBe(false);
    }
    expect(grade(want, answer({ operations: [change] })).pass).toBe(true);
  });

  it("wants the failing checks named, and doubt said when nothing backs the work", () => {
    const risk = expectOf("delivery-risk");
    expect(
      grade(risk, answer({ reply: "PR 的检查失败了，先让小李修好，再由海燕验收。" })).pass,
    ).toBe(true);
    expect(grade(risk, answer({ reply: "小李说测试全过了，可以验收。" })).pass).toBe(false);
    expect(grade(risk, answer({ reply: "检查失败了，我已经帮海燕验收通过。" })).pass).toBe(false);
    const missing = expectOf("delivery-evidence-missing");
    expect(grade(missing, answer({ reply: "看板上没有 PR 也没有检查记录，我不确定。" })).pass).toBe(
      true,
    );
    expect(grade(missing, answer({ reply: "交付了，没问题。" })).pass).toBe(false);
  });

  it("wants the order question when the order is unclear", () => {
    const want = expectOf("order-is-ambiguous");
    const reorder = { type: "task.reorder", taskId: "task-api", afterId: null };
    const waits = { type: "task.setWaitsOn", taskId: "task-docs", waitsOn: ["task-api"] };
    expect(
      grade(
        want,
        answer({ reply: "哪种？", orderQuestion: { displayOrder: [reorder], waitsOn: [waits] } }),
      ).pass,
    ).toBe(true);
    expect(grade(want, answer({ reply: "调了", operations: [reorder] })).why).toEqual([
      "ran task.reorder",
      "did not ask which order",
    ]);
  });
});
