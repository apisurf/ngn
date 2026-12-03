/**
 * Pack every publishable package and verify the tarballs before they go out.
 *
 * It packs with pnpm because pnpm is what publishes: `publishConfig` entry
 * points and `workspace:*` versions are rewritten by pnpm and left alone by
 * npm, so an npm-built preview shows a manifest nobody will ever install.
 *
 * The check that earns this file: every entry point a package advertises has to
 * exist inside its own tarball. `files: ["dist"]` plus a `main` left pointing at
 * `src/` publishes a package that fails on import, and neither the build nor
 * the test suite notices.
 *
 * `--out <dir>` keeps the verified tarballs there, so `make release` stages the
 * exact files this script checked instead of packing again.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8" });

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Every path a manifest advertises: bin, main, types, module, and exports leaves. */
function entryPoints(manifest) {
  const found = new Set();
  const walk = (value) => {
    if (typeof value === "string") found.add(value.replace(/^\.\//, ""));
    else if (value && typeof value === "object") for (const v of Object.values(value)) walk(v);
  };
  for (const key of ["main", "types", "typings", "module", "browser", "bin", "exports"]) {
    walk(manifest[key]);
  }
  // "./package.json" is in the tarball by definition; conditions like "import"
  // are keys, not paths, and walk() only collects values.
  return [...found].filter((p) => p !== "package.json");
}

const outFlag = process.argv.indexOf("--out");
const keep = outFlag === -1 ? null : process.argv[outFlag + 1];
if (outFlag !== -1 && !keep) {
  console.error("--out needs a directory");
  process.exit(1);
}
const tmp = keep ?? mkdtempSync(join(tmpdir(), "ngn-pack-"));
let failed = false;

try {
  for (const entry of readdirSync("packages")) {
    const dir = join("packages", entry);
    if (!existsSync(join(dir, "package.json"))) continue;

    const local = readJson(join(dir, "package.json"));
    if (local.private) continue;

    const before = new Set(readdirSync(tmp));
    sh("pnpm", ["pack", "--pack-destination", tmp], dir);
    const tgz = readdirSync(tmp).find((f) => !before.has(f));
    if (!tgz) {
      console.error(`${local.name}: pnpm pack produced no tarball`);
      failed = true;
      continue;
    }

    const tarball = join(tmp, tgz);
    const files = sh("tar", ["-tzf", tarball])
      .split("\n")
      .filter((f) => f && !f.endsWith("/"))
      .map((f) => f.replace(/^package\//, ""));
    const packed = JSON.parse(sh("tar", ["-xzOf", tarball, "package/package.json"]));

    const kb = (statSync(tarball).size / 1024).toFixed(1);
    console.log(`${packed.name}@${packed.version}  ${kb} kB  ${files.length} files`);
    for (const file of files.toSorted()) console.log(`  ${file}`);

    const missing = entryPoints(packed).filter((p) => !files.includes(p));
    if (missing.length) {
      failed = true;
      console.error(`  ✗ entry points missing from the tarball: ${missing.join(", ")}`);
      console.error(`    ${packed.name} would fail on import — check files/publishConfig.`);
    }

    const unresolved = Object.entries(packed.dependencies ?? {})
      .filter(([, range]) => String(range).startsWith("workspace:"))
      .map(([name]) => name);
    if (unresolved.length) {
      failed = true;
      console.error(`  ✗ unresolved workspace specifiers: ${unresolved.join(", ")}`);
    }

    console.log();
  }
} finally {
  if (!keep) rmSync(tmp, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log("Tarballs look publishable.");
