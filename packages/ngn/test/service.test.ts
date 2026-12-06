import { existsSync, mkdirSync, mkdtempSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  formatUptime,
  listManifests,
  LOG_ROTATE_BYTES,
  readManifest,
  removeManifest,
  rotateLog,
  writeManifest,
  nameProblem,
  parseEtime,
  parseLaunchctlPrint,
  parseSystemctlShow,
  renderPlist,
  renderUnit,
  statusOf,
  tailLog,
  type ServiceManifest,
} from "@apisurf/ngn-os/service";
import { clash } from "../src/cliCmd/service";

const manifest: ServiceManifest = {
  name: "news",
  root: "/srv/my app/packages/news",
  node: "/opt/node/bin/node",
  cli: "/srv/my app/node_modules/@apisurf/ngn/dist/cli.js",
  path: "/opt/node/bin:/usr/bin:/bin",
  dbPath: "/srv/my app/packages/news/ngn.sqlite",
  port: 4545,
  log: "/home/me/.ngn/logs/news.log",
  installedAt: 0,
};

describe("service names", () => {
  it("take lowercase letters, digits and dashes", () => {
    expect(nameProblem("news")).toBeNull();
    expect(nameProblem("news-2")).toBeNull();
    expect(nameProblem("News")).not.toBeNull();
    expect(nameProblem("-news")).not.toBeNull();
    expect(nameProblem("a/b")).not.toBeNull();
    expect(nameProblem("")).not.toBeNull();
  });
});

describe("installing beside other services", () => {
  const other = { ...manifest, name: "properties", root: "/srv/props", port: 4548 };

  it("lets a service be reinstalled from its own folder", () => {
    expect(clash(manifest, [manifest, other])).toBeNull();
  });

  it("refuses a name taken by another folder", () => {
    expect(clash({ ...manifest, root: "/elsewhere" }, [manifest])).toMatch(/already installed for/);
  });

  it("refuses a folder installed under another name", () => {
    expect(clash({ ...manifest, name: "news2" }, [manifest])).toMatch(
      /already installed as "news"/,
    );
  });

  it("refuses a port another service binds", () => {
    expect(clash({ name: "x", root: "/x", port: 4548 }, [other])).toMatch(/port 4548/);
  });
});

describe("the launchd plist", () => {
  const plist = renderPlist({ ...manifest, root: "/a & <b>" });

  it("runs ngn run in the project, with the installing Node", () => {
    expect(plist).toContain("<string>dev.ngn.news</string>");
    expect(plist).toMatch(
      /<string>\/opt\/node\/bin\/node<\/string>\s*<string>[^<]*cli\.js<\/string>\s*<string>run<\/string>/,
    );
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
  });

  it("escapes what XML would read as markup", () => {
    expect(plist).toContain("<string>/a &amp; &lt;b&gt;</string>");
  });
});

describe("the systemd unit", () => {
  const unit = renderUnit({ ...manifest, path: "/a$b:/100%" });

  it("quotes paths with spaces and escapes specifiers and variables", () => {
    expect(unit).toContain(
      'ExecStart="/opt/node/bin/node" "/srv/my app/node_modules/@apisurf/ngn/dist/cli.js" run',
    );
    expect(unit).toContain('Environment="PATH=/a$$b:/100%%" "NGN_SERVICE=news"');
    expect(unit).toContain("WorkingDirectory=/srv/my app/packages/news");
    expect(unit).toContain("StandardOutput=append:/home/me/.ngn/logs/news.log");
  });

  it("stops ngn gently and restarts it when it exits", () => {
    expect(unit).toContain("KillMode=mixed");
    expect(unit).toContain("Restart=always");
  });
});

describe("reading the OS's state", () => {
  it("reads launchctl print", () => {
    const running =
      "dev.ngn.news = {\n\tstate = running\n\tpid = 695\n\tlast exit code = (never exited)\n";
    expect(parseLaunchctlPrint(running)).toEqual({
      loaded: true,
      running: true,
      pid: 695,
      lastExit: null,
    });
    const crashed = "dev.ngn.news = {\n\tstate = waiting\n\tlast exit code = 1\n";
    expect(parseLaunchctlPrint(crashed)).toEqual({
      loaded: true,
      running: false,
      pid: null,
      lastExit: 1,
    });
  });

  it("reads systemctl show", () => {
    const running =
      "LoadState=loaded\nUnitFileState=enabled\nActiveState=active\nMainPID=812\nExecMainStatus=0\n";
    expect(parseSystemctlShow(running)).toEqual({
      loaded: true,
      running: true,
      pid: 812,
      lastExit: null,
    });
    const failed =
      "LoadState=loaded\nUnitFileState=enabled\nActiveState=activating\nMainPID=0\nExecMainStatus=1\n";
    expect(parseSystemctlShow(failed)).toEqual({
      loaded: true,
      running: false,
      pid: null,
      lastExit: 1,
    });
  });

  it("names a service's status", () => {
    const state = { loaded: true, running: false, pid: null, lastExit: 1 };
    expect(statusOf(state, true)).toBe("crashed");
    expect(statusOf({ ...state, lastExit: 0 }, true)).toBe("stopped");
    expect(statusOf({ ...state, running: true, pid: 1 }, true)).toBe("running");
    expect(statusOf(state, false)).toBe("missing");
  });
});

describe("uptime", () => {
  it("reads ps etime", () => {
    expect(parseEtime("  05:07\n")).toBe(307_000);
    expect(parseEtime("02:05:07")).toBe(7_507_000);
    expect(parseEtime("3-02:05:07")).toBe(266_707_000);
    expect(parseEtime("nonsense")).toBeNull();
  });

  it("says it in its two largest units", () => {
    expect(formatUptime(12_000)).toBe("12s");
    expect(formatUptime(7_507_000)).toBe("2h 5m");
    expect(formatUptime(266_707_000)).toBe("3d 2h");
    expect(formatUptime(3_600_000)).toBe("1h");
  });
});

describe("tailLog", () => {
  it("gives the last lines, and nothing for a missing file", () => {
    const file = join(mkdtempSync(join(tmpdir(), "ngn-log-")), "x.log");
    expect(tailLog(file, 5)).toEqual([]);
    writeFileSync(file, "one\ntwo\nthree\n");
    expect(tailLog(file, 2)).toEqual(["two", "three"]);
  });
});

describe("service records under NGN_HOME", () => {
  beforeEach(() => {
    process.env.NGN_HOME = mkdtempSync(join(tmpdir(), "ngn-home-"));
  });
  afterEach(() => {
    delete process.env.NGN_HOME;
  });

  it("writes, reads, lists by name and removes them", () => {
    writeManifest({ ...manifest, name: "news" });
    writeManifest({ ...manifest, name: "alpha" });
    expect(readManifest("news")).toEqual({ ...manifest, name: "news" });
    expect(listManifests().map((m) => m.name)).toEqual(["alpha", "news"]);
    removeManifest("news");
    expect(readManifest("news")).toBeNull();
    expect(listManifests().map((m) => m.name)).toEqual(["alpha"]);
  });

  it("skips a record that is not valid JSON", () => {
    writeManifest(manifest);
    const dir = join(process.env.NGN_HOME!, "services");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "broken.json"), "{ not json");
    expect(listManifests().map((m) => m.name)).toEqual(["news"]);
  });

  it("lists nothing before anything is installed", () => {
    expect(listManifests()).toEqual([]);
  });
});

describe("rotateLog", () => {
  it("moves a log past the limit to .1, and leaves a smaller one alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "ngn-rotate-"));
    const big = join(dir, "big.log");
    writeFileSync(big, "");
    truncateSync(big, LOG_ROTATE_BYTES + 1);
    rotateLog(big);
    expect(existsSync(`${big}.1`)).toBe(true);
    expect(existsSync(big)).toBe(false);

    const small = join(dir, "small.log");
    writeFileSync(small, "a line\n");
    rotateLog(small);
    expect(existsSync(small)).toBe(true);
    expect(existsSync(`${small}.1`)).toBe(false);
  });

  it("does nothing when there is no log yet", () => {
    expect(() => rotateLog(join(tmpdir(), "ngn-no-such.log"))).not.toThrow();
  });
});
