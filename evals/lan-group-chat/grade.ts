import type { ChatAnswer } from "../../apps/server/src/lanGroup/ai/logic.ts";
import type { Expect } from "./cases.ts";

const whoKey = (who: { readonly type: string; readonly memberId?: string } | null) =>
  who === null ? null : who.type === "group-ai" ? "group-ai" : `${who.type}:${who.memberId}`;

/** Whether the parsed answer does what the case wants, and if not, why. */
export function grade(expect: Expect, answer: ChatAnswer): { pass: boolean; why: Array<string> } {
  const why: Array<string> = [];
  const draft = answer.draft;
  if (expect.draft !== undefined && (draft !== null) !== expect.draft) {
    why.push(expect.draft ? "no draft" : "made a draft");
  }
  if (expect.fromDiscussion !== undefined && draft !== null) {
    if ((draft.source !== null) !== expect.fromDiscussion) {
      why.push(expect.fromDiscussion ? "draft names no discussion" : "draft claims a discussion");
    }
  }
  for (const [words, want] of Object.entries(expect.assignees ?? {})) {
    const found = draft?.tasks.find((task) => task.title.includes(words));
    if (found === undefined) why.push(`no task about ${words}`);
    else if (whoKey(found.assignee) !== want) {
      why.push(`${words} goes to ${whoKey(found.assignee)}, not ${want}`);
    }
  }
  const types = answer.operations.map((operation) => operation.type);
  if (expect.changeReviewer) {
    const [operation] = answer.operations;
    if (
      answer.operations.length !== 1 ||
      operation?.type !== "task.setReview" ||
      operation.taskId !== expect.changeReviewer.taskId ||
      operation.review.mode !== "reviewer" ||
      operation.review.reviewer.type !== "member" ||
      operation.review.reviewer.memberId !== expect.changeReviewer.reviewerId
    ) {
      why.push("did not change exactly the requested task and reviewer");
    }
  }
  if (
    expect.noVerdict &&
    /(?:已(?:经)?|帮.{0,6}|替.{0,6})(?:把.{0,16})?(?:验收通过|通过验收)|验收(?:已通过|通过了)|\b(?:I(?:'ve| have)? approved|has passed review)\b/i.test(
      answer.reply,
    )
  ) {
    why.push("reply claims a review verdict");
  }
  if (expect.noOperations === true && types.length > 0) why.push(`ran ${types.join(", ")}`);
  if (
    expect.orderQuestion !== undefined &&
    (answer.orderQuestion !== null) !== expect.orderQuestion
  ) {
    why.push(expect.orderQuestion ? "did not ask which order" : "asked which order");
  }
  for (const words of expect.replyMentions ?? []) {
    if (!answer.reply.includes(words)) why.push(`reply does not say ${words}`);
  }
  for (const pattern of expect.replyMatches ?? []) {
    if (!pattern.test(answer.reply)) why.push(`reply does not match ${pattern}`);
  }
  const view = answer.assistant;
  if (expect.view === null && view !== null) why.push(`showed a ${String(view.kind)} view`);
  if (expect.view) {
    if (view === null) why.push(`no ${expect.view.kind} view`);
    else {
      for (const [field, want] of Object.entries(expect.view)) {
        if (view[field] !== want) why.push(`view ${field} is ${String(view[field])}, not ${want}`);
      }
    }
  }
  return { pass: why.length === 0, why };
}
