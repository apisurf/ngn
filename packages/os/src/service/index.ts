/**
 * ngn services: an `ngn run` kept running in the background by the OS, one per
 * project, under a name you give it.
 *
 * Shared by the `ngn service` commands and ngnui's Services page, so both list
 * the same services in the same states.
 */
import { closeSync, existsSync, openSync, readSync, renameSync, statSync } from "node:fs";
import type { RuntimeState, ServiceBackend } from "./backend.js";
import { exec } from "./exec.js";
import { createLaunchd } from "./launchd.js";
import { listManifests, type ServiceManifest } from "./manifest.js";
import { createSystemd } from "./systemd.js";

export type { RuntimeState, ServiceBackend } from "./backend.js";
export type { ServiceManifest } from "./manifest.js";
export {
  listManifests,
  logFileFor,
  nameProblem,
  ngnHome,
  readManifest,
  removeManifest,
  writeManifest,
} from "./manifest.js";
export type { ExecResult, Runner } from "./exec.js";
export { createLaunchd, launchdLabel, parseLaunchctlPrint, renderPlist } from "./launchd.js";
export type { LaunchdOptions } from "./launchd.js";
export { createSystemd, parseSystemctlShow, renderUnit, systemdUnit } from "./systemd.js";
export type { SystemdOptions } from "./systemd.js";

/** The service manager for this platform, or null where ngn has none. */
export function serviceBackend(
  platform: NodeJS.Platform = process.platform,
): ServiceBackend | null {
  if (platform === "darwin") return createLaunchd();
  if (platform === "linux") return existsSync("/run/systemd/system") ? createSystemd() : null;
  return null;
}

/** Why this platform has no services, in a sentence. */
export function noBackendReason(platform: NodeJS.Platform = process.platform): string {
  if (platform === "linux") {
    return "ngn services need systemd, and this system is not running it";
  }
  if (platform === "win32") {
    return "ngn services are not available on Windows yet; under WSL2 with systemd on, they work as on Linux";
  }
  return `ngn services are not available on ${platform}`;
}

export type ServiceStatus = "running" | "crashed" | "stopped" | "missing";

/** A service as lists show it: its manifest, what the OS says, and for how long. */
export interface ServiceInfo extends ServiceManifest {
  state: RuntimeState;
  /** running, crashed (loaded, not running, exited non-zero), stopped, or missing (no unit file). */
  status: ServiceStatus;
  /** How long the process has been up, when it is. */
  uptimeMs: number | null;
}

export function statusOf(state: RuntimeState, unitExists: boolean): ServiceStatus {
  if (!unitExists) return "missing";
  if (state.running) return "running";
  if (state.loaded && state.lastExit !== null && state.lastExit !== 0) return "crashed";
  return "stopped";
}

/** Every installed service with its state, by name. */
export async function describeServices(backend: ServiceBackend): Promise<ServiceInfo[]> {
  return Promise.all(listManifests().map((manifest) => describeService(backend, manifest)));
}

export async function describeService(
  backend: ServiceBackend,
  manifest: ServiceManifest,
): Promise<ServiceInfo> {
  const state = await backend.state(manifest.name);
  return {
    ...manifest,
    state,
    status: statusOf(state, existsSync(backend.unitPath(manifest.name))),
    uptimeMs: state.pid ? await processUptime(state.pid) : null,
  };
}

/** `ps -o etime`: `[[dd-]hh:]mm:ss`, on macOS and Linux alike. */
export function parseEtime(value: string): number | null {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(value.trim());
  if (!match) return null;
  const [, days = "0", hours = "0", minutes, seconds] = match;
  return (
    ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60_000 + Number(seconds) * 1000
  );
}

/** `3d 4h`, `2h 5m`, `4m`, `12s`: the two largest units. */
export function formatUptime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const units: [string, number][] = [
    ["d", Math.floor(seconds / 86_400)],
    ["h", Math.floor(seconds / 3600) % 24],
    ["m", Math.floor(seconds / 60) % 60],
    ["s", seconds % 60],
  ];
  const first = units.findIndex(([, value]) => value > 0);
  if (first === -1) return "0s";
  return units
    .slice(first, first + 2)
    .filter(([, value]) => value > 0)
    .map(([unit, value]) => `${value}${unit}`)
    .join(" ");
}

async function processUptime(pid: number): Promise<number | null> {
  const result = await exec("ps", ["-o", "etime=", "-p", String(pid)]);
  return result.code === 0 ? parseEtime(result.stdout) : null;
}

/** How much of the end of a log `tailLog` reads at most. */
const TAIL_BYTES = 512 * 1024;

/** The last `lines` lines of a log, oldest first; none when there is no file yet. */
export function tailLog(file: string, lines: number): string[] {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return [];
  }
  try {
    const size = statSync(file).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const all = buffer.toString("utf8").split("\n");
    // A read that starts mid-file starts mid-line; drop the partial line.
    if (length < size) all.shift();
    if (all.at(-1) === "") all.pop();
    return all.slice(-lines);
  } finally {
    closeSync(fd);
  }
}

/** Past this, a log is moved aside to `<log>.1` the next time its service starts. */
export const LOG_ROTATE_BYTES = 10 * 1024 * 1024;

/**
 * Move a log that has grown past LOG_ROTATE_BYTES to `<log>.1`, replacing the
 * previous one. Called before the service (re)starts, which is when the OS
 * opens the file again.
 */
export function rotateLog(file: string): void {
  try {
    if (statSync(file).size > LOG_ROTATE_BYTES) renameSync(file, `${file}.1`);
  } catch {
    // No log yet.
  }
}
