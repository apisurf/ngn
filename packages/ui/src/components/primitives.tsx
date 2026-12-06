// The shared vocabulary. One thing is drawn one way everywhere: a run status is
// always a RunBadge, a sub-tab strip is always a TabList, a filter box is
// always a FilterInput — so two panes showing different data still read as one
// application.
//
// Panda extracts styles statically, so colour-by-value is done with lookup
// tables of pre-built classes rather than `css({ color: variable })`.

import { Link } from "@tanstack/react-router";
import * as React from "react";
import { css, cx } from "styled-system/css";
import type { LogLevel, Tone } from "~/lib/ngn";
import { LEVEL_TONE, logLevel, readSkip, runStateLabel, runTone, seriesSlot } from "~/lib/ngn";
import {
  IconAlert,
  IconCheck,
  IconCheckCircle,
  IconClock,
  IconCopy,
  IconSearch,
  IconXCircle,
} from "./icons";

export const mono = css({ fontFamily: "mono", fontSize: "12px" });
export const truncate = css({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
export const faintText = css({ color: "faint" });
/** Read by a screen reader, not drawn: a page's name when the frame already shows it. */
export const visuallyHidden = css({
  position: "absolute",
  w: "1px",
  h: "1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
});

// -----------------------------------------------------------------------------
// Tones: run statuses, log levels, timing labels
// -----------------------------------------------------------------------------

const TONE_TEXT: Record<Tone, string> = {
  ok: css({ color: "ok" }),
  info: css({ color: "info" }),
  warn: css({ color: "warn" }),
  bad: css({ color: "bad" }),
  neutral: css({ color: "muted" }),
};

const TONE_PILL: Record<Tone, string> = {
  ok: css({ color: "ok", bg: "okSoft" }),
  info: css({ color: "info", bg: "accentSoft" }),
  warn: css({ color: "warn", bg: "warnSoft" }),
  bad: css({ color: "bad", bg: "badSoft" }),
  neutral: css({ color: "muted", bg: "hover" }),
};

const TONE_DOT: Record<Tone, string> = {
  ok: css({ bg: "ok" }),
  info: css({ bg: "info" }),
  warn: css({ bg: "warn" }),
  bad: css({ bg: "bad" }),
  neutral: css({ bg: "faint" }),
};

/**
 * Fills for bars and chart marks. A success is the bulk of every chart, so it
 * is a mid grey rather than green: the colour is left for the bars that need a
 * look. A skip is a lighter grey, so the two still read apart.
 */
export const TONE_BAR: Record<Tone, string> = {
  ok: css({ bg: "muted", opacity: 0.55 }),
  info: css({ bg: "info" }),
  warn: css({ bg: "warn" }),
  bad: css({ bg: "bad" }),
  neutral: css({ bg: "faint", opacity: 0.45 }),
};

export function toneText(tone: Tone): string {
  return TONE_TEXT[tone];
}

/**
 * `Failed` in a list, as a pill in a header.
 *
 * In a list the row's dot already carries the colour, so the word is only
 * coloured when it needs reading first: a failure, or a run still going. A
 * column of green "Succeeded" is the usual case, and reads as noise.
 */
export function RunBadge({
  status,
  stalled = false,
  pill = false,
}: {
  status: string | null;
  stalled?: boolean;
  pill?: boolean;
}) {
  const tone = runTone(status, stalled);
  const label = runStateLabel(status, stalled);
  if (!pill) {
    return (
      <span
        className={cx(
          css({ flexShrink: 0, whiteSpace: "nowrap" }),
          tone === "bad" || tone === "info" || tone === "warn"
            ? TONE_TEXT[tone]
            : css({ color: "muted" }),
          tone === "bad" || tone === "warn" ? css({ fontWeight: "500" }) : undefined,
        )}
        title={stalled ? "No end recorded, long past when it should have finished" : undefined}
      >
        {label}
      </span>
    );
  }
  return <Pill tone={tone}>{label}</Pill>;
}

/**
 * A run's status with what qualifies it: why ngn skipped it, and which try of
 * its tick it was. The one cell every run list uses.
 */
export function RunOutcome({
  run,
}: {
  run: {
    status: string;
    stalled?: boolean;
    skip_reason: string | null;
    blocked_by?: number | null;
    attempt: number;
    attempts: number;
  };
}) {
  const note =
    run.status === "skipped"
      ? readSkip(run.skip_reason).short
      : run.attempts > 1
        ? `try ${run.attempt}/${run.attempts}`
        : null;
  return (
    <span
      className={css({ display: "inline-flex", alignItems: "baseline", gap: "1.5", minW: "0" })}
    >
      <RunBadge status={run.status} stalled={run.stalled} />
      {note && run.blocked_by != null ? (
        // The row itself opens this run; the note opens the one it waited on.
        <Link
          to="/runs/$runId"
          params={{ runId: String(run.blocked_by) }}
          onClick={(e) => e.stopPropagation()}
          title={`Skipped: run #${run.blocked_by} was still going`}
          className={cx(
            truncate,
            css({
              color: "faint",
              fontSize: "11.5px",
              textDecoration: "none",
              _hover: { color: "accent", textDecoration: "underline" },
            }),
          )}
        >
          {note} #{run.blocked_by}
        </Link>
      ) : note ? (
        <span
          className={cx(truncate, css({ color: "faint", fontSize: "11.5px" }))}
          title={
            run.status === "skipped"
              ? (run.skip_reason ?? "The task's shouldSkip returned true")
              : undefined
          }
        >
          {note}
        </span>
      ) : null}
    </span>
  );
}

const LEVEL_TEXT: Record<LogLevel, string> = { info: "INFO", warn: "WARN", error: "ERROR" };

/** A log line's level, fixed-width so a column of them lines the messages up. */
export function LevelBadge({ status }: { status: string }) {
  const level = logLevel(status);
  return (
    <span
      className={cx(
        css({
          display: "inline-block",
          w: "42px",
          flexShrink: 0,
          fontFamily: "mono",
          fontSize: "10.5px",
          fontWeight: "700",
          letterSpacing: "0.02em",
        }),
        level === "info" ? css({ color: "faint" }) : TONE_TEXT[LEVEL_TONE[level]],
      )}
    >
      {LEVEL_TEXT[level]}
    </span>
  );
}

const SERIES_BG = [
  css({ bg: "series1" }),
  css({ bg: "series2" }),
  css({ bg: "series3" }),
  css({ bg: "series4" }),
  css({ bg: "series5" }),
  css({ bg: "series6" }),
  css({ bg: "series7" }),
  css({ bg: "series8" }),
];

const SERIES_TEXT = [
  css({ color: "series1" }),
  css({ color: "series2" }),
  css({ color: "series3" }),
  css({ color: "series4" }),
  css({ color: "series5" }),
  css({ color: "series6" }),
  css({ color: "series7" }),
  css({ color: "series8" }),
];

/** The fill a timing label is drawn in, the same in every run. */
export function seriesBg(label: string): string {
  return SERIES_BG[seriesSlot(label, SERIES_BG.length)]!;
}

export function seriesText(label: string): string {
  return SERIES_TEXT[seriesSlot(label, SERIES_TEXT.length)]!;
}

/** Blue is what is still going, so its dot beats; every other dot is still. */
const dotLive = css({
  animation: "pulse 1.8s ease-in-out infinite",
  _motionReduce: { animation: "none" },
});

export function Dot({ tone, title }: { tone: Tone; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        css({ display: "inline-block", w: "7px", h: "7px", rounded: "full", flexShrink: 0 }),
        TONE_DOT[tone],
        tone === "info" ? dotLive : undefined,
      )}
    />
  );
}

export function Pill({
  children,
  tone = "neutral",
  title,
}: {
  children: React.ReactNode;
  tone?: Tone;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        css({
          display: "inline-flex",
          alignItems: "center",
          gap: "1",
          px: "1.5",
          py: "0",
          rounded: "sm",
          fontSize: "11px",
          fontWeight: "500",
          whiteSpace: "nowrap",
          lineHeight: "18px",
        }),
        TONE_PILL[tone],
      )}
    >
      {children}
    </span>
  );
}

const VERDICT_ICON: Record<Tone, React.ReactNode> = {
  ok: <IconCheckCircle size={14} />,
  bad: <IconXCircle size={14} />,
  warn: <IconAlert size={14} />,
  info: <IconClock size={14} />,
  neutral: null,
};

/** How a run or a task is doing, in words and colour: the loudest thing in a header. */
export function VerdictBadge({
  tone,
  children,
  title,
}: {
  tone: Tone;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        css({
          display: "inline-flex",
          alignItems: "center",
          gap: "1.5",
          h: "24px",
          px: "2.5",
          rounded: "md",
          fontSize: "12.5px",
          fontWeight: "600",
          whiteSpace: "nowrap",
          flexShrink: 0,
        }),
        TONE_PILL[tone],
      )}
    >
      {VERDICT_ICON[tone]}
      {children}
    </span>
  );
}

/**
 * How many lines a run wrote, with its errors or warnings beside the count —
 * the worst of the two, so a row says one thing. A dash when it wrote none.
 */
export function LogCount({
  run,
}: {
  run: { log_count: number; error_count: number; warn_count: number };
}) {
  if (run.log_count === 0) return <span className={faintText}>—</span>;
  return (
    <>
      {run.log_count.toLocaleString("en-US")}
      {run.error_count ? (
        <span className={css({ color: "bad" })}> · {run.error_count} err</span>
      ) : run.warn_count ? (
        <span className={css({ color: "warn" })}> · {run.warn_count} warn</span>
      ) : null}
    </>
  );
}

// -----------------------------------------------------------------------------
// Buttons
// -----------------------------------------------------------------------------

const buttonBase = css.raw({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "1.5",
  h: "28px",
  px: "2.5",
  rounded: "md",
  border: "1px solid",
  borderColor: "line",
  bg: "raised",
  color: "fg",
  cursor: "pointer",
  whiteSpace: "nowrap",
  fontWeight: "500",
  fontSize: "12px",
  transition: "background 80ms",
  _hover: { bg: "hover" },
  _disabled: { opacity: 0.45, cursor: "default", _hover: { bg: "raised" } },
  _focusVisible: { outline: "2px solid", outlineColor: "accent", outlineOffset: "1px" },
});

/**
 * The one thing a page is there to do: Run now, Run. At most one per page.
 * Filled with the text colour, so no hue is spent on it.
 */
const buttonPrimary = css.raw({
  bg: "ink",
  borderColor: "ink",
  color: "inkFg",
  fontWeight: "600",
  _hover: { bg: "inkHover", borderColor: "inkHover" },
  _disabled: { _hover: { bg: "ink", borderColor: "ink" } },
});

// `css()` merges the two. With `cx` both atomic classes for a property would
// apply, and the stylesheet's order would pick the winner.
const BUTTON = { plain: css(buttonBase), primary: css(buttonBase, buttonPrimary) };

export function Button({
  className,
  primary = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={cx(primary ? BUTTON.primary : BUTTON.plain, className)}
      {...props}
    />
  );
}

const iconButton = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  w: "28px",
  h: "28px",
  rounded: "md",
  border: "none",
  bg: "transparent",
  color: "muted",
  cursor: "pointer",
  flexShrink: 0,
  _hover: { bg: "hover", color: "fg" },
  _disabled: { opacity: 0.35, cursor: "default", _hover: { bg: "transparent" } },
  _focusVisible: { outline: "2px solid", outlineColor: "accent" },
  "&[aria-pressed=true]": { color: "fg", bg: "selected" },
});

export function IconButton({
  label,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(iconButton, className)}
      {...props}
    />
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string | null; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      disabled={text == null}
      onClick={() => {
        if (text == null) return;
        void navigator.clipboard?.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      {copied ? "Copied" : label}
    </Button>
  );
}

// -----------------------------------------------------------------------------
// Tabs and segmented controls
// -----------------------------------------------------------------------------

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number | string;
  tone?: Tone;
  hidden?: boolean;
  /** Nothing to show there: still reachable, but dimmed so the eye skips it. */
  empty?: boolean;
}

export function TabList<T extends string>({
  items,
  value,
  onSelect,
  right,
  dense = false,
}: {
  items: TabItem<T>[];
  value: T;
  onSelect: (id: T) => void;
  right?: React.ReactNode;
  dense?: boolean;
}) {
  return (
    <div
      role="tablist"
      className={css({
        display: "flex",
        alignItems: "stretch",
        gap: "0.5",
        px: "3",
        borderBottom: "1px solid",
        borderColor: "line",
        flexShrink: 0,
        minH: dense ? "34px" : "38px",
        overflowX: "auto",
        scrollbarWidth: "none",
      })}
    >
      {items
        .filter((item) => !item.hidden)
        .map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-empty={item.empty || undefined}
              title={item.empty ? `${item.label}: nothing recorded` : undefined}
              onClick={() => onSelect(item.id)}
              className={css({
                position: "relative",
                display: "inline-flex",
                alignItems: "center",
                gap: "1.5",
                px: "2",
                border: "none",
                bg: "transparent",
                cursor: "pointer",
                color: "muted",
                fontWeight: "500",
                whiteSpace: "nowrap",
                _hover: { color: "fg" },
                "&[data-empty=true]": { color: "faint" },
                "&[aria-selected=true]": {
                  color: "fg",
                  _after: {
                    content: '""',
                    position: "absolute",
                    left: "2",
                    right: "2",
                    bottom: "-1px",
                    h: "2px",
                    rounded: "full",
                    bg: "fg",
                  },
                },
              })}
            >
              {item.label}
              {item.count !== undefined ? (
                <span
                  className={cx(
                    css({ fontSize: "11px", fontVariantNumeric: "tabular-nums" }),
                    item.tone ? TONE_TEXT[item.tone] : css({ color: "faint" }),
                  )}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      {right ? (
        <div
          className={css({
            ml: "auto",
            display: "flex",
            alignItems: "center",
            gap: "1.5",
            pl: "2",
          })}
        >
          {right}
        </div>
      ) : null}
    </div>
  );
}

/** A button that stays pressed: an on/off filter beside a Segmented. */
export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={css({
        h: "26px",
        px: "2",
        rounded: "md",
        border: "1px solid",
        borderColor: "line",
        bg: "transparent",
        color: "muted",
        cursor: "pointer",
        fontSize: "12px",
        _hover: { color: "fg" },
        "&[aria-pressed=true]": {
          color: "fg",
          borderColor: "lineStrong",
          bg: "selected",
          fontWeight: "500",
        },
      })}
    >
      {label}
    </button>
  );
}

export function Segmented<T extends string>({
  items,
  value,
  onSelect,
}: {
  items: { id: T; label: React.ReactNode; title?: string }[];
  value: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div
      className={css({
        display: "inline-flex",
        p: "2px",
        gap: "2px",
        rounded: "md",
        bg: "hover",
        flexShrink: 0,
      })}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.title}
          aria-pressed={item.id === value}
          onClick={() => onSelect(item.id)}
          className={css({
            display: "inline-flex",
            alignItems: "center",
            gap: "1",
            h: "22px",
            px: "2",
            rounded: "sm",
            border: "none",
            bg: "transparent",
            color: "muted",
            cursor: "pointer",
            fontSize: "12px",
            fontWeight: "500",
            _hover: { color: "fg" },
            "&[aria-pressed=true]": {
              bg: "raised",
              color: "fg",
              boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
            },
          })}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Inputs
// -----------------------------------------------------------------------------

export const FilterInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { shortcut?: string }
>(function FilterInput({ shortcut, className, ...props }, ref) {
  return (
    <label
      className={cx(
        css({
          display: "flex",
          alignItems: "center",
          gap: "1.5",
          h: "28px",
          px: "2",
          rounded: "md",
          border: "1px solid",
          borderColor: "line",
          bg: "canvas",
          color: "faint",
          minW: "0",
          _focusWithin: { borderColor: "accent", color: "muted" },
        }),
        className,
      )}
    >
      <IconSearch size={14} />
      <input
        ref={ref}
        type="search"
        spellCheck={false}
        autoComplete="off"
        className={css({
          flex: "1",
          minW: "0",
          border: "none",
          outline: "none",
          bg: "transparent",
          color: "fg",
          fontSize: "12px",
          "&::placeholder": { color: "faint" },
          "&::-webkit-search-cancel-button": { display: "none" },
        })}
        {...props}
      />
      {shortcut ? <Kbd>{shortcut}</Kbd> : null}
    </label>
  );
});

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className={css({
        fontFamily: "mono",
        fontSize: "10px",
        color: "faint",
        border: "1px solid",
        borderColor: "line",
        rounded: "xs",
        px: "1",
        lineHeight: "16px",
        flexShrink: 0,
      })}
    >
      {children}
    </kbd>
  );
}

// -----------------------------------------------------------------------------
// Layout pieces
// -----------------------------------------------------------------------------

/**
 * A number with its label above it — the header of every summary. Unboxed:
 * a row of them reads as one strip of facts, not a wall of cards.
 */
export function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
}) {
  return (
    <div
      className={css({
        display: "flex",
        flexDir: "column",
        gap: "0.5",
        minW: "0",
      })}
    >
      <span className={css({ fontSize: "12px", color: "muted" })}>{label}</span>
      <span
        className={cx(
          css({
            fontSize: "24px",
            fontWeight: "600",
            letterSpacing: "-0.02em",
            fontVariantNumeric: "tabular-nums",
            lineHeight: "1.25",
          }),
          tone ? TONE_TEXT[tone] : undefined,
        )}
      >
        {value}
      </span>
      {sub ? (
        <span className={cx(css({ fontSize: "11px" }), faintText, truncate)}>{sub}</span>
      ) : null}
    </div>
  );
}

/**
 * How every section is labelled, on a page and on the canvas: small mono
 * capitals behind a tick, like the legend on an instrument.
 */
export const sectionLabel = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1.5",
  fontFamily: "mono",
  fontSize: "10.5px",
  fontWeight: "600",
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "muted",
  m: "0",
  _before: {
    content: '""',
    w: "2px",
    h: "9px",
    rounded: "1px",
    bg: "fg",
    flexShrink: 0,
  },
});

export function SectionTitle({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className={css({ display: "flex", alignItems: "center", gap: "2", mb: "2", mt: "1" })}>
      <h2 className={sectionLabel}>{children}</h2>
      {right ? <div className={css({ ml: "auto" })}>{right}</div> : null}
    </div>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        css({
          rounded: "lg",
          border: "1px solid",
          borderColor: "line",
          bg: "raised",
          boxShadow: "card",
          overflow: "hidden",
        }),
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Callout({
  tone,
  title,
  children,
  icon,
}: {
  tone: Tone;
  title: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div
      className={cx(
        css({
          display: "flex",
          gap: "2.5",
          px: "3",
          py: "2.5",
          rounded: "md",
          alignItems: "flex-start",
        }),
        TONE_PILL[tone],
      )}
    >
      {icon ? <span className={css({ mt: "1px", flexShrink: 0 })}>{icon}</span> : null}
      <div className={css({ minW: "0", flex: "1" })}>
        <div className={css({ fontWeight: "600" })}>{title}</div>
        {children ? (
          <div className={css({ color: "fg", mt: "0.5", wordBreak: "break-word" })}>{children}</div>
        ) : null}
      </div>
    </div>
  );
}

export function Empty({
  title,
  children,
  icon,
}: {
  title: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div
      className={css({
        display: "flex",
        flexDir: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        gap: "1.5",
        px: "6",
        py: "10",
        color: "muted",
        h: "full",
        minH: "0",
      })}
    >
      {icon ? <div className={css({ color: "faint", mb: "1" })}>{icon}</div> : null}
      <div className={css({ fontWeight: "600", color: "fg", fontSize: "14px" })}>{title}</div>
      {children ? <div className={css({ maxW: "440px" })}>{children}</div> : null}
    </div>
  );
}

/** A table style shared by every grid of rows in the app. */
export const table = css({
  w: "full",
  borderCollapse: "separate",
  borderSpacing: "0",
  fontSize: "12.5px",
  "& th": {
    position: "sticky",
    top: "0",
    zIndex: "1",
    bg: "chrome",
    textAlign: "left",
    fontWeight: "500",
    fontSize: "11px",
    color: "muted",
    px: "3",
    py: "1.5",
    borderBottom: "1px solid",
    borderColor: "line",
    whiteSpace: "nowrap",
  },
  "& td": {
    px: "3",
    py: "1.5",
    borderBottom: "1px solid",
    borderColor: "line",
    verticalAlign: "middle",
  },
  "& tbody tr": { cursor: "default" },
  "& tbody tr[data-link]": { cursor: "pointer" },
  "& tbody tr:hover td": { bg: "hover" },
  // A picked row: the selection grey, and an ink tick down its left edge.
  "& tbody tr[aria-selected=true] td": { bg: "selected" },
  "& tbody tr[aria-selected=true] td:first-child": { boxShadow: "inset 2px 0 0 {colors.fg}" },
  "& td.num, & th.num": {
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});

/** A scrolling pane that fills its parent. */
export const scrollPane = css({ flex: "1", minH: "0", minW: "0", overflow: "auto" });

/** Padding for a page's scrolling content. */
export const pagePad = css({ px: "5", py: "4", display: "flex", flexDir: "column", gap: "5" });
