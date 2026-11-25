import { describe, expect, it } from "vite-plus/test";
import { APM_CATALOG, isErrorGroup, runtimeLabel, summaryPlan } from "./apm-catalog";

describe("summaryPlan", () => {
  it("includes only sections whose semantic-convention metric the service reports", () => {
    const plan = summaryPlan(new Set(["http.server.request.duration", "go.goroutine.count"]));
    expect(plan.inbound?.metric).toBe("http.server.request.duration");
    expect(plan.dependencies).toEqual([]);
    expect(plan.runtime.map((panel) => panel.metric)).toEqual(["go.goroutine.count"]);
  });

  it("decides runtime panels one metric at a time", () => {
    const plan = summaryPlan(new Set(["go.memory.used", "process.cpu.time"]));
    expect(plan.runtime.map((panel) => panel.metric)).toEqual([
      "process.cpu.time",
      "go.memory.used",
    ]);
  });

  it("lists catalog sections the service does not report", () => {
    const plan = summaryPlan(new Set(["db.client.operation.duration"]));
    expect(plan.inbound).toBeUndefined();
    expect(plan.dependencies.map((dep) => dep.id)).toEqual(["database"]);
    expect(plan.missing).toEqual(["Inbound", "HTTP dependencies", "Runtime"]);
  });

  it("is empty for a service without standard metrics", () => {
    const plan = summaryPlan(new Set(["claude_code.token.usage"]));
    expect(plan.isEmpty).toBe(true);
  });
});

describe("isErrorGroup", () => {
  const inbound = APM_CATALOG.inbound.errors;
  it("counts a server request as failed when error.type is set or the status is 5xx", () => {
    expect(isErrorGroup(inbound, ["500", ""])).toBe(true);
    expect(isErrorGroup(inbound, ["200", "timeout"])).toBe(true);
    expect(isErrorGroup(inbound, ["", "java.net.SocketException"])).toBe(true);
    expect(isErrorGroup(inbound, ["404", ""])).toBe(false);
    expect(isErrorGroup(inbound, ["200", ""])).toBe(false);
  });

  it("treats 4xx as a failure for outbound HTTP calls", () => {
    const http = APM_CATALOG.dependencies.find((dep) => dep.id === "http")!.errors;
    expect(isErrorGroup(http, ["404", ""])).toBe(true);
    expect(isErrorGroup(http, ["302", ""])).toBe(false);
  });

  it("uses error.type alone for database calls", () => {
    const db = APM_CATALOG.dependencies.find((dep) => dep.id === "database")!.errors;
    expect(isErrorGroup(db, ["", "timeout"])).toBe(true);
    expect(isErrorGroup(db, ["", ""])).toBe(false);
  });
});

describe("runtime panels", () => {
  // Summing a ratio or a per-instance delay across instances is meaningless;
  // only additive levels and CPU time belong in the service total.
  it("leave out per-instance ratios and delays", () => {
    const metrics = APM_CATALOG.runtime.map((panel) => panel.metric);
    expect(metrics).not.toContain("jvm.cpu.recent_utilization");
    expect(metrics).not.toContain("nodejs.eventloop.utilization");
    expect(metrics).not.toContain("nodejs.eventloop.delay.p99");
  });
});

describe("runtimeLabel", () => {
  it("names the runtimes whose metrics are present", () => {
    expect(runtimeLabel(new Set(["go.goroutine.count", "process.cpu.time"]))).toBe("Go · process");
    expect(runtimeLabel(new Set(["jvm.thread.count"]))).toBe("JVM");
    expect(runtimeLabel(new Set(["jvm.memory.used", "process.cpu.time"]))).toBe("JVM · process");
  });
});
