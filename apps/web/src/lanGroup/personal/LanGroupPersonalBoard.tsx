import { AuthOrchestrationOperateScope, type BoardCardId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { SquareKanbanIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { boardPathKey, useBoardUiStore } from "../../components/board/boardUiStore";
import {
  BOARD_COLUMN_DOT,
  useBoardColumnLabels,
} from "../../components/board/useBoardColumnLabels";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { mutateBoard, newBoardCardId, useBoard } from "../../state/board";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { type HandoffMaterial, openPersonalCards, personalCardInput } from "./personalTools.logic";

const CARDS_SHOWN = 6;

/**
 * My own board on this computer, seen from the group: what is open, a way there, and a new card
 * from the group's content. None of it leaves this computer.
 */
export function LanGroupPersonalBoard({ material }: { readonly material: HandoffMaterial }) {
  const gt = useGT();
  const navigate = useNavigate();
  const columnLabels = useBoardColumnLabels();
  const primary = usePrimaryEnvironmentId();
  const board = useBoard();
  const canEdit = useEnvironmentScope(primary, AuthOrchestrationOperateScope);
  const [creating, setCreating] = useState(false);
  if (primary === null || !board.environmentIds.includes(primary)) {
    return (
      <p className="text-xs text-muted-foreground">
        {gt("This computer's board is not available.")}
      </p>
    );
  }
  const cards = openPersonalCards(board.cards, primary, CARDS_SHOWN);
  const openOnBoard = (cardId: BoardCardId | null) => {
    useBoardUiStore
      .getState()
      .openCardDetail(
        boardPathKey(null),
        cardId === null ? null : { environmentId: primary, cardId },
      );
    void navigate({ to: "/board" });
  };
  const draft = personalCardInput(material.title, material.text);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {!board.loaded ? (
        <Spinner size="sm" aria-label={gt("Loading the board")} />
      ) : cards.length === 0 ? (
        <p className="text-xs text-muted-foreground">{gt("Nothing open on your board.")}</p>
      ) : (
        <ul className="flex min-w-0 flex-col">
          {cards.map((card) => (
            <li key={card.id} className="min-w-0">
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                onClick={() => openOnBoard(card.id)}
              >
                <span
                  aria-hidden
                  className={cn("size-2 shrink-0 rounded-full", BOARD_COLUMN_DOT[card.column])}
                />
                <span className="min-w-0 flex-1 truncate text-start">{card.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {columnLabels[card.column]}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" onClick={() => openOnBoard(null)}>
          <SquareKanbanIcon />
          {gt("Open my board")}
        </Button>
        {canEdit && draft !== null ? (
          <Button size="xs" variant="outline" onClick={() => setCreating(true)}>
            <PlusIcon />
            {gt("New task on my board")}
          </Button>
        ) : null}
      </div>
      {creating && draft !== null ? (
        <NewPersonalCardDialog
          initial={draft}
          onClose={() => setCreating(false)}
          onCreated={(cardId) => {
            setCreating(false);
            openOnBoard(cardId);
          }}
        />
      ) : null}
    </div>
  );
}

function NewPersonalCardDialog({
  initial,
  onClose,
  onCreated,
}: {
  readonly initial: { readonly title: string; readonly details: string };
  readonly onClose: () => void;
  readonly onCreated: (cardId: BoardCardId) => void;
}) {
  const gt = useGT();
  const formId = useId();
  const primary = usePrimaryEnvironmentId();
  const [title, setTitle] = useState(initial.title);
  const [details, setDetails] = useState(initial.details);
  const [busy, setBusy] = useState(false);
  const card = personalCardInput(title, details);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (primary === null || card === null || busy) return;
    setBusy(true);
    const cardId = newBoardCardId();
    const created = await mutateBoard(
      primary,
      { type: "card.create", cardId, title: card.title, details: card.details, column: "todo" },
      gt("Could not add the task to your board"),
    );
    setBusy(false);
    if (created) onCreated(cardId);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>New task on my board</T>
          </DialogTitle>
          <DialogDescription>
            {gt("It goes on your own board in to-do. The group does not see it.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel scrollFade={false}>
          <form
            className="flex flex-col gap-4"
            id={formId}
            onSubmit={(event) => void submit(event)}
          >
            <fieldset className="contents" disabled={busy}>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {gt("Title")}
                <Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {gt("Details")}
                <Textarea
                  rows={5}
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                />
              </label>
            </fieldset>
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={busy || card === null}>
            {busy ? <Spinner size="sm" aria-hidden="true" /> : null}
            <T context="button, adds a task to the user's own board">Add task</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
