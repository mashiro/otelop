import type { ReactElement } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { createTestRouter } from "@/test/router";

let routing: Awaited<ReturnType<typeof createTestRouter>>;
function render(ui: ReactElement) {
  return renderUI(ui, { wrapper: routing.wrapper });
}
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { render as renderUI } from "vitest-browser-react/pure";
import { getDefaultStore } from "jotai";
import { MetricDetail, MetricDetailBody } from "./metric-detail";
import { metricsAtom } from "@/stores/telemetry";
import { makeDataPoint, makeMetric } from "@/test/factories"; // MetricDetailBody now owns the range state and both data hooks
// (use-metric-range-points.ts / use-metric-aggregate-series.ts) that used to
// live in MetricChart, so the tiles and the chart read the exact same
// range-scoped data — see metric-stats.ts's computeStatTiles. Both hooks go
// through the same gqlClient.request mock, dispatched by operation name.
const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));
interface GqlDocument {
  definitions: { name?: { value: string } }[];
}
beforeEach(async () => {
  routing = await createTestRouter("/metrics/frontend/http.requests?service=frontend");
  requestMock.mockReset();
  requestMock.mockImplementation((doc: GqlDocument) => {
    const opName = doc.definitions[0]?.name?.value;
    if (opName === "MetricAggregate") return Promise.resolve({ metricAggregate: [] });
    return Promise.resolve({ metricPoints: [] });
  });
});
async function selectRange(label: string) {
  await page.getByRole("combobox", { name: "Time range" }).click();
  await expect.element(page.getByRole("option", { name: label })).toBeInTheDocument();
  const option = page.getByRole("option", { name: label });
  await option.click();
}
describe("MetricDetailBody control row", () => {
  it("renders breakdown facet tabs and the range select in the same row, defaulting to 1h", async () => {
    const metric = makeMetric({
      type: "Sum",
      dataPoints: [
        makeDataPoint({ id: "a", attributes: { model: "opus" }, cumulative: 1 }),
        makeDataPoint({ id: "b", attributes: { model: "haiku" }, cumulative: 2 }),
      ],
    });
    await render(<MetricDetailBody metric={metric} />);
    await expect.element(page.getByText("Breakdown", { exact: true })).toBeInTheDocument();
    const rangeSelect = page.getByRole("combobox", { name: "Time range" });
    await expect.poll(() => rangeSelect.element().textContent).toContain("1 hour"); // Both tab groups share one row container.
    const breakdownLabel = page.getByText("Breakdown", { exact: true });
    const row = breakdownLabel.element().closest("div")?.parentElement;
    expect(row?.contains(rangeSelect.element())).toBe(true);
  });
  it("switches the selected range from the range select", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", value: 1 })],
    });
    await render(<MetricDetailBody metric={metric} />);
    await selectRange("5 minutes");
    await expect
      .poll(() => page.getByRole("combobox", { name: "Time range" }).element().textContent)
      .toContain("5 minutes");
  });
  it("persists the selected range to the URL so a reload/share reopens the same window", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", value: 1 })],
    });
    await render(<MetricDetailBody metric={metric} />);
    await selectRange("1 day");
    expect(routing.router.state.location.href).toBe(
      "/metrics/frontend/http.requests?service=frontend&range=24h",
    );
  });
  it("keeps Next visible, disabled, and unfocused during keyboard navigation in Live mode", async () => {
    const metric = makeMetric({ serviceName: "frontend", name: "http.requests" });
    await render(<MetricDetailBody metric={metric} />);
    const nextButton = page.getByRole("button", { name: "Next window" });
    expect(nextButton.element().hasAttribute("disabled")).toBe(true);
    const initialUrl = routing.router.state.location.href;
    await userEvent.tab();
    await expect.element(nextButton).not.toHaveFocus();
    expect(routing.router.state.location.href).toBe(initialUrl);
    await expect
      .poll(() => page.getByRole("button", { name: "Live" }).element().hasAttribute("disabled"))
      .toBe(true);
    await expect
      .poll(() => page.getByRole("combobox", { name: "Time range" }).element().textContent)
      .toContain("1 hour");
  });
  it("moves to the previous metric window and fetches its explicit bounds", async () => {
    const metric = makeMetric({ serviceName: "frontend", name: "http.requests" });
    await render(<MetricDetailBody metric={metric} />);
    await page.getByRole("button", { name: "Previous window" }).click();
    await expect.element(page.getByRole("button", { name: "Next window" })).toBeInTheDocument();
    await expect
      .poll(() => page.getByRole("button", { name: "Live" }).element().hasAttribute("disabled"))
      .toBe(false);
    const rangeCalls = requestMock.mock.calls.filter(
      (call) => (call[0] as GqlDocument).definitions[0]?.name?.value === "MetricPoints",
    );
    await expect.poll(() => rangeCalls).toHaveLength(2);
    await expect
      .poll(() => rangeCalls[1]?.[1])
      .toMatchObject({ from: expect.any(String), to: expect.any(String) });
    expect(routing.router.state.location.searchStr).toContain("from=");
    expect(routing.router.state.location.searchStr).toContain("to=");
  });
  it("fetches a server-side range backfill once per range change (shared by tiles, chart, and table)", async () => {
    const metric = makeMetric({
      dataPoints: [makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", value: 1 })],
    });
    await render(<MetricDetailBody metric={metric} />);
    await selectRange("5 minutes"); // Once for the initial "1h" mount, once more after switching to "5m".
    const rangeCalls = requestMock.mock.calls.filter(
      (c) => (c[0] as GqlDocument).definitions[0]?.name?.value === "MetricPoints",
    );
    expect(rangeCalls.length).toBe(2);
  });
});
describe("MetricDetailBody stat tiles section label", () => {
  it("shows 'Increase · <range label>' and updates when the range changes", async () => {
    const metric = makeMetric({
      type: "Sum",
      dataPoints: [makeDataPoint({ id: "a", timestamp: "2024-01-01T00:00:00Z", cumulative: 1 })],
    });
    await render(<MetricDetailBody metric={metric} />);
    await expect.element(page.getByText("Increase · 1 hour", { exact: true })).toBeInTheDocument();
    await selectRange("All");
    await expect.element(page.getByText("Increase · All", { exact: true })).toBeInTheDocument();
  });
  it("renders the latest section for a Gauge", async () => {
    const metric = makeMetric({
      type: "Gauge",
      dataPoints: [makeDataPoint({ id: "a", value: 1 }), makeDataPoint({ id: "b", value: 2 })],
    });
    await render(<MetricDetailBody metric={metric} />);
    await expect.element(page.getByText("Latest · 1 hour", { exact: true })).toBeInTheDocument();
  });
});
describe("MetricDetailBody data points table", () => {
  it("scopes the table's row count to the selected range window", async () => {
    const metric = makeMetric({
      dataPoints: [
        makeDataPoint({ id: "old", timestamp: "2024-01-01T00:00:00Z", value: 1 }),
        makeDataPoint({ id: "recent", timestamp: "2024-01-01T00:19:00Z", value: 2 }),
        makeDataPoint({ id: "newest", timestamp: "2024-01-01T00:20:00Z", value: 3 }),
      ],
    });
    await render(<MetricDetailBody metric={metric} />);
    await expect.element(page.getByText("Data Points (3)", { exact: true })).toBeInTheDocument();
    await selectRange("5 minutes");
    await expect.element(page.getByText("Data Points (2)", { exact: true })).toBeInTheDocument();
  });
}); // The data point sidebar (DetailSidebar) registers its own capture-phase
// Escape listener (hooks/use-keyboard-shortcut.ts), which runs before
// DetailPanel's bubble-phase one and consumes the event — the same
// one-Escape-per-level contract trace-detail.test.tsx verifies for spans
// (see "dismisses one detail level per Escape").
describe("MetricDetail data point sidebar", () => {
  it("gives the data point close button an accessible name distinct from the metric detail's own close button", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({
        serviceName: "frontend",
        name: "http.requests",
        dataPoints: [makeDataPoint({ id: "dp-a", attributes: { k: "v" } })],
      }),
    ]);
    await render(<MetricDetail />);
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: 'k="v"', exact: true }) })
      .click();
    await expect.element(page.getByText("Data Point Details", { exact: true })).toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Close data point details" }))
      .toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Close details" })).toBeInTheDocument();
  });
  it("dismisses one detail level per Escape: the data point sidebar first, the metric detail second", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({
        serviceName: "frontend",
        name: "http.requests",
        dataPoints: [makeDataPoint({ id: "dp-a", attributes: { k: "v" } })],
      }),
    ]);
    await render(<MetricDetail />);
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: 'k="v"', exact: true }) })
      .click();
    await expect.element(page.getByText("Data Point Details", { exact: true })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByText("Data Point Details", { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("http.requests", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    page.getByRole("button", { name: "Close details", exact: true }).element().focus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => routing.router.state.location.pathname).toBe("/metrics");
  }); // Regression for the bug where a time-window change (or live-buffer
  // eviction) drops the selected point from rangeDataPoints without
  // clearing selectedDpId: the sidebar unmounts on its own, so its
  // capture-phase Escape listener unmounts with it, and a single Escape
  // must reach DetailPanel's listener directly instead of being swallowed
  // by a sidebar the user can no longer see.
  it("closes the metric detail with a single Escape after the selected data point falls out of the range window", async () => {
    const store = getDefaultStore();
    store.set(metricsAtom, [
      makeMetric({
        serviceName: "frontend",
        name: "http.requests",
        dataPoints: [
          makeDataPoint({ id: "old", timestamp: "2024-01-01T00:00:00Z", attributes: { k: "old" } }),
          makeDataPoint({
            id: "newest",
            timestamp: "2024-01-01T00:20:00Z",
            attributes: { k: "newest" },
          }),
        ],
      }),
    ]);
    await render(<MetricDetail />);
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: 'k="old"', exact: true }) })
      .click();
    await expect.element(page.getByText("Data Point Details", { exact: true })).toBeInTheDocument(); // Narrowing to "5m" (anchored on the newest point, 00:20) drops "old"
    // (00:00) from rangeDataPoints while selectedDpId still points at it.
    await selectRange("5 minutes");
    await expect
      .element(page.getByText("Data Point Details", { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    page.getByRole("button", { name: "Close details", exact: true }).element().focus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => routing.router.state.location.pathname).toBe("/metrics");
  });
});
