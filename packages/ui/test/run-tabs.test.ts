import { describe, expect, it } from "vitest";
import {
  defaultRunTab,
  hasContent,
  pickRunTab,
  type RunContent,
  visibleRunTabs,
} from "../src/lib/run-tabs";

const quiet: RunContent = { failed: false, taskLines: 0, timings: 0, hasResult: false };

describe("run tabs", () => {
  it("opens a failed run on what it logged", () => {
    expect(defaultRunTab({ ...quiet, failed: true, taskLines: 3 })).toBe("logs");
  });

  it("opens a run that timed something on its timeline", () => {
    expect(defaultRunTab({ ...quiet, timings: 1, hasResult: true })).toBe("timeline");
    expect(defaultRunTab({ ...quiet, timings: 1, taskLines: 2 })).toBe("timeline");
  });

  it("opens a run that only logged on its logs", () => {
    expect(defaultRunTab({ ...quiet, taskLines: 2, hasResult: true })).toBe("logs");
  });

  it("opens a quiet run on its result, else its details", () => {
    expect(defaultRunTab({ ...quiet, hasResult: true })).toBe("result");
    expect(defaultRunTab(quiet)).toBe("details");
    expect(defaultRunTab({ ...quiet, failed: true })).toBe("details");
  });

  it("knows which tabs are empty", () => {
    expect(hasContent("timeline", quiet)).toBe(false);
    expect(hasContent("result", quiet)).toBe(false);
    expect(hasContent("details", quiet)).toBe(true);
  });

  it("hides empty tabs, but always shows Logs and Details", () => {
    expect(visibleRunTabs(quiet)).toEqual(["logs", "details"]);
    expect(visibleRunTabs({ ...quiet, taskLines: 1, hasResult: true })).toEqual([
      "logs",
      "result",
      "details",
    ]);
  });

  it("shows the timeline only for a run with timings", () => {
    expect(hasContent("timeline", { ...quiet, taskLines: 5 })).toBe(false);
    expect(visibleRunTabs({ ...quiet, taskLines: 1, timings: 1 })).toEqual([
      "timeline",
      "logs",
      "timings",
      "details",
    ]);
  });

  it("honours a tab asked for by name, unless it is hidden", () => {
    expect(pickRunTab({ ...quiet, timings: 1 }, "timings", undefined)).toBe("timings");
    expect(pickRunTab(quiet, "logs", undefined)).toBe("logs");
    expect(pickRunTab(quiet, "timings", undefined)).toBe("details");
  });

  it("keeps a carried tab only where this run has something", () => {
    expect(pickRunTab({ ...quiet, timings: 2 }, undefined, "timings")).toBe("timings");
    expect(pickRunTab({ ...quiet, hasResult: true }, undefined, "timings")).toBe("result");
    expect(pickRunTab({ ...quiet, taskLines: 3 }, undefined, "timeline")).toBe("logs");
  });
});
