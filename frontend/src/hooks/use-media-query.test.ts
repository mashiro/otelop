import { describe, it, expect, afterEach } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { useMediaQuery } from "./use-media-query";
import { useBreakpoint } from "./use-breakpoint";
import { setViewport } from "@/test/factories";

const initial = { width: window.innerWidth, height: window.innerHeight };
afterEach(async () => {
  await setViewport(initial.width, initial.height);
  document.documentElement.style.removeProperty("--breakpoint-sm");
});
describe("useMediaQuery", () => {
  it("tracks viewport changes in every caller sharing a query", async () => {
    await setViewport(500, 768);
    const a = await renderHook(() => useMediaQuery("(min-width: 800px)"));
    const b = await renderHook(() => useMediaQuery("(min-width: 800px)"));
    await expect.poll(() => a.result.current).toBe(false);
    await expect.poll(() => b.result.current).toBe(false);
    await setViewport(1024, 768);
    await expect.poll(() => a.result.current).toBe(true);
    await expect.poll(() => b.result.current).toBe(true);
    await setViewport(500, 768);
    await expect.poll(() => a.result.current).toBe(false);
    await expect.poll(() => b.result.current).toBe(false);
  });
  it("keeps listening after re-renders", async () => {
    await setViewport(600, 768);
    const { result, rerender } = await renderHook(() => useMediaQuery("(min-width: 900px)"));
    await rerender();
    await rerender();
    await setViewport(1024, 768);
    await expect.poll(() => result.current).toBe(true);
  });
});
describe("useBreakpoint", () => {
  it("reads the breakpoint width from the theme variable", async () => {
    document.documentElement.style.setProperty("--breakpoint-sm", "700px");
    await setViewport(650, 768);
    const { result } = await renderHook(() => useBreakpoint("sm"));
    await expect.poll(() => result.current).toBe(false);
    await setViewport(750, 768);
    await expect.poll(() => result.current).toBe(true);
  });
});
