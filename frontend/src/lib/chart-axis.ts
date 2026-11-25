import { formatMetricValue } from "./format-metric";

// Annotation units such as {goroutine} are dimensionless labels the chart
// header already shows; repeated on every tick they crowd out the number.
export function formatAxisValue(value: number, unit: string): string {
  const annotation = unit.startsWith("{") && unit.endsWith("}");
  return formatMetricValue(value, annotation ? "" : unit);
}

// Tick labels render in 10px monospace (about 6.1px per character); the
// gutter grows with the longest label instead of clipping it.
const CHAR_WIDTH_PX = 6.1;
const TICK_GAP_PX = 8;
const MIN_GUTTER_PX = 32;

export function axisMarginLeft(labels: readonly string[]): number {
  const longest = Math.max(0, ...labels.map((label) => label.length));
  return Math.max(MIN_GUTTER_PX, Math.ceil(longest * CHAR_WIDTH_PX + TICK_GAP_PX));
}
