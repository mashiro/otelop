import { afterEach, describe, expect, it } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { SIGNALS } from "@/lib/signals";
import { SignalCountBadge } from "./signal-count-badge";

afterEach(cleanup);

describe("SignalCountBadge", () => {
  it("reads as the signal name and count, showing the short label", () => {
    const { container } = render(<SignalCountBadge signal={SIGNALS.traces} count={4100} />);
    expect(container.textContent).toBe("Traces: T4100");
    expect(screen.getByText("T").getAttribute("aria-hidden")).toBe("true");
    expect(container.firstElementChild?.getAttribute("data-tone")).toBe("trace");
  });

  it("can mute a signal that has nothing to show", () => {
    const { container } = render(
      <SignalCountBadge signal={SIGNALS.logs} count={0} muteWhenEmpty />,
    );
    expect(container.firstElementChild?.getAttribute("data-tone")).toBe("muted");
  });

  it("keeps the signal tone for zero by default, as the header does", () => {
    const { container } = render(<SignalCountBadge signal={SIGNALS.logs} count={0} />);
    expect(container.firstElementChild?.getAttribute("data-tone")).toBe("log");
  });
});
