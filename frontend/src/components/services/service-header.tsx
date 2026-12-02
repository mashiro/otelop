import { Link, useRouter } from "@tanstack/react-router";
import { useScope } from "@/hooks/use-signal-route";
import { AddFilterPopover, FilterChips } from "@/components/filters/signal-filter-bar";
import { EventWindowControls } from "@/components/common/event-window-controls";
import { eventWindowFromSearch, eventWindowSearch } from "@/lib/route-search";
import type { ServiceTab } from "@/lib/service-tabs";
import { ServiceSelect } from "./service-select";
import { SCOPE_FILTER_CONFIG } from "./scope-filter-config";

const WINDOW_TONE = {
  summary: undefined,
  metrics: undefined,
  traces: "trace",
  logs: "log",
} as const;

// The time window is shared by the summary and the event lists; the metrics
// catalog spans all retained series, so it has none.
export function ServiceHeader({ tab }: { tab: ServiceTab }) {
  const { scope, setService, setFilters, addFilter } = useScope();
  const { tabHistory } = useRouter().options.context;
  return (
    <div className="flex shrink-0 flex-col items-start gap-3 md:flex-row md:items-center md:justify-between">
      <nav aria-label="Service scope" className="flex min-w-0 flex-wrap items-center gap-2">
        <Link
          to="/"
          // From the tab history, read when the link resolves: the Metrics
          // URL carries no window.
          search={() => eventWindowSearch(eventWindowFromSearch(tabHistory.eventSearch))}
          className="rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Services
        </Link>
        <span aria-hidden="true" className="text-sm text-muted-foreground">
          /
        </span>
        <ServiceSelect value={scope.service} onChange={(service) => void setService(service)} />
        {scope.service && (
          <>
            <FilterChips
              filters={scope.filters}
              onChange={(update) => void setFilters(update)}
              label="Scope filters"
              config={SCOPE_FILTER_CONFIG}
            />
            <AddFilterPopover
              config={SCOPE_FILTER_CONFIG}
              triggerLabel="Scope filter"
              description="Narrow every tab by a resource attribute, such as an environment or version."
              onAdd={(term) => void addFilter(term)}
            />
          </>
        )}
      </nav>
      <div className="flex min-h-7 shrink-0 items-center">
        <EventWindowControls tone={WINDOW_TONE[tab]} allRetained={tab === "metrics"} />
      </div>
    </div>
  );
}
