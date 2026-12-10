import { page, userEvent } from "vite-plus/test/browser";
import { describe, it, expect, vi } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { TableHeader, TableRow, TableHead, TableCell } from "./table"; // Every case wraps rows in <table><tbody> to avoid React's DOM-nesting
// warnings for bare <tr>/<td>/<th> — see AGENTS.md's TableRow/TableHead/
// TableCell cva variants (tone/interactive/selected/variant/align).
// TableCell's variant (font family/scale: default|mono), emphasis
// (color/weight: default|strong|secondary|muted), and size (default|xs) are
// orthogonal axes — see the combined case below reproducing "mono-muted".
describe("TableHeader", () => {
  it("bakes the shared header-row border/background directly into TableHeader, needing no className on TableRow", async () => {
    await render(
      <table>
        <TableHeader>
          <TableRow>
            <TableHead>Col</TableHead>
          </TableRow>
        </TableHeader>
      </table>,
    );
    const thead = page.getByRole("rowgroup");
    await expect.poll(() => thead.element().className).toContain("[&_tr]:border-b");
    await expect.poll(() => thead.element().className).toContain("[&_tr]:border-border/50");
    await expect.poll(() => thead.element().className).toContain("bg-card");
  });
});
describe("TableRow tone/interactive/selected", () => {
  it.each(["trace", "metric", "log"] as const)(
    "tone=%s applies the hover-faint treatment and drops the generic hover/selected classes",
    async (tone) => {
      await render(
        <table>
          <tbody>
            <TableRow tone={tone} data-testid="row">
              <TableCell>Cell</TableCell>
            </TableRow>
          </tbody>
        </table>,
      );
      const row = page.getByTestId("row");
      await expect.poll(() => row.element().className).toContain(`hover:bg-${tone}/5`);
      await expect.poll(() => row.element().className).not.toContain("hover:bg-muted/50");
      await expect
        .poll(() => row.element().className)
        .not.toContain("data-[state=selected]:bg-muted");
    },
  );
  it("tone=none (default) keeps the generic hover/selected treatment", async () => {
    await render(
      <table>
        <tbody>
          <TableRow data-testid="row">
            <TableCell>Cell</TableCell>
          </TableRow>
        </tbody>
      </table>,
    );
    const row = page.getByTestId("row");
    await expect.poll(() => row.element().className).toContain("hover:bg-muted/50");
    await expect.poll(() => row.element().className).toContain("data-[state=selected]:bg-muted");
  });
  it("interactive=true adds cursor-pointer; interactive=false (default) omits it", async () => {
    const { rerender } = await render(
      <table>
        <tbody>
          <TableRow interactive data-testid="row">
            <TableCell>Cell</TableCell>
          </TableRow>
        </tbody>
      </table>,
    );
    await expect
      .poll(() => page.getByTestId("row").element().className)
      .toContain("cursor-pointer");
    await rerender(
      <table>
        <tbody>
          <TableRow data-testid="row">
            <TableCell>Cell</TableCell>
          </TableRow>
        </tbody>
      </table>,
    );
    await expect
      .poll(() => page.getByTestId("row").element().className)
      .not.toContain("cursor-pointer");
  });
  it.each(["trace", "metric", "log"] as const)(
    "selected=true with tone=%s adds the matching bg-{tone}/10 compound variant",
    async (tone) => {
      await render(
        <table>
          <tbody>
            <TableRow tone={tone} selected data-testid="row">
              <TableCell>Cell</TableCell>
            </TableRow>
          </tbody>
        </table>,
      );
      await expect
        .poll(() => page.getByTestId("row").element().className)
        .toContain(`bg-${tone}/10`);
    },
  );
  it("selected=false with a tone omits the bg-{tone}/10 compound variant", async () => {
    await render(
      <table>
        <tbody>
          <TableRow tone="log" data-testid="row">
            <TableCell>Cell</TableCell>
          </TableRow>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByTestId("row").element().className).not.toContain("bg-log/10");
  });
});
describe("TableCell variant/emphasis/size/tone/align/truncate", () => {
  it.each([
    ["default", ""],
    ["mono", "font-mono text-xs"],
  ] as const)("variant=%s applies %s", async (variant, expected) => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell variant={variant}>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    const cell = page.getByRole("cell");
    for (const token of expected.split(" ").filter(Boolean)) {
      await expect.poll(() => cell.element().className).toContain(token);
    }
  });
  it.each([
    ["default", ""],
    ["strong", "font-medium"],
    ["secondary", "text-foreground/80"],
    ["muted", "text-muted-foreground"],
  ] as const)("emphasis=%s applies %s", async (emphasis, expected) => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell emphasis={emphasis}>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    const cell = page.getByRole("cell");
    for (const token of expected.split(" ").filter(Boolean)) {
      await expect.poll(() => cell.element().className).toContain(token);
    }
  });
  it("size=xs adds text-xs; size=default (default) omits it", async () => {
    const { rerender } = await render(
      <table>
        <tbody>
          <tr>
            <TableCell size="xs">Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).toContain("text-xs");
    await rerender(
      <table>
        <tbody>
          <tr>
            <TableCell>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).not.toContain("text-xs");
  });
  it("variant=mono + emphasis=muted reproduces the old mono-muted class set", async () => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell variant="mono" emphasis="muted">
              Cell
            </TableCell>
          </tr>
        </tbody>
      </table>,
    );
    const cell = page.getByRole("cell");
    await expect.poll(() => cell.element().className).toContain("font-mono");
    await expect.poll(() => cell.element().className).toContain("text-xs");
    await expect.poll(() => cell.element().className).toContain("text-muted-foreground");
  });
  it.each(["trace", "metric", "log"] as const)("tone=%s applies text-%s", async (tone) => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell tone={tone}>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).toContain(`text-${tone}`);
  });
  it("tone=none (default) adds no signal-color class", async () => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    const cell = page.getByRole("cell");
    await expect.poll(() => cell.element().className).not.toContain("text-trace");
    await expect.poll(() => cell.element().className).not.toContain("text-metric");
    await expect.poll(() => cell.element().className).not.toContain("text-log");
  });
  it("align=right adds text-right; align=left (default) omits it", async () => {
    const { rerender } = await render(
      <table>
        <tbody>
          <tr>
            <TableCell align="right">Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).toContain("text-right");
    await rerender(
      <table>
        <tbody>
          <tr>
            <TableCell>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).not.toContain("text-right");
  });
  it("truncate=true adds truncate; truncate=false (default) omits it", async () => {
    const { rerender } = await render(
      <table>
        <tbody>
          <tr>
            <TableCell truncate>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).toContain("truncate");
    await rerender(
      <table>
        <tbody>
          <tr>
            <TableCell>Cell</TableCell>
          </tr>
        </tbody>
      </table>,
    );
    await expect.poll(() => page.getByRole("cell").element().className).not.toContain("truncate");
  });
  it("an instance className is preserved alongside variant output (tailwind-merge overrides conflicting utilities)", async () => {
    await render(
      <table>
        <tbody>
          <tr>
            <TableCell emphasis="muted" className="max-w-xs">
              Cell
            </TableCell>
          </tr>
        </tbody>
      </table>,
    );
    const cell = page.getByRole("cell");
    await expect.poll(() => cell.element().className).toContain("text-muted-foreground");
    await expect.poll(() => cell.element().className).toContain("max-w-xs");
  });
});
it("activates interactive rows with Enter and Space without intercepting child controls", async () => {
  const select = vi.fn();
  await render(
    <table>
      <tbody>
        <TableRow interactive onClick={select}>
          <td>
            <button onClick={(event) => event.stopPropagation()}>Child</button>
          </td>
        </TableRow>
      </tbody>
    </table>,
  );
  const row = page.getByRole("row");
  expect(row.element().tabIndex).toBe(0);
  row.element().focus();
  await userEvent.keyboard("{Enter}");
  row.element().focus();
  await userEvent.keyboard(" ");
  expect(select).toHaveBeenCalledTimes(2);
  page.getByRole("button").element().focus();
  await userEvent.keyboard("{Enter}");
  expect(select).toHaveBeenCalledTimes(2);
});
