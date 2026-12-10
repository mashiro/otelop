import { type ChartLine } from "./time-series-chart";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";
import { render as renderUI } from "vitest-browser-react/pure";
import { Temporal } from "temporal-polyfill";
import { ChartHoverProvider, TimeSeriesChart } from "./time-series-chart";

const t0 = Temporal.Instant.from("2026-11-26T00:00:00Z").epochMilliseconds;
const minute = 60_000;
const domain: [Date, Date] = [new Date(t0), new Date(t0 + 10 * minute)];
const lines: ChartLine[] = [
  {
    label: "p50",
    color: "var(--chart-6)",
    points: Array.from({ length: 11 }, (_, i) => ({
      t: t0 + i * minute,
      v: i === 5 ? 0.02 : null,
    })),
  },
  {
    label: "p95",
    color: "var(--chart-5)",
    points: Array.from({ length: 11 }, (_, i) => ({ t: t0 + i * minute, v: i === 5 ? 0.1 : null })),
  },
];
const format = (value: number) => `${Math.round(value * 1000)}ms`; // x is in minutes from the start of the domain.
async function hover(label: string, minutes: number) {
  const overlay = page.getByLabelText(`${label}. Drag horizontally to select a time range.`, {
    exact: true,
  });
  await overlay.hover({
    position: { x: (minutes * overlay.element().getBoundingClientRect().width) / 10, y: 20 },
  });
  return overlay;
}
describe("TimeSeriesChart", () => {
  it("shows every series at the hovered bucket", async () => {
    await render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    await hover("Latency", 5.15);
    await expect.poll(() => document.querySelector(".visx-tooltip")).not.toBeNull();
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    await expect
      .element(page.elementLocator(tooltip).getByText("20ms", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(page.elementLocator(tooltip).getByText("100ms", { exact: true }))
      .toBeInTheDocument();
  });
  it("draws a limit as an unfilled dashed line", async () => {
    await render(
      <TimeSeriesChart
        label="Memory"
        area
        lines={[lines[0], { ...lines[1], label: "limit", dashed: true }]}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    const limit = document.querySelector('[data-series="limit"]')!;
    await expect
      .poll(() => limit.querySelector("path")?.getAttribute("stroke-dasharray"))
      .toBe("4 3");
    await expect.poll(() => limit.querySelectorAll("path")).toHaveLength(1);
    const usage = document.querySelector('[data-series="p50"]')!;
    await expect
      .poll(() => usage.querySelector("path")?.getAttribute("stroke-dasharray"))
      .toBeNull();
  });
  it("marks a bucket without data instead of inventing a value", async () => {
    await render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    await hover("Latency", 2);
    await expect.poll(() => document.querySelector(".visx-tooltip")).not.toBeNull();
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    await expect
      .poll(() => page.elementLocator(tooltip).getByText("—", { exact: true }).elements())
      .toHaveLength(2);
  });
  it("draws the hovered time on every chart that shares the hover", async () => {
    const { container } = await render(
      <ChartHoverProvider>
        <TimeSeriesChart
          label="Requests"
          lines={lines}
          domain={domain}
          formatValue={format}
          axisUnit="s"
        />
        <TimeSeriesChart
          label="Errors"
          lines={lines}
          domain={domain}
          formatValue={format}
          axisUnit="s"
        />
      </ChartHoverProvider>,
    );
    await hover("Requests", 5);
    await expect.poll(() => container.querySelectorAll("[data-crosshair]")).toHaveLength(2); // Only the chart under the pointer opens a tooltip, rendered outside the
    // card so the card's clipping cannot hide it.
    await expect.poll(() => document.querySelectorAll(".visx-tooltip")).toHaveLength(1);
    await expect.poll(() => container.querySelector(".visx-tooltip")).toBeNull();
  });
  it("selects the dragged time range", async () => {
    const onSelectWindow = vi.fn();
    await render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
        onSelectWindow={onSelectWindow}
      />,
    );
    const overlay = page.getByLabelText("Latency. Drag horizontally to select a time range.", {
      exact: true,
    });
    const width = overlay.element().getBoundingClientRect().width;
    await userEvent.dragAndDrop(overlay, overlay, {
      sourcePosition: { x: width * 0.2, y: 20 },
      targetPosition: { x: width * 0.5, y: 20 },
    });
    expect(onSelectWindow).toHaveBeenCalledOnce();
    const selected = onSelectWindow.mock.calls[0]![0];
    expect(selected.mode).toBe("fixed"); // Native mouse coordinates are rounded to physical CSS pixels.
    const pixelMs = (10 * minute) / width;
    expect(
      Math.abs(Temporal.Instant.from(selected.from).epochMilliseconds - (t0 + 2 * minute)),
    ).toBeLessThan(pixelMs);
    expect(
      Math.abs(Temporal.Instant.from(selected.to).epochMilliseconds - (t0 + 5 * minute)),
    ).toBeLessThan(pixelMs);
  });
  it("says so when the window has no data", async () => {
    const empty = lines.map((line) => ({
      ...line,
      points: line.points.map((point) => ({ ...point, v: null })),
    }));
    await render(
      <TimeSeriesChart
        label="Latency"
        lines={empty}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    await expect
      .element(page.getByText("No data in this window", { exact: true }))
      .toBeInTheDocument();
  });
  it("holds its height with a placeholder while loading", async () => {
    await render(
      <TimeSeriesChart
        label="Latency"
        loading
        lines={[]}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    await expect
      .element(page.getByLabelText("Latency loading", { exact: true }))
      .toBeInTheDocument();
  });
});
async function render(ui: React.ReactNode, options?: Parameters<typeof renderUI>[1]) {
  const container = document.createElement("div");
  container.style.width = "664px";
  container.style.height = "400px";
  document.body.append(container);
  const result = await renderUI(ui, { ...options, container });
  await expect
    .poll(() =>
      Boolean(
        container.querySelector("svg[width]:not([class])") ||
        container.textContent?.includes("No data in this window") ||
        container.querySelector('[aria-label$=" loading"]'),
      ),
    )
    .toBe(true);
  return result;
}
