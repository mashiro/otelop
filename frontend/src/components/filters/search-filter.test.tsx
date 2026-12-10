import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { SearchFilter } from "./search-filter";

describe("SearchFilter", () => {
  it("submits only on Enter and leaves IME composition uncommitted", async () => {
    const submit = vi.fn((text: string) => text);
    await render(<SearchFilter value="" onSubmit={submit} placeholder="Search…" />);
    const input = page.getByPlaceholder("Search…", { exact: true }).element() as HTMLInputElement;
    await userEvent.fill(input, "にほ");
    expect(input.value).toBe("にほ");
    expect(submit).not.toHaveBeenCalled();
    flushSync(() =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Enter",
          isComposing: true,
        }),
      ),
    );
    expect(submit).not.toHaveBeenCalled();
    await userEvent.fill(input, "日本");
    input.focus();
    await userEvent.keyboard("{Enter}");
    expect(submit).toHaveBeenCalledExactlyOnceWith("日本");
  });
  it("clears the draft and submits an empty value", async () => {
    const submit = vi.fn((text: string) => text);
    await render(<SearchFilter value="checkout" onSubmit={submit} placeholder="Search…" />);
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect
      .poll(
        () =>
          (page.getByPlaceholder("Search…", { exact: true }).element() as HTMLInputElement).value,
      )
      .toBe("");
    expect(submit).toHaveBeenCalledWith("");
    await expect
      .poll(() => document.activeElement)
      .toBe(page.getByPlaceholder("Search…", { exact: true }).element());
  });
  it("reflects a changed URL value without committing an unfinished draft", async () => {
    const submit = vi.fn((text: string) => text);
    const { rerender } = await render(
      <SearchFilter value="checkout" onSubmit={submit} placeholder="Search…" />,
    );
    await page.getByPlaceholder("Search…", { exact: true }).fill("draft");
    await rerender(<SearchFilter value="billing" onSubmit={submit} placeholder="Search…" />);
    await expect
      .poll(
        () =>
          (page.getByPlaceholder("Search…", { exact: true }).element() as HTMLInputElement).value,
      )
      .toBe("billing");
    expect(submit).not.toHaveBeenCalled();
  });
  it("removes a filter-only expression even when the normalized text remains empty", async () => {
    const submit = vi.fn(() => "");
    await render(<SearchFilter value="" onSubmit={submit} placeholder="Search…" />);
    const input = page.getByPlaceholder("Search…", { exact: true }).element() as HTMLInputElement;
    await userEvent.fill(input, 'attributes.http.method:"GET"');
    input.focus();
    await userEvent.keyboard("{Enter}");
    expect(input.value).toBe("");
    input.focus();
    await userEvent.keyboard("{Enter}");
    expect(submit.mock.calls).toEqual([['attributes.http.method:"GET"'], [""]]);
  });
});
