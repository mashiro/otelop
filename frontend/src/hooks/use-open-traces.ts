import { useNavigate } from "@tanstack/react-router";
import { draftTerm } from "@/lib/log-filter";
import { serializeLogTerm } from "@/lib/log-search";
import { eventWindowFromSearch, eventWindowSearch } from "@/lib/route-search";
import { readScope, scopeSearch } from "@/lib/scope";
import { traceFields } from "@/lib/trace-search";
import type { TraceFilter } from "@/lib/apm-catalog";

// Opens the scoped Traces list with the given filters, e.g. the server spans
// of one endpoint or the client spans to one peer (see TraceFilter). A page
// outside any service scope names the service to open.
export function useOpenTraces() {
  const navigate = useNavigate();
  return (filters: readonly TraceFilter[], service?: string) =>
    navigate({
      to: "/traces",
      search: (previous) => ({
        ...scopeSearch(service ? { service, filters: [] } : readScope(previous)),
        ...eventWindowSearch(eventWindowFromSearch(previous)),
        filter: filters.map((filter) => serializeLogTerm(draftTerm(filter, traceFields))),
      }),
    });
}
