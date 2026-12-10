import { page } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { CopyButton } from "./copy-button";
import { flushPromises } from "@/test/factories";

describe("CopyButton", () => {
  it("writes the value and confirms the copy", async () => {
    const write = vi.fn().mockResolvedValue(true);
    await render(
      <CopyButton value="localhost:4317" write={write} tooltip="Copy" label="Copy OTLP" />,
    );
    await page.getByRole("button", { name: "Copy OTLP" }).click();
    expect(write).toHaveBeenCalledWith("localhost:4317");
    await expect
      .poll(() => page.getByRole("button", { name: "Copy OTLP" }).element().innerHTML)
      .toContain("lucide-check");
    await expect.poll(() => page.getByRole("status").element().textContent).toBe("Copied");
  });
  it("shows a failed copy instead of doing nothing", async () => {
    await render(
      <CopyButton value={{ a: 1 }} write={vi.fn().mockResolvedValue(false)} tooltip="Copy as JSON">
        JSON
      </CopyButton>,
    );
    await page.getByRole("button", { name: "JSON" }).click();
    await expect.element(page.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();
    await expect.poll(() => page.getByRole("status").element().textContent).toBe("Copy failed");
  });
  it("does not update after unmounting while the write is pending", async () => {
    let resolve: (ok: boolean) => void = () => {};
    const write = vi.fn(() => new Promise<boolean>((r) => (resolve = r)));
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const { unmount } = await render(
      <CopyButton value="x" write={write} tooltip="Copy" label="Copy" />,
    );
    await page.getByRole("button", { name: "Copy" }).click();
    await unmount();
    const before = setTimeoutSpy.mock.calls.length;
    resolve(true);
    await flushPromises();
    expect(setTimeoutSpy.mock.calls.length).toBe(before);
    setTimeoutSpy.mockRestore();
  });
});
