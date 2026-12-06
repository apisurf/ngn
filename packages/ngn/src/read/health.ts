/**
 * Is anything wrong with a project: the verdict `ngn status` leads with, and
 * what it was worked out from. `ngn service list` asks the same question of
 * every service's database.
 */
import { verdict } from "@apisurf/ngn-schema/describe";
import type { RunStore } from "./store.js";

export async function projectHealth(store: RunStore, now: number) {
  const tasks = (await store.tasks()).filter((task) => !task.editor);
  const projectIds = new Set(tasks.map((task) => task.id));
  const stalled = [...(await store.stalledRuns(now)).values()].filter((run) =>
    projectIds.has(run.task_id),
  );
  const stalledRunIds = new Set(stalled.map((run) => run.run_id));
  const stale = (await store.locks()).filter(
    (lock) => lock.expires_at <= now && (lock.run_id == null || !stalledRunIds.has(lock.run_id)),
  );
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const schedules = await store.schedules();
  return {
    verdict: verdict(
      {
        tasks: tasks.length,
        failing: tasks.filter((task) => task.last_outcome === "failure").length,
        stalled: stalled.map((run) => ({ ...run, file: byId.get(run.task_id)!.file })),
        stale: stale.length,
        paused: tasks.filter((task) => schedules.get(task.id)?.state === "paused").length,
      },
      now,
    ),
    tasks,
    stalled,
    schedules,
  };
}
