import type { MetricData } from "@/types/telemetry";
import { parseLogSearch, type LogSearchTerm } from "./log-search";

export const metricFields = ["name", "service_name", "type", "unit", "description"] as const;
export const parseMetricSearch = (search: string) => parseLogSearch(search, metricFields);

// The (service_name, name) group key is the only part of a metric summary that
// holds for every series in the group.
const metricGroupKeys = { name: "name", service_name: "serviceName" } as const;

export function isMetricGroupKeyTerm(term: LogSearchTerm): boolean {
  return term.field !== undefined && Object.hasOwn(metricGroupKeys, term.field);
}

export function metricTermValue(metric: MetricData, term: LogSearchTerm): unknown {
  return isMetricGroupKeyTerm(term)
    ? metric[metricGroupKeys[term.field as keyof typeof metricGroupKeys]]
    : undefined;
}
