// The frame every page renders inside: the canvas, with the open page over it.
//
//   ┌ top bar: ngnui · Canvas · Overview · Runs · Editor · Go to… ⌘K · Follow ⟳ ⚙ ┐
//   ├ on the canvas: is anything wrong · on a task or run: Canvas › sync.ts › #41 ┤
//   │ canvas: tasks and their runs, pan and zoom, or the open page laid flat   │
//   │ over it                                                                  │
//   ├──────────────────────────────────────────────────────────────────────────┤
//   └ status bar: file · runtime · running · stalled · Follow state ───────────┘
//
// The canvas is the home page. Opening anything (a node, a link, ⌘K) drops its
// page as a flat layer over the canvas, one layer per crumb. Nothing in the
// frame remounts on navigation, so the canvas keeps its viewport under
// whatever is open.
//
// The second bar is only there when it has something to say. The top bar's own
// pages (Overview, Runs, Editor, Services) are already marked in the top bar,
// so they get no crumbs and the room goes to the page.

import { getRouteApi, Link } from "@tanstack/react-router";
import * as React from "react";
import { css, cx } from "styled-system/css";
import { Canvas } from "~/canvas/canvas";
import { CrumbBar, Layers, useCrumbs, useDepth } from "~/canvas/layers";
import { basename, formatAgo, formatCount, plural } from "~/lib/format";
import type { Tone } from "~/lib/ngn";
import { verdict } from "~/lib/ngn";
import { useNow, usePrefs } from "~/lib/prefs";
import { CommandPalette, useCommandPalette } from "./command-palette";
import {
  IconAlert,
  IconCanvas,
  IconCheckCircle,
  IconCode,
  IconDatabase,
  IconHistory,
  IconOverview,
  IconRefresh,
  IconSearch,
  IconServer,
  IconXCircle,
} from "./icons";
import { IconButton, Kbd, mono, toneText, truncate } from "./primitives";
import { SettingsMenu } from "./settings-menu";
import { useUnreadable } from "./states";

const root = getRouteApi("__root__");

export function Shell({ children }: { children: React.ReactNode }) {
  useSlashToFilter();
  const [palette, setPalette] = useCommandPalette();
  const depth = useDepth();
  const onCanvas = depth === 0;
  // One of the top bar's own pages: the top bar already says where this is.
  const section = useSection();
  const topLevel = depth === 1 && section !== "/";
  const unreadable = useUnreadable();
  const { refresh } = usePrefs();

  // Back on the canvas, re-read the file, so it shows the runs that landed
  // while a page was open over it.
  const wasCovered = React.useRef(false);
  React.useEffect(() => {
    if (onCanvas && wasCovered.current) refresh();
    wasCovered.current = !onCanvas;
  }, [onCanvas, refresh]);

  return (
    <div className={css({ display: "flex", flexDir: "column", h: "100vh", bg: "chrome" })}>
      <TopBar onGoTo={() => setPalette(true)} />
      {palette ? <CommandPalette close={() => setPalette(false)} /> : null}
      {onCanvas ? <CanvasBar /> : topLevel ? null : <CrumbBar />}
      <main className={css({ position: "relative", flex: "1", minH: "0", overflow: "hidden" })}>
        <Canvas covered={!onCanvas} />
        {unreadable && onCanvas ? (
          // Says why the canvas has no tasks or runs on it, in their place.
          <div
            className={css({
              position: "absolute",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 4,
              w: "min(560px, calc(100% - 32px))",
              maxH: "calc(100% - 32px)",
              overflow: "auto",
              bg: "raised",
              border: "1px solid {colors.line}",
              rounded: "12px",
              boxShadow: "pop",
            })}
          >
            {unreadable}
          </div>
        ) : null}
        <Layers>{children}</Layers>
      </main>
      <StatusBar />
    </div>
  );
}

/** `/` focuses the open page's own filter, when it has one (Runs has one). */
function useSlashToFilter() {
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
        return;
      const own = document.querySelector<HTMLInputElement>("main input[data-page-filter]");
      if (!own) return;
      event.preventDefault();
      own.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

// -----------------------------------------------------------------------------
// Top bar
// -----------------------------------------------------------------------------

/** The places to be, in the order the top bar lists them. The canvas is home. */
const NAV = [
  { to: "/", label: "Canvas", hint: "Your tasks and their latest runs", icon: IconCanvas },
  {
    to: "/overview",
    label: "Overview",
    hint: "Is anything wrong, and every task's health",
    icon: IconOverview,
  },
  { to: "/runs", label: "Runs", hint: "Every run of every task, filtered", icon: IconHistory },
  {
    to: "/live",
    label: "Editor",
    hint: "Run code once in this project's ngn run, with its config and env",
    icon: IconCode,
  },
  {
    to: "/services",
    label: "Services",
    hint: "Every project ngn service keeps running on this machine, and its output",
    icon: IconServer,
  },
] as const;

type Section = (typeof NAV)[number]["to"];

/** Which of them the open page belongs to: a task or a run is part of the canvas. */
function useSection(): Section {
  const first = useCrumbs()[1]?.href.split("?")[0];
  return first === "/overview" || first === "/runs" || first === "/live" || first === "/services"
    ? first
    : "/";
}

/** What needs a look, counted from what the frame already loaded. */
function useHealth(): { tone: Tone; text: string; problems: number } {
  const ws = root.useLoaderData();
  const tasks = ws.tasks.filter((task) => !task.editor);
  const failing = tasks.filter((task) => task.last_outcome === "failure").length;
  const stalled = tasks.filter((task) => task.stalled_run_id != null).length;
  const paused = tasks.filter((task) => task.schedule?.state === "paused").length;
  if (failing + stalled === 0) {
    const all = verdict({ tasks: tasks.length, failing: 0, stalled: [], stale: 0, paused }, ws.now);
    return { tone: tasks.length ? "ok" : "neutral", text: all.text, problems: 0 };
  }
  const text = [
    failing ? `${plural(failing, "task")} failing` : null,
    stalled ? `${plural(stalled, "task")} stalled` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return { tone: failing ? "bad" : "warn", text, problems: failing + stalled };
}

const navLink = css({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  gap: "1.5",
  h: "30px",
  px: "2.5",
  rounded: "md",
  color: "muted",
  fontSize: "13px",
  fontWeight: "500",
  textDecoration: "none",
  whiteSpace: "nowrap",
  transition: "background 80ms, color 80ms",
  "& svg": { color: "faint", transition: "color 80ms" },
  _hover: { color: "fg", bg: "hover", "& svg": { color: "muted" } },
  "&[data-active=true]": {
    color: "fg",
    bg: "selected",
    fontWeight: "600",
    "& svg": { color: "fg" },
  },
  _focusVisible: { outline: "2px solid", outlineColor: "accent", outlineOffset: "1px" },
});

/** The count beside Overview while something needs a look. */
const navBadge = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minW: "16px",
  h: "16px",
  px: "1",
  rounded: "full",
  color: "white",
  fontSize: "10.5px",
  fontWeight: "700",
  fontVariantNumeric: "tabular-nums",
  lineHeight: "1",
});

const BADGE_BG: Partial<Record<Tone, string>> = {
  bad: css({ bg: "bad", _dark: { color: "chrome" } }),
  warn: css({ bg: "warn", _dark: { color: "chrome" } }),
};

function TopBar({ onGoTo }: { onGoTo: () => void }) {
  const { prefs, set, refresh } = usePrefs();
  const [settings, setSettings] = React.useState(false);
  const section = useSection();
  const health = useHealth();

  return (
    <header
      className={css({
        display: "grid",
        // The search sits in the space the nav and the controls leave, centred in it,
        // so a longer nav pushes it aside rather than running under it.
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        alignItems: "center",
        gap: "3",
        h: "48px",
        px: "3",
        flexShrink: 0,
        bg: "raised",
        borderBottom: "1px solid",
        borderColor: "line",
      })}
    >
      <div className={css({ display: "flex", alignItems: "center", gap: "4", minW: "0" })}>
        <Link
          to="/"
          title="ngnui: back to the canvas"
          className={css({
            display: "flex",
            alignItems: "center",
            gap: "2",
            color: "fg",
            textDecoration: "none",
            flexShrink: 0,
          })}
        >
          <img src="/favicon.svg" alt="" width={24} height={24} />
          {/* Set in mono, the way the name reads in a terminal. */}
          <span
            className={css({
              fontFamily: "mono",
              fontWeight: "700",
              letterSpacing: "-0.03em",
              fontSize: "15px",
              lgDown: { display: "none" },
            })}
          >
            ngn<span className={css({ color: "faint", fontWeight: "500" })}>ui</span>
          </span>
        </Link>
        <nav
          aria-label="Pages"
          className={css({ display: "flex", alignItems: "center", gap: "0.5", minW: "0" })}
        >
          {NAV.map(({ to, label, hint, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              title={hint}
              className={navLink}
              data-active={section === to}
              aria-current={section === to ? "page" : undefined}
            >
              <Icon size={14} />
              {label}
              {to === "/overview" && health.problems ? (
                <span className={cx(navBadge, BADGE_BG[health.tone])} title={health.text}>
                  {health.problems}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
      </div>

      <button
        type="button"
        onClick={onGoTo}
        title="Go to a task, a run or a page (⌘K)"
        className={css({
          display: "inline-flex",
          alignItems: "center",
          gap: "2",
          h: "30px",
          w: "min(340px, 100%)",
          justifySelf: "center",
          px: "2.5",
          rounded: "md",
          border: "1px solid",
          borderColor: "line",
          bg: "well",
          color: "faint",
          cursor: "pointer",
          fontSize: "12.5px",
          transition: "border-color 80ms, background 80ms",
          _hover: { color: "muted", borderColor: "lineStrong", bg: "raised" },
          _focusVisible: { outline: "2px solid", outlineColor: "accent", outlineOffset: "1px" },
        })}
      >
        <IconSearch size={13} />
        <span className={truncate}>Go to a task, run or page…</span>
        <span className={css({ ml: "auto", display: "inline-flex" })}>
          <Kbd>⌘K</Kbd>
        </span>
      </button>

      <div
        className={css({
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: "1.5",
        })}
      >
        <button
          type="button"
          aria-pressed={prefs.follow}
          onClick={() => set("follow", !prefs.follow)}
          title={
            prefs.follow
              ? "Following: re-reading the file every 2 s"
              : "Follow the file as runs write to it"
          }
          className={css({
            display: "inline-flex",
            alignItems: "center",
            gap: "1.5",
            h: "30px",
            px: "2.5",
            rounded: "md",
            border: "1px solid",
            borderColor: "line",
            bg: "raised",
            color: "muted",
            cursor: "pointer",
            fontSize: "12.5px",
            fontWeight: "500",
            _hover: { color: "fg", borderColor: "lineStrong" },
            // On, it is alive like a run still going: blue, not a verdict's green.
            "&[aria-pressed=true]": { color: "info", borderColor: "info", bg: "accentSoft" },
          })}
        >
          <span
            className={cx(
              css({ w: "7px", h: "7px", rounded: "full", bg: "faint" }),
              prefs.follow &&
                css({
                  bg: "info",
                  animation: "pulse 1.8s ease-in-out infinite",
                  _motionReduce: { animation: "none" },
                }),
            )}
          />
          Follow
        </button>
        <IconButton label="Refresh" onClick={refresh}>
          <IconRefresh />
        </IconButton>
        <SettingsMenu open={settings} setOpen={setSettings} />
      </div>
    </header>
  );
}

// -----------------------------------------------------------------------------
// The canvas's own bar: is anything wrong, where a page has its crumbs
// -----------------------------------------------------------------------------

const HEALTH_ICON: Record<Tone, React.ReactNode> = {
  ok: <IconCheckCircle size={14} />,
  bad: <IconXCircle size={14} />,
  warn: <IconAlert size={14} />,
  info: null,
  neutral: null,
};

const barFact = css({ display: "inline-flex", alignItems: "center", gap: "1", color: "muted" });

/**
 * Sits where a page has its crumbs, and says whether anything on the canvas
 * needs a look. The Overview has the details.
 */
function CanvasBar() {
  const ws = root.useLoaderData();
  const health = useHealth();
  const tasks = ws.tasks.filter((task) => !task.editor).length;

  return (
    <div
      className={css({
        display: "flex",
        alignItems: "center",
        gap: "4",
        h: "36px",
        px: "4",
        flexShrink: 0,
        fontSize: "12px",
        bg: "chrome",
        borderBottom: "1px solid",
        borderColor: "line",
        whiteSpace: "nowrap",
        overflow: "hidden",
      })}
    >
      {ws.counts ? (
        <>
          <Link
            to="/overview"
            title="Open the Overview"
            className={cx(
              css({
                display: "inline-flex",
                alignItems: "center",
                gap: "1.5",
                fontWeight: "600",
                textDecoration: "none",
                _hover: { textDecoration: "underline" },
              }),
              toneText(health.tone),
            )}
          >
            {HEALTH_ICON[health.tone]}
            {health.text}
          </Link>
          <span className={barFact}>{plural(tasks, "task")}</span>
          <span className={barFact}>{plural(ws.counts.runs, "run")} recorded</span>
          <span
            className={css({
              ml: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: "1.5",
              color: "faint",
              mdDown: { display: "none" },
            })}
          >
            Click a task or a run to open it
            <Kbd>F</Kbd>
            fits everything
          </span>
        </>
      ) : (
        <span className={barFact}>Waiting for the first run</span>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Status bar
// -----------------------------------------------------------------------------

const statusLink = css({ textDecoration: "none", _hover: { textDecoration: "underline" } });

/**
 * What ngnui is reading and what the system is doing: the file, the live
 * runtime, runs that are going or stalled (each a link to them), and whether
 * the page is following the file. The file's full path is in the settings menu.
 */
function StatusBar() {
  const ws = root.useLoaderData();
  const { prefs, lastRefresh } = usePrefs();
  const now = useNow(ws.now, 1000);
  const c = ws.counts;
  const item = css({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    whiteSpace: "nowrap",
    minW: "0",
  });

  return (
    <footer
      className={css({
        display: "flex",
        alignItems: "center",
        gap: "4",
        h: "26px",
        px: "3",
        flexShrink: 0,
        fontSize: "11px",
        color: "muted",
        bg: "raised",
        borderTop: "1px solid",
        borderColor: "line",
        overflow: "hidden",
      })}
    >
      <span className={item} title={`Database: ${ws.path}`}>
        <IconDatabase size={12} />
        <span className={cx(mono, truncate, css({ fontSize: "11px" }))}>{basename(ws.path)}</span>
      </span>
      <span className={item} title={ws.live ?? "No live runtime: the editor is off"}>
        <IconCode size={12} />
        {ws.live ? `runtime ${ws.live.replace(/^https?:\/\//, "")}` : "runtime off"}
      </span>
      {c?.open ? (
        <Link
          to="/runs"
          search={{ q: "status:running" }}
          className={cx(item, statusLink, css({ color: "info" }))}
        >
          {formatCount(c.open)} running
        </Link>
      ) : null}
      {c?.stalled ? (
        <Link
          to="/runs"
          search={{ q: "status:stalled" }}
          className={cx(item, statusLink, css({ color: "warn" }))}
          title="No end recorded, long past when they should have finished"
        >
          {formatCount(c.stalled)} stalled
        </Link>
      ) : null}
      <span className={cx(item, css({ ml: "auto" }))}>
        {prefs.follow ? (
          <span className={css({ color: "info" })}>● Following</span>
        ) : (
          <span>Read-only</span>
        )}
        {lastRefresh ? (
          <span className={css({ color: "faint" })}>· read {formatAgo(now, lastRefresh)}</span>
        ) : null}
      </span>
    </footer>
  );
}
