/**
 * Linux: one systemd user unit per service, in ~/.config/systemd/user.
 *
 * A user unit runs as the user who installed it. systemd starts it with the
 * user's manager and again whenever it exits, 10 seconds later. Without
 * lingering, the user's manager, and every unit in it, only runs while the
 * user is logged in, so on a server `loginctl enable-linger` is what makes the
 * services start at boot; `warnings` says when it is off.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { RuntimeState, ServiceBackend } from "./backend.js";
import { exec, mustSucceed, type Runner } from "./exec.js";
import type { ServiceManifest } from "./manifest.js";

export function systemdUnit(name: string): string {
  return `ngn-${name}.service`;
}

/** `%` starts a specifier in every unit setting; doubled, it is a plain `%`. */
function literal(value: string): string {
  return value.replaceAll("%", "%%");
}

/** One quoted word on an Exec or Environment line, where `$` also expands. */
function word(value: string): string {
  const escaped = literal(value)
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("$", "$$$$");
  return `"${escaped}"`;
}

export function renderUnit(manifest: ServiceManifest): string {
  return `# Written by ngn service install ${manifest.name}. Change it with that command, not by hand.
[Unit]
Description=ngn ${manifest.name} (${literal(manifest.root)})
After=network-online.target

[Service]
WorkingDirectory=${literal(manifest.root)}
Environment=${word(`PATH=${manifest.path}`)} ${word(`NGN_SERVICE=${manifest.name}`)}
ExecStart=${word(manifest.node)} ${word(manifest.cli)} run
Restart=always
RestartSec=10
# SIGTERM to ngn alone, which lets runs in progress end; whatever is left gets
# SIGKILL after the timeout.
KillMode=mixed
TimeoutStopSec=20
StandardOutput=append:${literal(manifest.log)}
StandardError=append:${literal(manifest.log)}

[Install]
WantedBy=default.target
`;
}

/** `systemctl show` prints `Key=value` lines. */
export function parseSystemctlShow(output: string): RuntimeState {
  const fields = new Map(
    output
      .split("\n")
      .map((line) => line.split("=", 2) as [string, string?])
      .filter((pair): pair is [string, string] => pair[1] !== undefined),
  );
  const pid = Number(fields.get("MainPID") ?? 0);
  const status = fields.get("ExecMainStatus");
  const active = fields.get("ActiveState");
  return {
    loaded: fields.get("LoadState") === "loaded" && fields.get("UnitFileState") !== "disabled",
    running: active === "active" && pid > 0,
    pid: pid > 0 ? pid : null,
    // 0 before the first exit too, so it only counts once the process has gone.
    lastExit: status !== undefined && !(active === "active" && pid > 0) ? Number(status) : null,
  };
}

export interface SystemdOptions {
  /** Runs systemctl and loginctl. Default: the real ones. */
  run?: Runner;
  /** Where user units go. Default: $XDG_CONFIG_HOME/systemd/user, else ~/.config/systemd/user. */
  unitDir?: string;
  /** Whose lingering to check. Default: this process's user. */
  user?: string;
}

export function createSystemd({
  run = exec,
  unitDir = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user"),
  user = userInfo().username,
}: SystemdOptions = {}): ServiceBackend {
  const must = mustSucceed(run);
  const ctl = (...args: string[]) => must("systemctl", ["--user", ...args]).then(() => undefined);
  const unitPath = (name: string) => join(unitDir, systemdUnit(name));

  return {
    kind: "systemd",
    unitPath,

    async install(manifest) {
      mkdirSync(unitDir, { recursive: true });
      writeFileSync(unitPath(manifest.name), renderUnit(manifest));
      await ctl("daemon-reload");
      await ctl("enable", systemdUnit(manifest.name));
      // Starts it when stopped, and puts a reinstalled unit's new settings in place when not.
      await ctl("restart", systemdUnit(manifest.name));
    },

    async uninstall(name) {
      await run("systemctl", ["--user", "disable", "--now", systemdUnit(name)]);
      rmSync(unitPath(name), { force: true });
      await ctl("daemon-reload");
      await run("systemctl", ["--user", "reset-failed", systemdUnit(name)]);
    },

    start: (name) => ctl("start", systemdUnit(name)),
    stop: (name) => ctl("stop", systemdUnit(name)),
    restart: (name) => ctl("restart", systemdUnit(name)),

    async state(name) {
      const result = await run("systemctl", [
        "--user",
        "show",
        systemdUnit(name),
        "-p",
        "LoadState,UnitFileState,ActiveState,MainPID,ExecMainStatus",
      ]);
      if (result.code !== 0) return { loaded: false, running: false, pid: null, lastExit: null };
      return parseSystemctlShow(result.stdout);
    },

    async warnings() {
      const result = await run("loginctl", ["show-user", user, "-p", "Linger"]);
      return result.stdout.trim() === "Linger=no"
        ? [
            `lingering is off for ${user}, so services stop when you log out and start only when you log in. ` +
              `To run them from boot: sudo loginctl enable-linger ${user}`,
          ]
        : [];
    },
  };
}
