import { page, userEvent } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { DetailSidebar } from "./detail-sidebar";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";

describe("DetailSidebar", () => {
  it("uses a dismissible dialog on mobile without closing the enclosing trace", async () => {
    await page.viewport(400, 800);
    const close = vi.fn();
    const panelClose = vi.fn();
    function Panel() {
      useKeyboardShortcut("Escape", panelClose);
      return (
        <DetailSidebar title="Payment" tone="trace" onClose={close}>
          <p>Attributes</p>
        </DetailSidebar>
      );
    }
    await render(<Panel />);
    await expect.element(page.getByRole("dialog", { name: "Payment" })).toBeInTheDocument();
    const dialog = page.getByRole("dialog", { name: "Payment" });
    await expect.poll(() => dialog.element().textContent).toContain("Attributes");
    await expect
      .poll(() => document.activeElement)
      .not.toBe(page.getByRole("heading", { name: "Payment", level: 3 }).element());
    dialog.element().focus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => close).toHaveBeenCalledTimes(1);
    expect(panelClose).not.toHaveBeenCalled();
  });
  it("renders the title, tone color, and children", async () => {
    await render(
      <DetailSidebar title="Span Details" tone="trace" onClose={() => {}}>
        <p>body content</p>
      </DetailSidebar>,
    );
    const title = page.getByText("Span Details", { exact: true });
    await expect.poll(() => title.element().className).toContain("text-trace");
    await expect.element(page.getByText("body content", { exact: true })).toBeInTheDocument();
  });
  it("renders actions before the close button", async () => {
    await render(
      <DetailSidebar
        title="Log Details"
        tone="log"
        onClose={() => {}}
        actions={<button>Copy JSON</button>}
      >
        <p>body</p>
      </DetailSidebar>,
    );
    const buttons = page.getByRole("button").elements();
    await expect.poll(() => buttons.map((b) => b.textContent)).toEqual(["Copy JSON", ""]);
  });
  it("gives the close button an accessible name, Escape hint, and calls onClose when clicked", async () => {
    const onClose = vi.fn();
    await render(
      <DetailSidebar title="Data Point Details" tone="metric" onClose={onClose}>
        <p>body</p>
      </DetailSidebar>,
    );
    const closeButton = page.getByRole("button", { name: "Close details" });
    await expect.poll(() => closeButton.element().getAttribute("aria-keyshortcuts")).toBe("Escape");
    await expect
      .poll(() => closeButton.element().getAttribute("title"))
      .toBe("Close details (Esc)");
    await closeButton.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("uses closeLabel for the close button's accessible name and title when given", async () => {
    await render(
      <DetailSidebar
        title="Data Point Details"
        tone="metric"
        onClose={() => {}}
        closeLabel="Close data point details"
      >
        <p>body</p>
      </DetailSidebar>,
    );
    const closeButton = page.getByRole("button", { name: "Close data point details" });
    await expect
      .poll(() => closeButton.element().getAttribute("title"))
      .toBe("Close data point details (Esc)");
  });
  it("closes on Escape, taking priority over an enclosing panel's own Escape listener", async () => {
    const onClose = vi.fn();
    const onPanelEscape = vi.fn();
    function EnclosingPanel() {
      useKeyboardShortcut("Escape", onPanelEscape);
      return (
        <DetailSidebar title="Span Details" tone="trace" onClose={onClose}>
          <p>body</p>
        </DetailSidebar>
      );
    }
    await render(<EnclosingPanel />);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPanelEscape).not.toHaveBeenCalled();
  });
});
