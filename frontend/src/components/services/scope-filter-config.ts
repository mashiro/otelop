import type { FilterEditorConfig } from "@/components/filters/signal-filter-bar";

// Resource keys are the only conditions every signal's search grammar shares.
export const SCOPE_FILTER_CONFIG: FilterEditorConfig = {
  fields: [],
  numericFields: [],
  signals: ["traces", "logs", "metrics"],
  resourceOnly: true,
};
