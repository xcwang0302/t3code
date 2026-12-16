import { BoardCardId, type LanGroupRequirement, lanGroupRollup } from "@t3tools/contracts";

import { taskGraph } from "../../components/board/boardTaskGraph.logic";
import type { LanGroupBoardSelection } from "../slots";
import { type PlanRow, planRows, requirementTasks, type TaskById } from "./lanGroupBoard.logic";

/**
 * The needs page: one requirement at a time, its sub-requirements as a list or a flow, and the
 * standalone tasks on a page of their own.
 */
export type TaskPlanRow = Extract<PlanRow, { readonly kind: "task" }>;

/** A requirement's plan split into its sub-requirements' sections and its own tasks. */
export function planSections(requirement: LanGroupRequirement, byId: TaskById) {
  // A sub-requirement's tasks in plan order; their `depth` counts from 1.
  const subs: Array<{ requirement: LanGroupRequirement; rows: Array<TaskPlanRow> }> = [];
  const own: Array<TaskPlanRow> = [];
  // Its own tasks come after every sub-requirement, starting at depth 0.
  let inOwn = false;
  for (const row of planRows(requirement, byId)) {
    if (row.kind === "sub") {
      subs.push({ requirement: row.requirement, rows: [] });
      continue;
    }
    if (row.depth === 0) inOwn = true;
    const section = subs.at(-1);
    if (inOwn || section === undefined) own.push(row);
    else section.rows.push(row);
  }
  return { subs, own };
}

/** The board card a selection belongs to: its top requirement, or the standalone task itself. */
export function selectionCardId(
  selected: LanGroupBoardSelection | null,
  byId: TaskById,
): string | null {
  if (selected === null) return null;
  if (selected.type === "task") {
    const task = byId.tasks.get(selected.taskId);
    if (task === undefined) return null;
    if (task.requirementId === null) return task.id;
    return byId.requirements.get(task.requirementId)?.parentId ?? task.requirementId;
  }
  const requirement = byId.requirements.get(selected.requirementId);
  return requirement === undefined ? null : (requirement.parentId ?? requirement.id);
}

/** The sub-requirement a selection sits in, when it sits in one. */
export function selectionSubId(
  selected: LanGroupBoardSelection | null,
  byId: TaskById,
): string | null {
  if (selected === null) return null;
  const requirementId =
    selected.type === "task"
      ? byId.tasks.get(selected.taskId)?.requirementId
      : selected.requirementId;
  if (requirementId == null) return null;
  return byId.requirements.get(requirementId)?.parentId != null ? requirementId : null;
}

/**
 * A requirement's sub-requirements, and the tasks right under it, as the personal board's flow:
 * what one waits on sits above it, and those side by side can run at the same time.
 */
export function needsGraph(requirement: LanGroupRequirement, byId: TaskById) {
  const subs = byId.children.get(requirement.id) ?? [];
  const tasks = byId.directTasks.get(requirement.id) ?? [];
  const subIds = new Set<string>(subs.map((sub) => sub.id));
  const taskIds = new Set<string>(tasks.map((task) => task.id));
  const parent = BoardCardId.make(requirement.id);
  const within = (ids: ReadonlyArray<string>, inside: ReadonlySet<string>) =>
    ids.filter((id) => inside.has(id)).map((id) => BoardCardId.make(id));
  return taskGraph(
    [
      ...subs.map((sub) => ({
        id: BoardCardId.make(sub.id),
        blockedBy: within(sub.waitsOn, subIds),
        partOfCardId: parent,
        entry: { kind: "sub" as const, requirement: sub },
      })),
      ...tasks.map((task) => ({
        id: BoardCardId.make(task.id),
        blockedBy: within(task.waitsOn, taskIds),
        partOfCardId: null,
        entry: { kind: "task" as const, task },
      })),
    ],
    [],
    () => false,
  );
}

/** A sub-requirement's tasks as one count, for its row and its card in the flow. */
export const subRollup = (sub: LanGroupRequirement, byId: TaskById) =>
  lanGroupRollup(requirementTasks(sub.id, byId), byId);
