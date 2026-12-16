import { lanGroupReviewUnit, type LanGroupMember, type LanGroupMemberId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import {
  BoardCardFrame,
  BoardCardTaskRow,
  BoardCardTitle,
} from "../../components/board/BoardCardItem";
import { type BoardCard, nextStep, type OpenReview, type TaskById } from "./lanGroupBoard.logic";
import {
  NextStepNote,
  RequirementProgress,
  useAssigneeName,
  useStuckText,
  useWaitLabel,
} from "./LanGroupTaskMarks";

interface CardNextProps {
  readonly card: BoardCard;
  readonly byId: TaskById;
  readonly members: ReadonlyArray<LanGroupMember>;
  readonly me: LanGroupMemberId;
  readonly ownerId: LanGroupMemberId;
  readonly reviews: ReadonlyArray<OpenReview>;
  readonly showReviews: boolean;
  readonly onReview: (unit: OpenReview) => void;
  readonly onOpen: () => void;
}

/** A card face in the requirement picker: its title, progress, and what it waits on most. */
export function LanGroupBoardCard({
  selected,
  ...props
}: CardNextProps & { readonly selected: boolean }) {
  const { card, onOpen } = props;
  const done = card.rollup.column === "done";
  const title = card.type === "requirement" ? card.requirement.title : card.task.title;
  return (
    <BoardCardFrame onOpen={onOpen} done={done} selected={selected}>
      <div className="flex min-w-0">
        <BoardCardTitle done={done}>{title}</BoardCardTitle>
      </div>
      {card.type === "requirement" ? <RequirementProgress rollup={card.rollup} /> : null}
      <LanGroupCardNext {...props} />
    </BoardCardFrame>
  );
}

/**
 * What a card waits on most, in one line: what is stuck, my reviews, or who acts next. With
 * `showReviews`, one row per review of mine instead.
 */
export function LanGroupCardNext({
  card,
  byId,
  members,
  me,
  ownerId,
  onOpen,
  reviews,
  showReviews,
  onReview,
}: CardNextProps) {
  const gt = useGT();
  const nameOf = useAssigneeName(members);
  const stuckText = useStuckText(members, byId);
  const waitLabel = useWaitLabel(byId);
  const { rollup } = card;
  const done = rollup.column === "done";
  const waiting = rollup.waitingOn;

  const next = () => {
    if (showReviews) {
      return reviews.map((unit) => {
        const subject =
          unit.type === "task"
            ? byId.tasks.get(unit.taskId)
            : byId.requirements.get(unit.requirementId);
        return subject ? (
          <BoardCardTaskRow
            key={subject.id}
            state="ready"
            title={subject.title}
            onOpen={() => onReview(unit)}
          />
        ) : null;
      });
    }
    if (waiting?.type === "blocked") {
      return (
        <span className="wrap-anywhere text-xs text-destructive-foreground">
          {stuckText(waiting)}
        </span>
      );
    }
    const mine = reviews[0];
    if (mine !== undefined) {
      return (
        <BoardCardTaskRow
          state="ready"
          title={
            reviews.length === 1
              ? gt("Waits for your review")
              : gt("{count} reviews waiting for you", { count: reviews.length })
          }
          onOpen={() => onReview(mine)}
        />
      );
    }
    if (waiting === null) {
      const pending =
        card.type === "task" ? card.task : card.tasks.find((task) => task.column === "review");
      return pending && !done ? (
        <NextStepNote step={nextStep(pending, byId, ownerId)} members={members} me={me} />
      ) : null;
    }
    if (waiting.type === "review") {
      const task = byId.tasks.get(waiting.taskId);
      const unit = task && lanGroupReviewUnit(task, byId);
      return (
        <BoardCardTaskRow
          state="ready"
          title={gt("Waits for {name}'s review", { name: nameOf(waiting.by) })}
          onOpen={() => (unit && unit.type !== "none" ? onReview(unit) : onOpen())}
        />
      );
    }
    if (waiting.type === "accept") {
      const task = byId.tasks.get(waiting.taskId);
      const step = task && nextStep(task, byId, ownerId);
      if (step?.kind === "approve") {
        return <NextStepNote step={step} members={members} me={me} />;
      }
    }
    return (
      <span className="wrap-anywhere text-xs text-muted-foreground">
        {waiting.type === "waits"
          ? waitLabel(waiting.on)
          : waiting.type === "accept" && waiting.by.type !== "member"
            ? gt("Waiting for {name} to accept it", { name: nameOf(waiting.by) })
            : gt("Waiting for {name} to deliver", { name: nameOf(waiting.by) })}
      </span>
    );
  };

  return next();
}
