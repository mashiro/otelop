import type { SignalSearch } from "./route-search";
import { parseLogSearch, serializeLogTerm, type LogSearchTerm } from "./log-search";

export type LogFilter = LogSearchTerm & { id: string; enabled: boolean };
export type LogQueryState = { text: string; filters: LogFilter[] };

export function newLogFilter(term: LogSearchTerm): LogFilter {
  return { ...term, id: crypto.randomUUID(), enabled: true };
}

export function readFilterQuery(search: SignalSearch, fields?: readonly string[]): LogQueryState {
  return {
    text: search.q ?? "",
    filters: readFilters(search.filter, search.disabled_filter, fields),
  };
}

export function readFilters(
  enabledValues: readonly string[] | undefined,
  disabledValues: readonly string[] | undefined,
  fields?: readonly string[],
): LogFilter[] {
  const filters: LogFilter[] = [];
  const occurrences = new Map<string, number>();
  for (const enabled of [true, false]) {
    for (const value of (enabled ? enabledValues : disabledValues) ?? []) {
      const parsed = parseLogSearch(value, fields);
      if (parsed.plain || parsed.terms.length !== 1) continue;
      const occurrence = occurrences.get(value) ?? 0;
      occurrences.set(value, occurrence + 1);
      filters.push({ ...parsed.terms[0], id: JSON.stringify([value, occurrence]), enabled });
    }
  }
  return filters;
}

export function filterQuerySearch(
  state: LogQueryState,
): Pick<SignalSearch, "q" | "filter" | "disabled_filter"> {
  const { enabled, disabled } = serializeFilters(state.filters);
  return { q: state.text || undefined, filter: enabled, disabled_filter: disabled };
}

export function serializeFilters(filters: readonly LogFilter[]) {
  return {
    enabled: filters.filter((filter) => filter.enabled).map(serializeLogTerm),
    disabled: filters.filter((filter) => !filter.enabled).map(serializeLogTerm),
  };
}

export function signalSearchText(state: LogQueryState) {
  return [state.text, ...serializeFilters(state.filters).enabled].filter(Boolean).join(" ");
}
