import { page, userEvent } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { DetailPanel } from "@/components/common/detail-panel";
import { SearchFilter } from "@/components/filters/search-filter";
import { useKeyboardShortcut } from "./use-keyboard-shortcut";

async function setup() {
  const onClose = vi.fn();
  const onSubmit = vi.fn((value: string) => value);
  const view = await render(
    <DetailPanel header="Details" onClose={onClose}>
      <SearchFilter value="original" onSubmit={onSubmit} placeholder="Search logs…" />
      <textarea aria-label="Editor" />
      <div contentEditable aria-label="Editable" />
    </DetailPanel>,
  );
  return { onClose, onSubmit, ...view };
}
describe("page keyboard shortcuts", () => {
  it("closes details with Escape and removes the listener on unmount", async () => {
    const { onClose, unmount } = await setup();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    await unmount();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])(
    "focuses search with / (shiftKey=%s) and preserves the draft",
    async (shiftKey) => {
      const { onClose, onSubmit } = await setup();
      const search = page.getByRole("textbox", { name: "Search logs…" });
      flushSync(() =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "/", shiftKey }),
        ),
      );
      await expect.poll(() => document.activeElement).toBe(search.element());
      await search.fill("unfinished");
      search.element().focus();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => document.activeElement).not.toBe(search.element());
      expect((search.element() as HTMLInputElement).value).toBe("unfinished");
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await userEvent.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );
  it("does not treat ? or command-modified slash as the search shortcut", async () => {
    await setup();
    const search = page.getByRole("textbox", { name: "Search logs…" });
    for (const options of [
      { key: "?", shiftKey: true },
      { key: "/", shiftKey: true, ctrlKey: true },
      { key: "/", shiftKey: true, metaKey: true },
      { key: "/", shiftKey: true, altKey: true },
    ]) {
      flushSync(() =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options }),
        ),
      );
      await expect.poll(() => document.activeElement).not.toBe(search.element());
    }
  });
  it("ignores editable fields, composition, repeat, modifiers and handled events", async () => {
    const { onClose } = await setup();
    for (const target of [
      page.getByLabelText("Editor", { exact: true }).element(),
      page.getByLabelText("Editable", { exact: true }).element(),
    ]) {
      target.focus();
      await userEvent.keyboard("{Escape}");
      target.focus();
      await userEvent.keyboard("/");
    }
    for (const options of [
      { isComposing: true },
      { keyCode: 229 },
      { repeat: true },
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      flushSync(() =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            bubbles: true,
            cancelable: true,
            key: "Escape",
            ...options,
          }),
        ),
      );
    }
    const handled = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(onClose).not.toHaveBeenCalled();
  });
  it("lets a popup consume Escape before closing details", async () => {
    const { onClose } = await setup();
    const popup = document.createElement("div");
    popup.setAttribute("data-slot", "popover-content");
    document.body.append(popup);
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    popup.hidden = true;
    await userEvent.keyboard("{Escape}");
    popup.remove();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("preserves IME composition in search", async () => {
    const { onClose, onSubmit } = await setup();
    const search = page.getByRole("textbox", { name: "Search logs…" });
    search.element().focus();
    flushSync(() =>
      search.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Escape",
          isComposing: true,
        }),
      ),
    );
    flushSync(() =>
      search.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Enter",
          keyCode: 229,
        }),
      ),
    );
    await expect.poll(() => document.activeElement).toBe(search.element());
    expect(onClose).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
function BubbleShortcut({ action }: { action: () => void }) {
  useKeyboardShortcut("Escape", action);
  return null;
}
function CaptureShortcut({ action }: { action: () => void }) {
  useKeyboardShortcut("Escape", action, { capture: true });
  return null;
}
describe("useKeyboardShortcut capture option", () => {
  it("fires only a mounted capture-phase shortcut over a bubble-phase one, then falls back to the bubble one once it unmounts", async () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const { rerender } = await render(
      <>
        <BubbleShortcut action={outer} />
        <CaptureShortcut action={inner} />
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    await rerender(<BubbleShortcut action={outer} />);
    await userEvent.keyboard("{Escape}");
    expect(outer).toHaveBeenCalledTimes(1);
  });
});
