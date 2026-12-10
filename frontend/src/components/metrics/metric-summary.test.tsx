import type { MetricFacet } from "@/lib/metric-catalog";
import { page } from "vite-plus/test/browser";
import { describe, it, expect } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { MetricSummary } from "./metric-summary";
import {
  makeDataPoint,
  makeMetric,
  makeAggregatePoint,
  makeAggregateSeries,
} from "@/test/factories";
const MODEL_FACET: MetricFacet = { attributes: ["model"], label: "Model" };
const liveWindow = (range: "5m" | "1h" | "all") => ({ mode: "live" as const, range });
describe("MetricSummary", () => {
  it("reveals the full series label on keyboard focus", async () => {
    const label = "334b1a14-ba25-4e0d-8af3-73b867de3c51";
    const metric = makeMetric({
      type: "Gauge",
      dataPoints: [makeDataPoint({ attributes: { model: label }, value: 5 })],
    });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("all")}
        rangeDataPoints={metric.dataPoints}
        aggregatedSeries={null}
      />,
    );
    const trigger = page.getByText(label, { exact: true });
    expect(trigger.element().tabIndex).toBe(0);
    trigger.element().focus();
    await expect.poll(() => page.getByText(label, { exact: true }).elements()).toHaveLength(2);
  });
  it("renders 'Increase · <range label>' for a monotonic sum", async () => {
    const metric = makeMetric({
      type: "Sum",
      dataPoints: [makeDataPoint({ id: "a", value: 5, cumulative: 5 })],
    });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={liveWindow("5m")}
        rangeDataPoints={metric.dataPoints}
        aggregatedSeries={null}
      />,
    );
    await expect
      .element(page.getByText("Increase · 5 minutes", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.getByText(/Since observing/, { exact: true }))
      .not.toBeInTheDocument();
  });
  it("shows the latest value for a Gauge", async () => {
    const metric = makeMetric({
      type: "Gauge",
      dataPoints: [
        makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", value: 1 }),
        makeDataPoint({ id: "b", timestamp: "2024-01-01T00:00:30Z", value: 2 }),
      ],
    });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={liveWindow("all")}
        rangeDataPoints={metric.dataPoints}
        aggregatedSeries={null}
      />,
    );
    await expect.element(page.getByText("Latest · All", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("2", { exact: true })).toBeInTheDocument();
  });
  it("uses the latest Gauge observation in a breakdown, not the latest bucket mean", async () => {
    const rangeDataPoints = [
      makeDataPoint({
        id: "a",
        timestamp: "2024-01-01T00:00:01Z",
        attributes: { model: "opus" },
        value: 0,
      }),
      makeDataPoint({
        id: "b",
        timestamp: "2024-01-01T00:00:02Z",
        attributes: { model: "opus" },
        value: 100,
      }),
    ];
    const metric = makeMetric({ type: "Gauge", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("1h")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={[
          makeAggregateSeries({
            groupValues: ["opus"],
            points: [makeAggregatePoint({ value: 50 })],
          }),
        ]}
      />,
    );
    await expect.element(page.getByText("100", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("50", { exact: true })).not.toBeInTheDocument();
  });
  it("sums the latest observation from every underlying Gauge series in a breakdown", async () => {
    const rangeDataPoints = [
      makeDataPoint({
        id: "worker-1-old",
        seriesKey: "worker-1",
        timestamp: "2024-01-01T00:00:01Z",
        attributes: { model: "opus", worker: "1" },
        value: 5,
      }),
      makeDataPoint({
        id: "worker-1-latest",
        seriesKey: "worker-1",
        timestamp: "2024-01-01T00:00:02Z",
        attributes: { model: "opus", worker: "1" },
        value: 10,
      }),
      makeDataPoint({
        id: "worker-2-latest",
        seriesKey: "worker-2",
        timestamp: "2024-01-01T00:00:03Z",
        attributes: { model: "opus", worker: "2" },
        value: 20,
      }),
    ];
    const metric = makeMetric({ type: "Gauge", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("all")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={null}
      />,
    );
    await expect.element(page.getByText("30", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("20", { exact: true })).not.toBeInTheDocument();
  });
  it("sums range-scoped raw point values per attribute combo for facet=All", async () => {
    const rangeDataPoints = [
      makeDataPoint({ id: "a", attributes: { model: "opus" }, value: 2, cumulative: 100 }),
      makeDataPoint({ id: "b", attributes: { model: "opus" }, value: 3, cumulative: 101 }),
      makeDataPoint({ id: "c", attributes: { model: "haiku" }, value: 1, cumulative: 50 }),
    ];
    const metric = makeMetric({ type: "Sum", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={liveWindow("all")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={null}
      />,
    );
    await expect.element(page.getByText('model="opus"', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("5", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('model="haiku"', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("1", { exact: true })).toBeInTheDocument();
  });
  it("keeps every point from an arbitrary fixed window in the Increase total", async () => {
    const rangeDataPoints = [
      makeDataPoint({
        id: "older",
        timestamp: "2024-01-01T00:10:00Z",
        value: 5.4,
        cumulative: 5.4,
      }),
      makeDataPoint({
        id: "newer",
        timestamp: "2024-01-01T01:50:00Z",
        value: 1.7,
        cumulative: 7.1,
      }),
    ];
    const metric = makeMetric({ type: "Sum", unit: "USD", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={{ mode: "fixed", from: "2024-01-01T00:00:00Z", to: "2024-01-01T02:00:00Z" }}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={null}
      />,
    );
    await expect.element(page.getByText("Increase · Custom", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("7.1 USD", { exact: true })).toBeInTheDocument();
  });
  it("sums the fetched aggregate series' value per group when a facet is active", async () => {
    const rangeDataPoints = [
      makeDataPoint({ id: "a", attributes: { model: "opus" }, cumulative: 1 }),
      makeDataPoint({ id: "b", attributes: { model: "haiku" }, cumulative: 1 }),
    ];
    const aggregatedSeries = [
      makeAggregateSeries({
        groupValues: ["opus"],
        points: [makeAggregatePoint({ value: 4 }), makeAggregatePoint({ value: 6 })],
      }),
      makeAggregateSeries({ groupValues: ["haiku"], points: [makeAggregatePoint({ value: 2 })] }),
    ];
    const metric = makeMetric({ type: "Sum", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("all")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={aggregatedSeries}
      />,
    );
    await expect.element(page.getByText("opus", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("10", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("haiku", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("2", { exact: true })).toBeInTheDocument();
  });
  it("shows the latest mean and its count for distribution metrics", async () => {
    const rangeDataPoints = [
      makeDataPoint({
        id: "a",
        attributes: { model: "opus" },
        countCumulative: 1,
        sumCumulative: 1,
      }),
    ];
    const aggregatedSeries = [
      makeAggregateSeries({
        groupValues: ["opus"],
        points: [
          makeAggregatePoint({ timestamp: "2024-01-01T00:00:00Z", value: 10, count: 4 }),
          makeAggregatePoint({ timestamp: "2024-01-01T00:00:30Z", value: 20, count: 2 }),
        ],
      }),
    ];
    const metric = makeMetric({ type: "Histogram", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("all")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={aggregatedSeries}
      />,
    );
    await expect.element(page.getByText("Latest · All", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("20", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("count 2", { exact: true })).toBeInTheDocument();
  });
  it("shows window-wide histogram percentiles instead of the latest point", async () => {
    const metric = makeMetric({
      type: "Histogram",
      unit: "ms",
      dataPoints: [makeDataPoint({ value: 999, count: 1 })],
    });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={liveWindow("1h")}
        rangeDataPoints={metric.dataPoints}
        aggregatedSeries={null}
        distributionGroupBy={null}
        distributionStats={[
          {
            groupValues: [],
            attributes: {},
            count: 100,
            mean: 12,
            min: 1,
            max: 80,
            p50: 10,
            p90: 25,
            p95: 40,
            p99: 70,
          },
        ]}
      />,
    );
    await expect
      .element(page.getByText("Distribution · 1 hour", { exact: true }))
      .toBeInTheDocument();
    await expect.element(page.getByText("100", { exact: true })).toBeInTheDocument();
    for (const label of ["Average", "Median", "P90", "P95", "P99", "Min", "Max"]) {
      await expect.element(page.getByText(label, { exact: true })).toBeInTheDocument();
    }
    await expect
      .element(page.getByText("Latest · 1 hour", { exact: true }))
      .not.toBeInTheDocument();
  });
  it("renders histogram statistics per selected breakdown group", async () => {
    const rangeDataPoints = [
      makeDataPoint({ id: "a", attributes: { model: "opus", worker: "1" } }),
      makeDataPoint({ id: "b", attributes: { model: "haiku", worker: "2" } }),
    ];
    const metric = makeMetric({ type: "Histogram", dataPoints: rangeDataPoints });
    await render(
      <MetricSummary
        metric={metric}
        facet={MODEL_FACET}
        window={liveWindow("5m")}
        rangeDataPoints={rangeDataPoints}
        aggregatedSeries={null}
        distributionGroupBy={["model"]}
        distributionStats={[
          {
            groupValues: ["haiku"],
            attributes: {},
            count: 20,
            mean: 2,
            min: 1,
            max: 3,
            p50: 2,
            p90: 3,
            p95: 3,
            p99: 3,
          },
          {
            groupValues: ["opus"],
            attributes: {},
            count: 40,
            mean: 10,
            min: 5,
            max: 20,
            p50: 9,
            p90: 18,
            p95: 19,
            p99: 20,
          },
        ]}
      />,
    );
    await expect.element(page.getByText("haiku", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("opus", { exact: true })).toBeInTheDocument();
    await expect
      .poll(() => page.getByText("20", { exact: true }).elements().length)
      .toBeGreaterThan(0);
    await expect.element(page.getByText("40", { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByText(/60 observations/, { exact: true }))
      .not.toBeInTheDocument();
  });
  it("renders the tile's main value without font-mono / tabular-nums (proportional sans figures)", async () => {
    const metric = makeMetric({
      type: "Sum",
      dataPoints: [makeDataPoint({ id: "a", value: 5, cumulative: 5 })],
    });
    await render(
      <MetricSummary
        metric={metric}
        facet={null}
        window={liveWindow("all")}
        rangeDataPoints={metric.dataPoints}
        aggregatedSeries={null}
      />,
    );
    const value = page.getByText("5", { exact: true });
    await expect.poll(() => value.element().className).not.toContain("font-mono");
    await expect.poll(() => value.element().className).not.toContain("tabular-nums");
    await expect.poll(() => value.element().className).toContain("font-semibold");
  });
});
