import type {
  LanGroupInfo,
  LanGroupMember,
  LanGroupMemberId,
  LanGroupId,
  ProjectId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  aiProjectChoices,
  aiProjectsToSend,
  chosenProject,
  makeDefaultProject,
  pickedProjectLabel,
  toggleProject,
} from "./projects.logic";

const LI = "li" as LanGroupMemberId;
const WANG = "wang" as LanGroupMemberId;
const project = (id: string, label: string) => ({ id: id as ProjectId, label });

const group: LanGroupInfo = {
  id: "g" as LanGroupId,
  name: "Export",
  ownerMemberId: WANG,
  createdAt: "2026-12-04T00:00:00.000Z",
  groupAi: {
    projectLabel: "Server",
    projects: [project("server", "Server"), project("reports", "Reports")],
    directCommanders: [],
  },
};

const member = (id: LanGroupMemberId, ai: LanGroupMember["ai"]): LanGroupMember => ({
  id,
  name: id,
  role: "member",
  client: "desktop",
  online: true,
  joinedAt: "2026-12-04T00:00:00.000Z",
  ai,
});

const members = [
  member(LI, { status: "idle", projects: [project("web", "Web")] }),
  member(WANG, { status: "idle", projects: [] }),
];

describe("which project each AI asked for work goes to", () => {
  it("lists each AI the message mentions once, with the projects its owner opened", () => {
    const choices = aiProjectChoices(
      [
        { type: "member", memberId: LI },
        { type: "member-ai", memberId: LI },
        { type: "group-ai" },
        { type: "member-ai", memberId: LI },
        { type: "member-ai", memberId: WANG },
      ],
      group,
      members,
    );
    expect(choices.map((choice) => [choice.key, choice.projects.map((p) => p.id)])).toEqual([
      ["ai:li", ["web"]],
      ["group-ai", ["server", "reports"]],
      ["ai:wang", []],
    ]);
  });

  it("uses the default until the sender picks another, and sends nothing for an AI with none", () => {
    const choices = aiProjectChoices(
      [{ type: "group-ai" }, { type: "member-ai", memberId: WANG }],
      group,
      members,
    );
    expect(chosenProject(choices[0]!, {})?.id).toBe("server");
    const picked = { "group-ai": "reports" as ProjectId };
    expect(chosenProject(choices[0]!, picked)?.id).toBe("reports");
    // A pick the owner no longer offers falls back to the default.
    expect(chosenProject(choices[0]!, { "group-ai": "gone" as ProjectId })?.id).toBe("server");
    expect(aiProjectsToSend(choices, picked)).toEqual([
      { ai: { type: "group-ai" }, projectId: "reports" },
    ]);
  });

  it("names a sent pick while the AI still offers that project", () => {
    expect(
      pickedProjectLabel(
        { ai: { type: "member-ai", memberId: LI }, projectId: "web" as ProjectId },
        group,
        members,
      ),
    ).toBe("Web");
    expect(
      pickedProjectLabel(
        { ai: { type: "group-ai" }, projectId: "gone" as ProjectId },
        group,
        members,
      ),
    ).toBeNull();
  });
});

describe("the projects an AI's owner opens", () => {
  const ids = (values: ReadonlyArray<string>) => values as ReadonlyArray<ProjectId>;

  it("keeps the default first: a new tick goes last", () => {
    expect(toggleProject(ids(["a"]), "b" as ProjectId, true)).toEqual(["a", "b"]);
    expect(toggleProject(ids(["a", "b"]), "a" as ProjectId, false)).toEqual(["b"]);
    expect(toggleProject(ids(["a", "b"]), "b" as ProjectId, true)).toEqual(["a", "b"]);
  });

  it("makes a ticked project the default, and ignores an unticked one", () => {
    expect(makeDefaultProject(ids(["a", "b", "c"]), "c" as ProjectId)).toEqual(["c", "a", "b"]);
    expect(makeDefaultProject(ids(["a"]), "z" as ProjectId)).toEqual(["a"]);
  });
});
