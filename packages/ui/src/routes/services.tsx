// Services: every project `ngn service install` keeps running on this machine,
// one row each, answering two questions:
//
//   Is it up?            running, stopped or crashed, its pid and for how long
//   Are its tasks fine?  the verdict `ngn status` gives, from its own database
//
// Under the list, the selected service's output: what its `ngn run` printed,
// crashes included. What each task logged is in the runs, on that project's
// own dashboard. ngnui shows one database at a time, so for another service
// the page gives the command that opens its dashboard.
//
// Read-only. Starting, stopping and restarting stay with `ngn service`.

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import { css, cx } from "styled-system/css";
import { IconAlert } from "~/components/icons";
import {
  Callout,
  Card,
  CopyButton,
  Dot,
  Empty,
  mono,
  pagePad,
  Pill,
  scrollPane,
  SectionTitle,
  table,
  toneText,
  truncate,
  visuallyHidden,
} from "~/components/primitives";
import { formatSpan } from "~/lib/format";
import type { Tone } from "~/lib/ngn";
import type { ServiceItem, ServiceStatus } from "~/server/api";
import { getServiceLog, getServices } from "~/server/api";

export interface ServicesSearch {
  name?: string;
}

export const Route = createFileRoute("/services")({
  validateSearch: (search: Record<string, unknown>): ServicesSearch => ({
    name: typeof search.name === "string" && search.name ? search.name : undefined,
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const page = await getServices();
    const name = deps.name ?? page.services[0]?.name;
    return { page, log: name ? await getServiceLog({ data: { name } }) : null, name };
  },
  staleTime: 0,
  component: ServicesPage,
});

const STATUS: Record<ServiceStatus, { tone: Tone; text: string }> = {
  running: { tone: "ok", text: "Running" },
  crashed: { tone: "bad", text: "Crashed" },
  stopped: { tone: "neutral", text: "Stopped" },
  missing: { tone: "warn", text: "Unit missing" },
};

function ServicesPage() {
  const { page, log, name } = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  const selected = page.services.find((service) => service.name === name) ?? null;

  return (
    <div className={scrollPane}>
      <div className={cx(pagePad, css({ w: "full", maxW: "1280px", mx: "auto", py: "5" }))}>
        <h1 className={visuallyHidden}>Services</h1>
        {page.unsupported ? (
          <Callout tone="warn" title="No services on this machine" icon={<IconAlert size={14} />}>
            {page.unsupported}.
          </Callout>
        ) : page.services.length === 0 ? (
          <Card>
            <Empty title="No services yet">
              <p className={css({ m: "0 0 8px" })}>
                A service keeps a project's <span className={mono}>ngn run</span> going in the
                background, started by the OS at login or boot and again after a crash.
              </p>
              <code className={mono}>ngn service install &lt;name&gt; [project folder]</code>
            </Empty>
          </Card>
        ) : (
          <>
            <section>
              <SectionTitle>Services</SectionTitle>
              <Card>
                <ServicesTable
                  services={page.services}
                  selected={name}
                  onSelect={(next) => void navigate({ search: { name: next }, replace: true })}
                />
              </Card>
            </section>
            {selected ? <ServiceDetail service={selected} log={log} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

function ServicesTable({
  services,
  selected,
  onSelect,
}: {
  services: ServiceItem[];
  selected: string | undefined;
  onSelect: (name: string) => void;
}) {
  return (
    <table className={table}>
      <thead>
        <tr>
          <th>Service</th>
          <th>Process</th>
          <th className="num">Up</th>
          <th>Tasks</th>
          <th>Project</th>
        </tr>
      </thead>
      <tbody>
        {services.map((service) => {
          const status = STATUS[service.status];
          return (
            <tr
              key={service.name}
              data-link
              aria-selected={service.name === selected}
              onClick={() => onSelect(service.name)}
              className={css({ "&[aria-selected=true] td": { bg: "accentSoft" } })}
            >
              <td>
                <span className={css({ fontWeight: "600" })}>{service.name}</span>
                {service.current ? (
                  <span className={css({ ml: "2" })}>
                    <Pill tone="info" title="This dashboard is showing its database">
                      this dashboard
                    </Pill>
                  </span>
                ) : null}
              </td>
              <td>
                <span className={css({ display: "inline-flex", alignItems: "center", gap: "1.5" })}>
                  <Dot tone={status.tone} />
                  <span className={toneText(status.tone)}>
                    {status.text}
                    {service.status === "crashed" && service.lastExit != null
                      ? ` (exit ${service.lastExit})`
                      : ""}
                  </span>
                  {service.pid ? (
                    <span className={cx(mono, css({ color: "faint" }))}>pid {service.pid}</span>
                  ) : null}
                </span>
              </td>
              <td className="num">
                {service.uptimeMs == null ? "—" : formatSpan(service.uptimeMs)}
              </td>
              <td>
                {service.health ? (
                  <span
                    className={css({ display: "inline-flex", alignItems: "center", gap: "1.5" })}
                  >
                    <Dot tone={service.health.tone} />
                    <span className={toneText(service.health.tone)}>{service.health.text}</span>
                  </span>
                ) : (
                  <span className={css({ color: "faint" })}>
                    {service.dbPath ? "no runs yet" : "runs kept in memory"}
                  </span>
                )}
              </td>
              <td className={css({ maxW: "360px" })}>
                <div className={cx(mono, truncate)} title={service.root}>
                  {service.root}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ServiceDetail({
  service,
  log,
}: {
  service: ServiceItem;
  log: { log: string; lines: string[] } | null;
}) {
  const lines = log?.lines ?? [];
  const pane = React.useRef<HTMLPreElement>(null);
  // The newest output is at the bottom, which is where a log is read from.
  const newest = lines.at(-1);
  React.useEffect(() => {
    if (pane.current) pane.current.scrollTop = pane.current.scrollHeight;
  }, [lines.length, newest]);

  return (
    <section>
      <SectionTitle
        right={
          <div className={css({ display: "flex", gap: "1.5" })}>
            <CopyButton text={`ngn service logs ${service.name} -f`} label="Copy follow command" />
            {service.current ? null : (
              <CopyButton
                text={`ngn ui --root ${shellWord(service.root)}`}
                label="Copy command for its dashboard"
              />
            )}
          </div>
        }
      >
        {service.name} output
      </SectionTitle>
      <Card>
        <div
          className={css({
            px: "3",
            py: "1.5",
            borderBottom: "1px solid",
            borderColor: "line",
            color: "muted",
            fontSize: "11.5px",
          })}
        >
          <span className={mono}>{log?.log ?? service.log}</span>
          {lines.length ? ` · last ${lines.length} lines` : null}
        </div>
        {lines.length === 0 ? (
          <Empty title="Nothing written yet">
            Its output shows up here once its <span className={mono}>ngn run</span> prints
            something.
          </Empty>
        ) : (
          <pre
            ref={pane}
            className={css({
              m: "0",
              px: "3",
              py: "2",
              maxH: "560px",
              overflow: "auto",
              fontFamily: "mono",
              fontSize: "12px",
              lineHeight: "1.55",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              bg: "well",
            })}
          >
            {lines.join("\n")}
          </pre>
        )}
      </Card>
    </section>
  );
}

/** A path as one shell word, quoted only when it needs to be. */
function shellWord(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}
