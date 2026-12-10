import { page } from "vite-plus/test/browser";
import { describe, it, expect } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { ScrollableTable } from "./scrollable-table";
import { TableHeader, TableHead, TableRow, TableBody, TableCell } from "@/components/ui/table";

describe("ScrollableTable accessibility", () => {
  it("exposes one table with column headers and their data cells together", async () => {
    await render(
      <ScrollableTable
        header={
          <TableHeader>
            <TableRow>
              <TableHead>Service</TableHead>
              <TableHead>Duration</TableHead>
            </TableRow>
          </TableHeader>
        }
      >
        <TableBody>
          <TableRow>
            <TableCell>checkout</TableCell>
            <TableCell>12 ms</TableCell>
          </TableRow>
        </TableBody>
      </ScrollableTable>,
    );
    const table = page.getByRole("table");
    await expect.element(table.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    await expect.element(table.getByRole("columnheader", { name: "Duration" })).toBeInTheDocument();
    await expect.element(table.getByRole("cell", { name: "checkout" })).toBeInTheDocument();
    await expect.poll(() => page.getByRole("columnheader").elements()).toHaveLength(2);
  });
});
