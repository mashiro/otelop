import { describe, expect, it } from "vite-plus/test";
import { combineSearch, readScope, scopeQuery, scopeSearch } from "./scope";

describe("readScope", () => {
  it("reads the service and enabled/disabled resource filters", () => {
    const scope = readScope({
      service: "checkout",
      scope: ["resource.env:prod"],
      disabled_scope: ["resource.region:eu"],
    });
    expect(scope.service).toBe("checkout");
    expect(scope.filters.map((filter) => [filter.key, filter.value, filter.enabled])).toEqual([
      ["env", "prod", true],
      ["region", "eu", false],
    ]);
  });
  it("ignores scope filters outside the resource namespace", () => {
    const scope = readScope({
      service: "checkout",
      scope: ["attributes.http.route:/a", "service_name:other", "free text", "resource.env:prod"],
    });
    expect(scope.filters.map((filter) => filter.key)).toEqual(["env"]);
  });
  it("has no service when none is selected", () => {
    expect(readScope({})).toEqual({ service: undefined, filters: [] });
  });
});

describe("scopeQuery", () => {
  it("quotes the service so spaces and wildcards stay literal", () => {
    expect(scopeQuery(readScope({ service: "my svc*" }))).toBe('service_name:"my svc*"');
  });
  it("appends only enabled scope filters", () => {
    const scope = readScope({
      service: "checkout",
      scope: ["resource.env:prod"],
      disabled_scope: ["resource.region:eu"],
    });
    expect(scopeQuery(scope)).toBe('service_name:"checkout" resource.env:prod');
  });
  it("keeps resource filters across all services", () => {
    expect(scopeQuery(readScope({ scope: ["resource.env:prod"] }))).toBe("resource.env:prod");
  });
});

describe("scopeSearch", () => {
  it("round-trips through readScope", () => {
    const search = {
      service: "checkout",
      scope: ["resource.env:prod"],
      disabled_scope: ["resource.region:eu"],
    };
    expect(scopeSearch(readScope(search))).toEqual(search);
  });
});

describe("combineSearch", () => {
  it("joins non-empty parts", () => {
    expect(combineSearch('service_name:"a"', "")).toBe('service_name:"a"');
    expect(combineSearch('service_name:"a"', "error")).toBe('service_name:"a" error');
    expect(combineSearch("", "error")).toBe("error");
  });
});
