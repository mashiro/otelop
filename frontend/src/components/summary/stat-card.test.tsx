import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { StatCard } from "./stat-card";

describe("StatCard", () => {
  it("shows the label, the action, the value with its note, and the chart", async () => {
    await render(
      <StatCard label="CPU" action={<button>Open</button>} value="0.02 cores" note="of 8.00 cores">
        <p>chart</p>
      </StatCard>,
    );
    await expect.element(page.getByText("CPU", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Open" })).toBeInTheDocument();
    await expect.element(page.getByText("0.02 cores", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("of 8.00 cores", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText("chart", { exact: true })).toBeInTheDocument();
  });
  it("leaves the note out when there is none", async () => {
    const { container } = await render(
      <StatCard label="Threads" action={null} value="36">
        <p>chart</p>
      </StatCard>,
    );
    await expect.poll(() => container.querySelectorAll(".text-xs").length).toBe(0);
  });
});
