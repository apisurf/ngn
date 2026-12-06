// Server functions: the whole surface the browser can call.
//
// Each one is a thin wrapper over a query in ./queries. `createServerFn` keeps
// the handler bodies, and the native better-sqlite3 import they pull in, out of
// the client bundle.
//
// Every function but two is a read. There is no auth and no ownership filter:
// this server binds to loopback, reads one file the user already owns through a
// read-only connection, and only runs because they started it. The two that
// are not, `runLive` and `runTask`, ask the `ngn run` named by `--live` to run
// something — see ./live — and each is guarded by ./guard: loopback Host, same
// Origin, and the token this server minted.

import { nameProblem } from "@apisurf/ngn-os/service";
import { createServerFn } from "@tanstack/react-start";
import { getRequest as currentRequest } from "@tanstack/react-start/server";
import type { TaskName } from "../lib/ngn";
import { describeTask, describeTiming, parseRunQuery, timingOf } from "../lib/ngn";
import type { Db, SchemaState } from "./db";
import { dbPath, fileBytes, getDb, schemaState } from "./db";
import { descriptionPath, projectRoot, readDescription } from "./description";
import { refuseRun, RUN_TOKEN } from "./guard";
import type { ControlResult, LiveLanguage, LiveOutcome, LiveStatus, RunNowResult } from "./live";
import { controlTask, executeLive, liveTarget, probeLive, runTaskNow } from "./live";
import type { ServicesPage } from "./services";
import { listServices, serviceLog } from "./services";
import type {
  ActivityBucket,
  Attempt,
  FacetCounts,
  FailingSpell,
  KvRow,
  RunActivity,
  LockRow,
  LogFilter,
  LogRow,
  Neighbours,
  Outcome,
  RunDecision,
  RunFilter,
  RunRow,
  ScheduleEventRow,
  ScheduleInfo,
  SkipCount,
  StalledRun,
  TaskRow,
  TimingRow,
  TimingStat,
  VersionCode,
  VersionRow,
  WorkspaceCounts,
} from "./queries";
import * as q from "./queries";

export type { SchemaState } from "./db";
export type { ControlResult, LiveLanguage, LiveOutcome, LiveStatus, RunNowResult } from "./live";
export type { ServiceItem, ServicesPage, ServiceStatus } from "./services";
export type {
  ActivityBucket,
  Attempt,
  FacetCounts,
  RunActivity,
  FailingSpell,
  Outcome,
  KvRow,
  LockRow,
  LogRow,
  RunDecision,
  RunRow,
  ScheduleEventRow,
  ScheduleInfo,
  SkipCount,
  StalledRun,
  TaskRow,
  TimingRow,
  TimingStat,
  VersionCode,
  VersionRow,
  WorkspaceCounts,
} from "./queries";

/** A task with how its path reads, its newest Stalled run, if it has one, and its schedule. */
export type TaskItem = TaskRow &
  TaskName & { stalled_run_id: number | null; schedule: ScheduleInfo | null };
/**
 * A task as the frame gets it, for its row on the canvas: with its schedule in
 * words and its latest runs, oldest first. An editor run's throwaway task has
 * no row of its own, so it gets no runs.
 */
export type CanvasTask = TaskItem & { cadence?: string | null; recent?: Outcome[] };
export type RunItem = RunRow & TaskName;
export type LogItem = LogRow & TaskName;

// -----------------------------------------------------------------------------
// Input validation
//
// Small and hand-written on purpose: every input here is an id, an optional
// string or a flag, and a schema library would be the largest dependency in
// the server bundle to check a handful of shapes.
// -----------------------------------------------------------------------------

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function id(value: unknown, name: string): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return n;
}

function optionalId(value: unknown, name: string): number | undefined {
  return value === undefined || value === null || value === "" ? undefined : id(value, name);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalLimit(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

// -----------------------------------------------------------------------------
// Shared plumbing
// -----------------------------------------------------------------------------

/** The open database when it is an ngn database these queries can read, else null. */
function readable(): Db | null {
  const db = getDb();
  return schemaState(db).state === "current" ? db : null;
}

function describe<T extends { path: string }>(row: T): T & TaskName {
  return { ...row, ...describeTask(row.path) };
}

/** A task row as pages get it: described, with its newest Stalled run and its schedule. */
function taskItem(
  row: TaskRow,
  stalled: ReadonlyMap<number, StalledRun>,
  schedules: ReadonlyMap<number, ScheduleInfo>,
): TaskItem {
  let newest: number | null = null;
  for (const run of stalled.values()) {
    if (run.task_id === row.id && (newest == null || run.run_id > newest)) newest = run.run_id;
  }
  return { ...describe(row), stalled_run_id: newest, schedule: schedules.get(row.id) ?? null };
}

/** The workspace's counts, with Stalled runs counted apart from the ones still running. */
export type Counts = WorkspaceCounts & { stalled: number };

// -----------------------------------------------------------------------------
// Workspace: what the frame draws on every page
// -----------------------------------------------------------------------------

export interface Workspace {
  /** Absolute path of the file being browsed. */
  path: string;
  /** The project folder: where ngnui started, else the folder the file sits in. */
  root: string;
  bytes: number;
  schema: { state: SchemaState; missing: string[] };
  counts: Counts | null;
  /** Every task, most recently run first. */
  tasks: CanvasTask[];
  /** The newest runs of every task, newest first: the canvas's runs column. */
  recentRuns: RunItem[];
  /** The `--live` endpoint this server forwards to, or null when the editor is off. */
  live: string | null;
  /** Required by every function that runs something; only this server's pages have it. */
  token: string;
  /** The server's clock, so relative times agree on both sides of hydration. */
  now: number;
}

/**
 * A task's schedule in words (`every 20 seconds`), read out of its newest
 * version's code. The frame asks on every refresh, so this keeps the answer
 * per version and reads the code again only after a recompile.
 */
const cadences = new Map<string, string | null>();

function cadenceOf(db: Db, file: string, task: TaskRow): string | null {
  const key = `${file}:${task.id}:${task.version}`;
  if (!cadences.has(key)) {
    cadences.set(key, describeTiming(timingOf(q.getVersionCode(db, task.id)?.compiled_code)));
  }
  return cadences.get(key) ?? null;
}

/** Runs the canvas lists; older ones are in Runs. */
export const CANVAS_RUNS = 16;

/** Runs in each task's strip on the canvas. */
const CANVAS_STRIP_RUNS = 12;

export const getWorkspace = createServerFn({ method: "GET" }).handler(
  async (): Promise<Workspace> => {
    const path = dbPath();
    const handle = getDb();
    const schema = schemaState(handle);
    const base = {
      path,
      root: projectRoot(),
      schema,
      live: liveTarget()?.url ?? null,
      token: RUN_TOKEN,
      now: Date.now(),
    };
    const db = readable();
    if (!db) {
      return { ...base, bytes: handle ? fileBytes() : 0, counts: null, tasks: [], recentRuns: [] };
    }
    const stalled = q.stalledRuns(db, base.now);
    const schedules = q.listSchedules(db);
    const counts = q.workspaceCounts(db);
    return {
      ...base,
      bytes: fileBytes(),
      counts: { ...counts, open: counts.open - stalled.size, stalled: stalled.size },
      tasks: q.listTasks(db).map((task): CanvasTask => {
        const item = taskItem(task, stalled, schedules);
        return Object.assign(item, {
          cadence: cadenceOf(db, path, task),
          recent: item.editor ? undefined : q.recentOutcomes(db, task.id, CANVAS_STRIP_RUNS),
        });
      }),
      recentRuns: q.listRuns(db, { limit: CANVAS_RUNS }, base.now).map(describe),
    };
  },
);

// -----------------------------------------------------------------------------
// Overview
// -----------------------------------------------------------------------------

/** What the overview adds to a task's row, beyond what the workspace already has. */
export interface OverviewTask {
  id: number;
  /** The schedule in words, or the cron pattern when it has no plain reading. */
  schedule: string | null;
  /** Its latest runs, oldest first. */
  recent: Outcome[];
  /** Set while its latest verdict is a failure. */
  failing: (FailingSpell & { message: string | null }) | null;
}

/** A Stalled run, as Needs attention lists it. */
export type StalledItem = StalledRun & { path: string } & TaskName;

export interface Overview {
  /** Every scheduled task — the editor's are left out. */
  tasks: OverviewTask[];
  /** Runs that will never finish, newest first. */
  stalled: StalledItem[];
  activity: ActivityBucket[];
  /** Every named lock in the file, held or left behind. */
  locks: LockRow[];
}

/** Runs in each task's strip on the overview. */
const RECENT_RUNS = 24;

export const getOverview = createServerFn({ method: "GET" }).handler(
  async (): Promise<Overview> => {
    const db = readable();
    if (!db) return { tasks: [], stalled: [], activity: [], locks: [] };
    const all = q.listTasks(db);
    const paths = new Map(all.map((task) => [task.id, task.path]));
    const stalled = [...q.stalledRuns(db).values()]
      .filter((run) => paths.has(run.task_id))
      .toSorted((a, b) => b.run_id - a.run_id)
      .map((run) => describe({ ...run, path: paths.get(run.task_id)! }));
    const tasks = all
      .filter((task) => !describeTask(task.path).editor)
      .map((task): OverviewTask => {
        const timing = timingOf(q.getVersionCode(db, task.id)?.compiled_code);
        const spell = task.last_outcome === "failure" ? q.failingSpell(db, task.id) : null;
        return {
          id: task.id,
          schedule: describeTiming(timing),
          recent: q.recentOutcomes(db, task.id, RECENT_RUNS),
          failing: spell && {
            ...spell,
            message: q.failureMessage(
              q.listLogs(db, { runId: spell.last_run_id, lifecycle: true, limit: 5000 }),
            ),
          },
        };
      });
    return { tasks, stalled, activity: q.activity(db, Date.now()), locks: q.listLocks(db) };
  },
);

// -----------------------------------------------------------------------------
// History and logs, across every task
// -----------------------------------------------------------------------------

function runFilter(input: unknown): RunFilter {
  const r = record(input);
  const status =
    r.status === "failure" ||
    r.status === "success" ||
    r.status === "skipped" ||
    r.status === "open" ||
    r.status === "stalled"
      ? r.status
      : undefined;
  return {
    q: optionalString(r.q),
    taskId: optionalId(r.taskId, "taskId"),
    status,
    // `hideLive` is what asking for scheduled runs only was called before `origin`.
    origin:
      r.origin === "scheduled" || r.origin === "editor"
        ? r.origin
        : r.hideLive === true
          ? ("scheduled" as const)
          : undefined,
    limit: optionalLimit(r.limit),
  };
}

export const getRuns = createServerFn({ method: "GET" })
  .validator(runFilter)
  .handler(async ({ data }): Promise<RunItem[]> => {
    const db = readable();
    return db ? q.listRuns(db, data).map(describe) : [];
  });

export interface RunsPage {
  runs: RunItem[];
  facets: FacetCounts;
  /** Runs over time under every filter but the time ones, for the chart to scrub. */
  activity: RunActivity;
  /** What in the filter could not be read, for the filter bar to show. */
  errors: string[];
}

/**
 * The Runs view: runs matching a filter in the language `ngn runs` takes, and
 * how many each status and origin would give. `taskId` scopes it to one task,
 * which is how a task's Runs tab is the same view.
 */
export const getRunsPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const r = record(input);
    return {
      query: optionalString(r.query) ?? "",
      taskId: optionalId(r.taskId, "taskId"),
      limit: optionalLimit(r.limit),
    };
  })
  .handler(async ({ data }): Promise<RunsPage> => {
    const now = Date.now();
    const { tokens, errors } = parseRunQuery(data.query, now);
    const db = readable();
    if (!db) {
      return {
        runs: [],
        facets: q.facetCounts(null, [], now),
        activity: q.runActivity(null, [], now),
        errors,
      };
    }
    const scoped = data.taskId === undefined ? {} : { taskId: data.taskId };
    return {
      runs: q.listRuns(db, { ...scoped, tokens, limit: data.limit }, now).map(describe),
      facets: q.facetCounts(db, tokens, now, data.taskId),
      activity: q.runActivity(db, tokens, now, data.taskId),
      errors,
    };
  });

function logFilter(input: unknown): LogFilter {
  const r = record(input);
  return {
    taskId: optionalId(r.taskId, "taskId"),
    runId: optionalId(r.runId, "runId"),
    lifecycle: r.lifecycle === true,
    limit: optionalLimit(r.limit),
  };
}

export const getLogs = createServerFn({ method: "GET" })
  .validator(logFilter)
  .handler(async ({ data }): Promise<LogItem[]> => {
    const db = readable();
    return db ? q.listLogs(db, data).map(describe) : [];
  });

// -----------------------------------------------------------------------------
// Tasks
// -----------------------------------------------------------------------------

/** What the task's header needs, shown above its tabs and above any one run of it. */
export interface TaskPage {
  task: TaskItem;
  /** The newest version's code, which is what the schedule and hooks are read from. */
  latest: VersionCode | null;
}

export const getTask = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ taskId: id(record(input).taskId, "taskId") }))
  .handler(async ({ data }): Promise<TaskPage | null> => {
    const db = readable();
    if (!db) return null;
    const task = q.getTask(db, data.taskId);
    if (!task) return null;
    return {
      task: taskItem(task, q.stalledRuns(db), q.listSchedules(db)),
      latest: q.getVersionCode(db, task.id),
    };
  });

/** A task's tabs: its run history, timings, keys and versions. */
export interface TaskDetails {
  runs: RunRow[];
  timings: TimingStat[];
  versions: VersionRow[];
  keys: KvRow[];
  /** Lines the task wrote itself, across every run. */
  logCount: number;
  /** Why its runs were skipped, most common first. */
  skips: SkipCount[];
  /** Its schedule's log, newest first. */
  scheduleEvents: ScheduleEventRow[];
  /** The version picked in the Versions tab, or the newest. */
  code: VersionCode | null;
  /**
   * The Markdown file beside the task (`sync.md` for `sync.ts`), relative to
   * the project, and what it says now; `text` is null when there is none.
   */
  description: { path: string; text: string | null };
}

/** Runs a task page holds. `ngn sql` reaches further back. */
const TASK_RUN_WINDOW = 1000;

export const getTaskDetails = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const r = record(input);
    return { taskId: id(r.taskId, "taskId"), versionId: optionalId(r.versionId, "versionId") };
  })
  .handler(async ({ data }): Promise<TaskDetails | null> => {
    const db = readable();
    if (!db) return null;
    const taskId = data.taskId;
    const path = q.getTask(db, taskId)?.path ?? "";
    return {
      runs: q.listRuns(db, { taskId, limit: TASK_RUN_WINDOW }),
      timings: q.timingStats(db, taskId),
      versions: q.listVersions(db, taskId),
      keys: q.listKeys(db, taskId),
      logCount: q.countTaskLines(db, taskId),
      skips: q.skipReasons(db, taskId),
      scheduleEvents: q.scheduleEvents(db, taskId),
      code:
        (data.versionId === undefined ? null : q.getVersionCode(db, taskId, data.versionId)) ??
        q.getVersionCode(db, taskId),
      description: {
        path: descriptionPath(path),
        text: path ? readDescription(projectRoot(), path) : null,
      },
    };
  });

// -----------------------------------------------------------------------------
// Runs
// -----------------------------------------------------------------------------

export interface RunPage {
  run: RunItem;
  task: TaskItem;
  /** Every line, lifecycle included, in the order written. */
  logs: LogRow[];
  timings: TimingRow[];
  /** The last error the task logged, for a failed run's headline. */
  failure: string | null;
  /** Older and newer runs of the same task. */
  neighbours: Neighbours;
  /** The code this run executed. */
  code: VersionCode | null;
  /** What the task returned, as JSON; null when it returned nothing. */
  result: string | null;
  /** Every try of this run's tick, first first; just this run when it was not retried. */
  attempts: Attempt[];
  /** Locks this run holds now, or left behind. */
  locks: LockRow[];
  /** Why the run is Stalled, when it is. */
  stall: StalledRun | null;
  /** The next run decided after this run's tick, when it was its final run. */
  decision: RunDecision | null;
}

/** The task a run belongs to, so a bare run link can be sent to it. */
export const getRunTaskId = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ runId: id(record(input).runId, "runId") }))
  .handler(async ({ data }): Promise<number | null> => {
    const db = readable();
    return db ? (q.getRun(db, data.runId)?.task_id ?? null) : null;
  });

export const getRun = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ runId: id(record(input).runId, "runId") }))
  .handler(async ({ data }): Promise<RunPage | null> => {
    const db = readable();
    if (!db) return null;
    const run = q.getRun(db, data.runId);
    if (!run) return null;
    const task = q.getTask(db, run.task_id);
    if (!task) return null;
    const logs = q.listLogs(db, { runId: run.id, lifecycle: true, limit: 5000 });
    const stalled = q.stalledRuns(db);
    return {
      run: describe(run),
      task: taskItem(task, stalled, q.listSchedules(db)),
      logs,
      timings: q.listRunTimings(db, run.id),
      failure: run.status === "failure" ? q.failureMessage(logs) : null,
      neighbours: q.runNeighbours(db, run.task_id, run.id),
      code: q.getVersionCode(db, run.task_id, run.version_id),
      result: q.getRunResult(db, run.id),
      attempts: q.tickAttempts(db, run),
      locks: q.listLocks(db).filter((lock) => lock.run_id === run.id),
      stall: stalled.get(run.id) ?? null,
      decision: q.runDecision(db, run.id),
    };
  });

// -----------------------------------------------------------------------------
// Live editor
// -----------------------------------------------------------------------------

export const getLiveStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<LiveStatus> => probeLive(liveTarget()),
);

export type LiveRun = LiveOutcome & {
  /** The run `ngn run` recorded for this code, when it could be found. */
  runId: number | null;
};

/** Source this large is not something typed into an editor. */
const MAX_LIVE_CODE = 1_000_000;

/** Throws the reason a request may not run anything. */
function guard(token: unknown): void {
  const request = currentRequest();
  const reason = refuseRun({
    host: request.headers.get("host"),
    origin: request.headers.get("origin"),
    token: typeof token === "string" ? token : null,
    expected: RUN_TOKEN,
  });
  if (reason) throw new Error(`Refused: ${reason}.`);
}

export const runLive = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const r = record(input);
    guard(r.token);
    const code = optionalString(r.code);
    if (!code?.trim()) throw new Error("code is required");
    if (code.length > MAX_LIVE_CODE) throw new Error("code is too large");
    const language: LiveLanguage = r.language === "javascript" ? "javascript" : "typescript";
    return { code, language };
  })
  .handler(async ({ data }): Promise<LiveRun> => {
    const target = liveTarget();
    if (!target) {
      return {
        ok: false,
        error:
          "The editor is off: no ngn.config.ts where ngnui started. Restart it with --live <url of a running ngn run>.",
        ms: 0,
        runId: null,
      };
    }
    const sent = Date.now();
    const outcome = await executeLive(target, data.code, data.language);
    const db = readable();
    return { ...outcome, runId: db ? q.latestLiveRun(db, sent) : null };
  });

/**
 * Start one run of a scheduled task now, in the `ngn run` the editor uses.
 * Answers once the run is under way; how it goes is read from the database.
 */
export const runTask = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const r = record(input);
    guard(r.token);
    return { taskId: id(r.taskId, "taskId") };
  })
  .handler(async ({ data }): Promise<RunNowResult> => {
    const db = readable();
    const task = db ? q.getTask(db, data.taskId) : null;
    if (!task) return { ok: false, error: "No such task in this database." };
    if (describeTask(task.path).editor) {
      return { ok: false, error: "An editor run is run again from the Editor." };
    }
    // The probe also refuses a runtime found in the config that serves another file.
    const status = await probeLive(liveTarget());
    if (status.state === "off") {
      return {
        ok: false,
        error: "No runtime: start `ngn run` in this project, or ngnui with --live <its url>.",
      };
    }
    if (status.state === "down") return { ok: false, error: `${status.url} ${status.error}.` };
    if (!status.run) {
      return {
        ok: false,
        error: `ngn ${status.version ?? ""} cannot start a run on request; update it.`,
      };
    }
    return runTaskNow(liveTarget()!, task.path);
  });

/** What Pause, Resume and Run next ask of the runtime. */
export type ScheduleAction = "pause" | "resume" | "next";

/**
 * Pause, resume or move a scheduled task's next run, through the `ngn run`
 * the editor uses: the same transitions `ngn pause`, `resume` and `next` make,
 * logged with source `cli`. ngnui itself only reads the database.
 */
export const steerTask = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const r = record(input);
    guard(r.token);
    const action = r.action;
    if (action !== "pause" && action !== "resume" && action !== "next") {
      throw new Error('action must be "pause", "resume" or "next"');
    }
    return { taskId: id(r.taskId, "taskId"), action: action as ScheduleAction };
  })
  .handler(async ({ data }): Promise<ControlResult> => {
    const db = readable();
    const task = db ? q.getTask(db, data.taskId) : null;
    if (!task) return { ok: false, error: "No such task in this database." };
    const status = await probeLive(liveTarget());
    if (status.state === "off") {
      return { ok: false, error: "No runtime: start `ngn run` in this project." };
    }
    if (status.state === "down") return { ok: false, error: `${status.url} ${status.error}.` };
    if (!status.schedule) {
      return {
        ok: false,
        error: `ngn ${status.version ?? ""} cannot pause or move a task; update it, or use ngn ${data.action} in a terminal.`,
      };
    }
    const command =
      data.action === "next" ? { kind: "next" as const, delayMs: 0 } : { kind: data.action };
    return controlTask(liveTarget()!, task.path, command);
  });

// -----------------------------------------------------------------------------
// Services: every project `ngn service install` keeps running on this machine
// -----------------------------------------------------------------------------

export const getServices = createServerFn({ method: "GET" }).handler(
  async (): Promise<ServicesPage> => listServices(),
);

export const getServiceLog = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const name = optionalString(record(input).name);
    // The rule `ngn service install` applies, which also keeps the name from naming a path.
    if (!name || nameProblem(name)) throw new Error("not a service name");
    return { name };
  })
  .handler(async ({ data }) => serviceLog(data.name));
