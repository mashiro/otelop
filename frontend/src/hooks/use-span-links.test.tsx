import type { Subscriber } from "@/lib/websocket-manager";
import { flushSync } from "react-dom";
import { renderHook } from "vitest-browser-react/pure";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { queryClient } from "@/lib/query-client";
import { makeTrace } from "@/test/factories";
import { useSpanLinks } from "./use-span-links";

const mocks = vi.hoisted(() => ({ request: vi.fn(), subscribe: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ gqlClient: { request: mocks.request } }));
vi.mock("@/lib/websocket-manager", () => ({ wsManager: { subscribe: mocks.subscribe } }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  queryClient.clear();
});
it("refreshes referenced-by only for relevant targets and cancels pending refresh on unmount", async () => {
  let subscriber!: Subscriber;
  mocks.subscribe.mockImplementation((value: Subscriber) => {
    subscriber = value;
    return vi.fn();
  });
  mocks.request.mockResolvedValue({
    trace: { span: { incomingLinks: { items: [], hasNextPage: false, endCursor: null } } },
  });
  const view = await renderHook(() => useSpanLinks("target", "span", true));
  await expect.poll(() => view.result.current.isSuccess).toBe(true);
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  vi.useFakeTimers();
  const send = (linkTargets: { traceId: string; spanId: string }[]) =>
    subscriber.onMessage({
      type: "traces",
      data: { ...makeTrace({ traceId: "source", linkCount: 128 }), linkTargets },
    });
  flushSync(() => {
    send([{ traceId: "other", spanId: "span" }]);
    send([{ traceId: "target", spanId: "other" }]);
    vi.advanceTimersByTime(1100);
  });
  expect(invalidate).not.toHaveBeenCalled();
  flushSync(() => {
    send([{ traceId: "target", spanId: "span" }]);
    send([{ traceId: "target", spanId: "span" }]);
    vi.advanceTimersByTime(1000);
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
  flushSync(() => send([{ traceId: "target", spanId: "span" }]));
  await view.unmount();
  flushSync(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
});
it("refreshes outgoing links when a displayed target arrives or is removed", async () => {
  let subscriber!: Subscriber;
  mocks.subscribe.mockImplementation((value: Subscriber) => {
    subscriber = value;
    return vi.fn();
  });
  mocks.request.mockResolvedValue({
    trace: {
      span: {
        links: {
          items: [{ traceId: "target", spanId: "span" }],
          hasNextPage: false,
          endCursor: null,
        },
      },
    },
  });
  const view = await renderHook(() => useSpanLinks("source", "origin", false));
  await expect.poll(() => view.result.current.isSuccess).toBe(true);
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  vi.useFakeTimers();
  flushSync(() => {
    subscriber.onMessage({
      type: "traces",
      data: makeTrace({ traceId: "unrelated", linkCount: 10 }),
    });
    vi.advanceTimersByTime(1000);
  });
  expect(invalidate).not.toHaveBeenCalled();
  flushSync(() => {
    subscriber.onMessage({ type: "traces", data: makeTrace({ traceId: "target" }) });
    vi.advanceTimersByTime(1000);
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
  flushSync(() => {
    subscriber.onMessage({ type: "trace-deletes", data: { traceId: "target" } });
    vi.advanceTimersByTime(1000);
  });
  expect(invalidate).toHaveBeenCalledTimes(2);
  await view.unmount();
});
it("reconciles after reconnect and periodically without notifications, including retention deletion", async () => {
  let subscriber!: Subscriber;
  mocks.subscribe.mockImplementation((value: Subscriber) => {
    subscriber = value;
    value.onStatus("connected");
    return vi.fn();
  });
  vi.useFakeTimers();
  const page = {
    items: [{ traceId: "target", spanId: "span" }],
    hasNextPage: false,
    endCursor: null,
  };
  mocks.request.mockResolvedValue({ trace: { span: { links: page } } });
  const view = await renderHook(() => useSpanLinks("source", "origin", false));
  await vi.advanceTimersByTimeAsync(10);
  await expect.poll(() => view.result.current.data?.pages[0]?.items).toHaveLength(1);
  mocks.request.mockResolvedValue({ trace: { span: { links: { ...page, items: [] } } } });
  subscriber.onStatus("disconnected");
  subscriber.onStatus("connected");
  await vi.advanceTimersByTimeAsync(10);
  await expect.poll(() => view.result.current.data?.pages[0]?.items).toEqual([]);
  mocks.request.mockResolvedValue({ trace: null });
  await vi.advanceTimersByTimeAsync(30_010);
  await expect.poll(() => view.result.current.isSuccess).toBe(true);
  await expect
    .poll(() => view.result.current.data?.pages[0])
    .toMatchObject({ available: false, items: [], hasNextPage: false });
  await view.unmount();
  const calls = mocks.request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.request).toHaveBeenCalledTimes(calls);
});
it("rebuilds loaded pages from the first cursor when notifications are missed", async () => {
  mocks.subscribe.mockReturnValue(vi.fn());
  vi.useFakeTimers();
  let revised = false;
  mocks.request.mockImplementation((_query, variables) => {
    const first = variables.after === null;
    return Promise.resolve({
      trace: {
        span: {
          incomingLinks: {
            items: [
              { sourceTraceId: revised ? "new-source" : first ? "first-source" : "last-source" },
            ],
            hasNextPage: !revised && first,
            endCursor: !revised && first ? "old-cursor" : null,
          },
        },
      },
    });
  });
  const view = await renderHook(() => useSpanLinks("target", "span", true));
  await vi.advanceTimersByTimeAsync(10);
  await view.result.current.fetchNextPage();
  await vi.advanceTimersByTimeAsync(10);
  await expect.poll(() => view.result.current.data?.pages).toHaveLength(2);
  revised = true;
  mocks.request.mockClear();
  await vi.advanceTimersByTimeAsync(30_010);
  expect(mocks.request).toHaveBeenCalledTimes(1);
  expect(mocks.request.mock.calls[0][1].after).toBeNull();
  await expect.poll(() => view.result.current.data?.pages).toHaveLength(1);
  await expect
    .poll(() => view.result.current.data?.pages[0].items)
    .toEqual([{ sourceTraceId: "new-source" }]);
  await expect.poll(() => view.result.current.hasNextPage).toBe(false);
  await view.unmount();
});
