import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Temporal } from "temporal-polyfill";
import { ChartHoverProvider, TimeSeriesChart, type ChartLine } from "./time-series-chart";
import { axisMarginLeft } from "@/lib/chart-axis";

vi.mock("@visx/responsive", () => ({
  ParentSize: ({
    children,
  }: {
    children: (size: { width: number; height: number }) => React.ReactNode;
  }) => children({ width: 664, height: 140 }),
}));

afterEach(cleanup);

const t0 = Temporal.Instant.from("2026-11-26T00:00:00Z").epochMilliseconds;
const minute = 60_000;
const domain: [Date, Date] = [new Date(t0), new Date(t0 + 10 * minute)];
// The left gutter fits the widest tick label ("100 ms"); the plot fills the
// rest of the 664px width minus the 8px right margin.
const MARGIN_LEFT = axisMarginLeft(["0 ms", "50 ms", "100 ms"]);
const MINUTE_PX = (664 - MARGIN_LEFT - 8) / 10;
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
const format = (value: number) => `${Math.round(value * 1000)}ms`;

// x is in minutes from the start of the domain.
function hover(label: string, minutes: number) {
  const overlay = screen.getByLabelText(`${label}. Drag horizontally to select a time range.`);
  vi.spyOn(
    (overlay as unknown as SVGRectElement).ownerSVGElement!,
    "getBoundingClientRect",
  ).mockReturnValue({
    left: 0,
    top: 0,
  } as DOMRect);
  fireEvent.mouseMove(overlay, { clientX: MARGIN_LEFT + minutes * MINUTE_PX, clientY: 40 });
  return overlay;
}

describe("TimeSeriesChart", () => {
  it("shows every series at the hovered bucket", () => {
    render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    hover("Latency", 5.15);
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    expect(within(tooltip).getByText("20ms")).toBeTruthy();
    expect(within(tooltip).getByText("100ms")).toBeTruthy();
  });

  it("draws a limit as an unfilled dashed line", () => {
    render(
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
    expect(limit.querySelector("path")?.getAttribute("stroke-dasharray")).toBe("4 3");
    expect(limit.querySelectorAll("path")).toHaveLength(1);
    const usage = document.querySelector('[data-series="p50"]')!;
    expect(usage.querySelector("path")?.getAttribute("stroke-dasharray")).toBeNull();
  });

  it("marks a bucket without data instead of inventing a value", () => {
    render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    hover("Latency", 2);
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    expect(within(tooltip).getAllByText("—")).toHaveLength(2);
  });

  it("draws the hovered time on every chart that shares the hover", () => {
    const { container } = render(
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
    hover("Requests", 5);
    expect(container.querySelectorAll("[data-crosshair]")).toHaveLength(2);
    // Only the chart under the pointer opens a tooltip, rendered outside the
    // card so the card's clipping cannot hide it.
    expect(document.querySelectorAll(".visx-tooltip")).toHaveLength(1);
    expect(container.querySelector(".visx-tooltip")).toBeNull();
  });

  it("selects the dragged time range", () => {
    const onSelectWindow = vi.fn();
    render(
      <TimeSeriesChart
        label="Latency"
        lines={lines}
        domain={domain}
        formatValue={format}
        axisUnit="s"
        onSelectWindow={onSelectWindow}
      />,
    );
    const overlay = hover("Latency", 0);
    overlay.setPointerCapture = vi.fn();
    overlay.hasPointerCapture = vi.fn(() => false);
    const at = (minutes: number) => MARGIN_LEFT + minutes * MINUTE_PX;
    fireEvent.pointerDown(overlay, { button: 0, clientX: at(2), pointerId: 1 });
    fireEvent.pointerMove(overlay, { clientX: at(5), pointerId: 1 });
    fireEvent.pointerUp(overlay, { clientX: at(5), pointerId: 1 });
    expect(onSelectWindow).toHaveBeenCalledWith({
      mode: "fixed",
      from: new Date(t0 + 2 * minute).toISOString(),
      to: new Date(t0 + 5 * minute).toISOString(),
    });
  });

  it("says so when the window has no data", () => {
    const empty = lines.map((line) => ({
      ...line,
      points: line.points.map((point) => ({ ...point, v: null })),
    }));
    render(
      <TimeSeriesChart
        label="Latency"
        lines={empty}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    expect(screen.getByText("No data in this window")).toBeTruthy();
  });

  it("holds its height with a placeholder while loading", () => {
    render(
      <TimeSeriesChart
        label="Latency"
        loading
        lines={[]}
        domain={domain}
        formatValue={format}
        axisUnit="s"
      />,
    );
    expect(screen.getByLabelText("Latency loading")).toBeTruthy();
  });
});
