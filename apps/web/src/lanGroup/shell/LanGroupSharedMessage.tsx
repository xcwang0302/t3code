import type {
  LanGroupAttachment,
  LanGroupId,
  LanGroupRequirement,
  LanGroupShare,
} from "@t3tools/contracts";
import { ArrowUpRightIcon, FilesIcon, MessageSquareIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import type { LanGroupBoardSelection } from "../slots";
import { LanGroupDraftFromShare } from "./LanGroupDraftFromShare";

export function LanGroupSharedMessage({
  groupId,
  attachments,
  share,
  text,
  content,
  files,
  requirements,
  onOpenBoard,
}: {
  readonly groupId: LanGroupId;
  readonly attachments: readonly LanGroupAttachment[];
  readonly share: LanGroupShare;
  readonly text: string;
  readonly content: ReactNode;
  readonly files: ReactNode;
  readonly requirements: readonly LanGroupRequirement[];
  readonly onOpenBoard: ((selection: LanGroupBoardSelection) => void) | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const requirement = share.requirementId
    ? requirements.find((item) => item.id === share.requirementId)
    : undefined;
  const labels = {
    summary: gt("Thread summary"),
    selection: gt("Selected messages"),
    conversation: gt("Full thread"),
    files: gt("Shared files"),
  };
  const Icon = share.kind === "files" ? FilesIcon : MessageSquareIcon;
  const long = text.length > 280 || text.split("\n", 6).length > 5;
  return (
    <section
      aria-label={share.title}
      className="flex w-full max-w-lg min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm leading-relaxed [overflow-wrap:anywhere]"
    >
      <header className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 flex-1 font-medium">{share.title}</h3>
        <span className="text-xs text-muted-foreground">{labels[share.kind]}</span>
      </header>
      {long && !expanded ? (
        <p className="line-clamp-3 whitespace-pre-wrap">{text.trim().slice(0, 260)}…</p>
      ) : (
        content
      )}
      {long ? (
        <div>
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? gt("Hide shared text") : gt("Show shared text")}
          </Button>
        </div>
      ) : null}
      {files}
      {requirement && onOpenBoard ? (
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {gt("Linked requirement")}
          <div className="min-w-0 text-primary">
            <Button
              size="xs"
              variant="link"
              className="max-w-full"
              onClick={() => onOpenBoard({ type: "requirement", requirementId: requirement.id })}
            >
              <span className="truncate">{requirement.title}</span>
              <ArrowUpRightIcon />
            </Button>
          </div>
        </div>
      ) : null}
      <LanGroupDraftFromShare
        title={share.title}
        text={text}
        groupId={groupId}
        attachments={attachments}
      />
    </section>
  );
}
