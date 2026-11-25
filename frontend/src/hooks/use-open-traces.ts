import { useNavigate } from "@tanstack/react-router";
import { draftTerm } from "@/lib/log-filter";
import { serializeLogTerm } from "@/lib/log-search";
import { eventWindowFromSearch, eventWindowSearch } from "@/lib/route-search";
import { readScope, scopeSearch } from "@/lib/scope";
import { traceFields } from "@/lib/trace-search";

// Opens the scoped Traces list filtered to span attributes, e.g. one endpoint
// (http.request.method + http.route) or one peer (server.address).
export function useOpenTraces() {
  const navigate = useNavigate();
  return (attributes: readonly (readonly [string, string])[]) =>
    navigate({
      to: "/traces",
      search: (previous) => ({
        ...scopeSearch(readScope(previous)),
        ...eventWindowSearch(eventWindowFromSearch(previous)),
        filter: attributes
          .filter(([, value]) => value !== "")
          .map(([key, value]) =>
            serializeLogTerm(
              draftTerm({ key: `attributes.${key}`, operator: "is", value }, traceFields),
            ),
          ),
      }),
    });
}
