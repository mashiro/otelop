import { describe, expect, it } from "vite-plus/test";
import {
  parseSearch,
  stringifySearch,
  validateSearch,
  eventWindowFromSearch,
  eventWindowSearch,
} from "./route-search";

describe("route search compatibility", () => {
  it("round-trips repeated filters, literal text, and nanosecond timestamps", () => {
    const search =
      "?q=001&filter=service%3Aapi&filter=status%3Aerror&disabled_filter=body%3Afalse&from=2026-09-14T00%3A00%3A00.123456789Z&to=2026-09-14T01%3A00%3A00Z";
    const parsed = validateSearch(parseSearch(search));
    expect(parsed.q).toBe("001");
    expect(parsed.filter).toEqual(["service:api", "status:error"]);
    expect(parsed.disabled_filter).toEqual(["body:false"]);
    expect(parsed.from).toBe("2026-09-14T00:00:00.123456789Z");
    expect(validateSearch(parseSearch(stringifySearch({ ...parsed })))).toEqual(parsed);
  });
  it("rejects invalid ranges and accepts single filter values from typed navigation", () => {
    expect(validateSearch({ range: "invalid", q: 123, filter: "service:api" })).toMatchObject({
      range: undefined,
      q: undefined,
      filter: ["service:api"],
    });
  });
});

describe("service scope search", () => {
  it("round-trips the service and repeated scope filters", () => {
    const search =
      "?service=checkout&scope=resource.env%3Aprod&scope=resource.region%3Aeu&disabled_scope=resource.version%3A1";
    const parsed = validateSearch(parseSearch(search));
    expect(parsed.service).toBe("checkout");
    expect(parsed.scope).toEqual(["resource.env:prod", "resource.region:eu"]);
    expect(parsed.disabled_scope).toEqual(["resource.version:1"]);
    expect(validateSearch(parseSearch(stringifySearch({ ...parsed })))).toEqual(parsed);
  });
  it("drops an empty service", () => {
    expect(validateSearch({ service: "" }).service).toBeUndefined();
  });
});

describe("event window search", () => {
  it.each([
    { from: "invalid", to: "2026-09-14T01:00:00Z" },
    { from: "2026-09-14T01:00:00Z" },
    { from: "2026-09-14T01:00:00Z", to: "2026-09-14T00:00:00Z" },
    { from: "2026-09-14T01:00:00Z", to: "2026-09-14T01:00:00Z" },
  ])("falls back to the relative range for invalid bounds: %j", (search) => {
    expect(eventWindowFromSearch({ ...search, range: "6h" })).toEqual({
      mode: "live",
      range: "6h",
    });
  });
  it("distinguishes bounds within the same millisecond", () => {
    const search = { from: "2026-09-14T00:00:00.123456788Z", to: "2026-09-14T00:00:00.123456789Z" };
    expect(eventWindowFromSearch(search)).toEqual({ mode: "fixed", ...search });
  });
  it("omits the default range and clears fixed bounds when returning to live", () => {
    expect(eventWindowSearch({ mode: "live", range: "1h" })).toEqual({
      range: undefined,
      from: undefined,
      to: undefined,
    });
  });
});
