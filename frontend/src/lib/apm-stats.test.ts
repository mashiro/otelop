import { describe, expect, it } from "vite-plus/test";
import {
  busiest,
  formatErrorRate,
  formatRate,
  formatRequests,
  summarizeRequests,
} from "./apm-stats";

const errorTypeSet = ([type = ""]: readonly string[]) => type !== "";

describe("summarizeRequests", () => {
  it("classifies each group by the rule it is given", () => {
    const summary = summarizeRequests(
      [
        { groupValues: ["200"], count: 8 },
        { groupValues: ["404"], count: 1 },
        { groupValues: ["503"], count: 1 },
      ],
      10,
      ([status]) => Number(status) >= 500,
    );
    expect(summary).toMatchObject({ total: 10, errors: 1, errorRate: 0.1 });
  });

  it("counts each error.type group once and derives the rate over the window", () => {
    const summary = summarizeRequests(
      [
        { groupValues: [""], count: 90 },
        { groupValues: ["500"], count: 6 },
        { groupValues: ["timeout"], count: 4 },
      ],
      100,
      errorTypeSet,
    );
    expect(summary).toEqual({ total: 100, errors: 10, rate: 1, errorRate: 0.1 });
  });

  it("has no rate for an unbounded window", () => {
    expect(
      summarizeRequests([{ groupValues: [""], count: 5 }], null, errorTypeSet).rate,
    ).toBeNull();
  });

  it("has no error rate when nothing was received", () => {
    expect(summarizeRequests([], 60, errorTypeSet)).toEqual({
      total: 0,
      errors: 0,
      rate: 0,
      errorRate: null,
    });
  });
});

describe("busiest", () => {
  it("picks the candidate with the most requests in the window", () => {
    expect(busiest([{ total: 3 }, null, { total: 40 }])).toEqual({ total: 40 });
  });

  it("keeps the earlier candidate on a tie", () => {
    const first = { total: 5, id: "first" };
    expect(busiest([first, { total: 5, id: "second" }])).toBe(first);
  });

  it("is null when no candidate is reported", () => {
    expect(busiest([null, null])).toBeNull();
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
