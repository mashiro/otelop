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

// groups come from a breakdown by a section's errorGroupBy, so each request
// sits in exactly one group; isError is that section's rule.
export function summarizeRequests(
  groups: readonly GroupCount[],
  windowSeconds: number | null,
  isError: (values: readonly string[]) => boolean,
): RequestSummary {
  let total = 0;
  let errors = 0;
  for (const group of groups) {
    total += group.count;
    if (isError(group.groupValues)) errors += group.count;
  }
  return {
    total,
    errors,
    rate: windowSeconds ? total / windowSeconds : null,
    errorRate: total > 0 ? errors / total : null,
  };
}

// The candidate with the most requests; the earlier one wins a tie. null
// candidates are metrics the service does not report.
export function busiest<T extends { total: number }>(candidates: readonly (T | null)[]): T | null {
  let best: T | null = null;
  for (const candidate of candidates) {
    if (candidate && (best === null || candidate.total > best.total)) best = candidate;
  }
  return best;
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
