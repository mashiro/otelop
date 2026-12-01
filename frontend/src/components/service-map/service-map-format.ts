import { formatErrorRate } from "@/lib/apm-stats";
import { formatDuration } from "@/lib/format";
import type { ServiceMapTargetKind } from "@/gql/graphql";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export function formatCalls(calls: number): string {
  return compact.format(calls);
}

export function formatCallErrors({ calls, errors }: { calls: number; errors: number }): string {
  return formatErrorRate(calls ? errors / calls : null);
}

export function formatMs(ms: number): string {
  return formatDuration(Math.round(ms * 1e6));
}

// What a node that sends no spans of its own is, in the reader's terms.
export const REMOTE_KIND_LABELS: Record<Exclude<ServiceMapTargetKind, "SERVICE">, string> = {
  DATABASE: "Database",
  MESSAGING: "Messaging",
  ADDRESS: "Remote address",
};
