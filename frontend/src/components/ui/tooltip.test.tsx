import { page } from "vite-plus/test/browser";
import { describe, it, expect } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

describe("TooltipContent wrap", () => {
  it("wrap=false (default) keeps the fixed max-w-xs and does not break words", async () => {
    await render(
      <Tooltip defaultOpen>
        <TooltipTrigger render={<button type="button">Trigger</button>} />
        <TooltipContent>Hint</TooltipContent>
      </Tooltip>,
    );
    await expect.element(page.getByText("Hint", { exact: true })).toBeInTheDocument();
    const content = page.getByText("Hint", { exact: true });
    await expect.poll(() => content.element().className).toContain("max-w-xs");
    await expect.poll(() => content.element().className).not.toContain("wrap-anywhere");
  });
  it("wrap=true widens to a viewport-relative max-width and breaks long words", async () => {
    await render(
      <Tooltip defaultOpen>
        <TooltipTrigger render={<button type="button">Trigger</button>} />
        <TooltipContent wrap>Long content</TooltipContent>
      </Tooltip>,
    );
    await expect.element(page.getByText("Long content", { exact: true })).toBeInTheDocument();
    const content = page.getByText("Long content", { exact: true });
    await expect
      .poll(() => content.element().className)
      .toContain("max-w-[min(20rem,calc(100vw-2rem))]");
    await expect.poll(() => content.element().className).toContain("wrap-anywhere");
    await expect.poll(() => content.element().className).not.toContain("max-w-xs");
    await expect.poll(() => content.element().className).toContain("whitespace-normal");
    await expect.poll(() => content.element().className).not.toContain("inline-flex");
  });
});
