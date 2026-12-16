import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "../../components/ui/menu";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { getLanGroupClient } from "../client/hooks";
import { toastLanGroupFailure } from "./feedback";

type SharedText = { readonly title: string; readonly text: string };

function DraftProjects({ title, text }: SharedText) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === primary && !project.isScratch && project.archivedAt == null,
  );
  const openDraft = useNewThreadHandler();
  return (
    <MenuGroup>
      <MenuGroupLabel>{gt("Open this text as a draft in…")}</MenuGroupLabel>
      {projects.length === 0 && <MenuItem disabled>{gt("No projects available")}</MenuItem>}
      {projects.map((project) => (
        <MenuItem
          key={project.id}
          onClick={() => {
            const prompt = `${title}\n\n${text}`.replace(/^/gm, "> ") + "\n\n";
            void openDraft(scopeProjectRef(project.environmentId, project.id), { prompt }).catch(
              (error: unknown) => toastLanGroupFailure(gt("Could not open the draft"), error),
            );
          }}
        >
          {project.title}
        </MenuItem>
      ))}
    </MenuGroup>
  );
}

export function LanGroupDraftFromShare(props: SharedText) {
  const gt = useGT();
  if (getLanGroupClient().kind !== "rpc") return null;
  return (
    <div>
      <Menu>
        <MenuTrigger render={<Button variant="ghost-muted" size="xs" />}>
          <MessageSquarePlusIcon />
          {gt("Continue in a new thread")}
        </MenuTrigger>
        <MenuPopup align="start">
          <DraftProjects {...props} />
        </MenuPopup>
      </Menu>
    </div>
  );
}
