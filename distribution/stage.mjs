/**
 * Stage every tarball in a directory whose version is not on npm yet, then tag
 * the commit for it the way `changeset publish` would (`<name>@<version>`).
 *
 * A staged version stays private until a maintainer approves it with 2FA, so the
 * release token only needs "Read and write (stage only)": a leaked token can
 * queue a version but never ship one.
 *
 * The tarballs come from `check-pack.mjs --out`, packed by pnpm so publishConfig
 * entry points and workspace:* versions are already rewritten.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node distribution/stage.mjs <dir-with-tarballs>");
  process.exit(1);
}

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });

// `npm stage` arrived in npm 11.15, and the npm on PATH depends on which Node is
// active. Run a pinned npm through pnpm instead, the same one the wire repo uses.
const NPM = ["--reporter=silent", "dlx", "npm@12.2.3"];
const npm = (args, opts) => execFileSync("pnpm", [...NPM, ...args], opts);

/** `npm view` prints the version when it exists and fails with E404 when it does not. */
function isPublished(name, version) {
  try {
    const out = npm(["view", `${name}@${version}`, "version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.trim() === version;
  } catch {
    return false;
  }
}

const tagExists = (tag) => sh("git", ["tag", "--list", tag]).trim() === tag;

const staged = [];
const failed = [];

for (const file of readdirSync(dir).filter((f) => f.endsWith(".tgz"))) {
  const tarball = join(dir, file);
  const { name, version } = JSON.parse(sh("tar", ["-xzOf", tarball, "package/package.json"]));
  const spec = `${name}@${version}`;

  if (isPublished(name, version)) {
    console.log(`${spec} is already on npm, skipping`);
    continue;
  }

  try {
    npm(["stage", "publish", tarball, "--access", "public"], {
      stdio: "inherit",
    });
  } catch {
    // Most often the version is already staged and waiting for approval.
    failed.push(spec);
    continue;
  }
  staged.push(spec);
  if (!tagExists(spec)) sh("git", ["tag", spec]);
}

if (staged.length) {
  console.log(`\nStaged and tagged: ${staged.join(", ")}`);
  console.log("Nothing is public until each one is approved with 2FA, from your own npm login:");
  console.log("  pnpm dlx npm@12.2.3 stage list");
  console.log("  pnpm dlx npm@12.2.3 stage approve <stage-id>");
}
if (failed.length) {
  console.error(`\nFailed to stage: ${failed.join(", ")}`);
  console.error(
    "If a version is already staged, approve or reject it (pnpm dlx npm@12.2.3 stage list).",
  );
  process.exit(1);
}
if (!staged.length) console.log("Every version is already on npm.");
