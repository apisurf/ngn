// Overview: the scheduler at a glance, read top to bottom as three questions.
//
//   Is anything wrong?   a one-line verdict over the last day in numbers, then
//                        what needs attention: tasks whose latest run failed,
//                        and locks a stopped process left behind, each with
//                        what to look at next
//   What runs here?      every scheduled task, one row each: its schedule, its
//                        latest outcomes as a strip, when it last ran
//   How did today go?    runs per hour over the last day
//
// What one run did is a click away, in Runs or on the task; it is not
// repeated here.

import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import type * as React from "react";
import { css, cx } from "styled-system/css";
import { ActivityChart, OutcomeStrip } from "~/components/charts";
import {
  IconCheckCircle,
  IconChevronRight,
  IconClock,
  IconLock,
  IconXCircle,
} from "~/components/icons";
import {
  Card,
  Empty,
  toneText,
  mono,
  pagePad,
  Pill,
  scrollPane,
  SectionTitle,
  Stat,
  table,
  truncate,
  visuallyHidden,
} from "~/components/primitives";
import { useUnreadable } from "~/components/states";
import { formatAgo, formatCount, formatDateTime, formatMs, formatSpan, plural } from "~/lib/format";
import type { Tone, VerdictInput } from "~/lib/ngn";
import { circuitOpen, describeTask, nextRunWords, verdict } from "~/lib/ngn";
import { useNow } from "~/lib/prefs";
import type { ActivityBucket, LockRow, OverviewTask, StalledItem, TaskItem } from "~/server/api";
import { getOverview } from "~/server/api";

const root = getRouteApi("__root__");

export const Route = createFileRoute("/overview")({
  loader: () => getOverview(),
  staleTime: 0,
  component: OverviewPage,
});

/** Runs in each task's strip; the server sends at most this many. */
const STRIP_SLOTS = 24;

/** How ngn names the lock it keeps for each task, so it never runs beside itself. */
const TASK_LEASE = "ngn:task:";

function OverviewPage() {
  const unreadable = useUnreadable();
  const ws = root.useLoaderData();
  const now = useNow(ws.now);
  const data = Route.useLoaderData();

  if (unreadable) return unreadable;

  const extra = new Map(data.tasks.map((task) => [task.id, task]));
  const tasks = ws.tasks
    .filter((task) => !task.editor)
    .toSorted((a, b) => a.path.localeCompare(b.path));
  const failing = tasks.filter((task) => extra.get(task.id)?.failing);
  const stalled = data.stalled.filter((run) => !run.editor);
  // A lease is renewed while its holder lives; one past expiry was left behind.
  // A Stalled run's row already names the lock it left, so it is not listed twice.
  const stalledIds = new Set(data.stalled.map((run) => run.run_id));
  const stale = data.locks.filter(
    (lock) => lock.expires_at <= now && (lock.run_id == null || !stalledIds.has(lock.run_id)),
  );
  const held = data.locks.filter((lock) => lock.expires_at > now);
  const paused = tasks.filter((task) => task.schedule?.state === "paused").length;

  return (
    <div className={scrollPane}>
      <div className={cx(pagePad, css({ w: "full", maxW: "1280px", mx: "auto", py: "5" }))}>
        {/* One panel, read like an instrument cluster: the verdict, then the day's figures. */}
        <Card>
          <header>
            <h1 className={visuallyHidden}>Overview</h1>
            <Verdict
              input={{
                tasks: tasks.length,
                failing: failing.length,
                stalled,
                stale: stale.length,
                paused,
              }}
              now={now}
            />
            <DaySummary buckets={data.activity} tasks={tasks.length} paused={paused} />
          </header>
        </Card>

        {failing.length || stalled.length || stale.length ? (
          <section>
            <SectionTitle>Needs attention</SectionTitle>
            <Card>
              {failing.map((task) => (
                <FailingRow key={task.id} task={task} extra={extra.get(task.id)!} now={now} />
              ))}
              {stalled.map((run) => (
                <StalledRow key={run.run_id} run={run} locks={data.locks} now={now} />
              ))}
              {stale.map((lock) => (
                <StaleLockRow key={lock.name} lock={lock} now={now} />
              ))}
            </Card>
          </section>
        ) : null}

        <section>
          <SectionTitle>Tasks</SectionTitle>
          <Card>
            {tasks.length === 0 ? (
              <Empty title="No tasks yet">Every task file ngn run schedules shows up here.</Empty>
            ) : (
              <TasksTable tasks={tasks} extra={extra} held={held} now={now} />
            )}
          </Card>
        </section>

        {/* The day summary already says when there were no runs; an empty chart adds nothing. */}
        {hadRuns(data.activity) ? (
          <section>
            <SectionTitle>Last 24 hours</SectionTitle>
            <ActivityChart buckets={data.activity} />
          </section>
        ) : null}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// The verdict
// -----------------------------------------------------------------------------

const VERDICT_MARK: Record<"ok" | "warn" | "bad", string> = {
  ok: css({ color: "ok", bg: "okSoft" }),
  warn: css({ color: "warn", bg: "warnSoft" }),
  bad: css({ color: "bad", bg: "badSoft" }),
};

/** The page's headline: all well, or what is wrong, in the words `ngn status` opens with. */
function Verdict({ input, now }: { input: VerdictInput; now: number }) {
  const { tone, text } = verdict(input, now);
  return (
    <p
      className={css({ display: "flex", alignItems: "center", gap: "3", m: "0", px: "4", py: "3" })}
    >
      <span
        className={cx(
          css({
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            w: "32px",
            h: "32px",
            rounded: "full",
            flexShrink: 0,
          }),
          VERDICT_MARK[tone],
        )}
      >
        {tone === "ok" ? <IconCheckCircle size={18} /> : <IconXCircle size={18} />}
      </span>
      <span
        className={cx(
          css({ fontSize: "20px", fontWeight: "600", letterSpacing: "-0.01em" }),
          // All well is said plainly; colour is for when something needs a look.
          tone === "ok" ? undefined : toneText(tone),
        )}
      >
        {text}
      </span>
    </p>
  );
}

function hadRuns(buckets: ActivityBucket[]): boolean {
  return buckets.some((b) => b.success + b.failure + b.skipped + b.other > 0);
}

/** The last day in numbers, from the same buckets the chart draws. */
function DaySummary({
  buckets,
  tasks,
  paused,
}: {
  buckets: ActivityBucket[];
  tasks: number;
  paused: number;
}) {
  const sum = (key: keyof Omit<ActivityBucket, "from">) =>
    buckets.reduce((total, bucket) => total + bucket[key], 0);
  const succeeded = sum("success");
  const failed = sum("failure");
  const skipped = sum("skipped");
  const runs = succeeded + failed + skipped + sum("other");
  const decided = succeeded + failed;
  const rate = decided ? Math.round((succeeded / decided) * 1000) / 10 : null;
  const rateTone: Tone | undefined = rate == null || rate >= 99 ? undefined : "warn";
  return (
    <div
      className={css({
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
        // The gap shows the line colour through: a hairline between the figures,
        // however they wrap.
        gap: "1px",
        bg: "line",
        borderTop: "1px solid {colors.line}",
      })}
    >
      <Tile>
        <Stat
          label="Tasks"
          value={formatCount(tasks)}
          sub={paused ? `${paused} paused` : "scheduled"}
        />
      </Tile>
      <Tile>
        <Stat
          label="Runs, last 24 hours"
          value={formatCount(runs)}
          sub={skipped ? `${formatCount(skipped)} skipped` : runs ? "none skipped" : "none yet"}
        />
      </Tile>
      <Tile>
        <Stat
          label="Succeeded"
          value={rate == null ? "—" : `${rate}%`}
          sub={
            decided ? `${formatCount(succeeded)} of ${formatCount(decided)}` : "no finished runs"
          }
          tone={rateTone}
        />
      </Tile>
      <Tile>
        <Stat
          label="Failures"
          value={formatCount(failed)}
          sub="in the last 24 hours"
          tone={failed ? "bad" : undefined}
        />
      </Tile>
    </div>
  );
}

function Tile({ children }: { children: React.ReactNode }) {
  return <div className={css({ px: "4", py: "3", bg: "raised" })}>{children}</div>;
}

// -----------------------------------------------------------------------------
// Needs attention
// -----------------------------------------------------------------------------

const attentionRow = css({
  display: "flex",
  alignItems: "flex-start",
  gap: "2.5",
  px: "3",
  py: "2.5",
  borderBottom: "1px solid",
  borderColor: "line",
  color: "fg",
  textDecoration: "none",
  _hover: { bg: "hover" },
  _last: { borderBottom: "none" },
});

const rowSub = css({ display: "block", color: "muted", fontSize: "12px", mt: "0.5" });

/** A failing task: how long, how often, what it last said, and its latest failure a click away. */
function FailingRow({ task, extra, now }: { task: TaskItem; extra: OverviewTask; now: number }) {
  const spell = extra.failing!;
  return (
    <Link
      to="/tasks/$taskId/runs/$runId"
      params={{ taskId: String(task.id), runId: String(spell.last_run_id) }}
      className={attentionRow}
      title="Open its latest failed run"
    >
      <span className={css({ color: "bad", pt: "2px" })}>
        <IconXCircle size={15} />
      </span>
      <span className={css({ minW: "0", flex: "1" })}>
        <span className={css({ display: "flex", alignItems: "center", gap: "2" })}>
          <span className={css({ fontWeight: "600" })}>{task.file}</span>
          <span className={cx(truncate, css({ color: "faint", fontSize: "12px" }))}>
            {task.dir}
          </span>
          {circuitOpen(task) ? (
            <Pill tone="bad" title="ngn is skipping its ticks after repeated failures">
              Circuit open
            </Pill>
          ) : null}
        </span>
        <span className={rowSub}>
          Failing for {formatSpan(now - spell.since)} · {plural(spell.failures, "failed run")}
        </span>
        {spell.message ? (
          <span className={cx(truncate, mono, css({ display: "block", mt: "1" }))}>
            {spell.message}
          </span>
        ) : null}
      </span>
      <RowEnd>#{spell.last_run_id}</RowEnd>
    </Link>
  );
}

/** A run that will never finish: since when, past what window, and what it holds back. */
function StalledRow({ run, locks, now }: { run: StalledItem; locks: LockRow[]; now: number }) {
  const left = locks.filter((lock) => lock.run_id === run.run_id).map((lock) => lock.name);
  return (
    <Link
      to="/tasks/$taskId/runs/$runId"
      params={{ taskId: String(run.task_id), runId: String(run.run_id) }}
      className={attentionRow}
      title="Open the stalled run"
    >
      <span className={css({ color: "warn", pt: "2px" })}>
        <IconClock size={15} />
      </span>
      <span className={css({ minW: "0", flex: "1" })}>
        <span className={css({ display: "flex", alignItems: "center", gap: "2" })}>
          <span className={css({ fontWeight: "600" })}>{run.file}</span>
          <span className={cx(truncate, css({ color: "faint", fontSize: "12px" }))}>{run.dir}</span>
          <Pill tone="warn">Stalled</Pill>
        </span>
        <span className={rowSub}>
          {[
            `Started ${formatDateTime(now, run.started_at)}, no end for ${formatMs(now - run.started_at)}`,
            run.skipped_since ? `${plural(run.skipped_since, "tick")} skipped since` : null,
            left.length ? `left ${left.join(", ")} locked` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <RowEnd>#{run.run_id}</RowEnd>
    </Link>
  );
}

function StaleLockRow({ lock, now }: { lock: LockRow; now: number }) {
  const holder = lock.path ? describeTask(lock.path) : null;
  const body = (
    <>
      <span className={css({ color: "warn", pt: "2px" })}>
        <IconLock size={15} />
      </span>
      <span className={css({ minW: "0", flex: "1" })}>
        <span className={css({ display: "block" })}>
          Lock <span className={cx(mono, css({ fontWeight: "600" }))}>{lock.name}</span> left behind
        </span>
        <span className={rowSub}>
          {holder
            ? `${holder.editor ? "An editor run" : holder.file} stopped renewing it`
            : "Its holder stopped renewing it"}{" "}
          {formatAgo(now, lock.expires_at)}. It is free for the next run to take.
        </span>
      </span>
    </>
  );
  if (lock.task_id == null || lock.run_id == null)
    return <div className={attentionRow}>{body}</div>;
  return (
    <Link
      to="/tasks/$taskId/runs/$runId"
      params={{ taskId: String(lock.task_id), runId: String(lock.run_id) }}
      className={attentionRow}
      title="Open the run that held it"
    >
      {body}
      <RowEnd>#{lock.run_id}</RowEnd>
    </Link>
  );
}

function RowEnd({ children }: { children: React.ReactNode }) {
  return (
    <span
      className={cx(
        mono,
        css({
          display: "inline-flex",
          alignItems: "center",
          gap: "0.5",
          color: "faint",
          flexShrink: 0,
          pt: "1px",
        }),
      )}
    >
      {children}
      <IconChevronRight size={12} />
    </span>
  );
}

// -----------------------------------------------------------------------------
// Tasks
// -----------------------------------------------------------------------------

function TasksTable({
  tasks,
  extra,
  held,
  now,
}: {
  tasks: TaskItem[];
  extra: Map<number, OverviewTask>;
  held: LockRow[];
  now: number;
}) {
  const navigate = useNavigate();
  return (
    <table className={table}>
      <thead>
        <tr>
          <th>Task</th>
          <th>Schedule</th>
          <th>Next</th>
          <th>Latest runs</th>
          <th className="num">Last ran</th>
          <th className="num">Avg</th>
          <th className="num">Runs</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((task) => {
          const row = extra.get(task.id);
          // Its own lease (`ngn:task:<path>`) only says it is running, which Next already does.
          const locks = held
            .filter((lock) => lock.task_id === task.id && !lock.name.startsWith(TASK_LEASE))
            .map((lock) => lock.name);
          return (
            <tr
              key={task.id}
              data-link
              onClick={() =>
                void navigate({ to: "/tasks/$taskId", params: { taskId: String(task.id) } })
              }
            >
              <td className={css({ maxW: "0", w: "full" })}>
                <div
                  className={css({ display: "flex", alignItems: "center", gap: "2", minW: "0" })}
                >
                  <span
                    className={cx(
                      css({ fontWeight: "500", flexShrink: 0 }),
                      task.last_outcome === "failure" ? css({ color: "bad" }) : undefined,
                    )}
                  >
                    {task.file}
                  </span>
                  <span className={cx(truncate, css({ color: "faint" }))}>{task.dir}</span>
                  {locks.length ? (
                    <span
                      title={`Holds ${locks.join(", ")} now`}
                      className={css({
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "1",
                        color: "muted",
                        fontSize: "11.5px",
                        flexShrink: 0,
                      })}
                    >
                      <IconLock size={11} />
                      {locks.join(", ")}
                    </span>
                  ) : null}
                </div>
              </td>
              <td className={css({ color: "muted", whiteSpace: "nowrap" })}>
                {row?.schedule ?? "—"}
              </td>
              <NextCell task={task} now={now} />
              <td>
                <OutcomeStrip runs={row?.recent ?? []} slots={STRIP_SLOTS} />
              </td>
              <td className={cx("num", css({ color: "muted" }))}>
                {task.last_run_at ? formatAgo(now, task.last_run_at) : "never"}
              </td>
              <td className={cx("num", mono)}>{formatMs(task.avg_ms)}</td>
              <td className="num">{formatCount(task.run_count)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** When the task runs next, with why (and who chose it) on hover. */
function NextCell({ task, now }: { task: TaskItem; now: number }) {
  const { text, why, tone } = nextRunWords(task.schedule, now);
  return (
    <td
      title={why ?? undefined}
      className={cx(
        css({ whiteSpace: "nowrap" }),
        tone === "neutral" ? css({ color: "muted" }) : toneText(tone),
      )}
    >
      {text}
    </td>
  );
}
