import { Temporal } from "temporal-polyfill";
import type { DistributionSource, RuntimeKind, SeriesMatch } from "./apm-catalog";
import { summarizeRequests } from "./apm-stats";

// v null is a gap: no data in that bucket, never a zero.
export interface ChartPoint {
  t: number;
  v: number | null;
}

export interface ChartSeries {
  label: string;
  points: ChartPoint[];
}

const epochMs = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds;

export interface TimeRange {
  fromMs: number;
  toMs: number;
}

// The server only returns buckets with data. Charts need every bucket of the
// window so an idle minute reads as 0 requests (fill 0) or as a gap in a
// latency line (fill null), not as a line drawn across it.
export function densify(
  points: readonly ChartPoint[],
  range: TimeRange,
  bucketSeconds: number,
  fill: number | null,
): ChartPoint[] {
  const step = bucketSeconds * 1000;
  const byTime = new Map(points.map((point) => [point.t, point.v]));
  // Follow the server's bucket boundaries: they sit on epoch multiples only
  // when the width divides a day.
  const phase = points.length ? ((points[0].t % step) + step) % step : 0;
  const out: ChartPoint[] = [];
  const start = Math.floor((range.fromMs - phase) / step) * step + phase;
  for (let t = start; t <= range.toMs; t += step) {
    out.push({ t, v: byTime.has(t) ? byTime.get(t)! : fill });
  }
  return out;
}

interface CountSeries {
  groupValues: readonly string[];
  points: readonly { timestamp: string; count?: number | null }[];
}

// series come from metricAggregate grouped by a section's errorGroupBy, all
// on the same explicit bucket.
export function requestSeries(
  series: readonly CountSeries[],
  bucketSeconds: number,
  isError: (values: readonly string[]) => boolean,
): { rate: ChartPoint[]; errorRate: ChartPoint[] } {
  const buckets = new Map<number, { total: number; errors: number }>();
  for (const group of series) {
    const failed = isError(group.groupValues);
    for (const point of group.points) {
      const t = epochMs(point.timestamp);
      const bucket = buckets.get(t) ?? { total: 0, errors: 0 };
      const count = point.count ?? 0;
      bucket.total += count;
      if (failed) bucket.errors += count;
      buckets.set(t, bucket);
    }
  }
  const ordered = [...buckets].sort(([a], [b]) => a - b);
  return {
    rate: ordered.map(([t, { total }]) => ({ t, v: total / bucketSeconds })),
    errorRate: ordered.map(([t, { total, errors }]) => ({
      t,
      v: total > 0 ? errors / total : null,
    })),
  };
}

export function scaled(value: number | null | undefined, factor: number): number | null {
  return value == null ? null : value * factor;
}

interface PercentilePoint {
  timestamp: string;
  p50?: number | null;
  p95?: number | null;
  p99?: number | null;
}

// Percentiles arrive in the metric's own unit and leave in seconds.
export function latencySeries(
  points: readonly PercentilePoint[],
  secondsPerUnit = 1,
): ChartSeries[] {
  return (["p50", "p95", "p99"] as const).map((label) => ({
    label,
    points: points.map((point) => ({
      t: epochMs(point.timestamp),
      v: scaled(point[label], secondsPerUnit),
    })),
  }));
}

interface RuntimeGroup {
  groupValues: readonly string[];
  points: readonly { timestamp: string; value: number; p95?: number | null }[];
}

// series come from metricAggregate grouped by match.attribute (or not at
// all). Matching groups are summed per bucket; a p95 is read from the single
// ungrouped series, since percentiles do not add.
export function runtimeSeries(
  series: readonly RuntimeGroup[],
  spec: { kind: RuntimeKind; match?: SeriesMatch },
  bucketSeconds: number,
): ChartPoint[] {
  const groups = spec.match
    ? series.filter((group) => spec.match!.values.includes(group.groupValues[0] ?? ""))
    : series;
  const buckets = new Map<number, number | null>();
  for (const group of groups) {
    for (const point of group.points) {
      const t = epochMs(point.timestamp);
      const value = spec.kind === "p95" ? (point.p95 ?? null) : point.value;
      const previous = buckets.get(t) ?? null;
      buckets.set(t, value === null ? previous : (previous ?? 0) + value);
    }
  }
  return [...buckets]
    .sort(([a], [b]) => a - b)
    .map(([t, v]) => ({ t, v: v !== null && spec.kind === "rate" ? v / bucketSeconds : v }));
}

// A limit far above the usage would stretch the axis until the usage lies
// flat along its floor, so it is drawn only once the peak reaches half of it.
const LIMIT_REACH = 2;

// The limit in force (its latest value) and whether the usage came near it.
// null when no limit was reported in the window.
export function limitReading(
  usage: readonly ChartPoint[],
  limit: readonly ChartPoint[],
): { value: number; near: boolean } | null {
  const value = limit.findLast((point) => point.v !== null)?.v;
  if (value == null) return null;
  const peak = Math.max(0, ...usage.map((point) => point.v ?? 0));
  return { value, near: peak > 0 && value <= peak * LIMIT_REACH };
}

export interface BreakdownRow {
  key: string[];
  count: number;
  // null for an unbounded window.
  rate: number | null;
  errorRate: number | null;
  // Relative to the busiest row, for the inline bar.
  share: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

interface LatencyGroup {
  groupValues: readonly string[];
  count: number;
  p50?: number | null;
  p95?: number | null;
  p99?: number | null;
}

// latency is grouped by the section's groupBy; errors by groupBy +
// errorGroupBy, so the trailing values classify each error group.
export function breakdownRows(
  latency: readonly LatencyGroup[],
  errors: readonly { groupValues: readonly string[]; count: number }[],
  windowSeconds: number | null,
  { errorGroupBy, isError }: Pick<DistributionSource, "errorGroupBy" | "isError">,
  secondsPerUnit = 1,
): BreakdownRow[] {
  const errorGroups = new Map<string, { groupValues: string[]; count: number }[]>();
  for (const group of errors) {
    const keyLength = group.groupValues.length - errorGroupBy.length;
    const key = JSON.stringify(group.groupValues.slice(0, keyLength));
    const list = errorGroups.get(key) ?? [];
    list.push({ groupValues: group.groupValues.slice(keyLength), count: group.count });
    errorGroups.set(key, list);
  }
  const busiest = Math.max(0, ...latency.map((group) => group.count));
  return latency
    .map((group) => {
      const summary = summarizeRequests(
        errorGroups.get(JSON.stringify(group.groupValues)) ?? [],
        windowSeconds,
        isError,
      );
      return {
        key: [...group.groupValues],
        count: group.count,
        rate: windowSeconds ? group.count / windowSeconds : null,
        errorRate: summary.errorRate,
        share: busiest > 0 ? group.count / busiest : 0,
        p50: scaled(group.p50, secondsPerUnit),
        p95: scaled(group.p95, secondsPerUnit),
        p99: scaled(group.p99, secondsPerUnit),
      };
    })
    .sort((a, b) => b.count - a.count);
}
