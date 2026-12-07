import type {
  LanGroupAiProject,
  LanGroupAiRef,
  LanGroupInfo,
  LanGroupMember,
  LanGroupMention,
  LanGroupProjectRef,
  ProjectId,
} from "@t3tools/contracts";

/** One AI a draft message asks for work, and the projects its owner opened to the group. */
export interface AiProjectChoice {
  readonly key: string;
  readonly ai: LanGroupAiRef;
  /** The default first. Empty: the owner opened none, so the job waits. */
  readonly projects: ReadonlyArray<LanGroupProjectRef>;
}

const aiKey = (ai: LanGroupAiRef) => (ai.type === "group-ai" ? "group-ai" : `ai:${ai.memberId}`);

/** The AIs the mentions ask for work, once each in the order mentioned. */
export function aiProjectChoices(
  mentions: ReadonlyArray<LanGroupMention>,
  group: LanGroupInfo,
  members: ReadonlyArray<LanGroupMember>,
): ReadonlyArray<AiProjectChoice> {
  const choices = new Map<string, AiProjectChoice>();
  for (const mention of mentions) {
    if (mention.type === "member") continue;
    const ai: LanGroupAiRef =
      mention.type === "group-ai"
        ? { type: "group-ai" }
        : { type: "member-ai", memberId: mention.memberId };
    const key = aiKey(ai);
    if (choices.has(key)) continue;
    const projects =
      ai.type === "group-ai"
        ? group.groupAi.projects
        : (members.find((member) => member.id === ai.memberId)?.ai?.projects ?? []);
    choices.set(key, { key, ai, projects });
  }
  return [...choices.values()];
}

/** The project picked for an AI: the sender's pick while it is still offered, else the default. */
export function chosenProject(
  choice: AiProjectChoice,
  picked: Readonly<Record<string, ProjectId>>,
): LanGroupProjectRef | null {
  const wanted = picked[choice.key];
  return choice.projects.find((project) => project.id === wanted) ?? choice.projects[0] ?? null;
}

/** What `message.send` carries: a project for each AI that has one to work in. */
export function aiProjectsToSend(
  choices: ReadonlyArray<AiProjectChoice>,
  picked: Readonly<Record<string, ProjectId>>,
): ReadonlyArray<LanGroupAiProject> {
  return choices.flatMap((choice) => {
    const project = chosenProject(choice, picked);
    return project === null ? [] : [{ ai: choice.ai, projectId: project.id }];
  });
}

/** The label of the project a sent message picked for an AI, when the AI still offers it. */
export function pickedProjectLabel(
  pick: LanGroupAiProject,
  group: LanGroupInfo,
  members: ReadonlyArray<LanGroupMember>,
): string | null {
  const projects =
    pick.ai.type === "group-ai"
      ? group.groupAi.projects
      : (members.find((member) => pick.ai.type === "member-ai" && member.id === pick.ai.memberId)
          ?.ai?.projects ?? []);
  return projects.find((project) => project.id === pick.projectId)?.label ?? null;
}

/** Ticks or unticks a project; a newly ticked one goes last, so the default stays first. */
export function toggleProject(
  selected: ReadonlyArray<ProjectId>,
  projectId: ProjectId,
  on: boolean,
): ReadonlyArray<ProjectId> {
  const rest = selected.filter((id) => id !== projectId);
  return on ? [...rest, projectId] : rest;
}

/** Makes a ticked project the default: the first one. */
export function makeDefaultProject(
  selected: ReadonlyArray<ProjectId>,
  projectId: ProjectId,
): ReadonlyArray<ProjectId> {
  return selected.includes(projectId)
    ? [projectId, ...selected.filter((id) => id !== projectId)]
    : selected;
}
