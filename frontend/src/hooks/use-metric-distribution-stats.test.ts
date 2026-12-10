import type {
  MetricDistributionStatsQuery,
  MetricDistributionStatsQueryVariables,
} from "@/gql/graphql";
import { renderHook } from "vitest-browser-react/pure";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useMetricDistributionStats } from "./use-metric-distribution-stats";
import { makeMetric } from "@/test/factories";

const { requestMock } = vi.hoisted(() => ({
  requestMock:
    vi.fn<
      (
        doc: unknown,
        vars: MetricDistributionStatsQueryVariables,
      ) => Promise<MetricDistributionStatsQuery>
    >(),
}));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
beforeEach(() => requestMock.mockReset());
const liveWindow = { mode: "live" as const, range: "all" as const };
const opus = {
  groupValues: ["opus"],
  attributes: {},
  count: 10,
  mean: 5,
  min: 1,
  max: 9,
  p50: 5,
  p90: 8,
  p95: 9,
  p99: 9,
};
describe("useMetricDistributionStats", () => {
  it("does not fetch for a non-histogram metric", async () => {
    const metric = makeMetric({ type: "Gauge" });
    const { result } = await renderHook(() =>
      useMetricDistributionStats(metric, liveWindow, ["model"]),
    );
    await expect.poll(() => result.current).toBeNull();
    expect(requestMock).not.toHaveBeenCalled();
  });
  it("fetches and returns statistics for the requested breakdown", async () => {
    requestMock.mockResolvedValue({ metricDistributionStats: [opus] });
    const metric = makeMetric({ type: "Histogram", serviceName: "svc", name: "latency" });
    const { result } = await renderHook(() =>
      useMetricDistributionStats(metric, liveWindow, ["model"]),
    );
    await expect.poll(() => result.current).toEqual([opus]);
    expect(requestMock.mock.calls[0]?.[1]).toMatchObject({
      serviceName: "svc",
      name: "latency",
      groupBy: ["model"],
      from: undefined,
      to: undefined,
    });
  });
  it("omits groupBy for the full-attribute All view", async () => {
    requestMock.mockResolvedValue({
      metricDistributionStats: [{ ...opus, groupValues: [], attributes: { model: "opus" } }],
    });
    const metric = makeMetric({ type: "Histogram" });
    await renderHook(() => useMetricDistributionStats(metric, liveWindow, null));
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1].groupBy).toBeUndefined();
  });
  it("invalidates and refetches when the breakdown changes", async () => {
    requestMock.mockResolvedValue({ metricDistributionStats: [opus] });
    const metric = makeMetric({ type: "Histogram" });
    const { result, rerender } = await renderHook(
      (props) => {
        const { groupBy }: { groupBy: string[] } = props!;
        return useMetricDistributionStats(metric, liveWindow, groupBy);
      },
      { initialProps: { groupBy: ["model"] } },
    );
    await expect.poll(() => result.current).toEqual([opus]);
    await rerender({ groupBy: ["worker"] });
    await expect.poll(() => result.current).toBeNull();
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    expect(requestMock.mock.calls[1]?.[1].groupBy).toEqual(["worker"]);
  });
  it("keeps the previous distribution visible while a range refetch is in flight", async () => {
    const next = { ...opus, count: 20 };
    let resolveNext: ((value: MetricDistributionStatsQuery) => void) | undefined;
    requestMock.mockResolvedValueOnce({ metricDistributionStats: [opus] }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNext = resolve;
        }),
    );
    const metric = makeMetric({ type: "Histogram" });
    const { result, rerender } = await renderHook(
      (props) => {
        const { range }: { range: "all" | "5m" } = props!;
        return useMetricDistributionStats(metric, { mode: "live", range }, ["model"]);
      },
      { initialProps: { range: "all" as "all" | "5m" } },
    );
    await expect.poll(() => result.current).toEqual([opus]);
    await rerender({ range: "5m" });
    await expect.poll(() => result.current).toEqual([opus]);
    await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
    resolveNext?.({ metricDistributionStats: [next] });
    await expect.poll(() => result.current).toEqual([next]);
  });
});
