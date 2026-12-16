import type { LanGroupId, LanGroupTask } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { cn } from "../../lib/utils";
import { LanGroupMessageFiles } from "../shell/LanGroupFiles";
import { ChecksMark, PullRequestLink, StageChip } from "./LanGroupTaskMarks";

export function LanGroupDelivery({
  groupId,
  task,
  inReview = false,
}: {
  readonly groupId: LanGroupId;
  readonly task: LanGroupTask;
  readonly inReview?: boolean;
}) {
  const gt = useGT();
  const progress = task.progress?.round === task.round ? task.progress : null;
  const failed = progress?.stage === "failed" || progress?.stage === "declined";
  const problem = failed || progress?.checks === "failing";
  const criteria = inReview || task.column === "review" ? task.acceptanceCriteria : [];
  const links = inReview ? task.docLinks : [];
  const hasDetails =
    criteria.length > 0 ||
    links.length > 0 ||
    progress?.summary?.trim() ||
    progress?.branch ||
    (progress && progress.screenshots.length > 0);
  const showStage =
    progress && (failed || (!inReview && task.column !== "done" && task.column !== "review"));
  const showChecks = progress && (progress.prUrl || progress.checks !== "none");
  if (!showStage && !showChecks && !hasDetails) return null;

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 text-xs",
        !inReview && "mt-3",
        problem && "rounded-md border border-destructive/30 bg-destructive/5 p-2",
      )}
    >
      {showStage ? (
        <div>
          <StageChip stage={progress.stage} />
        </div>
      ) : null}
      {showChecks ? (
        <div className="flex min-w-0 items-center justify-between gap-2">
          {progress.prUrl ? (
            <PullRequestLink url={progress.prUrl} title={progress.prTitle} />
          ) : null}
          <ChecksMark checks={progress.checks} withLabel />
        </div>
      ) : null}
      {hasDetails ? (
        <Collapsible key={`${task.round}:${problem}`} defaultOpen={problem}>
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className="group flex items-center gap-1 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <ChevronRightIcon aria-hidden className="size-3 group-aria-expanded:rotate-90" />
            {inReview || task.column === "review" ? gt("Delivery details") : gt("What the AI did")}
          </CollapsibleTrigger>
          <CollapsiblePanel animate={false}>
            <div className="flex min-w-0 flex-col gap-1.5 pt-1.5 wrap-anywhere">
              {criteria.length > 0 ? (
                <div>
                  <p className="font-medium">{gt("Done when")}</p>
                  <ul className="list-disc pl-4 leading-5">
                    {criteria.map((criterion) => (
                      <li key={criterion}>{criterion}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {progress?.summary?.trim() ? (
                <p className="text-sm leading-6 whitespace-pre-wrap">{progress.summary}</p>
              ) : null}
              {progress?.branch ? (
                <code className="text-2xs text-muted-foreground">{progress.branch}</code>
              ) : null}
              {progress && progress.screenshots.length > 0 ? (
                <LanGroupMessageFiles groupId={groupId} attachments={progress.screenshots} />
              ) : null}
              {links.map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-center gap-1.5 outline-none hover:underline focus-visible:underline"
                >
                  <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />
                  <span className="truncate">{link.title}</span>
                </a>
              ))}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </div>
  );
}
