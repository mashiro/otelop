import { describe, expect, it, vi } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { print } from "graphql";
import { summaryBucketSeconds, useSummaryAggregate } from "./use-service-summary";

describe("summaryBucketSeconds", () => {
  it("never buckets finer than the default SDK export interval", () => {
    // A one-hour window would otherwise use 24s buckets: most would hold no
    // export, and a 60s export landing in one would read as 2.5x its rate.
    expect(summaryBucketSeconds({ mode: "live", range: "1h" })).toBe(60);
    expect(
      summaryBucketSeconds({
        mode: "fixed",
        from: "2026-11-26T00:00:00Z",
        to: "2026-11-26T00:05:00Z",
      }),
    ).toBe(60);
  });

  it("widens buckets with the window", () => {
    expect(summaryBucketSeconds({ mode: "live", range: "6h" })).toBe(144);
  });

  it("uses hourly buckets when the window has no fixed width", () => {
    expect(summaryBucketSeconds({ mode: "live", range: "all" })).toBe(3600);
  });
});

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: requestMock } }));

it("fetches count charts without percentiles and keeps their cache separate from latency", async () => {
  requestMock.mockReset().mockResolvedValue({ metricAggregate: [] });
  const window = { mode: "live", range: "1h" } as const;
  await renderHook(() =>
    useSummaryAggregate("svc", "http.duration", [], window, "", { percentiles: false }),
  );
  await renderHook(() => useSummaryAggregate("svc", "http.duration", [], window, ""));
  await expect.poll(() => requestMock).toHaveBeenCalledTimes(2);
  const documents = requestMock.mock.calls.map(([doc]) => print(doc));
  expect(documents[0]).not.toMatch(/p50|p95|p99/);
  expect(documents[1]).toContain("p95");
});
