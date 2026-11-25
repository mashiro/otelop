// Axis ticks are read side by side, so a tick set shares one unit and one
// precision ("0 MB, 50 MB, 100 MB"), unlike single values, which
// format-metric.ts sizes one at a time ("50.0 MB", "0.00 B").

type Scale = readonly (readonly [factor: number, symbol: string])[];

const BYTES: Scale = [
  [1e12, " TB"],
  [1e9, " GB"],
  [1e6, " MB"],
  [1e3, " KB"],
  [1, " B"],
];
// In seconds.
const DURATIONS: Scale = [
  [1, " s"],
  [1e-3, " ms"],
  [1e-6, " µs"],
  [1e-9, " ns"],
];
const COUNTS: Scale = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
  [1, ""],
];
const DURATION_UNITS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9 };

// The fewest decimals that show every tick exactly (ticks are round numbers
// such as 0.5 or 1.5), capped at three.
function decimalsFor(scaled: readonly number[]): number {
  for (let decimals = 0; decimals < 3; decimals++) {
    const factor = 10 ** decimals;
    if (scaled.every((value) => Math.abs(Math.round(value * factor) - value * factor) < 1e-6))
      return decimals;
  }
  return 3;
}

function formatScaled(ticks: readonly number[], scale: Scale, suffix: string): string[] {
  const largest = Math.max(0, ...ticks.map(Math.abs));
  const [factor, symbol] = scale.find(([f]) => largest >= f) ?? scale.at(-1)!;
  const scaled = ticks.map((tick) => tick / factor);
  const decimals = decimalsFor(scaled);
  return scaled.map((value) => `${value.toFixed(decimals)}${symbol}${suffix}`);
}

// unit is an OTel unit ("By", "s", "{request}", "%") or a suffix such as
// "/s"; "ratio" plots a 0–1 ratio as a percentage.
export function formatAxisTicks(ticks: readonly number[], unit: string): string[] {
  if (unit === "By") return formatScaled(ticks, BYTES, "");
  if (unit === "By/s") return formatScaled(ticks, BYTES, "/s");
  if (unit in DURATION_UNITS) {
    const toSeconds = DURATION_UNITS[unit];
    return formatScaled(
      ticks.map((tick) => tick * toSeconds),
      DURATIONS,
      "",
    );
  }
  if (unit === "ratio")
    return formatScaled(
      ticks.map((tick) => tick * 100),
      [[1, ""]],
      "%",
    );
  if (unit === "%") return formatScaled(ticks, [[1, ""]], "%");
  if (unit.startsWith("/")) return formatScaled(ticks, COUNTS, unit);
  // Annotation units such as {goroutine} are dimensionless labels the chart
  // header already shows.
  const annotation = unit === "" || unit === "1" || (unit.startsWith("{") && unit.endsWith("}"));
  return formatScaled(ticks, COUNTS, annotation ? "" : ` ${unit}`);
}

// About one tick per 35px of plot height, between 2 and 5.
export function axisTickCount(innerHeight: number): number {
  return Math.min(5, Math.max(2, Math.floor(innerHeight / 35)));
}

// Tick labels render in 10px monospace (about 6.1px per character); the
// gutter grows with the longest label instead of clipping it.
const CHAR_WIDTH_PX = 6.1;
// AxisLeft ends each label short of the plot by its 8px tick length and the
// label's -0.25em dx (2.5px at 10px), plus a pixel to spare.
const TICK_GAP_PX = 12;
const MIN_GUTTER_PX = 32;

export function axisMarginLeft(labels: readonly string[]): number {
  const longest = Math.max(0, ...labels.map((label) => label.length));
  return Math.max(MIN_GUTTER_PX, Math.ceil(longest * CHAR_WIDTH_PX + TICK_GAP_PX));
}
