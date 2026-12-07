import type { LanGroupAiRequest, LanGroupJobDecision, ProjectId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { getLanGroupClient } from "../client/hooks";
import { useLocalProjects } from "../shell/projectBits";

/**
 * The project an accepted request will work in: what it asks for, which the person can change to
 * any project on this computer before accepting.
 */
function RequestProjectPicker({
  request,
  value,
  onChange,
  disabled,
}: {
  readonly request: LanGroupAiRequest;
  readonly value: ProjectId | null;
  readonly onChange: (projectId: ProjectId) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const projects = useLocalProjects();
  const asked = request.project;
  const titles = new Map<string, string>(projects.map((project) => [project.id, project.title]));
  if (asked !== null && !titles.has(asked.id)) titles.set(asked.id, asked.label);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{gt("Works in", { $context: "the project an AI request will work in" })}</span>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next as ProjectId);
        }}
      >
        <SelectTrigger
          size="compact"
          className="w-auto max-w-64 min-w-36"
          aria-label={gt("Project for this request")}
        >
          <SelectValue>
            {(current: string | null) =>
              current === null ? gt("Choose a project") : (titles.get(current) ?? current)
            }
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          {asked !== null && !projects.some((project) => project.id === asked.id) ? (
            <SelectItem value={asked.id}>{asked.label}</SelectItem>
          ) : null}
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.title}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {asked !== null && value !== null && value !== asked.id ? (
        <span>{gt("They asked for {project}", { project: asked.label })}</span>
      ) : null}
    </div>
  );
}

/**
 * Yes or no to a request for my AI, with the project it will work in. Shown in 设置 → 个人 AI and
 * on the task's card in the chat and on the group board, wherever the person meets the request.
 */
export function RequestDecision({
  request,
  note,
}: {
  readonly request: LanGroupAiRequest;
  readonly note?: string;
}) {
  const gt = useGT();
  const [sending, setSending] = useState<LanGroupJobDecision | null>(null);
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const chosen = projectId ?? request.project?.id ?? null;
  const decide = async (decision: LanGroupJobDecision) => {
    setSending(decision);
    try {
      await getLanGroupClient().decidePersonalAi({
        jobId: request.job.id,
        decision,
        ...(decision === "accept" && projectId !== null && projectId !== request.project?.id
          ? { projectId }
          : {}),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not answer the request"),
        description: error instanceof Error ? error.message : undefined,
      });
    }
    setSending(null);
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <RequestProjectPicker
        request={request}
        value={chosen}
        onChange={setProjectId}
        disabled={sending !== null}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {note === undefined ? (
          <span />
        ) : (
          <span className="text-xs text-muted-foreground">{note}</span>
        )}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={sending !== null}
            onClick={() => void decide("decline")}
          >
            <T>Decline</T>
          </Button>
          <Button size="sm" disabled={sending !== null} onClick={() => void decide("accept")}>
            <T>Accept</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
