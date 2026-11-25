import { isErrorGroup, type ErrorRule } from "./apm-catalog";

export interface GroupCount {
  groupValues: readonly string[];
  count: number;
}

export interface RequestSummary {
  total: number;
  errors: number;
  // Per second over the whole window.
  rate: number;
  // null when nothing was received: no requests is not a 0% error rate.
  errorRate: number | null;
}

// groups come from a breakdown by rule.groupBy, so each request sits in
// exactly one group.
export function summarizeRequests(
  groups: readonly GroupCount[],
  rule: ErrorRule,
  windowSeconds: number,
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
    rate: windowSeconds > 0 ? total / windowSeconds : 0,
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
