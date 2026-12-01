import { describe, expect, it } from "vite-plus/test";
import { axisMarginLeft, axisTickCount, formatAxisTicks } from "./chart-axis";

describe("formatAxisTicks", () => {
  it("puts every byte tick in one unit with one precision", () => {
    expect(formatAxisTicks([0, 50e6, 100e6, 150e6, 200e6], "By")).toEqual([
      "0 MB",
      "50 MB",
      "100 MB",
      "150 MB",
      "200 MB",
    ]);
    expect(formatAxisTicks([0, 0.5e6, 1e6, 1.5e6], "By")).toEqual([
      "0.0 MB",
      "0.5 MB",
      "1.0 MB",
      "1.5 MB",
    ]);
  });

  it("scales durations to the unit of the largest tick", () => {
    expect(formatAxisTicks([0, 0.05, 0.1, 0.15], "s")).toEqual([
      "0 ms",
      "50 ms",
      "100 ms",
      "150 ms",
    ]);
    expect(formatAxisTicks([0, 500, 1000, 1500], "ms")).toEqual([
      "0.0 s",
      "0.5 s",
      "1.0 s",
      "1.5 s",
    ]);
  });

  it("drops annotation units, which the chart header already shows", () => {
    expect(formatAxisTicks([0, 50, 100], "{goroutine}")).toEqual(["0", "50", "100"]);
    expect(formatAxisTicks([0, 1500, 3000], "{request}")).toEqual(["0.0K", "1.5K", "3.0K"]);
  });

  it("appends suffix units such as rates and percentages", () => {
    expect(formatAxisTicks([0, 0.5, 1, 1.5], "/s")).toEqual(["0.0/s", "0.5/s", "1.0/s", "1.5/s"]);
    expect(formatAxisTicks([0, 50, 100], "%")).toEqual(["0%", "50%", "100%"]);
  });
});

describe("axisTickCount", () => {
  it("gives short charts fewer ticks", () => {
    expect(axisTickCount(44)).toBe(2);
    expect(axisTickCount(112)).toBe(3);
    expect(axisTickCount(300)).toBe(5);
  });
});

describe("axisMarginLeft", () => {
  it("fits the longest tick label", () => {
    expect(axisMarginLeft(["0", "50", "100"])).toBeLessThan(axisMarginLeft(["200 MB"]));
    // 10px monospace at about 6.1px per character, plus AxisLeft's offset:
    // its 8px tick length and the label's -0.25em (2.5px) dx.
    expect(axisMarginLeft(["200 MB"])).toBeGreaterThanOrEqual(6 * 6.1 + 8 + 2.5);
  });

  it("keeps a minimum gutter for short labels", () => {
    expect(axisMarginLeft(["0"])).toBe(32);
  });
});
