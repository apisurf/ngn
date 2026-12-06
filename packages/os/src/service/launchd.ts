/**
 * macOS: one LaunchAgent per service, in ~/Library/LaunchAgents.
 *
 * An agent runs as the user who installed it, in their login session, so tasks
 * see the same home folder, keychain and browser profiles they see in a
 * terminal. launchd starts it at login (`RunAtLoad`) and again whenever it
 * exits (`KeepAlive`), at most once every 10 seconds.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RuntimeState, ServiceBackend } from "./backend.js";
import { exec, mustSucceed, type Runner } from "./exec.js";
import type { ServiceManifest } from "./manifest.js";

export function launchdLabel(name: string): string {
  return `dev.ngn.${name}`;
}

function xml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderPlist(manifest: ServiceManifest): string {
  const string = (value: string) => `<string>${xml(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by ngn service install ${xml(manifest.name)}. Change it with that command, not by hand. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  ${string(launchdLabel(manifest.name))}
  <key>ProgramArguments</key>
  <array>
    ${string(manifest.node)}
    ${string(manifest.cli)}
    ${string("run")}
  </array>
  <key>WorkingDirectory</key>
  ${string(manifest.root)}
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    ${string(manifest.path)}
    <key>NGN_SERVICE</key>
    ${string(manifest.name)}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ExitTimeOut</key>
  <integer>20</integer>
  <key>StandardOutPath</key>
  ${string(manifest.log)}
  <key>StandardErrorPath</key>
  ${string(manifest.log)}
</dict>
</plist>
`;
}

/** The fields `launchctl print` gives that matter here. Its format is for people, so only these are read. */
export function parseLaunchctlPrint(output: string): RuntimeState {
  const pid = /^\s*pid = (\d+)/m.exec(output);
  const state = /^\s*state = (\S+)/m.exec(output);
  const exit = /^\s*last exit code = (-?\d+)/m.exec(output);
  return {
    loaded: true,
    running: state?.[1] === "running" && pid !== null,
    pid: pid ? Number(pid[1]) : null,
    lastExit: exit ? Number(exit[1]) : null,
  };
}

const NOT_LOADED: RuntimeState = { loaded: false, running: false, pid: null, lastExit: null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface LaunchdOptions {
  /** Runs launchctl. Default: the real one. */
  run?: Runner;
  /** Whose ~/Library/LaunchAgents to write to. Default: the user's home. */
  home?: string;
  /** Whose GUI session to load agents into. Default: this process's user. */
  uid?: number;
  /** How long to wait between bootstrap attempts. */
  retryDelayMs?: number;
}

export function createLaunchd({
  run = exec,
  home = homedir(),
  uid = process.getuid?.() ?? 0,
  retryDelayMs = 500,
}: LaunchdOptions = {}): ServiceBackend {
  const must = mustSucceed(run);
  const agents = join(home, "Library", "LaunchAgents");
  const plistPath = (name: string) => join(agents, `${launchdLabel(name)}.plist`);
  const domain = `gui/${uid}`;
  const target = (name: string) => `${domain}/${launchdLabel(name)}`;

  const isLoaded = async (name: string) =>
    (await run("launchctl", ["print", target(name)])).code === 0;

  /**
   * `launchctl bootstrap`, retried: right after a `bootout` launchd can still be
   * tearing the old job down, and answers with an I/O error until it is gone.
   */
  async function bootstrap(name: string): Promise<void> {
    const file = plistPath(name);
    if (!existsSync(file)) throw new Error(`no unit at ${file}: run ngn service install ${name}`);
    for (let attempt = 1; ; attempt++) {
      const result = await run("launchctl", ["bootstrap", domain, file]);
      if (result.code === 0) return;
      if (attempt === 10) {
        throw new Error(
          `launchctl bootstrap failed (exit ${result.code}): ${(result.stderr || result.stdout).trim()}`,
        );
      }
      await sleep(retryDelayMs);
    }
  }

  /** Unload the job: launchd sends SIGTERM, and SIGKILL after ExitTimeOut. */
  async function bootout(name: string): Promise<void> {
    if (await isLoaded(name)) await must("launchctl", ["bootout", target(name)]);
  }

  return {
    kind: "launchd",
    unitPath: plistPath,

    async install(manifest) {
      await bootout(manifest.name);
      mkdirSync(agents, { recursive: true });
      writeFileSync(plistPath(manifest.name), renderPlist(manifest));
      await bootstrap(manifest.name);
    },

    async uninstall(name) {
      await bootout(name);
      rmSync(plistPath(name), { force: true });
    },

    async start(name) {
      if (await isLoaded(name)) await must("launchctl", ["kickstart", target(name)]);
      else await bootstrap(name);
    },

    stop: bootout,

    async restart(name) {
      if (await isLoaded(name)) await must("launchctl", ["kickstart", "-k", target(name)]);
      else await bootstrap(name);
    },

    async state(name) {
      const result = await run("launchctl", ["print", target(name)]);
      return result.code === 0 ? parseLaunchctlPrint(result.stdout) : NOT_LOADED;
    },

    async warnings() {
      return [];
    },
  };
}
