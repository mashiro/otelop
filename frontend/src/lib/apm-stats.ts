import { isErrorGroup, type ErrorRule } from "./apm-catalog";
import { eventWindowWidthMs, type EventTimeWindow } from "./event-time-window";

export interface GroupCount {
  groupValues: readonly string[];
  count: number;
}

export interface RequestSummary {
  total: number;
  errors: number;
  // Per second over the whole window; null when the window is unbounded.
  rate: number | null;
  // null when nothing was received: no requests is not a 0% error rate.
  errorRate: number | null;
}

// groups come from a breakdown by rule.groupBy, so each request sits in
// exactly one group.
export function summarizeRequests(
  groups: readonly GroupCount[],
  rule: ErrorRule,
  windowSeconds: number | null,
): RequestSummary {
  let total = 0;
  let errors = 0;
  for (const group of groups) {
    total += group.count;
    if (isErrorGroup(rule, group.groupValues)) errors += group.count;
  }
  return {
    total,
    errors,
    rate: windowSeconds ? total / windowSeconds : null,
    errorRate: total > 0 ? errors / total : null,
  };
}

export function formatRate(perSecond: number): string {
  if (perSecond === 0) return "0/s";
  if (perSecond < 0.01) return "<0.01/s";
  const digits = perSecond >= 100 ? 0 : perSecond >= 10 ? 1 : 2;
  return `${Number(perSecond.toFixed(digits))}/s`;
}

export function formatErrorRate(ratio: number | null): string {
  if (ratio === null) return "—";
  return `${Number((ratio * 100).toFixed(ratio < 0.1 ? 1 : 0))}%`;
}

// "All retained" has no width to divide by, so it reports totals instead.
export function rateWindowSeconds(window: EventTimeWindow): number | null {
  if (window.mode === "live" && window.range === "all") return null;
  return eventWindowWidthMs(window) / 1000;
}

const compactCount = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export function formatRequests({ rate, total }: { rate: number | null; total: number }): string {
  return rate === null ? `${compactCount.format(total)} req` : formatRate(rate);
}
