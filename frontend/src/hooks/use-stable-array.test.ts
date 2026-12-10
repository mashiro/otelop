import { describe, it, expect } from "vite-plus/test";
import { renderHook } from "vitest-browser-react/pure";
import { useStableArray } from "./use-stable-array";

interface Item {
  id: string;
}
const byId = (item: Item) => item.id;
describe("useStableArray", () => {
  it("returns the same reference across renders when content is unchanged", async () => {
    const first = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const { result, rerender } = await renderHook(
      (props) => {
        const { array }: { array: Item[] } = props!;
        return useStableArray(array, byId);
      },
      { initialProps: { array: first } },
    );
    const firstResult = result.current;
    expect(firstResult).toBe(first); // A fresh array literal with the same length and same first/last id.
    const contentEqual = [{ id: "a" }, { id: "x" }, { id: "c" }];
    await rerender({ array: contentEqual });
    await expect.poll(() => result.current).toBe(firstResult);
    await expect.poll(() => result.current).not.toBe(contentEqual);
  });
  it("returns the new reference when content actually changes (a new item appended)", async () => {
    const first = [{ id: "a" }, { id: "b" }];
    const { result, rerender } = await renderHook(
      (props) => {
        const { array }: { array: Item[] } = props!;
        return useStableArray(array, byId);
      },
      { initialProps: { array: first } },
    );
    const grown = [{ id: "a" }, { id: "b" }, { id: "c" }];
    await rerender({ array: grown });
    await expect.poll(() => result.current).toBe(grown);
  });
  it("returns the new reference when the last element's key changes", async () => {
    const first = [{ id: "a" }, { id: "b" }];
    const { result, rerender } = await renderHook(
      (props) => {
        const { array }: { array: Item[] } = props!;
        return useStableArray(array, byId);
      },
      { initialProps: { array: first } },
    );
    const changedTail = [{ id: "a" }, { id: "b2" }];
    await rerender({ array: changedTail });
    await expect.poll(() => result.current).toBe(changedTail);
  });
  it("treats two empty arrays as content-equal", async () => {
    const { result, rerender } = await renderHook(
      (props) => {
        const { array }: { array: Item[] } = props!;
        return useStableArray(array, byId);
      },
      { initialProps: { array: [] as Item[] } },
    );
    const firstResult = result.current;
    await rerender({ array: [] });
    await expect.poll(() => result.current).toBe(firstResult);
  });
  it("returns the exact same array instance passed in when reference is unchanged", async () => {
    const array = [{ id: "a" }];
    const { result, rerender } = await renderHook(() => useStableArray(array, byId));
    await rerender();
    await expect.poll(() => result.current).toBe(array);
  });
});
