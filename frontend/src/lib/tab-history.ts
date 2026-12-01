import type { SignalSearch } from "./route-search";
import type { ServiceTab } from "./service-tabs";

export type SignalDestination = { search: SignalSearch } & (
  | { to: "/summary" | "/traces" | "/logs" | "/metrics"; params?: never }
  | { to: "/traces/$traceId"; params: { traceId: string } }
  | { to: "/traces/$traceId/spans/$spanId"; params: { traceId: string; spanId: string } }
  | { to: "/logs/$logId"; params: { logId: string } }
  | { to: "/metrics/$serviceName/$name"; params: { serviceName: string; name: string } }
);

// Where each tab was last, so that returning to it resumes there.
export interface TabHistory {
  destinations: Partial<Record<ServiceTab, SignalDestination>>;
  // The search of the last event tab: the Metrics URL carries no time window.
  eventSearch: SignalSearch;
}

// Where a tab reopens. What it remembers (an open trace, log or metric, and
// its filters) describes the service it was last open under, so under another
// service the tab starts from its unfiltered list.
export function tabDestination(
  { destinations }: TabHistory,
  tab: ServiceTab,
  service: string | undefined,
): SignalDestination {
  const remembered = destinations[tab];
  if (remembered && remembered.search.service === service) return remembered;
  return { to: `/${tab}`, search: {} };
}
