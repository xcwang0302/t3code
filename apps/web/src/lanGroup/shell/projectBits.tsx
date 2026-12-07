import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ProjectId } from "@t3tools/contracts";
import { FolderIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { cn } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { makeDefaultProject, toggleProject } from "./projects.logic";

/** This computer's own projects an AI here can work in. */
export function useLocalProjects(): ReadonlyArray<EnvironmentProject> {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return useProjects().filter(
    (project) =>
      project.environmentId === primaryEnvironmentId &&
      project.isScratch !== true &&
      (project.archivedAt ?? null) === null,
  );
}

/**
 * The projects opened to a group, ticked from this computer's projects. The first ticked one is
 * the default; another one can be made the default.
 */
export function ProjectChecklist({
  projects,
  selected,
  onChange,
  disabled = false,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selected: ReadonlyArray<ProjectId>;
  readonly onChange: (next: ReadonlyArray<ProjectId>) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const known = new Set<string>(projects.map((project) => project.id));
  // Ticked projects this computer no longer has stay listed, so they can be unticked.
  const missing = selected.filter((id) => !known.has(id));
  if (projects.length === 0 && missing.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>This computer has no projects yet. Add one first.</T>
      </p>
    );
  }
  const row = (id: ProjectId, title: string, gone: boolean) => {
    const checked = selected.includes(id);
    const isDefault = selected[0] === id;
    return (
      <li key={id} className="flex min-h-8 items-center gap-2 text-sm">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
          <Checkbox
            checked={checked}
            disabled={disabled}
            onCheckedChange={(next) => onChange(toggleProject(selected, id, next === true))}
          />
          <span className={cn("min-w-0 truncate", gone && "text-muted-foreground")}>
            {gone ? gt("A project not on this computer") : title}
          </span>
        </label>
        {isDefault ? (
          <Badge variant="secondary" size="sm">
            {gt("Default", { $context: "the project used when none is picked" })}
          </Badge>
        ) : checked ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={disabled}
            onClick={() => onChange(makeDefaultProject(selected, id))}
          >
            <T>Make default</T>
          </Button>
        ) : null}
      </li>
    );
  };
  return (
    <ul className="flex flex-col">
      {projects.map((project) => row(project.id, project.title, false))}
      {missing.map((id) => row(id, id, true))}
    </ul>
  );
}

/** Which project an AI task works in. */
export function ProjectTag({ label, className }: { label: string; className?: string }) {
  const gt = useGT();
  return (
    <span
      className={cn("flex min-w-0 items-center gap-1 text-xs text-muted-foreground", className)}
      aria-label={gt("Project: {name}", { name: label })}
    >
      <FolderIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}
