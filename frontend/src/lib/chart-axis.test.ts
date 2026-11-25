import { describe, expect, it } from "vite-plus/test";
import { axisMarginLeft, formatAxisValue } from "./chart-axis";
import { formatMetricValue } from "./format-metric";

describe("formatAxisValue", () => {
  it("drops annotation units, which the chart title already shows", () => {
    expect(formatAxisValue(110, "{goroutine}")).toBe("110");
    expect(formatAxisValue(1500, "{request}")).toBe("1.5K");
  });

  it("keeps real units, formatted like the rest of the metric UI", () => {
    expect(formatAxisValue(2048, "By")).toBe(formatMetricValue(2048, "By"));
    expect(formatAxisValue(0.25, "s")).toBe(formatMetricValue(0.25, "s"));
  });
});

describe("axisMarginLeft", () => {
  it("fits the longest tick label", () => {
    expect(axisMarginLeft(["0", "50", "100"])).toBeLessThan(axisMarginLeft(["200.0 MB"]));
    // 10px monospace at about 6.1px per character, plus the tick gap.
    expect(axisMarginLeft(["200.0 MB"])).toBeGreaterThanOrEqual(8 * 6.1 + 8);
  });

  it("keeps a minimum gutter for short labels", () => {
    expect(axisMarginLeft(["0"])).toBe(32);
  });
});
