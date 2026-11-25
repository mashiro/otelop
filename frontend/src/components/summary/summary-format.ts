import { Temporal } from "temporal-polyfill";
import { eventWindowBounds, type EventTimeWindow } from "@/lib/event-time-window";
import { formatDuration } from "@/lib/format";
import { formatBytes } from "@/lib/format-metric";
import type { RuntimeUnit } from "@/lib/apm-catalog";
import type { ChartPoint } from "@/lib/apm-series";

export function formatSeconds(seconds: number): string {
  return formatDuration(Math.round(seconds * 1e9));
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export function formatRuntimeValue(value: number, unit: RuntimeUnit): string {
  switch (unit) {
    case "By":
      return formatBytes(value);
    case "By/s":
      return `${formatBytes(value)}/s`;
    case "s":
      return formatSeconds(value);
    case "s/s":
      // Busy seconds per second, summed across instances.
      return `${value.toFixed(2)} s/s`;
    case "cores":
      return `${value.toFixed(2)} cores`;
    case "count":
      // Bucket means of a count are fractional; a count reads as a whole number.
      return compact.format(value < 1000 ? Math.round(value) : value);
  }
}

// "All retained" has no lower bound; start at the first bucket instead.
export function chartDomain(window: EventTimeWindow, points: readonly ChartPoint[]): [Date, Date] {
  const { from, to } = eventWindowBounds(window);
  const end = Temporal.Instant.from(to).epochMilliseconds;
  const start = from ? Temporal.Instant.from(from).epochMilliseconds : (points[0]?.t ?? end - 1);
  return [new Date(start), new Date(end)];
}
