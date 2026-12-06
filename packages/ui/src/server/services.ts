// ngn services: every project `ngn service install` keeps running on this
// machine, read the way `ngn service list` reads them, plus how each one's
// tasks are doing, from its own database.
//
// Read-only, like the rest of this server: it asks the OS whether each service
// is running and reads files. Starting and stopping stay with `ngn service`.
//
// Node-only.

import { existsSync } from "node:fs";
import type { ServiceInfo, ServiceStatus } from "@apisurf/ngn-os/service";
import {
  describeServices,
  noBackendReason,
  readManifest,
  serviceBackend,
  tailLog,
} from "@apisurf/ngn-os/service";
import Database from "better-sqlite3";
import type { Verdict } from "../lib/ngn";
import { describeTask, verdict } from "../lib/ngn";
import { dbPath, schemaState } from "./db";
import * as q from "./queries";

export type { ServiceStatus } from "@apisurf/ngn-os/service";

export interface ServiceItem {
  name: string;
  root: string;
  dbPath: string | null;
  port: number;
  log: string;
  status: ServiceStatus;
  pid: number | null;
  lastExit: number | null;
  uptimeMs: number | null;
  /** How its tasks are doing, or null when its database has nothing to read yet. */
  health: Verdict | null;
  /** This dashboard is showing its database. */
  current: boolean;
}

export interface ServicesPage {
  /** Why this machine has no services, or null when it can have them. */
  unsupported: string | null;
  services: ServiceItem[];
}

/** The verdict `ngn status` gives for one database, worked out the way the Overview does. */
export function healthOf(file: string | null, now: number): Verdict | null {
  if (!file || !existsSync(file)) return null;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.pragma("query_only = ON");
    db.pragma("busy_timeout = 2000");
    if (schemaState(db).state !== "current") return null;
    const tasks = q.listTasks(db).filter((task) => !describeTask(task.path).editor);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const stalled = [...q.stalledRuns(db, now).values()].filter((run) => byId.has(run.task_id));
    const stalledIds = new Set(stalled.map((run) => run.run_id));
    const schedules = q.listSchedules(db);
    return verdict(
      {
        tasks: tasks.length,
        failing: tasks.filter((task) => task.last_outcome === "failure").length,
        stalled: stalled.map((run) => ({
          started_at: run.started_at,
          skipped_since: run.skipped_since,
          file: describeTask(byId.get(run.task_id)!.path).file,
        })),
        stale: q
          .listLocks(db)
          .filter(
            (lock) =>
              lock.expires_at <= now && (lock.run_id == null || !stalledIds.has(lock.run_id)),
          ).length,
        paused: tasks.filter((task) => schedules.get(task.id)?.state === "paused").length,
      },
      now,
    );
  } catch {
    return null;
  } finally {
    db.close();
  }
}

function serviceItem(info: ServiceInfo, now: number): ServiceItem {
  return {
    name: info.name,
    root: info.root,
    dbPath: info.dbPath,
    port: info.port,
    log: info.log,
    status: info.status,
    pid: info.state.pid,
    lastExit: info.state.lastExit,
    uptimeMs: info.uptimeMs,
    health: healthOf(info.dbPath, now),
    current: info.dbPath === dbPath(),
  };
}

export async function listServices(): Promise<ServicesPage> {
  const backend = serviceBackend();
  if (!backend) return { unsupported: noBackendReason(), services: [] };
  const now = Date.now();
  return {
    unsupported: null,
    services: (await describeServices(backend)).map((info) => serviceItem(info, now)),
  };
}

/** Lines of a service's log the page shows at most. */
export const SERVICE_LOG_LINES = 500;

/** The end of a service's output, or null when there is no service by that name. */
export function serviceLog(name: string): { log: string; lines: string[] } | null {
  const manifest = readManifest(name);
  if (!manifest) return null;
  return { log: manifest.log, lines: tailLog(manifest.log, SERVICE_LOG_LINES) };
}
