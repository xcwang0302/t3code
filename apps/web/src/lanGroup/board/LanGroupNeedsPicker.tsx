import type { LanGroupMember, LanGroupMemberId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { LanGroupBoardCard } from "./LanGroupBoardCard";
import type { BoardCard, OpenReview, TaskById } from "./lanGroupBoard.logic";

export const boardCardId = (card: BoardCard) =>
  card.type === "task" ? card.task.id : card.requirement.id;

/**
 * The open requirement's title, which lists every requirement and standalone task on the board
 * to switch to, as the board's cards: progress, and what each waits on most.
 */
export function LanGroupNeedsPicker({
  title,
  cards,
  openId,
  cardReviews,
  showReviews,
  byId,
  members,
  me,
  ownerId,
  onPick,
  onReview,
}: {
  readonly title: string;
  /** The cards the filter lets through. */
  readonly cards: ReadonlyArray<BoardCard>;
  readonly openId: string | null;
  readonly cardReviews: ReadonlyMap<string, ReadonlyArray<OpenReview>>;
  readonly showReviews: boolean;
  readonly byId: TaskById;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
  readonly ownerId: LanGroupMemberId;
  readonly onPick: (card: BoardCard) => void;
  readonly onReview: (unit: OpenReview) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const active = cards.filter((card) => card.rollup.column !== "done");
  const done = cards.filter((card) => card.rollup.column === "done");
  const face = (card: BoardCard) => (
    <LanGroupBoardCard
      key={boardCardId(card)}
      card={card}
      reviews={cardReviews.get(boardCardId(card)) ?? []}
      showReviews={showReviews}
      onReview={(unit) => {
        setOpen(false);
        onReview(unit);
      }}
      byId={byId}
      members={members}
      me={me}
      ownerId={ownerId}
      selected={boardCardId(card) === openId}
      onOpen={() => {
        setOpen(false);
        onPick(card);
      }}
    />
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={gt("{title}, switch requirement", { title })}
        render={
          // The page's title opens the picker, so it reads as a title rather than a button.
          <button
            type="button"
            className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <span className="min-w-0 wrap-anywhere">{title}</span>
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg" padding="compact">
        <div className="flex max-h-[min(32rem,70vh)] flex-col gap-1.5 overflow-y-auto">
          {active.length === 0 && done.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {gt("Nothing matches this filter.")}
            </p>
          ) : null}
          {active.map(face)}
          {done.length > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              aria-expanded={showDone}
              onClick={() => setShowDone(!showDone)}
            >
              {showDone ? gt("Hide completed cards") : gt("Show completed cards")}
            </Button>
          ) : null}
          {showDone ? done.map(face) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
