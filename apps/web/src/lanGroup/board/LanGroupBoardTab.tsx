import type { LanGroupAiRequest, LanGroupSnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArchiveIcon, FolderGit2Icon, LayersIcon, ListTodoIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { FilterChip } from "../../components/board/boardMarks";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import type { LanGroupBoardTabProps } from "../slots";
import { LanGroupArchivedList } from "./LanGroupArchivedList";
import {
  archivedEntries,
  type BoardCard,
  boardCards,
  reviewsByCard,
  cardIsMine,
  indexTasks,
  myReviews,
  reviewSelection,
  taskNumbers,
} from "./lanGroupBoard.logic";
import { usePendingAiRequests } from "./localAi";
import { selectionCardId } from "./lanGroupNeeds.logic";
import { boardCardId, LanGroupNeedsPicker } from "./LanGroupNeedsPicker";
import { LanGroupNeedsView } from "./LanGroupNeedsView";
import { LanGroupNewTaskDialog } from "./LanGroupNewTaskDialog";
import { LanGroupRequirementDetail } from "./LanGroupRequirementDetail";
import { LanGroupRequirementDialog } from "./LanGroupRequirementDialog";
import { LanGroupTaskDetail } from "./LanGroupTaskDetail";
import { LanGroupWholeReview } from "./LanGroupWholeReview";

function deriveBoard({ tasks, requirements, members }: LanGroupSnapshot) {
  const byId = indexTasks({ tasks, requirements, members });
  const archived = archivedEntries(byId);
  return {
    byId,
    cards: boardCards(byId),
    numbers: taskNumbers(tasks),
    archivedCount: archived.requirements.length + archived.tasks.length,
  };
}

const boardCache = new WeakMap<
  LanGroupSnapshot["tasks"],
  {
    requirements: LanGroupSnapshot["requirements"];
    members: LanGroupSnapshot["members"];
    board: ReturnType<typeof deriveBoard>;
  }
>();

function readBoard(snapshot: LanGroupSnapshot) {
  const { tasks, requirements, members } = snapshot;
  const cached = boardCache.get(tasks);
  if (cached && cached.requirements === requirements && cached.members === members)
    return cached.board;
  const board = deriveBoard(snapshot);
  boardCache.set(tasks, { requirements, members, board });
  return board;
}

const reviewCache = new WeakMap<
  ReturnType<typeof indexTasks>,
  {
    me: LanGroupSnapshot["me"];
    ownerId: LanGroupSnapshot["me"];
    pending: ReadonlyArray<LanGroupAiRequest>;
    reviews: ReturnType<typeof myReviews>;
    cardReviews: ReturnType<typeof reviewsByCard>;
  }
>();
function readReviews(
  byId: ReturnType<typeof indexTasks>,
  me: LanGroupSnapshot["me"],
  ownerId: LanGroupSnapshot["me"],
  pending: ReadonlyArray<LanGroupAiRequest>,
) {
  const cached = reviewCache.get(byId);
  if (cached && cached.me === me && cached.ownerId === ownerId && cached.pending === pending)
    return cached;
  const reviews = myReviews(byId, me, ownerId, pending);
  const result = { me, ownerId, pending, reviews, cardReviews: reviewsByCard(reviews, byId) };
  reviewCache.set(byId, result);
  return result;
}

type BoardFilter = "all" | "mine" | "review";

/**
 * Board line ③: the group's needs page. One requirement at a time, picked from its title: its
 * progress and what it waits on, then its tasks, its sub-requirements as a tree or a flow, or the
 * standalone tasks. Filters for mine and my reviews narrow the picker; a task, a requirement or a
 * whole review opens on the right.
 */
export function LanGroupBoardTab({ groupId, view, selected, onSelect }: LanGroupBoardTabProps) {
  const gt = useGT();
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [showArchive, setShowArchive] = useState(false);
  if (showArchive && selected !== null) setShowArchive(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [creating, setCreating] = useState<"task" | "requirement" | null>(null);
  const pending = usePendingAiRequests();
  const snapshot = view.snapshot;
  if (snapshot === null) {
    return <p className="p-4 text-xs text-muted-foreground">{gt("Loading the group board…")}</p>;
  }
  const { members, me } = snapshot;
  const { byId, cards, numbers, archivedCount } = readBoard(snapshot);
  // What opens from elsewhere, e.g. a task from the chat, also opens its requirement here.
  const fromSelection = selectionCardId(selected, byId);
  if (fromSelection !== null && fromSelection !== picked) setPicked(fromSelection);
  const { reviews, cardReviews } = readReviews(byId, me, snapshot.group.ownerMemberId, pending);
  const visible = cards.filter((card) =>
    filter === "mine"
      ? cardIsMine(card, me)
      : filter === "review"
        ? cardReviews.has(boardCardId(card))
        : true,
  );
  const projectLabel = snapshot.group.groupAi.projectLabel;
  const ownerId = snapshot.group.ownerMemberId;
  // What is open on the right wins; then the last pick while the filter lets it through.
  const current =
    cards.find((card) => boardCardId(card) === fromSelection) ??
    visible.find((card) => boardCardId(card) === picked) ??
    visible.find((card) => card.rollup.column !== "done") ??
    visible[0] ??
    cards.find((card) => boardCardId(card) === picked) ??
    cards[0] ??
    null;
  const standalone = cards.flatMap((card) =>
    card.type === "task" && (card === current || visible.includes(card)) ? [card.task] : [],
  );

  const selectedTask = selected?.type === "task" ? (byId.tasks.get(selected.taskId) ?? null) : null;
  const selectedRequirement =
    selected !== null && selected.type !== "task"
      ? (byId.requirements.get(selected.requirementId) ?? null)
      : null;

  const pick = (card: BoardCard) => {
    setPicked(boardCardId(card));
    const mine = cardReviews.get(boardCardId(card))?.[0];
    if (filter === "review" && mine !== undefined) onSelect(reviewSelection(mine));
    else if (card.type === "task") onSelect({ type: "task", taskId: card.task.id });
    else onSelect(null);
  };

  const detail = () => {
    if (selected === null) return null;
    if (selected.type === "task") {
      return selectedTask === null ? null : (
        <LanGroupTaskDetail
          key={selectedTask.id}
          groupId={groupId}
          task={selectedTask}
          context={{ byId, numbers, members, me }}
          snapshot={snapshot}
          onSelect={onSelect}
        />
      );
    }
    if (selectedRequirement === null) return null;
    return selected.type === "review" ? (
      <LanGroupWholeReview
        key={`review:${selectedRequirement.id}`}
        groupId={groupId}
        requirement={selectedRequirement}
        snapshot={snapshot}
        byId={byId}
        onSelect={onSelect}
      />
    ) : (
      <LanGroupRequirementDetail
        key={selectedRequirement.id}
        groupId={groupId}
        requirement={selectedRequirement}
        snapshot={snapshot}
        byId={byId}
        onSelect={onSelect}
      />
    );
  };
  const panel = detail();

  return (
    <div className="@container relative flex min-h-0 min-w-0 flex-1 gap-2 p-4">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
            {gt("All", { $context: "group board filter showing every card" })}
          </FilterChip>
          <FilterChip active={filter === "mine"} onClick={() => setFilter("mine")}>
            {gt("Mine", { $context: "group board filter: cards I ask for or work on" })}
          </FilterChip>
          <FilterChip active={filter === "review"} onClick={() => setFilter("review")}>
            {gt("For my review", { $context: "group board filter: work waiting for my review" })}
            {reviews.length > 0 ? (
              <span className="tabular-nums text-muted-foreground">{reviews.length}</span>
            ) : null}
          </FilterChip>
          <span className="flex-1" />
          {projectLabel !== null ? (
            <span className="hidden min-w-0 items-center gap-1 text-xs text-muted-foreground @lg:flex">
              <FolderGit2Icon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{projectLabel}</span>
            </span>
          ) : null}
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="outline" />}>
              <PlusIcon />
              {gt("New", { $context: "button, adds a task or requirement to the group board" })}
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => setCreating("task")}>
                <ListTodoIcon />
                {gt("Task…", { $context: "menu item, adds a group task" })}
              </MenuItem>
              <MenuItem onClick={() => setCreating("requirement")}>
                <LayersIcon />
                {gt("Requirement…", { $context: "menu item, adds a group requirement" })}
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        {showArchive ? (
          <LanGroupArchivedList
            groupId={groupId}
            byId={byId}
            me={me}
            ownerId={ownerId}
            onBack={() => setShowArchive(false)}
          />
        ) : current === null ? (
          <p className="text-xs text-muted-foreground">
            {gt("Nothing on the group board yet. Add a requirement or a task to start.")}
          </p>
        ) : (
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pb-4">
            <LanGroupNeedsView
              card={current}
              standalone={standalone}
              picker={
                <LanGroupNeedsPicker
                  title={
                    current.type === "task"
                      ? gt("Standalone tasks", { $context: "group tasks outside any requirement" })
                      : current.requirement.title
                  }
                  cards={visible}
                  openId={boardCardId(current)}
                  cardReviews={cardReviews}
                  showReviews={filter === "review"}
                  byId={byId}
                  members={members}
                  me={me}
                  ownerId={ownerId}
                  onPick={pick}
                  onReview={(unit) => onSelect(reviewSelection(unit))}
                />
              }
              snapshot={snapshot}
              byId={byId}
              reviews={cardReviews.get(boardCardId(current)) ?? []}
              showReviews={filter === "review"}
              selected={selected}
              onSelect={onSelect}
            />
          </div>
        )}

        {showArchive || archivedCount === 0 ? null : (
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              setShowArchive(true);
            }}
            className="flex cursor-pointer items-center gap-1 self-start px-1 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
          >
            <ArchiveIcon aria-hidden className="size-3" />
            {gt("Archived ({count})", { count: archivedCount, $context: "group board footer" })}
          </button>
        )}
      </div>
      {panel !== null && !showArchive ? (
        <aside
          aria-label={gt("Details", { $context: "the group board's right panel" })}
          className="absolute inset-y-4 right-4 z-10 flex w-[min(28rem,100cqw)] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl @min-[44rem]:static @min-[44rem]:shadow-none"
        >
          {panel}
        </aside>
      ) : null}
      {creating === "task" ? (
        <LanGroupNewTaskDialog
          groupId={groupId}
          snapshot={snapshot}
          onClose={() => setCreating(null)}
          onCreated={(taskId) => onSelect({ type: "task", taskId })}
        />
      ) : null}
      {creating === "requirement" ? (
        <LanGroupRequirementDialog
          groupId={groupId}
          snapshot={snapshot}
          onClose={() => setCreating(null)}
          onCreated={(requirementId) => onSelect({ type: "requirement", requirementId })}
        />
      ) : null}
    </div>
  );
}
