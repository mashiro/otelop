import { formatErrorRate } from "@/lib/apm-stats";
import { formatDuration } from "@/lib/format";
import type { ServiceMapTargetKind } from "@/gql/graphql";

// Pinned to English: a label on the map is sized by its character count,
// which holds for "1.2K" and not for a locale's "1.2万".
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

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
