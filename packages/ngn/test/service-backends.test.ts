/**
 * The launchd and systemd backends, driven with a fake command runner: which
 * commands each operation sends, in what order, and what it writes to disk.
 * Nothing here touches the real launchctl or systemctl.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createLaunchd,
  createSystemd,
  type ExecResult,
  type Runner,
  type ServiceManifest,
} from "@apisurf/ngn-os/service";

/** A runner that records every command and answers with `answer`, else success. */
function fakeRunner(answer: (line: string) => Partial<ExecResult> | undefined = () => undefined) {
  const calls: string[] = [];
  const run: Runner = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    return { code: 0, stdout: "", stderr: "", ...answer(line) };
  };
  return { run, calls };
}

const NOT_FOUND = { code: 113, stderr: 'Could not find service "dev.ngn.news"' };

const manifest: ServiceManifest = {
  name: "news",
  root: "/srv/news",
  node: "/opt/node/bin/node",
  cli: "/srv/news/node_modules/@apisurf/ngn/dist/cli.js",
  path: "/usr/bin:/bin",
  dbPath: "/srv/news/ngn.sqlite",
  port: 4545,
  log: "/home/me/.ngn/logs/news.log",
  installedAt: 0,
};

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ngn-backend-"));
});

describe("launchd", () => {
  const plist = () => join(home, "Library", "LaunchAgents", "dev.ngn.news.plist");
  const launchd = (run: Runner) => createLaunchd({ run, home, uid: 501, retryDelayMs: 0 });

  it("installs a new service: writes the plist, then loads it", async () => {
    const { run, calls } = fakeRunner((line) => (line.includes(" print ") ? NOT_FOUND : undefined));
    await launchd(run).install(manifest);
    expect(calls).toEqual([
      "launchctl print gui/501/dev.ngn.news",
      `launchctl bootstrap gui/501 ${plist()}`,
    ]);
    expect(readFileSync(plist(), "utf8")).toContain("<string>dev.ngn.news</string>");
  });

  it("unloads the old service first when reinstalling", async () => {
    const { run, calls } = fakeRunner();
    await launchd(run).install(manifest);
    expect(calls).toEqual([
      "launchctl print gui/501/dev.ngn.news",
      "launchctl bootout gui/501/dev.ngn.news",
      `launchctl bootstrap gui/501 ${plist()}`,
    ]);
  });

  it("retries loading while launchd is still removing the old service", async () => {
    let failures = 2;
    const { run, calls } = fakeRunner((line) =>
      line.includes("bootstrap") && failures-- > 0
        ? { code: 5, stderr: "Input/output error" }
        : undefined,
    );
    await launchd(run).install(manifest);
    expect(calls.filter((line) => line.includes("bootstrap"))).toHaveLength(3);
  });

  it("gives up after 10 attempts and says why", async () => {
    const { run } = fakeRunner((line) =>
      line.includes("bootstrap") ? { code: 5, stderr: "Input/output error" } : undefined,
    );
    await expect(launchd(run).install(manifest)).rejects.toThrow(
      /bootstrap failed \(exit 5\): Input\/output error/,
    );
  });

  it("starts a loaded service with kickstart, and loads one that is not", async () => {
    const loaded = fakeRunner();
    await launchd(loaded.run).start("news");
    expect(loaded.calls.at(-1)).toBe("launchctl kickstart gui/501/dev.ngn.news");

    const unloaded = fakeRunner((line) => (line.includes(" print ") ? NOT_FOUND : undefined));
    const backend = launchd(unloaded.run);
    await backend.install(manifest);
    await backend.start("news");
    expect(unloaded.calls.at(-1)).toBe(`launchctl bootstrap gui/501 ${plist()}`);
  });

  it("refuses to start a service whose plist is gone", async () => {
    const { run } = fakeRunner((line) => (line.includes(" print ") ? NOT_FOUND : undefined));
    await expect(launchd(run).start("news")).rejects.toThrow(/no unit at .*dev\.ngn\.news\.plist/);
  });

  it("restarts a loaded service with kickstart -k", async () => {
    const { run, calls } = fakeRunner();
    await launchd(run).restart("news");
    expect(calls.at(-1)).toBe("launchctl kickstart -k gui/501/dev.ngn.news");
  });

  it("stops by unloading, and does nothing when it is not loaded", async () => {
    const loaded = fakeRunner();
    await launchd(loaded.run).stop("news");
    expect(loaded.calls.at(-1)).toBe("launchctl bootout gui/501/dev.ngn.news");

    const unloaded = fakeRunner(() => NOT_FOUND);
    await launchd(unloaded.run).stop("news");
    expect(unloaded.calls).toEqual(["launchctl print gui/501/dev.ngn.news"]);
  });

  it("uninstalls: unloads and deletes the plist", async () => {
    const { run } = fakeRunner();
    const backend = launchd(run);
    await backend.install(manifest);
    await backend.uninstall("news");
    expect(existsSync(plist())).toBe(false);
  });

  it("reads the state, or not loaded when launchd does not know it", async () => {
    const running = fakeRunner(() => ({ stdout: "\tstate = running\n\tpid = 77\n" }));
    expect(await launchd(running.run).state("news")).toMatchObject({ running: true, pid: 77 });
    const unknown = fakeRunner(() => NOT_FOUND);
    expect(await launchd(unknown.run).state("news")).toEqual({
      loaded: false,
      running: false,
      pid: null,
      lastExit: null,
    });
  });
});

describe("systemd", () => {
  const unitDir = () => join(home, "systemd", "user");
  const systemd = (run: Runner) => createSystemd({ run, unitDir: unitDir(), user: "me" });

  it("installs: writes the unit, reloads, enables and starts it", async () => {
    const { run, calls } = fakeRunner();
    await systemd(run).install(manifest);
    expect(calls).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable ngn-news.service",
      "systemctl --user restart ngn-news.service",
    ]);
    expect(readFileSync(join(unitDir(), "ngn-news.service"), "utf8")).toContain("ExecStart=");
  });

  it("uninstalls: disables, deletes the unit and reloads", async () => {
    const { run, calls } = fakeRunner();
    const backend = systemd(run);
    await backend.install(manifest);
    calls.length = 0;
    await backend.uninstall("news");
    expect(calls).toEqual([
      "systemctl --user disable --now ngn-news.service",
      "systemctl --user daemon-reload",
      "systemctl --user reset-failed ngn-news.service",
    ]);
    expect(existsSync(join(unitDir(), "ngn-news.service"))).toBe(false);
  });

  it("maps start, stop and restart to systemctl", async () => {
    const { run, calls } = fakeRunner();
    const backend = systemd(run);
    await backend.start("news");
    await backend.stop("news");
    await backend.restart("news");
    expect(calls).toEqual([
      "systemctl --user start ngn-news.service",
      "systemctl --user stop ngn-news.service",
      "systemctl --user restart ngn-news.service",
    ]);
  });

  it("throws with what systemctl said when a command fails", async () => {
    const { run } = fakeRunner(() => ({ code: 5, stderr: "Unit ngn-news.service not found." }));
    await expect(systemd(run).start("news")).rejects.toThrow(
      /systemctl --user start ngn-news.service failed \(exit 5\): Unit ngn-news.service not found\./,
    );
  });

  it("warns when lingering is off, and only then", async () => {
    const off = fakeRunner(() => ({ stdout: "Linger=no\n" }));
    expect(await systemd(off.run).warnings()).toEqual([
      expect.stringContaining("sudo loginctl enable-linger me"),
    ]);
    const on = fakeRunner(() => ({ stdout: "Linger=yes\n" }));
    expect(await systemd(on.run).warnings()).toEqual([]);
  });

  it("reads the state, or not loaded when systemctl cannot say", async () => {
    const running = fakeRunner(() => ({
      stdout:
        "LoadState=loaded\nUnitFileState=enabled\nActiveState=active\nMainPID=9\nExecMainStatus=0\n",
    }));
    expect(await systemd(running.run).state("news")).toMatchObject({ running: true, pid: 9 });
    const failed = fakeRunner(() => ({ code: 1 }));
    expect((await systemd(failed.run).state("news")).loaded).toBe(false);
  });
});
