import { lanGroupRollup, type LanGroupTask } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import { WAITING_SWATCH } from "../../components/board/boardMarks";
import { cn } from "../../lib/utils";
import { LanGroupDelivery } from "../board/LanGroupDelivery";
import { indexTasks, type TaskById } from "../board/lanGroupBoard.logic";
import { AssigneeTag, ChecksMark, PullRequestLink } from "../board/LanGroupTaskMarks";
import {
  GoneNotice,
  LiveNotice,
  LiveTaskRow,
  type LiveViewProps,
  MoreNotice,
  PeriodChip,
  SectionTitle,
  shown,
  StatTiles,
  useFinishTime,
  useLiveWindow,
} from "./LanGroupLiveParts";
import {
  awaitingAcceptance,
  completionBars,
  type CompletionBar,
  finishedIn,
  inWindow,
  liveScope,
  type LiveViewRequest,
  openLoad,
  stuckTasks,
  workloadRows,
} from "./liveView.logic";

type ViewProps = LiveViewProps & { readonly view: LiveViewRequest };

const roundProgress = (task: LanGroupTask) =>
  task.progress?.round === task.round ? task.progress : null;

/** A task's pull request and its checks, when its AI opened one this round. */
function Evidence({ task }: { readonly task: LanGroupTask }) {
  const progress = roundProgress(task);
  if (progress === null || (progress.prUrl === null && progress.checks === "none")) return null;
  return (
    <>
      {progress.prUrl ? (
        <PullRequestLink url={progress.prUrl} title={progress.prTitle} className="max-w-48" />
      ) : null}
      <ChecksMark checks={progress.checks} />
    </>
  );
}

/** What finished, what waits for acceptance and what is stuck, for the view's period. */
export function LanGroupReportView({ groupId, snapshot, view, onOpenBoard, expanded }: ViewProps) {
  const gt = useGT();
  const { now, window } = useLiveWindow(view.period);
  const finishTime = useFinishTime(now);
  const byId = indexTasks(snapshot);
  const scope = liveScope(view, byId);
  if (scope.kind === "gone") return <GoneNotice />;
  const { tasks } = scope;
  if (tasks.length === 0) return <LiveNotice>{gt("No tasks match.")}</LiveNotice>;
  const rollup = lanGroupRollup(tasks, byId);
  const finished = finishedIn(tasks, byId, window);
  const awaiting = awaitingAcceptance(tasks, byId);
  const stuck = stuckTasks(tasks, byId);
  const bars = completionBars(finished, window, now);
  const row = (task: LanGroupTask, aside?: ReactNode) => (
    <LiveTaskRow
      key={task.id}
      task={task}
      byId={byId}
      snapshot={snapshot}
      onOpenBoard={onOpenBoard}
      aside={aside}
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div>
        <PeriodChip period={view.period} />
      </div>
      <StatTiles
        stats={[
          {
            key: "finished",
            label: gt("Finished", { $context: "group tasks done in a report period" }),
            value: finished.length,
            tone: "ok",
          },
          ...(window === null
            ? []
            : [
                {
                  key: "new",
                  label: gt("New", { $context: "group tasks added in a report period" }),
                  value: tasks.filter((task) => inWindow(task.createdAt, window)).length,
                },
              ]),
          {
            key: "doing",
            label: gt("In progress", { $context: "a task's state" }),
            value: rollup.doing,
          },
          {
            key: "review",
            label: gt("To review", { $context: "group board column awaiting acceptance" }),
            value: awaiting.length,
            tone: "pending",
          },
          {
            key: "stuck",
            label: gt("Stuck", { $context: "group tasks that failed or cannot start" }),
            value: stuck.length,
            tone: "risk",
          },
        ]}
      />
      {bars.length > 0 ? <CompletionChart bars={bars} /> : null}
      {stuck.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-0.5">
          <SectionTitle count={stuck.length}>
            {gt("Stuck", { $context: "group tasks that failed or cannot start" })}
          </SectionTitle>
          {shown(stuck, expanded).map((task) => row(task))}
          <MoreNotice hidden={stuck.length - shown(stuck, expanded).length} />
        </section>
      ) : null}
      <section className="flex min-w-0 flex-col gap-0.5">
        <SectionTitle count={finished.length}>
          {gt("Finished", { $context: "group tasks done in a report period" })}
        </SectionTitle>
        {finished.length === 0 ? (
          <LiveNotice>{gt("Nothing finished in this period.")}</LiveNotice>
        ) : (
          shown(finished, expanded).map((task) => (
            <div key={task.id} className="flex min-w-0 flex-col">
              {row(
                task,
                <>
                  {task.completedAt ? (
                    <span className="text-muted-foreground tabular-nums">
                      {finishTime(task.completedAt)}
                    </span>
                  ) : null}
                  {expanded ? null : <Evidence task={task} />}
                </>,
              )}
              {expanded ? (
                <div className="ps-5">
                  <LanGroupDelivery groupId={groupId} task={task} inReview />
                </div>
              ) : null}
            </div>
          ))
        )}
        <MoreNotice hidden={finished.length - shown(finished, expanded).length} />
      </section>
      {awaiting.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-0.5">
          <SectionTitle count={awaiting.length}>{gt("Waiting for acceptance now")}</SectionTitle>
          {shown(awaiting, expanded).map((task) => row(task, <Evidence task={task} />))}
          <MoreNotice hidden={awaiting.length - shown(awaiting, expanded).length} />
        </section>
      ) : null}
    </div>
  );
}

/** Finished tasks per day, or per few days over a long stretch, as bars; at least two. */
function CompletionChart({ bars }: { readonly bars: ReadonlyArray<CompletionBar> }) {
  const gt = useGT();
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" });
  const most = Math.max(1, ...bars.map((bar) => bar.count));
  const days = Math.round((bars[1]!.start - bars[0]!.start) / 86_400_000);
  const label = (bar: CompletionBar) =>
    gt("{date}: {count} finished", { date: day.format(bar.start), count: bar.count });
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <figcaption className="text-2xs text-muted-foreground">
        {gt("{count, plural, =1 {Finished per day} other {Finished per {count} days}}", {
          count: days,
        })}
      </figcaption>
      <div role="img" aria-label={bars.map(label).join(", ")} className="flex h-16 items-end gap-1">
        {bars.map((bar) => (
          <span
            key={bar.start}
            className="flex h-full min-w-1 flex-1 flex-col items-center justify-end gap-0.5"
          >
            {bar.count > 0 ? (
              <span className="text-2xs leading-3 text-muted-foreground tabular-nums">
                {bar.count}
              </span>
            ) : null}
            <span
              className={cn("w-full rounded-t-sm", bar.count > 0 ? "bg-success/70" : "bg-muted")}
              style={{ height: Math.max(3, (bar.count / most) * 48) }}
            />
          </span>
        ))}
      </div>
      <div className="flex justify-between text-2xs text-muted-foreground tabular-nums">
        <span>{day.format(bars[0]!.start)}</span>
        <span>{day.format(bars.at(-1)!.start)}</span>
      </div>
    </figure>
  );
}

const LOAD_PARTS = [
  { key: "doing", className: "bg-info" },
  { key: "waiting", className: "bg-info/40" },
  { key: "blocked", className: WAITING_SWATCH },
  { key: "reviews", className: "bg-warning/70" },
  { key: "delivered", className: "bg-success/40" },
] as const;

/** Who has how much open now, and how much each finished in the period. */
export function LanGroupWorkloadView({ snapshot, view, onOpenBoard, expanded }: ViewProps) {
  const gt = useGT();
  const { window } = useLiveWindow(view.period);
  const byId = indexTasks(snapshot);
  const scope = liveScope(view, byId, { byMember: false });
  if (scope.kind === "gone") return <GoneNotice />;
  const rows = workloadRows(scope.tasks, byId, snapshot.members, window, view.memberId);
  if (rows.length === 0) return <LiveNotice>{gt("No tasks match.")}</LiveNotice>;
  const most = Math.max(1, ...rows.map((row) => openLoad(row) + row.delivered));
  const partLabel = {
    doing: (count: number) => gt("{count} in progress", { count }),
    waiting: (count: number) => gt("{count} to start", { count }),
    blocked: (count: number) => gt("{count} blocked", { count }),
    reviews: (count: number) => gt("{count} reviews to give", { count }),
    delivered: (count: number) => gt("{count} waiting for acceptance", { count }),
  };
  const legend = {
    doing: gt("In progress", { $context: "a task's state" }),
    waiting: gt("To start", { $context: "group tasks no one has started" }),
    blocked: gt("Blocked", { $context: "group tasks that cannot go ahead now" }),
    reviews: gt("Reviews to give"),
    delivered: gt("Waiting for acceptance"),
  };
  const visible = shown(rows, expanded, 5);
  const memberId = view.memberId;
  const theirs =
    memberId === undefined
      ? []
      : scope.tasks.filter(
          (task) =>
            task.assignee.type !== "group-ai" &&
            task.assignee.memberId === memberId &&
            task.column !== "done",
        );
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        <PeriodChip period={view.period} />
        {LOAD_PARTS.map((part) => (
          <span key={part.key} className="flex items-center gap-1">
            <span aria-hidden className={cn("size-2 rounded-full", part.className)} />
            {legend[part.key]}
          </span>
        ))}
      </div>
      <ul className="flex min-w-0 flex-col gap-2">
        {visible.map((row) => {
          const parts = LOAD_PARTS.filter((part) => row[part.key] > 0);
          const summary = parts.map((part) => partLabel[part.key](row[part.key]));
          return (
            <li key={row.key} className="flex min-w-0 flex-col gap-1">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
                <AssigneeTag
                  assignee={row.assignee}
                  members={snapshot.members}
                  me={snapshot.me}
                  className="min-w-0 flex-1 font-medium"
                />
                <span className="text-2xs text-success-foreground tabular-nums">
                  {gt("{count} done", { count: row.done })}
                </span>
              </div>
              <div
                role="img"
                aria-label={summary.length > 0 ? summary.join(", ") : gt("Nothing open")}
                className="flex h-2 min-w-0 gap-0.5 rounded-full bg-muted/60"
              >
                {parts.map((part) => (
                  <span
                    key={part.key}
                    className={cn("h-full rounded-full", part.className)}
                    style={{ width: `${(row[part.key] / most) * 100}%` }}
                  />
                ))}
              </div>
              <p className="truncate text-2xs text-muted-foreground">
                {summary.length > 0 ? summary.join(" · ") : gt("Nothing open")}
              </p>
            </li>
          );
        })}
      </ul>
      <MoreNotice hidden={rows.length - visible.length} />
      {theirs.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-0.5">
          <SectionTitle count={theirs.length}>{gt("Open tasks")}</SectionTitle>
          {shown(theirs, expanded).map((task) => (
            <LiveTaskRow
              key={task.id}
              task={task}
              byId={byId}
              snapshot={snapshot}
              onOpenBoard={onOpenBoard}
            />
          ))}
          <MoreNotice hidden={theirs.length - shown(theirs, expanded).length} />
        </section>
      ) : null}
    </div>
  );
}

/**
 * Delivered work: what waits for acceptance now (the board keeps no time it was delivered), and
 * what was accepted, or done without a review, in the period, with its pull request, checks,
 * summary and files.
 */
export function LanGroupDeliveryView({
  groupId,
  snapshot,
  view,
  onOpenBoard,
  expanded,
}: ViewProps) {
  const gt = useGT();
  const { now, window } = useLiveWindow(view.period);
  const finishTime = useFinishTime(now);
  const byId = indexTasks(snapshot);
  const scope = liveScope(view, byId);
  if (scope.kind === "gone") return <GoneNotice />;
  const awaiting = awaitingAcceptance(scope.tasks, byId);
  const finished = finishedIn(scope.tasks, byId, window);
  const item = (task: LanGroupTask, aside: ReactNode) => (
    <DeliveryItem
      key={task.id}
      task={task}
      byId={byId}
      groupId={groupId}
      snapshot={snapshot}
      onOpenBoard={onOpenBoard}
      aside={aside}
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <section className="flex min-w-0 flex-col gap-1">
        <SectionTitle count={awaiting.length}>{gt("Waiting for acceptance now")}</SectionTitle>
        {awaiting.length === 0 ? (
          <LiveNotice>{gt("Nothing waits for acceptance.")}</LiveNotice>
        ) : (
          shown(awaiting, expanded).map((task) => item(task, null))
        )}
        <MoreNotice hidden={awaiting.length - shown(awaiting, expanded).length} />
      </section>
      <section className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <SectionTitle count={finished.length}>
            {gt("Accepted or done", { $context: "delivered group tasks that are finished" })}
          </SectionTitle>
          <PeriodChip period={view.period} />
        </div>
        {finished.length === 0 ? (
          <LiveNotice>{gt("Nothing finished in this period.")}</LiveNotice>
        ) : (
          shown(finished, expanded).map((task) =>
            item(
              task,
              task.completedAt ? (
                <span className="text-muted-foreground tabular-nums">
                  {finishTime(task.completedAt)}
                </span>
              ) : null,
            ),
          )
        )}
        <MoreNotice hidden={finished.length - shown(finished, expanded).length} />
      </section>
    </div>
  );
}

function DeliveryItem({
  task,
  byId,
  groupId,
  snapshot,
  onOpenBoard,
  aside,
}: Omit<LiveViewProps, "expanded"> & {
  readonly task: LanGroupTask;
  readonly byId: TaskById;
  readonly aside: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border/60 px-1.5 py-1">
      <LiveTaskRow
        task={task}
        byId={byId}
        snapshot={snapshot}
        onOpenBoard={onOpenBoard}
        aside={aside}
      />
      <div className="ps-5">
        <LanGroupDelivery groupId={groupId} task={task} inReview />
      </div>
    </div>
  );
}
