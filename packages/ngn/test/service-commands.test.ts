/**
 * The `ngn service` commands, end to end against a fake service manager:
 * what they check, what they write under NGN_HOME, which backend calls they
 * make, and what they print. Nothing here touches launchd or systemd.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initDbFileIfNotExists, openDbClient } from "@apisurf/ngn-persistence";
import {
  LOG_ROTATE_BYTES,
  listManifests,
  readManifest,
  writeManifest,
  type RuntimeState,
  type ServiceBackend,
  type ServiceManifest,
} from "@apisurf/ngn-os/service";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The backend `serviceBackend()` hands the commands; null for an unsupported platform. */
const fake = vi.hoisted(() => ({ backend: null as unknown }));

vi.mock("@apisurf/ngn-os/service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@apisurf/ngn-os/service")>();
  return { ...real, serviceBackend: () => fake.backend };
});

const {
  follow,
  serviceInstall,
  serviceList,
  serviceLogs,
  serviceRestart,
  serviceStop,
  serviceUninstall,
  timing,
} = await import("../src/cliCmd/service");

const DOWN: RuntimeState = { loaded: false, running: false, pid: null, lastExit: null };

/**
 * A service manager that keeps state in memory. After `install`, `start` or
 * `restart`, a service is in `afterStart`: running unless a test says otherwise.
 */
function fakeBackend(unitDir: string) {
  const calls: string[] = [];
  const states = new Map<string, RuntimeState>();
  const control = {
    afterStart: { loaded: true, running: true, pid: 4242, lastExit: null } as RuntimeState,
  };
  const unitPath = (name: string) => join(unitDir, `${name}.unit`);
  const started = (name: string) => states.set(name, control.afterStart);
  const backend: ServiceBackend = {
    kind: "launchd",
    unitPath,
    async install(manifest) {
      calls.push(`install ${manifest.name}`);
      writeFileSync(unitPath(manifest.name), "");
      started(manifest.name);
    },
    async uninstall(name) {
      calls.push(`uninstall ${name}`);
      rmSync(unitPath(name), { force: true });
      states.delete(name);
    },
    async start(name) {
      calls.push(`start ${name}`);
      started(name);
    },
    async stop(name) {
      calls.push(`stop ${name}`);
      states.set(name, DOWN);
    },
    async restart(name) {
      calls.push(`restart ${name}`);
      started(name);
    },
    async state(name) {
      return states.get(name) ?? DOWN;
    },
    async warnings() {
      return [];
    },
  };
  return { backend, calls, states, control };
}

/** Run a command and collect what it printed and the exit code it set. */
async function capture(fn: () => Promise<unknown>) {
  let stdout = "";
  let stderr = "";
  const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    await fn();
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
  const code = process.exitCode ?? 0;
  process.exitCode = undefined;
  return { stdout, stderr, code };
}

/** An ngn project folder with a config, and optionally its own installed ngn. */
function project(port: number, { ownNgn = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ngn-project-"));
  writeFileSync(
    join(root, "ngn.config.ts"),
    `export default { dbPath: "file:./ngn.sqlite", port: ${port} };\n`,
  );
  if (ownNgn) {
    const cli = join(root, "node_modules", "@apisurf", "ngn", "dist", "cli.js");
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, "");
  }
  return root;
}

function manifestFor(name: string, root: string, port: number): ServiceManifest {
  return {
    name,
    root,
    node: process.execPath,
    cli: "/x/cli.js",
    path: "/usr/bin",
    dbPath: null,
    port,
    log: join(process.env.NGN_HOME!, "logs", `${name}.log`),
    installedAt: 0,
  };
}

/** A run database where one task's latest run failed. */
async function failingDb(root: string) {
  const file = join(root, "ngn.sqlite");
  await initDbFileIfNotExists(`file:${file}`);
  const client = openDbClient(`file:${file}`);
  await client.execute(
    "INSERT INTO file_tasks (id, path, parent_path, created_at, updated_at) VALUES (1, 'tasks/sync.ts', 'tasks', 0, 0)",
  );
  await client.execute(
    "INSERT INTO file_task_versions (id, file_task_id, version, md5_hash, compiled_code, created_at) VALUES (1, 1, 1, 'a', '', 0)",
  );
  await client.execute({
    sql: "INSERT INTO task_runs (id, file_task_id, file_task_version_id, status, created_at, started_at, ended_at) VALUES (1, 1, 1, 'failure', ?, ?, ?)",
    args: [Date.now() - 1000, Date.now() - 1000, Date.now() - 500],
  });
  client.close();
}

let svc: ReturnType<typeof fakeBackend>;

beforeEach(() => {
  process.env.NGN_HOME = mkdtempSync(join(tmpdir(), "ngn-home-"));
  svc = fakeBackend(mkdtempSync(join(tmpdir(), "ngn-units-")));
  fake.backend = svc.backend;
  timing.settleMs = 0;
});

afterEach(() => {
  delete process.env.NGN_HOME;
  process.exitCode = undefined;
});

describe("ngn service install", () => {
  it("records the project, runs the project's own ngn, and starts it", async () => {
    const root = project(4601, { ownNgn: true });
    const { stdout, code } = await capture(() => serviceInstall("news", root, { start: true }));

    expect(code).toBe(0);
    expect(svc.calls).toEqual(["install news"]);
    expect(readManifest("news")).toMatchObject({
      name: "news",
      root,
      port: 4601,
      dbPath: join(root, "ngn.sqlite"),
      node: process.execPath,
      cli: join(root, "node_modules", "@apisurf", "ngn", "dist", "cli.js"),
    });
    expect(readManifest("news")!.path.startsWith(dirname(process.execPath))).toBe(true);
    expect(stdout).toContain("✓ running, pid 4242");
  });

  it("falls back to the ngn that ran it when the project has none", async () => {
    await capture(() => serviceInstall("news", project(4601), { start: true }));
    expect(readManifest("news")!.cli).toMatch(/service\.(ts|js)$/);
  });

  it("reports a service that dies straight away, with the end of its log", async () => {
    svc.control.afterStart = { loaded: true, running: false, pid: null, lastExit: 1 };
    const root = project(4601);
    const log = join(process.env.NGN_HOME!, "logs", "news.log");
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "starting\nError: port 4601 is taken\n");

    const { stdout, code } = await capture(() => serviceInstall("news", root, { start: true }));
    expect(code).toBe(1);
    expect(stdout).toContain("✗ not running (last exit 1)");
    expect(stdout).toContain("Error: port 4601 is taken");
  });

  it("with --no-start, installs it and leaves it stopped", async () => {
    const { stdout } = await capture(() => serviceInstall("news", project(4601), { start: false }));
    expect(svc.calls).toEqual(["install news", "stop news"]);
    expect(stdout).toContain("installed, not started");
  });

  it("updates the service when installed again from the same folder", async () => {
    const root = project(4601);
    await capture(() => serviceInstall("news", root, { start: true }));
    const { code } = await capture(() => serviceInstall("news", root, { start: true }));
    expect(code).toBe(0);
    expect(listManifests().map((m) => m.name)).toEqual(["news"]);
  });

  it("refuses a folder with no ngn.config.ts, and writes nothing", async () => {
    const empty = mkdtempSync(join(tmpdir(), "ngn-empty-"));
    const { stderr, code } = await capture(() => serviceInstall("news", empty, { start: true }));
    expect(code).toBe(1);
    expect(stderr).toMatch(/no ngn\.config\.ts or ngn\.config\.js in/);
    expect(svc.calls).toEqual([]);
    expect(readManifest("news")).toBeNull();
  });

  it("refuses a name that is not lowercase letters, digits and dashes", async () => {
    const { stderr, code } = await capture(() =>
      serviceInstall("My News", project(4601), { start: true }),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(/"My News" is not a service name/);
  });

  it("refuses a port another service already uses", async () => {
    writeManifest(manifestFor("properties", "/srv/properties", 4601));
    const { stderr, code } = await capture(() =>
      serviceInstall("news", project(4601), { start: true }),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(/"properties" already uses port 4601/);
    expect(svc.calls).toEqual([]);
  });

  it("says so on a platform with no service manager", async () => {
    fake.backend = null;
    const { stderr, code } = await capture(() =>
      serviceInstall("news", project(4601), { start: true }),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(/ngn services/);
  });
});

describe("ngn service uninstall, stop and restart", () => {
  beforeEach(async () => {
    await capture(() => serviceInstall("news", project(4601), { start: true }));
    svc.calls.length = 0;
  });

  it("uninstall removes the service and its record", async () => {
    const { code } = await capture(() => serviceUninstall("news"));
    expect(code).toBe(0);
    expect(svc.calls).toEqual(["uninstall news"]);
    expect(readManifest("news")).toBeNull();
  });

  it("names the installed services when asked for one that is not", async () => {
    const { stderr, code } = await capture(() => serviceUninstall("nope"));
    expect(code).toBe(1);
    expect(stderr).toMatch(/no service called "nope"\. Installed: news\./);
  });

  it("stop stops it", async () => {
    await capture(() => serviceStop("news"));
    expect(svc.calls).toEqual(["stop news"]);
  });

  it("restart moves a log past the size limit aside first", async () => {
    const log = readManifest("news")!.log;
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "");
    truncateSync(log, LOG_ROTATE_BYTES + 1);

    const { stdout } = await capture(() => serviceRestart("news"));
    expect(svc.calls).toEqual(["restart news"]);
    expect(existsSync(`${log}.1`)).toBe(true);
    expect(existsSync(log)).toBe(false);
    expect(stdout).toContain("✓ running");
  });
});

describe("ngn service list", () => {
  it("shows each service's status and its tasks' health, and exits 2 on a problem", async () => {
    const news = project(4601);
    await failingDb(news);
    await capture(() => serviceInstall("news", news, { start: true }));
    svc.control.afterStart = { loaded: true, running: false, pid: null, lastExit: 1 };
    await capture(() => serviceInstall("properties", project(4602), { start: true }));

    const { stdout, code } = await capture(() => serviceList({ json: true }));
    expect(code).toBe(2);
    const rows = JSON.parse(stdout) as {
      name: string;
      status: string;
      health: { text: string } | null;
    }[];
    expect(rows.map((row) => [row.name, row.status, row.health?.text ?? null])).toEqual([
      ["news", "running", "1 task failing"],
      ["properties", "crashed", null],
    ]);

    const table = await capture(() => serviceList({}));
    expect(table.stdout).toMatch(/properties\s+crashed \(exit 1\)/);
    expect(table.stdout).toMatch(/news\s+running\s+4242/);
  });

  it("exits 0 when every service is running and nothing is failing", async () => {
    await capture(() => serviceInstall("news", project(4601), { start: true }));
    const { code } = await capture(() => serviceList({}));
    expect(code).toBe(0);
  });

  it("says how to install one when there are none", async () => {
    const { stdout, code } = await capture(() => serviceList({}));
    expect(code).toBe(0);
    expect(stdout).toContain("ngn service install <name>");
  });
});

describe("ngn service logs", () => {
  let log: string;
  beforeEach(async () => {
    await capture(() => serviceInstall("news", project(4601), { start: true }));
    log = readManifest("news")!.log;
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "one\ntwo\nthree\n");
  });

  it("prints the last lines", async () => {
    const { stdout } = await capture(() => serviceLogs("news", { lines: "2" }));
    expect(stdout).toBe("two\nthree\n");
  });

  it("refuses a line count that is not a whole number", async () => {
    const { stderr, code } = await capture(() => serviceLogs("news", { lines: "lots" }));
    expect(code).toBe(1);
    expect(stderr).toMatch(/--lines takes a whole number/);
  });

  it("follows new output, including after the log is moved aside", async () => {
    const stop = new AbortController();
    const printed: string[] = [];
    const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      printed.push(String(chunk));
      return true;
    });
    try {
      const following = follow(log, stop.signal);
      appendFileSync(log, "four\n");
      await vi.waitFor(() => expect(printed.join("")).toBe("four\n"), { timeout: 3000 });
      // Rotated: a new, shorter file under the same name.
      writeFileSync(log, "fresh\n");
      await vi.waitFor(() => expect(printed.join("")).toBe("four\nfresh\n"), { timeout: 3000 });
      stop.abort();
      await following;
    } finally {
      out.mockRestore();
    }
  });
});
