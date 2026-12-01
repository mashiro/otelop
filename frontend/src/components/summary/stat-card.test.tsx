import { afterEach, describe, expect, it } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { StatCard } from "./stat-card";

afterEach(cleanup);

describe("StatCard", () => {
  it("shows the label, the action, the value with its note, and the chart", () => {
    render(
      <StatCard label="CPU" action={<button>Open</button>} value="0.02 cores" note="of 8.00 cores">
        <p>chart</p>
      </StatCard>,
    );
    expect(screen.getByText("CPU")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    expect(screen.getByText("0.02 cores")).toBeTruthy();
    expect(screen.getByText("of 8.00 cores")).toBeTruthy();
    expect(screen.getByText("chart")).toBeTruthy();
  });

  it("leaves the note out when there is none", () => {
    const { container } = render(
      <StatCard label="Threads" action={null} value="36">
        <p>chart</p>
      </StatCard>,
    );
    expect(container.querySelectorAll(".text-xs").length).toBe(0);
  });
});
