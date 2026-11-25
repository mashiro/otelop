import { Temporal } from "temporal-polyfill";
import { isErrorGroup, type ErrorRule, type RuntimePanel } from "./apm-catalog";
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

// series come from metricAggregate grouped by rule.groupBy, all on the same
// explicit bucket.
export function requestSeries(
  series: readonly CountSeries[],
  rule: ErrorRule,
  bucketSeconds: number,
): { rate: ChartPoint[]; errorRate: ChartPoint[] } {
  const buckets = new Map<number, { total: number; errors: number }>();
  for (const group of series) {
    const failed = isErrorGroup(rule, group.groupValues);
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

interface PercentilePoint {
  timestamp: string;
  p50?: number | null;
  p95?: number | null;
  p99?: number | null;
}

export function latencySeries(points: readonly PercentilePoint[]): ChartSeries[] {
  return (["p50", "p95", "p99"] as const).map((label) => ({
    label,
    points: points.map((point) => ({ t: epochMs(point.timestamp), v: point[label] ?? null })),
  }));
}

export function runtimeSeries(
  points: readonly { timestamp: string; value: number }[],
  panel: RuntimePanel,
  bucketSeconds: number,
): ChartPoint[] {
  return points.map((point) => ({
    t: epochMs(point.timestamp),
    v: panel.kind === "cpu" ? point.value / bucketSeconds : point.value,
  }));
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

// latency is grouped by the section key; errors by key + rule.groupBy, so the
// trailing values classify each error group.
export function breakdownRows(
  latency: readonly LatencyGroup[],
  errors: readonly { groupValues: readonly string[]; count: number }[],
  rule: ErrorRule,
  windowSeconds: number | null,
): BreakdownRow[] {
  const errorGroups = new Map<string, { groupValues: string[]; count: number }[]>();
  for (const group of errors) {
    const keyLength = group.groupValues.length - rule.groupBy.length;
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
        rule,
        windowSeconds,
      );
      return {
        key: [...group.groupValues],
        count: group.count,
        rate: windowSeconds ? group.count / windowSeconds : null,
        errorRate: summary.errorRate,
        share: busiest > 0 ? group.count / busiest : 0,
        p50: group.p50 ?? null,
        p95: group.p95 ?? null,
        p99: group.p99 ?? null,
      };
    })
    .sort((a, b) => b.count - a.count);
}
