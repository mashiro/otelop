import { describe, expect, it } from "vite-plus/test";
import { APM_CATALOG } from "./apm-catalog";
import { Temporal } from "temporal-polyfill";
import {
  breakdownRows,
  densify,
  latencySeries,
  limitReading,
  requestSeries,
  runtimeSeries,
} from "./apm-series";

const t0 = "2026-11-26T00:00:00Z";
const t1 = "2026-11-26T00:01:00Z";
const ms = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds;

const errorType = {
  errorGroupBy: ["error.type"],
  isError: ([type = ""]: readonly string[]) => type !== "",
};

describe("requestSeries", () => {
  it("sums error.type groups per bucket into a rate and an error ratio", () => {
    const { rate, errorRate } = requestSeries(
      [
        {
          groupValues: [""],
          points: [
            { timestamp: t0, count: 54 },
            { timestamp: t1, count: 0 },
          ],
        },
        { groupValues: ["503"], points: [{ timestamp: t0, count: 6 }] },
      ],
      60,
      errorType.isError,
    );
    expect(rate).toEqual([
      { t: ms(t0), v: 1 },
      { t: ms(t1), v: 0 },
    ]);
    // An empty bucket has no error ratio rather than 0%.
    expect(errorRate).toEqual([
      { t: ms(t0), v: 0.1 },
      { t: ms(t1), v: null },
    ]);
  });
});

describe("a metric reported in milliseconds", () => {
  it("draws its percentiles in seconds", () => {
    const [p50, p95] = latencySeries([{ timestamp: t0, p50: 12, p95: 250, p99: null }], 0.001);
    expect(p50.points).toEqual([{ t: ms(t0), v: 0.012 }]);
    expect(p95.points).toEqual([{ t: ms(t0), v: 0.25 }]);
  });

  it("classifies rows by every error attribute and lists their percentiles in seconds", () => {
    const rows = breakdownRows(
      [{ groupValues: ["", "GET", "/a"], count: 10, p50: 4, p95: 80, p99: 900 }],
      [
        { groupValues: ["", "GET", "/a", "", "200"], count: 8 },
        { groupValues: ["", "GET", "/a", "", "404"], count: 1 },
        { groupValues: ["", "GET", "/a", "", "500"], count: 1 },
      ],
      10,
      {
        errorGroupBy: ["http.response.status_code", "http.status_code"],
        isError: (values) => Number(values.find(Boolean)) >= 500,
      },
      0.001,
    );
    expect(rows).toEqual([
      {
        key: ["", "GET", "/a"],
        count: 10,
        rate: 1,
        errorRate: 0.1,
        share: 1,
        p50: 0.004,
        p95: 0.08,
        p99: 0.9,
      },
    ]);
  });
});

describe("densify", () => {
  it("places every bucket of the range, filling the empty ones", () => {
    const t2 = "2026-11-26T00:02:00Z";
    const points = [{ t: ms(t1), v: 5 }];
    // The range starts mid-bucket; buckets align to multiples of their width.
    const range = { fromMs: ms(t0) + 30_000, toMs: ms(t2) + 30_000 };
    expect(densify(points, range, 60, 0)).toEqual([
      { t: ms(t0), v: 0 },
      { t: ms(t1), v: 5 },
      { t: ms(t2), v: 0 },
    ]);
    expect(densify(points, range, 60, null).map((point) => point.v)).toEqual([null, 5, null]);
  });

  it("follows the server's bucket phase when the width does not divide a day", () => {
    // 37s buckets starting 7s past an epoch multiple.
    const points = [{ t: 37_000 * 1000 + 7_000, v: 1 }];
    const grid = densify(points, { fromMs: 37_000 * 1000, toMs: 37_000 * 1000 + 80_000 }, 37, 0);
    expect(grid.map((point) => point.t - 37_000 * 1000)).toEqual([-30_000, 7_000, 44_000]);
    expect(grid.map((point) => point.v)).toEqual([0, 1, 0]);
  });
});

describe("limitReading", () => {
  const usage = (...values: (number | null)[]) => values.map((v, index) => ({ t: index, v }));

  it("reports the latest limit and whether the peak usage came within reach of it", () => {
    expect(limitReading(usage(3, 4.5, 4), usage(8, 8, 8))).toEqual({ value: 8, near: true });
    expect(limitReading(usage(4, 4, 4), usage(8, 8))).toEqual({ value: 8, near: true });
  });

  it("is out of reach while the peak stays under half of the limit", () => {
    expect(limitReading(usage(0.01, 0.03, 0.02), usage(8, 8, 8))).toEqual({
      value: 8,
      near: false,
    });
    expect(limitReading(usage(null, 0), usage(8))).toEqual({ value: 8, near: false });
  });

  it("follows a limit that changed during the window", () => {
    expect(limitReading(usage(3), usage(4, 16, null))).toEqual({ value: 16, near: false });
  });

  it("is null when no limit was reported", () => {
    expect(limitReading(usage(3), usage(null))).toBeNull();
    expect(limitReading(usage(3), [])).toBeNull();
  });
});

describe("latencySeries", () => {
  it("keeps missing percentiles as gaps", () => {
    const series = latencySeries([
      { timestamp: t0, p50: 0.01, p95: 0.1, p99: 0.2 },
      { timestamp: t1, p50: null, p95: null, p99: null },
    ]);
    expect(series.map((s) => s.label)).toEqual(["p50", "p95", "p99"]);
    expect(series[1].points).toEqual([
      { t: ms(t0), v: 0.1 },
      { t: ms(t1), v: null },
    ]);
  });
});

describe("runtimeSeries", () => {
  const point = (timestamp: string, value: number, p95: number | null = null) => ({
    timestamp,
    value,
    p95,
  });

  it("turns CPU seconds per bucket into cores, counting user and system time", () => {
    const cpu = APM_CATALOG.runtime.find((panel) => panel.metric === "process.cpu.time")!;
    const series = [
      { groupValues: ["user"], points: [point(t0, 24)] },
      { groupValues: ["system"], points: [point(t0, 6)] },
      { groupValues: ["wait"], points: [point(t0, 60)] },
    ];
    expect(runtimeSeries(series, cpu, 60)).toEqual([{ t: ms(t0), v: 0.5 }]);
  });

  it("passes levels through", () => {
    const threads = APM_CATALOG.runtime.find((panel) => panel.metric === "jvm.thread.count")!;
    expect(runtimeSeries([{ groupValues: [""], points: [point(t0, 312)] }], threads, 60)).toEqual([
      { t: ms(t0), v: 312 },
    ]);
  });

  it("reads a histogram as its p95 and leaves empty buckets as gaps", () => {
    const delay = APM_CATALOG.runtime.find((panel) => panel.metric === "go.schedule.duration")!;
    const series = [{ groupValues: [""], points: [point(t0, 0, 0.002), point(t1, 0, null)] }];
    expect(runtimeSeries(series, delay, 60)).toEqual([
      { t: ms(t0), v: 0.002 },
      { t: ms(t1), v: null },
    ]);
  });

  it("keeps only the matching attribute values", () => {
    const pool = APM_CATALOG.dependencyPanels.database[0];
    const series = [
      { groupValues: ["used"], points: [point(t0, 8)] },
      { groupValues: ["idle"], points: [point(t0, 2)] },
    ];
    expect(runtimeSeries(series, pool, 60)).toEqual([{ t: ms(t0), v: 8 }]);
  });
});

describe("breakdownRows", () => {
  it("joins latency stats with error counts per key, busiest first", () => {
    const rows = breakdownRows(
      [
        { groupValues: ["GET", "/a"], count: 10, p50: 0.01, p95: 0.05, p99: 0.09 },
        { groupValues: ["POST", "/b"], count: 30, p50: 0.02, p95: 0.2, p99: 0.4 },
      ],
      [
        { groupValues: ["GET", "/a", ""], count: 10 },
        { groupValues: ["POST", "/b", ""], count: 27 },
        { groupValues: ["POST", "/b", "500"], count: 3 },
      ],
      10,
      errorType,
    );
    expect(rows).toEqual([
      {
        key: ["POST", "/b"],
        count: 30,
        rate: 3,
        errorRate: 0.1,
        share: 1,
        p50: 0.02,
        p95: 0.2,
        p99: 0.4,
      },
      {
        key: ["GET", "/a"],
        count: 10,
        rate: 1,
        errorRate: 0,
        share: 1 / 3,
        p50: 0.01,
        p95: 0.05,
        p99: 0.09,
      },
    ]);
  });
});
