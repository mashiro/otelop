import type { ChartTimeRange } from "@/lib/chart-time-range";
import type { MetricFacet } from "@/lib/metric-catalog";
import type { MetricAggregateQuery, MetricAggregateQueryVariables } from "@/gql/graphql";
import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { useMetricAggregateSeries } from "./use-metric-aggregate-series";
import {
  makeMetric,
  makeDataPoint,
  makeAggregatePoint,
  makeAggregateSeries,
} from "@/test/factories";
function liveWindow(range: ChartTimeRange) {
  return { mode: "live" as const, range };
}
const REGION_FACET: MetricFacet = { attributes: ["region"], label: "Region" };
const { requestMock } = vi.hoisted(() => ({
  requestMock:
    vi.fn<(doc: unknown, vars: MetricAggregateQueryVariables) => Promise<MetricAggregateQuery>>(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => {
  requestMock.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});
describe("useMetricAggregateSeries", () => {
  it("does not fetch when facet is null", async () => {
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const { result } = await renderHook(() =>
      useMetricAggregateSeries(metric, null, liveWindow("all")),
    );
    expect(requestMock).not.toHaveBeenCalled();
    await expect.poll(() => result.current).toBeNull();
  });
  it("fetches metricAggregate with groupBy derived from the facet, omitting bucketSeconds for 'all'", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ serviceName: "svc", name: "http.requests" });
    await renderHook(() => useMetricAggregateSeries(metric, REGION_FACET, liveWindow("all")));
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    const vars = requestMock.mock.calls[0]?.[1];
    expect(vars).toMatchObject({
      serviceName: "svc",
      name: "http.requests",
      groupBy: ["region"],
      from: undefined,
      to: undefined,
    }); // Omitted entirely (not sent as null) so the server auto-sizes the
    // bucket against the metric's real data extent — see
    // chart-time-range.ts's bucketSecondsForRange.
    expect(vars).not.toHaveProperty("bucketSeconds");
  });
  it("computes a wall-clock `from` bound and includes a positive bucketSeconds for a fixed range", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric();
    await renderHook(() => useMetricAggregateSeries(metric, REGION_FACET, liveWindow("1h")));
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    const vars = requestMock.mock.calls[0]?.[1];
    expect(vars?.from).toBeTruthy();
    expect(vars?.bucketSeconds).toBeGreaterThan(0);
  });
  it("passes both bounds for a shifted window", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric();
    const window = {
      mode: "fixed" as const,
      from: "2026-07-12T01:00:00Z",
      to: "2026-07-12T02:00:00Z",
    };
    await renderHook(() => useMetricAggregateSeries(metric, REGION_FACET, window));
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      from: window.from,
      to: window.to,
      bucketSeconds: 24,
    });
  });
  it("sizes buckets from an arbitrary fixed window instead of falling back to 1h", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric();
    const window = {
      mode: "fixed" as const,
      from: "2026-07-12T01:00:00Z",
      to: "2026-07-12T02:40:00Z",
    };
    await renderHook(() => useMetricAggregateSeries(metric, REGION_FACET, window));
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      from: window.from,
      to: window.to, // 100 minutes / 150 target buckets = 40 seconds.
      bucketSeconds: 40,
    });
  });
  it("returns the fetched aggregate series", async () => {
    const series = [makeAggregateSeries({ groupValues: ["us-east"] })];
    requestMock.mockResolvedValue({ metricAggregate: series });
    const metric = makeMetric();
    const { result } = await renderHook(() =>
      useMetricAggregateSeries(metric, REGION_FACET, liveWindow("all")),
    );
    await expect.poll(() => result.current).toEqual(series);
  });
  it("refetches when the facet changes", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric();
    const { rerender } = await renderHook(
      (props) => {
        const { facet }: { facet: MetricFacet } = props!;
        return useMetricAggregateSeries(metric, facet, liveWindow("all"));
      },
      { initialProps: { facet: REGION_FACET } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    await rerender({ facet: { attributes: ["worker"], label: "Worker" } });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1]).toMatchObject({ groupBy: ["worker"] });
  });
  it("does not refetch when only metric.dataPoints changes but the object identity is unchanged", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const { rerender } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, liveWindow("all"));
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1); // Re-render with the exact same metric object: must not refetch.
    await rerender({ m: metric });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
  it("debounces a refetch (>=2s trailing) when a new WS delivery changes metric.dataPoints", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const { rerender } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, liveWindow("all"));
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers(); // A new WS-delivered point arrives: a new metric object/dataPoints array.
    const updated = { ...metric, dataPoints: [...metric.dataPoints, makeDataPoint({ id: "b" })] };
    await rerender({ m: updated }); // Not immediate.
    expect(requestMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(requestMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });
  it("publishes a delayed revision to a middle facet group when response edges are unchanged", async () => {
    const middle = makeAggregateSeries({
      groupValues: ["b"],
      points: [
        makeAggregatePoint({ timestamp: "2024-01-01T00:00:00Z", value: 1 }),
        makeAggregatePoint({ timestamp: "2024-01-01T00:00:10Z", value: 2 }),
      ],
    });
    const first = makeAggregateSeries({ groupValues: ["a"] });
    const last = makeAggregateSeries({ groupValues: ["c"] });
    const revisedMiddle = {
      ...middle,
      points: [{ ...middle.points[0]!, value: 9 }, middle.points[1]!],
    };
    requestMock
      .mockResolvedValueOnce({ metricAggregate: [first, middle, last] })
      .mockResolvedValueOnce({ metricAggregate: [first, revisedMiddle, last] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const { result, rerender } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, liveWindow("all"));
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => result.current?.[1]?.points[0]?.value).toBe(1);
    vi.useFakeTimers();
    await rerender({
      m: { ...metric, dataPoints: [...metric.dataPoints, makeDataPoint({ id: "late" })] },
    });
    await vi.advanceTimersByTimeAsync(2001);
    await expect.poll(() => result.current?.[1]?.points[0]?.value).toBe(9);
  });
  it("does not refetch a fixed historical window when an out-of-window point arrives", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const window = {
      mode: "fixed" as const,
      from: "2026-07-12T01:00:00Z",
      to: "2026-07-12T02:00:00Z",
    };
    const { rerender } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, window);
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    await rerender({
      m: { ...metric, dataPoints: [...metric.dataPoints, makeDataPoint({ id: "b" })] },
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
  it("debounces a fixed-window refetch when a delayed in-window point arrives", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const window = {
      mode: "fixed" as const,
      from: "2026-07-12T01:00:00Z",
      to: "2026-07-12T02:00:00Z",
    };
    const { rerender } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, window);
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    await rerender({
      m: {
        ...metric,
        dataPoints: [
          ...metric.dataPoints,
          makeDataPoint({ id: "late", timestamp: "2026-07-12T01:30:00Z" }),
        ],
      },
    });
    await vi.advanceTimersByTimeAsync(2001);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });
  it("clears the debounce timer on unmount (no refetch after unmount)", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [] });
    const metric = makeMetric({ dataPoints: [makeDataPoint({ id: "a" })] });
    const { rerender, unmount } = await renderHook(
      (props) => {
        const { m }: { m: typeof metric } = props!;
        return useMetricAggregateSeries(m, REGION_FACET, liveWindow("all"));
      },
      { initialProps: { m: metric } },
    );
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    const updated = { ...metric, dataPoints: [...metric.dataPoints, makeDataPoint({ id: "b" })] };
    await rerender({ m: updated });
    await unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
  it("returns null again once the facet is cleared", async () => {
    requestMock.mockResolvedValue({ metricAggregate: [makeAggregateSeries()] });
    const metric = makeMetric();
    const { result, rerender } = await renderHook(
      (props) => {
        const { facet }: { facet: MetricFacet | null } = props!;
        return useMetricAggregateSeries(metric, facet, liveWindow("all"));
      },
      { initialProps: { facet: REGION_FACET as MetricFacet | null } },
    );
    await expect.poll(() => result.current).not.toBeNull();
    await rerender({ facet: null });
    await expect.poll(() => result.current).toBeNull();
  });
  it("hides a previous window's series during a range-change refetch", async () => {
    const series = [makeAggregateSeries({ groupValues: ["us-east"] })];
    requestMock.mockResolvedValueOnce({ metricAggregate: series });
    const metric = makeMetric();
    const { result, rerender } = await renderHook(
      (props) => {
        const { range }: { range: "1h" | "5m" } = props!;
        return useMetricAggregateSeries(metric, REGION_FACET, liveWindow(range));
      },
      { initialProps: { range: "1h" as "1h" | "5m" } },
    );
    await expect.poll(() => result.current).toEqual(series);
    let resolveSecond: (value: MetricAggregateQuery) => void = () => {};
    const pending = new Promise<MetricAggregateQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockImplementationOnce(() => pending);
    await rerender({ range: "5m" });
    await expect.poll(() => result.current).toBeNull();
    resolveSecond({ metricAggregate: [] });
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    await expect.poll(() => result.current).toEqual([]);
  });
  it("hides the previous facet's series during a facet-change refetch", async () => {
    const series = [makeAggregateSeries({ groupValues: ["us-east"] })];
    requestMock.mockResolvedValueOnce({ metricAggregate: series });
    const metric = makeMetric();
    const { result, rerender } = await renderHook(
      (props) => {
        const { facet }: { facet: MetricFacet } = props!;
        return useMetricAggregateSeries(metric, facet, liveWindow("all"));
      },
      { initialProps: { facet: REGION_FACET } },
    );
    await expect.poll(() => result.current).toEqual(series);
    let resolveSecond: (value: MetricAggregateQuery) => void = () => {};
    const pending = new Promise<MetricAggregateQuery>((resolve) => {
      resolveSecond = resolve;
    });
    requestMock.mockImplementationOnce(() => pending);
    await rerender({ facet: { attributes: ["worker"], label: "Worker" } });
    await expect.poll(() => result.current).toBeNull();
    resolveSecond({ metricAggregate: [] });
    await expect.poll(() => result.current).toEqual([]);
  });
});
