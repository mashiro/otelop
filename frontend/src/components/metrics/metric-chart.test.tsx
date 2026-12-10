import type { MetricFacet } from "@/lib/metric-catalog";
import { page, server, type Locator } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { describe, it, expect } from "vite-plus/test";
import { render as renderUI } from "vitest-browser-react/pure";
import { MetricChart, timeWindowFromDrag } from "./metric-chart";
import { makeDataPoint, makeMetric } from "@/test/factories";

const REGION_FACET: MetricFacet = { attributes: ["region"], label: "Region" };
describe("MetricChart", () => {
  it("converts a horizontal drag into an ordered fixed time window", () => {
    const domain: [Date, Date] = [
      new Date("2024-01-01T00:00:00Z"),
      new Date("2024-01-01T01:00:00Z"),
    ];
    expect(timeWindowFromDrag(domain, 75, 25, 100)).toEqual({
      mode: "fixed",
      from: "2024-01-01T00:15:00.000Z",
      to: "2024-01-01T00:45:00.000Z",
    });
  });
  it("ignores clicks and clamps a drag to the plot bounds", () => {
    const domain: [Date, Date] = [
      new Date("2024-01-01T00:00:00Z"),
      new Date("2024-01-01T01:00:00Z"),
    ];
    expect(timeWindowFromDrag(domain, 20, 22, 100)).toBeNull();
    expect(timeWindowFromDrag(domain, -20, 120, 100)).toEqual({
      mode: "fixed",
      from: "2024-01-01T00:00:00.000Z",
      to: "2024-01-01T01:00:00.000Z",
    });
  });
  it("labels the y axis with numbers that fit, leaving annotation units to the header", async () => {
    const metric = makeMetric({
      name: "go.goroutine.count",
      unit: "{goroutine}",
      type: "Gauge",
      dataPoints: [
        makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", value: 110 }),
        makeDataPoint({ id: "b", timestamp: "2024-01-01T00:01:00Z", value: 180 }),
      ],
    });
    const { container } = await render(
      <MetricChart
        metric={metric}
        facet={null}
        window={{ mode: "live", range: "all" }}
        aggregatedSeries={null}
        onWindowChange={() => {}}
      />,
    );
    const labels = [...container.querySelectorAll(".visx-axis-left text")].map(
      (label) => label.textContent ?? "",
    );
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label).toMatch(/^-?[\d.]+K?$/);
  });
  it("renders with raw range points and no facet", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "dp-1", timestamp: "2024-01-01T00:00:00Z", value: 1 })],
    });
    await render(
      <MetricChart
        metric={metric}
        facet={null}
        window={{ mode: "live", range: "all" }}
        aggregatedSeries={null}
        onWindowChange={() => {}}
      />,
    );
  });
  it("renders with a facet active and server-aggregated series", async () => {
    const metric = makeMetric({
      dataPoints: [
        makeDataPoint({ id: "a1", attributes: { region: "A", worker: "1" }, value: 5 }),
        makeDataPoint({ id: "a2", attributes: { region: "A", worker: "2" }, value: 3 }),
      ],
    });
    await render(
      <MetricChart
        metric={metric}
        facet={REGION_FACET}
        window={{ mode: "live", range: "5m" }}
        aggregatedSeries={[]}
        onWindowChange={() => {}}
      />,
    );
  });
  it("renders while the aggregated fetch hasn't landed yet (null)", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "a1", attributes: { region: "A" }, value: 1 })],
    });
    await render(
      <MetricChart
        metric={metric}
        facet={REGION_FACET}
        window={{ mode: "live", range: "all" }}
        aggregatedSeries={null}
        onWindowChange={() => {}}
      />,
    );
  });
});
const visibilityMetric = makeMetric({
  dataPoints: ["A", "B", "C"].flatMap((region, index) => [
    makeDataPoint({
      id: `${region}-1`,
      timestamp: "2024-01-01T00:00:00Z",
      attributes: { region },
      value: index + 1,
    }),
    makeDataPoint({
      id: `${region}-2`,
      timestamp: "2024-01-01T00:00:10Z",
      attributes: { region },
      value: index + 2,
    }),
  ]),
});
function visibilityChart(metric = visibilityMetric, facet: MetricFacet | null = null) {
  return (
    <MetricChart
      metric={metric}
      facet={facet}
      window={{ mode: "live", range: "all" }}
      aggregatedSeries={
        facet
          ? [...new Set(metric.dataPoints.map((point) => String(point.attributes.region)))].map(
              (region, index) => ({
                groupValues: [region],
                points: [
                  {
                    timestamp: "2024-01-01T00:00:00Z",
                    value: index + 1,
                    count: null,
                    sum: null,
                    min: null,
                    max: null,
                  },
                ],
              }),
            )
          : null
      }
      onWindowChange={() => {}}
    />
  );
}
function plottedSeries(container: HTMLElement) {
  return [...container.querySelectorAll("g[data-series]")].map((element) =>
    element.getAttribute("data-series"),
  );
}
describe("series visibility", () => {
  it.each([null, REGION_FACET])(
    "toggles raw and aggregated series and keeps hidden values out of tooltips (%j)",
    async (facet) => {
      const { container } = await render(visibilityChart(visibilityMetric, facet));
      const original = plottedSeries(container);
      const label = original[0]!;
      const toggle = page.getByRole("button", { name: `Select ${label}` });
      await toggle.click({ modifiers: ["Meta"] });
      await expect.poll(() => toggle.element().getAttribute("aria-pressed")).toBe("false");
      expect(plottedSeries(container)).toEqual(original.slice(1));
      await page.getByLabelText(/Metric chart\. Drag/).hover({ position: { x: 100, y: 30 } });
      await expect.poll(() => document.querySelector(".visx-tooltip")).not.toBeNull();
      const tooltip = document.querySelector(".visx-tooltip")!;
      expect(tooltip).not.toBeNull();
      await expect
        .element(page.elementLocator(tooltip as HTMLElement).getByText(label, { exact: true }))
        .not.toBeInTheDocument();
      await toggle.click({ modifiers: ["Meta"] });
      await expect.poll(() => toggle.element().getAttribute("aria-pressed")).toBe("true");
      expect(plottedSeries(container)).toEqual(original);
    },
  );
  it.each(["metaKey", "ctrlKey"])(
    "isolates on click and adds or removes a series with %s",
    async (modifier) => {
      const { container } = await render(visibilityChart());
      const original = plottedSeries(container);
      const first = page.getByRole("button", { name: `Select ${original[0]}` });
      const second = page.getByRole("button", { name: `Select ${original[1]}` });
      await first.click();
      expect(plottedSeries(container)).toEqual([original[0]]);
      await modifiedClick(second, modifier);
      expect(plottedSeries(container)).toEqual(original.slice(0, 2));
      await modifiedClick(first, modifier);
      expect(plottedSeries(container)).toEqual([original[1]]);
      await page.getByRole("button", { name: "Show all" }).click();
      expect(plottedSeries(container)).toEqual(original);
      await modifiedClick(first, modifier);
      expect(plottedSeries(container)).toEqual(original.slice(1));
    },
  );
  it.each([null, REGION_FACET])(
    "keeps new live series out of a selection until Show all (%j)",
    async (facet) => {
      const { container, rerender } = await render(visibilityChart(visibilityMetric, facet));
      const original = plottedSeries(container);
      await page.getByRole("button", { name: `Select ${original[0]}` }).click();
      await page
        .getByRole("button", { name: `Select ${original[1]}` })
        .click({ modifiers: ["Meta"] });
      const withRegion = (region: string) => ({
        ...visibilityMetric,
        dataPoints: [
          ...visibilityMetric.dataPoints,
          makeDataPoint({
            id: region,
            attributes: { region },
            timestamp: "2024-01-01T00:00:10Z",
            value: 1000,
          }),
        ],
      });
      await rerender(visibilityChart(withRegion("D"), facet));
      expect(plottedSeries(container)).toEqual(original.slice(0, 2));
      const newLabel = facet ? "D" : 'region="D"';
      await expect
        .poll(() =>
          page
            .getByRole("button", { name: `Select ${newLabel}` })
            .element()
            .getAttribute("aria-pressed"),
        )
        .toBe("false");
      await page.getByRole("button", { name: "Show all" }).click();
      expect(plottedSeries(container)).toEqual([...original, newLabel]);
      await rerender(visibilityChart(withRegion("E"), facet));
      expect(plottedSeries(container)).toEqual([...original, facet ? "E" : 'region="E"']);
    },
  );
  it("allows hiding every series and restoring them from the legend", async () => {
    const { container } = await render(visibilityChart());
    const original = plottedSeries(container);
    for (const label of original)
      await page.getByRole("button", { name: `Select ${label}` }).click({ modifiers: ["Meta"] });
    expect(plottedSeries(container)).toEqual([]);
    await expect.element(page.getByText("No data points", { exact: true })).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Show all" }).click();
    expect(plottedSeries(container)).toEqual(original);
  });
  it("preserves visibility across data updates and resets for another metric or facet", async () => {
    const { container, rerender } = await render(visibilityChart());
    const label = plottedSeries(container)[0]!;
    await page.getByRole("button", { name: `Select ${label}` }).click({ modifiers: ["Meta"] });
    await rerender(
      visibilityChart({ ...visibilityMetric, dataPoints: [...visibilityMetric.dataPoints] }),
    );
    expect(plottedSeries(container)).toHaveLength(2);
    await rerender(visibilityChart({ ...visibilityMetric, name: "another.metric" }));
    expect(plottedSeries(container)).toHaveLength(3);
    await page.getByRole("button", { name: `Select ${label}` }).click({ modifiers: ["Meta"] });
    await rerender(visibilityChart({ ...visibilityMetric, name: "another.metric" }, REGION_FACET));
    expect(plottedSeries(container)).toHaveLength(3);
  });
});
async function render(ui: React.ReactNode, options?: Parameters<typeof renderUI>[1]) {
  const container = document.createElement("div");
  container.style.width = "800px";
  container.style.height = "500px";
  document.body.append(container);
  const result = await renderUI(ui, { ...options, container });
  await expect
    .poll(() =>
      Boolean(
        container.querySelector("svg[width]:not([class])") ||
        container.textContent?.includes("No data points"),
      ),
    )
    .toBe(true);
  return result;
}
async function modifiedClick(locator: Locator, modifier: string) {
  if (modifier === "ctrlKey" && server.platform === "darwin") {
    // macOS reserves native Control-click for context menus; exercise the
    // cross-platform click handler explicitly while Meta uses the real driver.
    flushSync(() =>
      locator.element().dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })),
    );
  } else await locator.click({ modifiers: [modifier === "metaKey" ? "Meta" : "Control"] });
}
