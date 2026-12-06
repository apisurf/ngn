# Development and release tasks. Run `make` to see them all.

SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help install dev ui ngnui build lint typecheck test format format-check check service-smoke \
	changeset version pack release

# Sections come from `##@ Name` lines, targets from `target: ## description`.
# Colors only when stdout is a terminal and NO_COLOR is unset.
help:
	@if [ -t 1 ] && [ -z "$${NO_COLOR:-}" ]; then \
		bold=$$'\033[1m'; dim=$$'\033[2m'; cyan=$$'\033[36m'; reset=$$'\033[0m'; \
	fi; \
	printf "%sngn%s %s· schedule Node tasks, record every run, browse them%s\n\n" "$$bold" "$$reset" "$$dim" "$$reset"; \
	printf "Usage: make %s<target>%s\n" "$$cyan" "$$reset"; \
	awk -v bold="$$bold" -v cyan="$$cyan" -v reset="$$reset" ' \
		/^##@ / { printf "\n%s%s%s\n", bold, substr($$0, 5), reset; next } \
		/^[a-zA-Z0-9_-]+:.*## / { \
			split($$0, parts, ":.*## "); \
			printf "  %s%-14s%s %s\n", cyan, parts[1], reset, parts[2] \
		}' $(MAKEFILE_LIST); \
	printf "\n%sRelease workflow%s\n" "$$bold" "$$reset"; \
	printf "  1. %smake changeset%s    describe the change and pick patch, minor or major\n" "$$cyan" "$$reset"; \
	printf "  2. %smake version%s      apply pending changesets: bump versions, write CHANGELOGs\n" "$$cyan" "$$reset"; \
	printf "  3. %sgit add -A && git commit -m \"Version x.y.z\"%s\n" "$$cyan" "$$reset"; \
	printf "  4. %smake release%s      check, build, stage on npm and tag\n" "$$cyan" "$$reset"; \
	printf "  5. %spnpm dlx npm@12.2.3 stage approve <id>%s publish each staged version (2FA)\n" "$$cyan" "$$reset"; \
	printf "  6. %sgit push --follow-tags%s\n" "$$cyan" "$$reset"

##@ Development

install: ## Install dependencies from the lockfile
	pnpm install --frozen-lockfile

dev: ## Rebuild every package on change
	pnpm dev

# NGN_DB must be absolute: the dev server runs with packages/ui as its cwd.
ui: ## Start the ngnui dev server (NGN_DB=/abs/ngn.sqlite, NGN_LIVE=http://127.0.0.1:4545)
	pnpm ui

ngnui: ## Run the built ngnui (ARGS="--db ./ngn.sqlite --live http://127.0.0.1:4545")
	pnpm ngnui $(ARGS)

build: ## Build every package
	pnpm build

lint: ## Lint every package with oxlint
	pnpm lint

typecheck: ## Typecheck every package
	pnpm typecheck

test: ## Run every test suite
	pnpm test

format: ## Format the repo with oxfmt
	pnpm fmt

format-check: ## Check formatting without writing
	pnpm fmt:check

# Registers a real launchd or systemd service named ngn-smoke for about a
# minute, then removes it. Not part of `check`: run it yourself.
service-smoke: ## Try ngn service for real on this machine: install, run, restart, stop, uninstall
	pnpm --filter @apisurf/ngn... build
	packages/ngn/scripts/service-smoke.sh

check: ## Lint, typecheck, test, check formatting and build
	pnpm lint
	pnpm typecheck
	pnpm test
	pnpm fmt:check
	pnpm build

##@ Release

changeset: ## Record a change for the next release
	pnpm changeset

version: ## Apply pending changesets to versions and CHANGELOGs
	pnpm changeset version

# Packs with pnpm, because pnpm rewrites workspace:* versions and npm does not.
pack: ## List what each publishable package would ship, and verify its entry points
	pnpm build
	@node distribution/check-pack.mjs

# Refuses a dirty tree because the release tags whatever commit is checked out.
# Stages instead of publishing, so the token only needs "stage only" access: each
# version stays private until you approve it with 2FA (`npm stage approve`).
# The tarballs stay in a fresh temp dir that the OS clears. See distribution/README.md.
release: ## Stage every version not yet on npm (asks for a token)
	@if [ -n "$$(git status --porcelain)" ]; then \
		echo "Working tree is dirty: commit the version bump before releasing."; exit 1; \
	fi
	@if ls .changeset/*.md 2>/dev/null | grep -qv README.md; then \
		echo "Unapplied changesets: run 'make version' and commit first."; exit 1; \
	fi
	@$(MAKE) --no-print-directory check
	@out="$$(mktemp -d -t ngn-release)"; \
	node distribution/check-pack.mjs --out "$$out" || exit 1; \
	token="$${NPM_TOKEN:-}"; \
	if [ -z "$$token" ]; then \
		echo "npm granular access token: \"Read and write (stage only)\" on the whole @apisurf scope."; \
		read -rsp "Token (hidden, kept in memory only): " token; echo; \
	fi; \
	[ -n "$$token" ] || { echo "No token entered."; exit 1; }; \
	NPM_TOKEN="$$token" NPM_CONFIG_USERCONFIG="$(CURDIR)/distribution/release.npmrc" node distribution/stage.mjs "$$out"
