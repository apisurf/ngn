# NGN Distribution

How `@apisurf/ngn`, the `@apisurf/ngnui` dashboard and the four `@apisurf/ngn-*`
libraries reach the public **npm registry**. The six packages share one version.

`make release` stages each version on npm instead of publishing it. A staged
version stays private until you approve it with 2FA, so the release token can
queue a version but cannot ship one. The `wire` repo releases the same way.

## Prerequisites

A **granular access token** from https://www.npmjs.com/settings/~/tokens with
**Read and write (stage only)** on the entire `@apisurf` scope. A token limited
to selected packages can update those but cannot create new ones.

`make release` asks for the token and keeps it in memory. `release.npmrc` holds
only the `${NPM_TOKEN}` reference, and npm reads it in place of `~/.npmrc` for
that one command. Export `NPM_TOKEN` to skip the prompt.

Approving a staged version uses your own npm login (`npm login`) and your 2FA
code. The release token cannot approve.

## Publishing workflow

```bash
make changeset                         # describe the change: patch, minor or major
make version                           # apply it: bump versions, write CHANGELOGs
git add -A && git commit -m "Version x.y.z"
make release                           # check, build, stage on npm, tag
pnpm dlx npm@12.2.3 stage list         # the staged versions and their ids
pnpm dlx npm@12.2.3 stage approve <id> # publish one, with 2FA
git push --follow-tags
```

Changesets runs with `commit: false`, so `make version` leaves the bumps and
CHANGELOG entries in the working tree for you to review. Commit them first:
`make release` refuses a dirty tree, because it tags whatever commit is checked
out.

`make release` runs these steps:

1. `make check`: lint, typecheck, test, format check and build.
2. `check-pack.mjs` packs every package with pnpm and verifies each tarball. It
   fails when an entry point is missing from the tarball or a `workspace:*`
   range survived packing.
3. `stage.mjs` stages each tarball whose version is not on npm yet, and tags the
   commit `<name>@<version>`.

The commands pin `npm@12.2.3` through `pnpm dlx` because `npm stage` needs npm
11.15 or later, and the npm on your PATH depends on which Node is active.

## When a release stops halfway

Staging is per package. Run `make release` again: it skips versions already on
npm and stages the rest.

A version that is already staged fails to stage a second time. List the staged
versions, then approve or reject the one in the way:

```bash
pnpm dlx npm@12.2.3 stage list
pnpm dlx npm@12.2.3 stage reject <id>
```

The tags are written when a version is staged, before you approve it. A tag
does not prove the version is public, so check the registry.

## Checking a package before releasing

`make pack` builds, then lists what each package would ship and runs the same
tarball checks as the release. It publishes nothing.

To try a package as a user would install it:

```bash
pnpm build
cd packages/ngn
pnpm pack && npm install -g ./apisurf-ngn-*.tgz && ngn --version

cd ../ui
pnpm pack && npm install -g ./apisurf-ngnui-*.tgz && ngnui --version
```

A tarball should hold `dist/`, `LICENSE`, `README.md` and `package.json`, plus
`bin/` for `ngnui`. It should not hold `src/`, `node_modules/` or `.ts` sources.
