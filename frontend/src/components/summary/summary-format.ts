import { Temporal } from "temporal-polyfill";
import { eventWindowBounds, type EventTimeWindow } from "@/lib/event-time-window";
import { formatDuration } from "@/lib/format";
import { formatBytes } from "@/lib/format-metric";
import type { RuntimePanel } from "@/lib/apm-catalog";
import type { ChartPoint } from "@/lib/apm-series";

export function formatSeconds(seconds: number): string {
  return formatDuration(Math.round(seconds * 1e9));
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export function formatRuntimeValue(value: number, unit: RuntimePanel["unit"]): string {
  switch (unit) {
    case "By":
      return formatBytes(value);
    case "cores":
      return `${value.toFixed(2)} cores`;
    case "ratio":
      return `${(value * 100).toFixed(1)}%`;
    case "s":
      return formatSeconds(value);
    case "count":
      return compact.format(value);
  }
}

// "All retained" has no lower bound; start at the first bucket instead.
export function chartDomain(window: EventTimeWindow, points: readonly ChartPoint[]): [Date, Date] {
  const { from, to } = eventWindowBounds(window);
  const end = Temporal.Instant.from(to).epochMilliseconds;
  const start = from ? Temporal.Instant.from(from).epochMilliseconds : (points[0]?.t ?? end - 1);
  return [new Date(start), new Date(end)];
}
