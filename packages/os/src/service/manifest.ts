/**
 * What ngn knows about each installed service, one JSON file per service under
 * `~/.ngn/services/` (or `$NGN_HOME/services/`).
 *
 * The OS unit (a launchd plist, a systemd unit) says how to start the process.
 * The manifest says what that process is in ngn's terms: which project, which
 * database, which port, where its output goes. `ngn service list` and ngnui
 * read the manifests and ask the OS only whether each one is running.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface ServiceManifest {
  /** The name it was installed under: `news` in `ngn service install news`. */
  name: string;
  /** The project folder: where `ngn run` starts, and where it reads ngn.config.ts. */
  root: string;
  /** The Node binary that ran `ngn service install`, by absolute path. */
  node: string;
  /** The ngn CLI the service runs: the project's own, else the one that installed it. */
  cli: string;
  /** PATH at install time, so tasks find the same tools they find in a terminal. */
  path: string;
  /** The run database, absolute, or null when the project keeps runs in memory. */
  dbPath: string | null;
  /** The runtime port from ngn.config.ts. Two services on one port would fight over it. */
  port: number;
  /** Where the process's stdout and stderr go. */
  log: string;
  installedAt: number;
}

/** Lowercase letters, digits and dashes: it ends up in file names and unit labels. */
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Why `name` cannot be a service name, or null when it can. */
export function nameProblem(name: string): string | null {
  return NAME.test(name)
    ? null
    : `"${name}" is not a service name: use lowercase letters, digits and dashes, starting with a letter or digit`;
}

/** `$NGN_HOME`, else `~/.ngn`. */
export function ngnHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.NGN_HOME ? resolve(env.NGN_HOME) : join(homedir(), ".ngn");
}

function servicesDir(): string {
  return join(ngnHome(), "services");
}

/** Where a service's output goes. */
export function logFileFor(name: string): string {
  return join(ngnHome(), "logs", `${name}.log`);
}

export function readManifest(name: string): ServiceManifest | null {
  try {
    return JSON.parse(readFileSync(join(servicesDir(), `${name}.json`), "utf8")) as ServiceManifest;
  } catch {
    return null;
  }
}

/** Every installed service, by name. */
export function listManifests(): ServiceManifest[] {
  let files: string[];
  try {
    files = readdirSync(servicesDir());
  } catch {
    return [];
  }
  return files
    .filter((file) => file.endsWith(".json"))
    .map((file) => readManifest(file.slice(0, -".json".length)))
    .filter((manifest): manifest is ServiceManifest => manifest !== null)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function writeManifest(manifest: ServiceManifest): void {
  mkdirSync(servicesDir(), { recursive: true });
  writeFileSync(
    join(servicesDir(), `${manifest.name}.json`),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

export function removeManifest(name: string): void {
  rmSync(join(servicesDir(), `${name}.json`), { force: true });
}
