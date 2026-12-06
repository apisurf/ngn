/**
 * `ngn service …`: keep a project's `ngn run` going in the background, under a
 * name, with the OS's own service manager (launchd on macOS, systemd on
 * Linux) doing the starting at login or boot and the restarting after a crash.
 *
 * What each service is in ngn's terms (project, database, port, log) is kept in
 * a manifest under ~/.ngn/services; the OS unit only says how to start it. See
 * @apisurf/ngn-os/service.
 */
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  describeService,
  describeServices,
  formatUptime,
  listManifests,
  logFileFor,
  nameProblem,
  noBackendReason,
  readManifest,
  removeManifest,
  rotateLog,
  serviceBackend,
  tailLog,
  writeManifest,
  type ServiceBackend,
  type ServiceInfo,
  type ServiceManifest,
} from "@apisurf/ngn-os/service";
import { findConfigFile, readConfig } from "../config.js";
import { NGN_CONFIG_FILENAMES } from "../constants.js";
import { projectHealth } from "../read/health.js";
import { RunStore } from "../read/store.js";
import { describeDbPath } from "../util/dbPath.js";
import { renderJson, renderTable } from "../util/format.js";

/** `ngn service list` exits with this when a service is down or its tasks need a look. */
const PROBLEM_EXIT = 2;

/** How long to watch a service after starting it, to catch one that dies straight away. Tests set it to 0. */
export const timing = { settleMs: 2500 };

function fail(message: string): void {
  process.stderr.write(`ngn: ${message}\n`);
  process.exitCode = 1;
}

/** This platform's service manager, or null after saying there is none. */
function backendOrFail(): ServiceBackend | null {
  const backend = serviceBackend();
  if (!backend) fail(noBackendReason());
  return backend;
}

/** The installed service called `name`, or null after saying there is none. */
function manifestOrFail(name: string): ServiceManifest | null {
  const manifest = readManifest(name);
  if (manifest) return manifest;
  const names = listManifests().map((m) => m.name);
  fail(
    `no service called "${name}". ${
      names.length ? `Installed: ${names.join(", ")}.` : "None is installed yet."
    } Install one with ngn service install ${name} <project folder>`,
  );
  return null;
}

/** `~/x` for paths in the home folder: shorter to read, same to copy. */
function tilde(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** The project's own ngn, so the service runs the version the project pins. */
function projectCli(root: string): string | null {
  for (let dir = root; ; dir = dirname(dir)) {
    const cli = join(dir, "node_modules", "@apisurf", "ngn", "dist", "cli.js");
    if (existsSync(cli)) return cli;
    if (dirname(dir) === dir) return null;
  }
}

/** Why the new service cannot go in beside the installed ones, or null when it can. */
export function clash(
  next: Pick<ServiceManifest, "name" | "root" | "port">,
  installed: ServiceManifest[],
): string | null {
  for (const other of installed) {
    if (other.name === next.name) {
      if (other.root !== next.root) {
        return `"${next.name}" is already installed for ${other.root}. Pick another name, or ngn service uninstall ${next.name} first`;
      }
      continue;
    }
    if (other.root === next.root) {
      return `${next.root} is already installed as "${other.name}". Reinstall it under that name, or ngn service uninstall ${other.name} first`;
    }
    if (other.port === next.port) {
      return `"${other.name}" already uses port ${next.port}, and two ngn runs cannot share one. Set another port in ${next.root}/ngn.config.ts`;
    }
  }
  return null;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Wait a moment and look again: a process that cannot bind its port or read
 * its config exits within a second or two, and the OS would only keep
 * restarting it. Says how it went, with the log's last lines when it is down.
 */
async function settle(backend: ServiceBackend, manifest: ServiceManifest): Promise<boolean> {
  await sleep(timing.settleMs);
  const info = await describeService(backend, manifest);
  if (info.state.running) {
    process.stdout.write(`  ✓ running, pid ${info.state.pid}\n\n`);
    return true;
  }
  const exit = info.state.lastExit == null ? "" : ` (last exit ${info.state.lastExit})`;
  process.stdout.write(`  ✗ not running${exit}. The end of its log:\n\n`);
  for (const line of tailLog(manifest.log, 20)) process.stdout.write(`    ${line}\n`);
  process.stdout.write("\n");
  process.exitCode = 1;
  return false;
}

export interface ServiceInstallOptions {
  /** False with --no-start. */
  start: boolean;
}

export const serviceInstall = async (
  name: string,
  dir: string | undefined,
  options: ServiceInstallOptions,
) => {
  const backend = backendOrFail();
  if (!backend) return;
  const problem = nameProblem(name);
  if (problem) return fail(problem);

  const root = resolve(dir ?? process.cwd());
  const configPath = findConfigFile(root);
  if (!configPath) {
    return fail(
      `no ${NGN_CONFIG_FILENAMES.join(" or ")} in ${root}. A service runs a project's ngn run, so it needs one`,
    );
  }
  const config = await readConfig(configPath);
  const db = describeDbPath(config.dbPath, root);

  const reason = clash({ name, root, port: config.port }, listManifests());
  if (reason) return fail(reason);

  const manifest: ServiceManifest = {
    name,
    root,
    node: process.execPath,
    cli: projectCli(root) ?? fileURLToPath(import.meta.url),
    // The Node that installed it first, so a task that runs `node` gets the same one.
    path: [dirname(process.execPath), process.env.PATH ?? "/usr/bin:/bin"].join(delimiter),
    dbPath: db.absolute,
    port: config.port,
    log: logFileFor(name),
    installedAt: Date.now(),
  };
  writeManifest(manifest);
  rotateLog(manifest.log);
  await backend.install(manifest);
  if (!options.start) await backend.stop(name);

  process.stdout.write(
    [
      ``,
      `  ngn service ${name}`,
      ``,
      `  project    ${tilde(root)}`,
      `  database   ${db.absolute ? tilde(db.absolute) : ":memory: (nothing kept, so no health to show)"}`,
      `  runs       ${tilde(manifest.node)} ${tilde(manifest.cli)} run`,
      `  unit       ${tilde(backend.unitPath(name))} (${backend.kind})`,
      `  log        ${tilde(manifest.log)}`,
      ``,
      ``,
    ].join("\n"),
  );
  for (const warning of await backend.warnings()) process.stdout.write(`  ! ${warning}\n\n`);
  if (options.start) await settle(backend, manifest);
  else process.stdout.write(`  installed, not started: ngn service start ${name}\n\n`);
  process.stdout.write(
    `  status     ngn service list\n  logs       ngn service logs ${name} -f\n\n`,
  );
};

export const serviceUninstall = async (name: string) => {
  const backend = backendOrFail();
  const manifest = backend && manifestOrFail(name);
  if (!backend || !manifest) return;
  await backend.uninstall(name);
  removeManifest(name);
  process.stdout.write(`ngn: uninstalled ${name}. Its log is still at ${tilde(manifest.log)}\n`);
};

export const serviceStart = async (name: string) => {
  const backend = backendOrFail();
  const manifest = backend && manifestOrFail(name);
  if (!backend || !manifest) return;
  rotateLog(manifest.log);
  await backend.start(name);
  process.stdout.write(`ngn: started ${name}\n`);
  await settle(backend, manifest);
};

export const serviceRestart = async (name: string) => {
  const backend = backendOrFail();
  const manifest = backend && manifestOrFail(name);
  if (!backend || !manifest) return;
  rotateLog(manifest.log);
  await backend.restart(name);
  process.stdout.write(`ngn: restarted ${name}\n`);
  await settle(backend, manifest);
};

export const serviceStop = async (name: string) => {
  const backend = backendOrFail();
  const manifest = backend && manifestOrFail(name);
  if (!backend || !manifest) return;
  await backend.stop(name);
  const comesBack = backend.kind === "launchd" ? "your next login" : "the next boot";
  process.stdout.write(
    `ngn: stopped ${name}. It stays stopped until ngn service start ${name}, or ${comesBack}\n`,
  );
};

/** Is anything wrong with a service's tasks, from its database. Null when there is nothing to read. */
async function healthOf(info: ServiceInfo, now: number) {
  if (!info.dbPath || !existsSync(info.dbPath)) return null;
  const store = RunStore.open(info.dbPath);
  try {
    return (await projectHealth(store, now)).verdict;
  } catch {
    return null;
  } finally {
    store.close();
  }
}

function statusWords(info: ServiceInfo): string {
  if (info.status === "crashed") return `crashed (exit ${info.state.lastExit})`;
  if (info.status === "missing") return "unit missing: reinstall";
  return info.status;
}

export const serviceList = async (options: { json?: boolean }) => {
  const backend = backendOrFail();
  if (!backend) return;
  const now = Date.now();
  const services = await describeServices(backend);
  const rows = await Promise.all(
    services.map(async (info) => Object.assign(info, { health: await healthOf(info, now) })),
  );
  const problem = rows.some(
    (row) => row.status !== "running" || (row.health && row.health.tone !== "ok"),
  );
  if (problem) process.exitCode = PROBLEM_EXIT;

  if (options.json) {
    process.stdout.write(`${renderJson(rows)}\n`);
    return;
  }
  if (rows.length === 0) {
    process.stdout.write(
      "No services yet. Install one with: ngn service install <name> [project folder]\n",
    );
    return;
  }
  const table = rows.map((row) => ({
    name: row.name,
    status: statusWords(row),
    pid: row.state.pid ?? "",
    up: row.uptimeMs == null ? "" : formatUptime(row.uptimeMs),
    health: row.health ? `${row.health.tone === "ok" ? "✓" : "✗"} ${row.health.text}` : "—",
    project: tilde(row.root),
  }));
  process.stdout.write(`${renderTable(table, Object.keys(table[0]!))}\n`);
};

export interface ServiceLogsOptions {
  lines?: string;
  follow?: boolean;
}

export const serviceLogs = async (name: string, options: ServiceLogsOptions) => {
  const manifest = manifestOrFail(name);
  if (!manifest) return;
  const lines = options.lines === undefined ? 100 : Number(options.lines);
  if (!Number.isInteger(lines) || lines < 0)
    return fail(`--lines takes a whole number, not "${options.lines}"`);

  const tail = tailLog(manifest.log, lines);
  if (tail.length) process.stdout.write(`${tail.join("\n")}\n`);
  else if (!options.follow) process.stderr.write(`ngn: nothing in ${tilde(manifest.log)} yet\n`);
  if (options.follow) await follow(manifest.log);
};

/**
 * Print what is written to `file` from now on, until Ctrl-C (or `signal`, in
 * tests). Survives the log being rotated.
 */
export async function follow(file: string, signal?: AbortSignal): Promise<void> {
  let offset = existsSync(file) ? statSync(file).size : 0;
  for (;;) {
    if (signal?.aborted) return;
    await sleep(500);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    // Shorter than what was read: rotated or truncated, so start over.
    if (size < offset) offset = 0;
    if (size === offset) continue;
    const fd = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(size - offset);
      readSync(fd, buffer, 0, buffer.length, offset);
      process.stdout.write(buffer);
      offset = size;
    } finally {
      closeSync(fd);
    }
  }
}
