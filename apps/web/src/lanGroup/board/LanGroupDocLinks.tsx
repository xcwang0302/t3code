import {
  type LanGroupDocLink,
  type LanGroupDocLinkTarget,
  type LanGroupId,
  lanGroupInheritedDocLinks,
  type LanGroupInheritedDocLink,
  type LanGroupMember,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FileTextIcon, PlusIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { sendLanGroupCommand } from "../client/hooks";
import { isDocUrl, type TaskById } from "./lanGroupBoard.logic";

/**
 * A requirement's or task's documents: those of what it sits under first, labelled with where
 * they come from, then its own, which whoever may edit it adds and removes. A click opens the
 * document in a new window.
 */
export function LanGroupDocLinks({
  groupId,
  target,
  byId,
  members,
  editable,
}: {
  readonly groupId: LanGroupId;
  readonly target: LanGroupDocLinkTarget;
  readonly byId: TaskById;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly editable: boolean;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const own =
    (target.type === "task"
      ? byId.tasks.get(target.taskId)?.docLinks
      : byId.requirements.get(target.requirementId)?.docLinks) ?? [];
  const inherited = lanGroupInheritedDocLinks(target, byId);
  const nameOf = (link: LanGroupDocLink) =>
    members.find((member) => member.id === link.maintainerId)?.name ?? null;

  const fromLabel = ({ from }: LanGroupInheritedDocLink) => {
    if (from.type === "task") {
      return gt("From “{title}”", { title: byId.tasks.get(from.taskId)?.title ?? "" });
    }
    return byId.requirements.get(from.requirementId)?.parentId != null
      ? gt("From the sub-requirement", { $context: "a document a task gets from above it" })
      : gt("From the requirement", { $context: "a document a task gets from above it" });
  };

  const run = async (work: () => Promise<unknown>) => {
    setSaving(true);
    setFailure(null);
    const result = await work().then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    setSaving(false);
    setFailure(result);
    return result === null;
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === "" || !isDocUrl(url.trim())) return;
    const added = await run(() =>
      sendLanGroupCommand(groupId, {
        type: "docLink.add",
        target,
        title: title.trim(),
        url: url.trim(),
      }),
    );
    if (!added) return;
    setAdding(false);
    setTitle("");
    setUrl("");
  };

  const rows = [
    ...inherited.map((entry) => ({ link: entry.link, note: fromLabel(entry), removable: false })),
    ...own.map((link) => ({ link, note: nameOf(link), removable: editable })),
  ];

  if (!editable && rows.length === 0) return null;
  return (
    <section className="mt-4 flex flex-col items-start gap-1.5">
      {rows.length > 0 ? (
        <details className="w-full" open={editable}>
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
            {gt("Documents", { $context: "links to documents a group requirement or task uses" })}
          </summary>
          <ul className="mt-1.5 flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {rows.map(({ link, note, removable }) => (
              <li key={link.id} className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 text-sm">
                <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 truncate outline-none hover:underline focus-visible:underline"
                >
                  {link.title}
                </a>
                {note !== null ? (
                  <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
                ) : null}
                {removable ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={saving}
                    aria-label={gt("Remove the link “{title}”", { title: link.title })}
                    onClick={() =>
                      void run(() =>
                        sendLanGroupCommand(groupId, {
                          type: "docLink.remove",
                          target,
                          docLinkId: link.id,
                        }),
                      )
                    }
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {editable && !adding ? (
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <PlusIcon />
          {gt("Add link", { $context: "adds a document link" })}
        </Button>
      ) : null}
      {editable && adding ? (
        <form className="flex w-full flex-col gap-1.5" onSubmit={add}>
          <Input
            size="sm"
            autoFocus
            value={title}
            aria-label={gt("Document title")}
            placeholder={gt("Title", { $context: "a document link's title" })}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Input
            size="sm"
            value={url}
            aria-label={gt("Document link")}
            placeholder="https://"
            onChange={(event) => setUrl(event.target.value)}
          />
          <div className="flex items-center gap-1.5">
            <Button
              type="submit"
              size="xs"
              disabled={saving || title.trim() === "" || !isDocUrl(url.trim())}
            >
              {gt("Add", { $context: "adds a document link" })}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(false)}>
              {gt("Cancel")}
            </Button>
          </div>
        </form>
      ) : null}
      {failure !== null ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
