import type {
  LanGroupRequirement,
  LanGroupRequirementId,
  LanGroupTask,
  LanGroupTaskId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { GROUP, groupSnapshot, groupTask, ZHANGSAN } from "../ai/jobRequests.testkit";
import { indexTasks } from "./lanGroupBoard.logic";
import { needsGraph, planSections, selectionCardId, selectionSubId } from "./lanGroupNeeds.logic";

const AT = "2026-12-04T01:00:00.000Z";
const REQ = "req-sync" as LanGroupRequirementId;
const rid = (id: string) => id as LanGroupRequirementId;
const tid = (id: string) => id as LanGroupTaskId;

const requirement = (
  fields: Pick<LanGroupRequirement, "id" | "title"> & Partial<LanGroupRequirement>,
): LanGroupRequirement => ({
  groupId: GROUP,
  parentId: REQ,
  details: "",
  requestedBy: ZHANGSAN,
  ownerId: ZHANGSAN,
  defaultAssignee: null,
  reviewer: { type: "member", memberId: ZHANGSAN },
  waitsOn: [],
  order: 0,
  docLinks: [],
  reviewRound: 0,
  reviewProgress: null,
  draftId: null,
  sourceMessageId: null,
  archivedAt: null,
  createdAt: AT,
  updatedAt: AT,
  ...fields,
});

const task = (id: string, fields: Partial<LanGroupTask> = {}) =>
  groupTask({ id: tid(id), title: id, column: "todo", ...fields });

/** Protocol first, then sync and display side by side, then the joint test over both. */
const top = requirement({ id: REQ, title: "Sync", parentId: null });
const protocol = requirement({ id: rid("req-protocol"), title: "Protocol" });
const sync = requirement({
  id: rid("req-offline"),
  title: "Offline",
  order: 1,
  waitsOn: [protocol.id],
});
const display = requirement({
  id: rid("req-display"),
  title: "Display",
  order: 2,
  waitsOn: [protocol.id],
});
const joint = requirement({
  id: rid("req-joint"),
  title: "Joint",
  order: 3,
  waitsOn: [sync.id, display.id, rid("req-gone")],
});

const board = (tasks: ReadonlyArray<LanGroupTask>) =>
  indexTasks(
    groupSnapshot({ requirements: [top, protocol, sync, display, joint], tasks: [...tasks] }),
  );

describe("needs page logic", () => {
  it("splits a plan into each sub-requirement's tasks and the requirement's own", () => {
    const byId = board([
      task("ids", { requirementId: protocol.id }),
      task("ids-handed", {
        requirementId: protocol.id,
        order: 1,
        origin: {
          dispatchedBy: { type: "group-ai" },
          parentTaskId: tid("ids"),
          rootTaskId: tid("ids"),
          depth: 1,
        },
      }),
      task("resend", { requirementId: sync.id }),
      task("own", { requirementId: REQ }),
      task("own-handed", {
        requirementId: REQ,
        order: 1,
        origin: {
          dispatchedBy: { type: "group-ai" },
          parentTaskId: tid("own"),
          rootTaskId: tid("own"),
          depth: 1,
        },
      }),
    ]);
    const { subs, own } = planSections(top, byId);
    expect(
      subs.map((section) => [
        section.requirement.id,
        section.rows.map((row) => [row.task.id, row.depth, row.delegated]),
      ]),
    ).toEqual([
      [
        protocol.id,
        [
          ["ids", 1, false],
          ["ids-handed", 2, true],
        ],
      ],
      [sync.id, [["resend", 1, false]]],
      [display.id, []],
      [joint.id, []],
    ]);
    // The task handed out under the requirement's own task stays with it, not the last section.
    expect(own.map((row) => [row.task.id, row.depth])).toEqual([
      ["own", 0],
      ["own-handed", 1],
    ]);
  });

  it("lays the sub-requirements out top to bottom, side by side when they can run together", () => {
    const graph = needsGraph(top, board([task("own", { requirementId: REQ })]));
    const layers = Object.fromEntries(
      graph.nodes.flatMap((node) => (node.kind === "task" ? [[node.task.id, node.layer]] : [])),
    );
    expect(layers).toEqual({
      [protocol.id]: 0,
      [sync.id]: 1,
      [display.id]: 1,
      [joint.id]: 2,
      own: 0,
    });
    // A wait on a sub-requirement no longer here draws no arrow.
    expect(graph.edges.map((edge) => `${edge.from}>${edge.to}`).toSorted()).toEqual(
      [
        `${protocol.id}>${sync.id}`,
        `${protocol.id}>${display.id}`,
        `${sync.id}>${joint.id}`,
        `${display.id}>${joint.id}`,
      ].toSorted(),
    );
    const kinds = graph.nodes.flatMap((node) =>
      node.kind === "task" ? [[node.task.entry.kind, node.sub]] : [],
    );
    expect(kinds).toEqual([
      ["sub", true],
      ["task", false],
      ["sub", true],
      ["sub", true],
      ["sub", true],
    ]);
  });

  it("finds the requirement and the sub-requirement a selection opens", () => {
    const byId = board([task("resend", { requirementId: sync.id }), task("alone")]);
    expect(selectionCardId({ type: "task", taskId: tid("resend") }, byId)).toBe(REQ);
    expect(selectionSubId({ type: "task", taskId: tid("resend") }, byId)).toBe(sync.id);
    expect(selectionCardId({ type: "task", taskId: tid("alone") }, byId)).toBe("alone");
    expect(selectionSubId({ type: "task", taskId: tid("alone") }, byId)).toBeNull();
    expect(selectionCardId({ type: "review", requirementId: joint.id }, byId)).toBe(REQ);
    expect(selectionSubId({ type: "requirement", requirementId: REQ }, byId)).toBeNull();
    expect(selectionCardId({ type: "task", taskId: tid("missing") }, byId)).toBeNull();
    expect(selectionCardId(null, byId)).toBeNull();
  });
});
