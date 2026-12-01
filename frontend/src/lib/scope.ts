import type { SignalSearch } from "./route-search";
import { serializeLogTerm } from "./log-search";
import { readFilters, serializeFilters, type LogFilter } from "./log-query-state";

// A service scope narrows every signal tab at once. service.name is required
// by OTel, so it is the one mandatory dimension; anything else (env, version,
// region, …) is a user-chosen resource filter, because only resource keys are
// shared by the traces, logs, and metrics search grammars.
export interface Scope {
  service: string | undefined;
  filters: LogFilter[];
}

export function readScope(search: SignalSearch): Scope {
  return {
    service: search.service,
    filters: readFilters(search.scope, search.disabled_scope, []).filter(
      (filter) => filter.resource,
    ),
  };
}

export function scopeSearch(
  scope: Scope,
): Pick<SignalSearch, "service" | "scope" | "disabled_scope"> {
  const { enabled, disabled } = serializeFilters(scope.filters);
  return {
    service: scope.service,
    scope: enabled.length ? enabled : undefined,
    disabled_scope: disabled.length ? disabled : undefined,
  };
}

// The service term is quoted so names containing spaces or `*` stay literal.
export function scopeQuery(scope: Scope): string {
  if (!scope.service) return "";
  const service = serializeLogTerm({
    field: "service_name",
    key: "service_name",
    resource: false,
    value: scope.service,
    quoted: true,
    negated: false,
  });
  return combineSearch(service, serializeFilters(scope.filters).enabled.join(" "));
}

export function combineSearch(...parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}
