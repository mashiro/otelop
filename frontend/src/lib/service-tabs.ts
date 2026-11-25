import { SIGNAL_LIST, type SignalKey, type SignalTone } from "./signals";

// The views of one service. Kept apart from SIGNAL_LIST, which also drives
// per-signal UI (header counters, buffers) that has no summary counterpart.
export type ServiceTab = "summary" | SignalKey;

export const SERVICE_TABS: readonly { key: ServiceTab; label: string; tone?: SignalTone }[] = [
  { key: "summary", label: "Summary" },
  ...SIGNAL_LIST.map((signal) => ({ key: signal.key, label: signal.label, tone: signal.token })),
];
