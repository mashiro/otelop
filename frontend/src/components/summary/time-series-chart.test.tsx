import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ChartHoverProvider, TimeSeriesChart, type ChartLine } from "./time-series-chart";

vi.mock("@visx/responsive", () => ({
  ParentSize: ({
    children,
  }: {
    children: (size: { width: number; height: number }) => React.ReactNode;
  }) => children({ width: 664, height: 140 }),
}));

afterEach(cleanup);

const t0 = Date.parse("2026-11-26T00:00:00Z");
const minute = 60_000;
const domain: [Date, Date] = [new Date(t0), new Date(t0 + 10 * minute)];
// The plot spans 600px (664 minus the 56px left and 8px right margins), so
// each minute is 60px.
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

function hover(label: string, x: number) {
  const overlay = screen.getByLabelText(`${label}. Drag horizontally to select a time range.`);
  vi.spyOn(
    (overlay as unknown as SVGRectElement).ownerSVGElement!,
    "getBoundingClientRect",
  ).mockReturnValue({
    left: 0,
    top: 0,
  } as DOMRect);
  fireEvent.mouseMove(overlay, { clientX: 56 + x, clientY: 40 });
  return overlay;
}

describe("TimeSeriesChart", () => {
  it("shows every series at the hovered bucket", () => {
    render(<TimeSeriesChart label="Latency" lines={lines} domain={domain} formatValue={format} />);
    hover("Latency", 5 * 60 + 10);
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    expect(within(tooltip).getByText("20ms")).toBeTruthy();
    expect(within(tooltip).getByText("100ms")).toBeTruthy();
  });

  it("marks a bucket without data instead of inventing a value", () => {
    render(<TimeSeriesChart label="Latency" lines={lines} domain={domain} formatValue={format} />);
    hover("Latency", 2 * 60);
    const tooltip = document.querySelector(".visx-tooltip") as HTMLElement;
    expect(within(tooltip).getAllByText("—")).toHaveLength(2);
  });

  it("draws the hovered time on every chart that shares the hover", () => {
    const { container } = render(
      <ChartHoverProvider>
        <TimeSeriesChart label="Requests" lines={lines} domain={domain} formatValue={format} />
        <TimeSeriesChart label="Errors" lines={lines} domain={domain} formatValue={format} />
      </ChartHoverProvider>,
    );
    hover("Requests", 5 * 60);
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
        onSelectWindow={onSelectWindow}
      />,
    );
    const overlay = hover("Latency", 0);
    overlay.setPointerCapture = vi.fn();
    overlay.hasPointerCapture = vi.fn(() => false);
    fireEvent.pointerDown(overlay, { button: 0, clientX: 56 + 120, pointerId: 1 });
    fireEvent.pointerMove(overlay, { clientX: 56 + 300, pointerId: 1 });
    fireEvent.pointerUp(overlay, { clientX: 56 + 300, pointerId: 1 });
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
    render(<TimeSeriesChart label="Latency" lines={empty} domain={domain} formatValue={format} />);
    expect(screen.getByText("No data in this window")).toBeTruthy();
  });

  it("holds its height with a placeholder while loading", () => {
    render(
      <TimeSeriesChart label="Latency" loading lines={[]} domain={domain} formatValue={format} />,
    );
    expect(screen.getByLabelText("Latency loading")).toBeTruthy();
  });
});
