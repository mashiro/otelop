import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { SIGNALS } from "@/lib/signals";
import { SignalCountBadge } from "./signal-count-badge";

describe("SignalCountBadge", () => {
  it("reads as the signal name and count, showing the short label", async () => {
    const { container } = await render(<SignalCountBadge signal={SIGNALS.traces} count={4100} />);
    await expect.poll(() => container.textContent).toBe("Traces: T4100");
    await expect
      .poll(() => page.getByText("T", { exact: true }).element().getAttribute("aria-hidden"))
      .toBe("true");
    await expect.poll(() => container.firstElementChild?.getAttribute("data-tone")).toBe("trace");
  });
  it("can mute a signal that has nothing to show", async () => {
    const { container } = await render(
      <SignalCountBadge signal={SIGNALS.logs} count={0} muteWhenEmpty />,
    );
    await expect.poll(() => container.firstElementChild?.getAttribute("data-tone")).toBe("muted");
  });
  it("keeps the signal tone for zero by default, as the header does", async () => {
    const { container } = await render(<SignalCountBadge signal={SIGNALS.logs} count={0} />);
    await expect.poll(() => container.firstElementChild?.getAttribute("data-tone")).toBe("log");
  });
});
