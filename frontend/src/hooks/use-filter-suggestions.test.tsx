import type { EventTimeWindow } from "@/lib/event-time-window";
import { flushSync } from "react-dom";
import { beforeEach, afterEach, describe, it, expect, vi } from "vite-plus/test";
import { renderHook, cleanup } from "vitest-browser-react/pure";
import { useFilterSuggestions } from "./use-filter-suggestions";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request } }));
beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
});
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});
async function setup(key?: string, input = "") {
  const window: EventTimeWindow = {
    mode: "fixed",
    from: "2026-09-14T00:00:00.123456789Z",
    to: "2026-09-14T01:00:00Z",
  };
  const view = await renderHook(
    (props) => {
      const { key, input, enabled, window } = props!;
      return useFilterSuggestions("traces", key, input, window, enabled);
    },
    { initialProps: { key, input, enabled: true, window: window as EventTimeWindow } },
  );
  return {
    ...view,
    rerender: async (props: {
      key: string | undefined;
      input: string;
      enabled: boolean;
      window?: EventTimeWindow;
    }) => await view.rerender({ window, ...props }),
  };
}
describe("DB filter suggestions", () => {
  it("fetches unloaded keys after debouncing, with the selected time window", async () => {
    request.mockResolvedValue({ filterSuggestions: ["attributes.unloaded"] });
    const { result, rerender } = await setup();
    await rerender({ key: undefined, input: "unloaded", enabled: true });
    await flushSync(() => vi.advanceTimersByTimeAsync(199));
    expect(request).not.toHaveBeenCalled();
    await flushSync(() => vi.advanceTimersByTimeAsync(2));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].variables).toEqual({
      signal: "traces",
      key: undefined,
      input: "unloaded",
      from: "2026-09-14T00:00:00.123456789Z",
      to: "2026-09-14T01:00:00Z",
    });
    await expect.poll(() => result.current.items).toEqual(["attributes.unloaded"]);
  });
  it("discards stale responses and aborts them when the key changes", async () => {
    let resolve!: (data: { filterSuggestions: string[] }) => void;
    request
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      )
      .mockResolvedValueOnce({ filterSuggestions: ["new"] });
    const { result, rerender } = await setup("attributes.old");
    await flushSync(() => vi.advanceTimersByTimeAsync(201));
    const oldSignal = request.mock.calls[0][0].signal as AbortSignal;
    await rerender({ key: "attributes.new", input: "", enabled: true });
    expect(oldSignal.aborted).toBe(true);
    await flushSync(() => vi.advanceTimersByTimeAsync(201));
    resolve({ filterSuggestions: ["old"] });
    await expect.poll(() => result.current.items).toEqual(["new"]);
  });
  it("refreshes on window changes and exposes errors without stale candidates", async () => {
    request
      .mockResolvedValueOnce({ filterSuggestions: ["old"] })
      .mockRejectedValueOnce(new Error("offline"));
    const { rerender, result } = await setup();
    await flushSync(() => vi.advanceTimersByTimeAsync(201));
    await rerender({
      key: undefined,
      input: "",
      enabled: true,
      window: { mode: "live", range: "5m" },
    });
    await expect.poll(() => result.current.items).toEqual([]);
    await expect.poll(() => result.current.loading).toBe(true);
    await flushSync(() => vi.advanceTimersByTimeAsync(201));
    await expect.poll(() => result.current.error).toBe(true);
    await expect.poll(() => result.current.loading).toBe(false);
  });
  it("does not query disabled value inputs", async () => {
    const { rerender, unmount } = await setup();
    await rerender({ key: "", input: "", enabled: false });
    await flushSync(() => vi.advanceTimersByTimeAsync(201));
    expect(request).not.toHaveBeenCalled();
    await unmount();
  });
});
