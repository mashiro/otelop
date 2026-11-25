import { describe, expect, it } from "vite-plus/test";
import { APM_CATALOG } from "./apm-catalog";
import { breakdownRows, densify, latencySeries, requestSeries, runtimeSeries } from "./apm-series";

const rule = APM_CATALOG.inbound.errors;
const t0 = "2026-11-26T00:00:00Z";
const t1 = "2026-11-26T00:01:00Z";
const ms = (iso: string) => Date.parse(iso);

describe("requestSeries", () => {
  it("sums status groups per bucket into a rate and an error ratio", () => {
    const { rate, errorRate } = requestSeries(
      [
        {
          groupValues: ["200", ""],
          points: [
            { timestamp: t0, count: 54 },
            { timestamp: t1, count: 0 },
          ],
        },
        { groupValues: ["503", "503"], points: [{ timestamp: t0, count: 6 }] },
      ],
      rule,
      60,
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
  it("turns CPU seconds per bucket into cores", () => {
    const cpu = APM_CATALOG.runtime.find((panel) => panel.metric === "process.cpu.time")!;
    expect(runtimeSeries([{ timestamp: t0, value: 30 }], cpu, 60)).toEqual([{ t: ms(t0), v: 0.5 }]);
  });

  it("passes levels through", () => {
    const goroutines = APM_CATALOG.runtime.find((panel) => panel.metric === "go.goroutine.count")!;
    expect(runtimeSeries([{ timestamp: t0, value: 312 }], goroutines, 60)).toEqual([
      { t: ms(t0), v: 312 },
    ]);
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
        { groupValues: ["GET", "/a", "200", ""], count: 10 },
        { groupValues: ["POST", "/b", "200", ""], count: 27 },
        { groupValues: ["POST", "/b", "500", "500"], count: 3 },
      ],
      rule,
      10,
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
