// The Services page's server side: how healthy a service's tasks are, read
// from its own database, and the end of its output.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeManifest } from "@apisurf/ngn-os/service";
import { initDbFileIfNotExists } from "@apisurf/ngn-persistence";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { healthOf, serviceLog } from "../src/server/services";

const NOW = 1_790_000_000_000;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ngnui-services-"));
});

/** A run database with one task, whose latest run ended as `status`. */
async function runDb(status: "success" | "failure"): Promise<string> {
  const file = join(dir, "ngn.sqlite");
  await initDbFileIfNotExists(`file:${file}`);
  const w = new Database(file);
  w.prepare(
    "INSERT INTO file_tasks (id, path, parent_path, created_at, updated_at) VALUES (1, 'tasks/sync.ts', 'tasks', 0, 0)",
  ).run();
  w.prepare(
    "INSERT INTO file_task_versions (id, file_task_id, version, md5_hash, compiled_code, created_at) VALUES (1, 1, 1, 'a', '', 0)",
  ).run();
  w.prepare(
    "INSERT INTO task_runs (id, file_task_id, file_task_version_id, status, created_at, started_at, ended_at) VALUES (1, 1, 1, ?, ?, ?, ?)",
  ).run(status, NOW - 1000, NOW - 1000, NOW - 500);
  w.close();
  return file;
}

describe("healthOf", () => {
  it("says a task is failing, the way ngn status does", async () => {
    expect(healthOf(await runDb("failure"), NOW)).toEqual({ tone: "bad", text: "1 task failing" });
  });

  it("says all is well when the latest run succeeded", async () => {
    expect(healthOf(await runDb("success"), NOW)).toEqual({
      tone: "ok",
      text: "All 1 task healthy",
    });
  });

  it("has nothing to say about a missing file, runs kept in memory, or a foreign database", () => {
    expect(healthOf(join(dir, "missing.sqlite"), NOW)).toBeNull();
    expect(healthOf(null, NOW)).toBeNull();
    const foreign = join(dir, "other.sqlite");
    const w = new Database(foreign);
    w.exec("CREATE TABLE pages (url TEXT)");
    w.close();
    expect(healthOf(foreign, NOW)).toBeNull();
  });
});

describe("serviceLog", () => {
  beforeEach(() => {
    process.env.NGN_HOME = join(dir, "home");
  });
  afterEach(() => {
    delete process.env.NGN_HOME;
  });

  it("gives the end of an installed service's output", () => {
    const log = join(dir, "home", "logs", "news.log");
    mkdirSync(join(dir, "home", "logs"), { recursive: true });
    writeFileSync(log, "starting\nready\n");
    writeManifest({
      name: "news",
      root: dir,
      node: "/node",
      cli: "/cli.js",
      path: "/usr/bin",
      dbPath: null,
      port: 4545,
      log,
      installedAt: 0,
    });
    expect(serviceLog("news")).toEqual({ log, lines: ["starting", "ready"] });
  });

  it("gives null for a service that is not installed", () => {
    expect(serviceLog("nope")).toBeNull();
  });
});
