# ngn CLI tool monorepo

![ngn logo](./logo/ngn-logo.png)

A CLI scheduler for Node tasks, over one SQLite file:

- **[`@apisurf/ngn`](./packages/ngn)** (`packages/ngn`) — schedules and runs
  tasks, writing every run, log and timing into the database. `ngn sql` reads
  it back from the terminal. Tasks also get job queues, named locks, retries and
  a per-run deadline, all kept in SQLite.

It is built from four libraries, each published on its own so anything else
can read or write the same database:

| Package | Directory | What it is |
| --- | --- | --- |
| `@apisurf/ngn-core` | `packages/core` | Task compilation, scheduling, the run/log/timing services, queues and locks |
| `@apisurf/ngn-os` | `packages/os` | Filesystem and process helpers: discovery, watching, config, signals, and the services behind `ngn service` |
| `@apisurf/ngn-persistence` | `packages/persistence` | SQLite client, connection pragmas and migrations |
| `@apisurf/ngn-schema` | `packages/schema` | zod definitions for the tables ngn reads and writes |

These, `@apisurf/ngn` and the dashboard below are versioned together — the changeset `fixed` group in
`.changeset/config.json` keeps them on one number.

## The dashboard

**[`@apisurf/ngnui`](./packages/ui)** (`packages/ui`) serves a prebuilt web
dashboard over the same database file: tasks, runs, logs, timings, stored keys,
versions and a SQL console. It is published on npm and versioned with the rest,
in the same changeset `fixed` group; `ngn sql` covers the same data from the
terminal.

The scheduler does not serve a web UI, and the viewer does not run tasks. The
one thing that crosses that line is the live task editor, which needs a
runtime: ngnui forwards it to the small loopback endpoint an `ngn run` process
keeps (`GET /api/meta` to probe, `POST /api/live` to execute), when told where
to find one.

## Development

```bash
pnpm install
pnpm build          # turbo, in dependency order
pnpm typecheck      # tsc --noEmit (tsgo for packages/ui), per package
pnpm test           # vitest, where a package has tests
pnpm lint           # oxlint
pnpm fmt            # oxfmt (fmt:check to verify without writing)
```

`make` lists the same tasks, plus `make check` to run them all and the release
steps. `make service-smoke` tries `ngn service` for real on your machine: it
installs a throwaway service, checks it runs, then removes it. `make ui` starts ngnui's dev server — see `packages/ui/README.md`.

See `packages/ngn/README.md` for usage.

### Before you push

Nothing runs these for you — there is no CI on push — so run them locally:

```bash
make check          # lint, typecheck, test, fmt:check, build
```

`lint` reports maintainability limits as warnings and does **not** fail the
command, so read its output rather than trusting the exit code.

### What the linter enforces

Beyond oxlint's `correctness`, `suspicious` and `perf` categories, four
structural limits are set in `.oxlintrc.json`:

| Rule | Limit | What it catches |
| --- | --- | --- |
| `complexity` | 15 (modified) | a function with too many branches to hold in your head |
| `max-depth` | 4 | nesting that wants an early return or a helper |
| `max-params` | 5 | an argument list that wants to be an object |
| `max-nested-callbacks` | 3 | callback pyramids |

The thresholds were picked from this codebase's own distribution: the median
function scores 3 and the 95th percentile is around 7, so a hit is a genuine
outlier rather than ordinary branching. Split the function — that is almost
always the right fix. If it truly is not, suppress the one line and say why:

```ts
/* oxlint-disable complexity -- exhaustive protocol switch, flat by nature */
```

## Releasing

All six packages go out together on one version.

```bash
make changeset                         # describe the change: patch, minor or major
make version                           # apply it: bump versions, write CHANGELOGs
git add -A && git commit -m "Version x.y.z"
make release                           # check, build, stage on npm, tag
pnpm dlx npm@12.2.3 stage approve <id> # publish each staged version, with 2FA
git push --follow-tags
```

The commit is a real step: changesets is configured with `commit: false`, so the
version bumps, the CHANGELOG entries and the removal of the consumed changeset
are all left in the working tree for you to review and commit. `make release`
refuses a dirty tree.

`make release` asks for an npm **granular access token**, held in memory only.
It needs **Read and write (stage only)** on the whole `@apisurf` scope. The
release stages each version, and a staged version stays private until you
approve it with 2FA from your own npm login.

Staging is per package, and the tags are written before you approve. Confirm on
npm instead of trusting the tags. Running `make release` again stages only what
is missing, and `make pack` shows what would ship without publishing anything.

See [`distribution/README.md`](./distribution/README.md) for the details.
