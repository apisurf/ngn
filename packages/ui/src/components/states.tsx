// The pages shown instead of data: nothing recorded yet, a file that is not an
// ngn database, a link to something that is not there, an error.

import type { ErrorComponentProps } from "@tanstack/react-router";
import { getRouteApi, Link } from "@tanstack/react-router";
import type * as React from "react";
import { css, cx } from "styled-system/css";
import { IconAlert } from "./icons";
import { Empty, mono } from "./primitives";

const root = getRouteApi("__root__");

export const command = cx(
  mono,
  css({
    display: "block",
    textAlign: "left",
    bg: "well",
    border: "1px solid",
    borderColor: "line",
    rounded: "md",
    px: "3",
    py: "2",
    mt: "3",
    whiteSpace: "pre-wrap",
  }),
);

export function NotFound() {
  return (
    <Empty title="Nothing here">
      That task or run is not in this database — it may be from another file.{" "}
      <Link to="/" className={css({ color: "accent" })}>
        Back to the canvas
      </Link>
    </Empty>
  );
}

export function RouteError({ error }: ErrorComponentProps) {
  return (
    <Empty title="Something went wrong reading the database" icon={<IconAlert size={22} />}>
      <pre className={cx(command, css({ color: "bad" }))}>
        {error instanceof Error ? error.message : String(error)}
      </pre>
    </Empty>
  );
}

/**
 * What stands in for every page while there is nothing it could show: no file
 * yet, or a file that is not ngn's. Null otherwise, so a page returns it early
 * without knowing which case applies.
 */
export function useUnreadable(): React.ReactNode {
  const ws = root.useLoaderData();
  if (ws.schema.state === "missing") return <Welcome path={ws.path} />;
  if (ws.schema.state === "foreign") {
    return (
      <Empty title="This is not an ngn run database" icon={<IconAlert size={22} />}>
        <p className={css({ m: "0" })}>
          <span className={mono}>{ws.path}</span> has tables, but not ngn's — it is missing{" "}
          <span className={mono}>{ws.schema.missing.join(", ")}</span>. A task's own{" "}
          <span className={mono}>ctx.sqlite</span> file sits next to the task; the run database is
          the one <span className={mono}>dbPath</span> in ngn.config.ts names.
        </p>
        <code className={command}>ngnui --db ./ngn.sqlite</code>
      </Empty>
    );
  }
  return null;
}

/** From nothing to a first run, in the order the commands are typed. */
const FIRST_STEPS = [
  { does: "Set up a project", command: "ngn init", note: "writes ngn.config.ts and tasks/" },
  {
    does: "Add a task",
    command: "ngn add hello.ts",
    note: "a file with a schedule and a function",
  },
  { does: "Start the scheduler", command: "ngn run", note: "runs every task until Ctrl-C" },
];

/**
 * The first screen of a project that has not run yet: what ngnui is, the three
 * commands that put a run in it, and the file it is waiting on.
 */
function Welcome({ path }: { path: string }) {
  return (
    <div
      className={css({
        display: "flex",
        flexDir: "column",
        alignItems: "center",
        justifyContent: "center",
        h: "full",
        minH: "0",
        px: "6",
        py: "8",
        overflow: "auto",
      })}
    >
      <div
        className={css({ display: "flex", flexDir: "column", gap: "4", w: "full", maxW: "460px" })}
      >
        <div className={css({ display: "flex", flexDir: "column", gap: "1.5" })}>
          <img src="/favicon.svg" alt="" width={36} height={36} className={css({ mb: "2" })} />
          <h2
            className={css({
              m: "0",
              fontSize: "20px",
              fontWeight: "600",
              letterSpacing: "-0.01em",
            })}
          >
            No runs yet
          </h2>
          <p className={css({ m: "0", color: "muted", fontSize: "13.5px", lineHeight: "1.55" })}>
            ngnui shows what <span className={mono}>ngn run</span> records: your tasks, every run,
            and each run's logs and timings. Nothing has been recorded yet.
          </p>
        </div>

        <ol
          className={css({
            listStyle: "none",
            m: "0",
            p: "0",
            border: "1px solid",
            borderColor: "line",
            rounded: "lg",
            bg: "raised",
            overflow: "hidden",
          })}
        >
          {FIRST_STEPS.map((step, index) => (
            <li
              key={step.command}
              className={css({
                display: "flex",
                alignItems: "center",
                gap: "3",
                px: "3",
                py: "2.5",
                borderBottom: "1px solid",
                borderColor: "line",
                _last: { borderBottom: "none" },
              })}
            >
              <span
                className={css({
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  w: "22px",
                  h: "22px",
                  rounded: "full",
                  bg: "selected",
                  color: "fg",
                  fontFamily: "mono",
                  fontSize: "11.5px",
                  fontWeight: "700",
                  flexShrink: 0,
                })}
              >
                {index + 1}
              </span>
              <span className={css({ minW: "0", flex: "1" })}>
                <span className={css({ display: "block", fontWeight: "500" })}>{step.does}</span>
                <span className={css({ display: "block", color: "faint", fontSize: "12px" })}>
                  {step.note}
                </span>
              </span>
              <code
                className={cx(
                  mono,
                  css({
                    bg: "well",
                    border: "1px solid",
                    borderColor: "line",
                    rounded: "md",
                    px: "2",
                    py: "1",
                    whiteSpace: "nowrap",
                    userSelect: "all",
                  }),
                )}
              >
                {step.command}
              </code>
            </li>
          ))}
        </ol>

        <p className={css({ m: "0", color: "muted", fontSize: "12px", lineHeight: "1.55" })}>
          Runs show up here as they are recorded; turn on <b>Follow</b> to watch them land. Already
          running? ngnui is reading the file below, so check that{" "}
          <span className={mono}>dbPath</span> in ngn.config.ts names it.
          <span
            className={cx(
              mono,
              css({ display: "block", mt: "1.5", color: "faint", wordBreak: "break-all" }),
            )}
          >
            {path}
          </span>
        </p>
      </div>
    </div>
  );
}
