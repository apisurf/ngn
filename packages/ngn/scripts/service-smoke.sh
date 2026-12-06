#!/usr/bin/env bash
# A real check of `ngn service` on this machine, with its own launchd or systemd.
#
# It installs a throwaway service called ngn-smoke (a task that runs every 2 s),
# checks that it runs and records runs, then restarts, stops, starts and
# uninstalls it. The service is removed at the end, even when a step fails.
#
# Run it yourself, not in CI: it registers a real background service for the
# length of the test. Build first: `pnpm build`, or `make service-smoke`.
set -euo pipefail

CLI="$(cd "$(dirname "$0")/.." && pwd)/dist/cli.js"
NAME=ngn-smoke
WORK="$(mktemp -d)"
PROJECT="$WORK/project"
export NGN_HOME="$WORK/home"

ngn() { node "$CLI" "$@"; }

cleanup() {
  ngn service uninstall "$NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
fail() {
  printf '\n✗ %s\n\nThe end of its log:\n' "$1"
  ngn service logs "$NAME" -n 30 || true
  exit 1
}

# The service's status as `ngn service list` reports it: running, stopped, crashed, or none.
status() {
  { ngn service list --json || true; } | node -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => {
      const service = JSON.parse(text || "[]").find((s) => s.name === process.argv[1]);
      console.log(service ? service.status : "none");
    });' "$NAME"
}

# Wait up to $2 seconds for the status to become $1.
wait_for() {
  for _ in $(seq 1 "$2"); do
    [ "$(status)" = "$1" ] && return 0
    sleep 1
  done
  fail "expected $NAME to be $1, but it is $(status)"
}

runs() {
  ngn sql --root "$PROJECT" --json "SELECT COUNT(*) AS n FROM task_runs" 2>/dev/null |
    node -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>console.log(JSON.parse(t||"[{\"n\":0}]")[0].n))'
}

mkdir -p "$PROJECT/tasks"
cat > "$PROJECT/ngn.config.ts" <<'EOF'
export default { dbPath: "file:./ngn.sqlite", port: 4597, match: ["tasks/*.ts"] };
EOF
cat > "$PROJECT/tasks/tick.ts" <<'EOF'
export const timing = { every: "2s" };
export const task = async (ctx: { log: { info(text: string): void } }) => {
  ctx.log.info("tick");
};
EOF

step "install"
ngn service install "$NAME" "$PROJECT" || fail "install failed"
wait_for running 10

step "it records runs"
for _ in $(seq 1 20); do
  [ "$(runs)" -gt 0 ] && break
  sleep 1
done
[ "$(runs)" -gt 0 ] || fail "no runs recorded after 20 s"
echo "$(runs) runs recorded"

step "list"
ngn service list || true

step "restart"
ngn service restart "$NAME" || fail "restart failed"
wait_for running 10

step "stop"
ngn service stop "$NAME"
wait_for stopped 25

step "start"
ngn service start "$NAME" || fail "start failed"
wait_for running 10

step "logs"
ngn service logs "$NAME" -n 5

step "uninstall"
ngn service uninstall "$NAME"
[ "$(status)" = "none" ] || fail "still listed after uninstall"

printf '\n✓ ngn service works on this machine\n'
