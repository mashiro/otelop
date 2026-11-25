import { describe, expect, it } from "vite-plus/test";
import { APM_CATALOG } from "./apm-catalog";
import { formatErrorRate, formatRate, formatRequests, summarizeRequests } from "./apm-stats";

const rule = APM_CATALOG.inbound.errors;

describe("summarizeRequests", () => {
  it("counts each status group once and derives the rate over the window", () => {
    const summary = summarizeRequests(
      [
        { groupValues: ["200", ""], count: 90 },
        { groupValues: ["500", "500"], count: 6 },
        { groupValues: ["", "timeout"], count: 4 },
      ],
      rule,
      100,
    );
    expect(summary).toEqual({ total: 100, errors: 10, rate: 1, errorRate: 0.1 });
  });

  it("has no rate for an unbounded window", () => {
    expect(summarizeRequests([{ groupValues: ["200", ""], count: 5 }], rule, null).rate).toBeNull();
  });

  it("has no error rate when nothing was received", () => {
    expect(summarizeRequests([], rule, 60)).toEqual({
      total: 0,
      errors: 0,
      rate: 0,
      errorRate: null,
    });
  });
});

describe("formatting", () => {
  it("formats rates and error ratios compactly", () => {
    expect(formatRate(12.44)).toBe("12.4/s");
    expect(formatRate(0.0186)).toBe("0.02/s");
    expect(formatRate(1.5)).toBe("1.5/s");
    expect(formatRate(0.004)).toBe("<0.01/s");
    expect(formatRate(0)).toBe("0/s");
    expect(formatErrorRate(0.008)).toBe("0.8%");
    expect(formatErrorRate(null)).toBe("—");
    expect(formatRequests({ rate: 1.5, total: 90 })).toBe("1.5/s");
    expect(formatRequests({ rate: null, total: 1234 })).toBe("1.2K req");
  });
});
