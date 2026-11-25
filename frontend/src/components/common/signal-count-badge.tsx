import { Badge } from "@/components/ui/badge";
import type { SignalConfig } from "@/lib/signals";

// A signal's short label and count, read aloud as "Traces: 4100". Used by the
// header totals and the per-service counts on the Services page.
export function SignalCountBadge({
  signal,
  count,
  muteWhenEmpty = false,
}: {
  signal: SignalConfig;
  count: number;
  // Per-service rows dim a signal the service never sent.
  muteWhenEmpty?: boolean;
}) {
  return (
    <Badge
      variant="soft"
      tone={muteWhenEmpty && count === 0 ? "muted" : signal.token}
      size="counter"
    >
      <span className="sr-only">{signal.label}: </span>
      <span aria-hidden="true" className="text-3xs font-bold uppercase tracking-wider">
        {signal.shortLabel}
      </span>
      <span className="font-mono text-xs font-semibold">{count}</span>
    </Badge>
  );
}
