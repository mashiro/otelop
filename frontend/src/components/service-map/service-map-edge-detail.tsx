import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ServiceMapEdge, ServiceMapLink, ServiceMapOperation } from "@/lib/service-map";
import { formatCallErrors, formatCalls, formatMs } from "./service-map-format";

export function ServiceMapEdgeDetail({
  link,
  source,
  target,
  onClose,
  onOpenOperation,
}: {
  link: ServiceMapLink;
  source: string;
  target: string;
  onClose: () => void;
  // Returns nothing for an operation that leads nowhere.
  onOpenOperation?: (
    edge: ServiceMapEdge,
    operation: ServiceMapOperation,
  ) => (() => void) | undefined;
}) {
  // In the capture phase, as DetailSidebar does: inside a trace's detail one
  // Escape closes this panel, not the trace around it.
  useKeyboardShortcut("Escape", onClose, { capture: true });
  const { edge } = link;
  const hidden = edge.operationCount - edge.operations.length;
  return (
    <section
      aria-label="Selected call"
      // Stacked under the canvas it takes at most half the height and
      // scrolls; at full size it would push its last rows out of reach.
      className="flex max-h-1/2 min-h-0 shrink-0 flex-col gap-4 overflow-y-auto border-t border-border p-4 xl:max-h-none xl:w-96 xl:border-t-0 xl:border-l"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 font-mono text-sm font-semibold break-words">
          {source} <span className="font-normal text-muted-foreground">→</span> {target}
          {edge.async && (
            <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">
              asynchronous
            </span>
          )}
        </h3>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Close call details"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {[
          ["Calls", formatCalls(edge.calls), false],
          ["Error", formatCallErrors(edge), edge.errors > 0],
          ["p95", formatMs(edge.p95Ms), false],
        ].map(([label, value, failed]) => (
          <div key={String(label)} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd
              className={
                failed
                  ? "font-mono text-base font-semibold text-destructive"
                  : "font-mono text-base font-semibold"
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Operation</TableHead>
              <TableHead align="right">Calls</TableHead>
              <TableHead align="right">Error</TableHead>
              <TableHead align="right">p95</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {edge.operations.map((operation) => {
              const open = onOpenOperation?.(edge, operation);
              return (
                <TableRow
                  key={[operation.spanService, operation.spanKind, operation.name].join("\n")}
                  interactive={!!open}
                  onClick={open}
                >
                  <TableCell variant="mono" truncate className="max-w-40" title={operation.name}>
                    {operation.name}
                  </TableCell>
                  <TableCell variant="mono" align="right">
                    {formatCalls(operation.calls)}
                  </TableCell>
                  <TableCell
                    variant="mono"
                    align="right"
                    tone={operation.errors > 0 ? "destructive" : "none"}
                  >
                    {formatCallErrors(operation)}
                  </TableCell>
                  <TableCell variant="mono" align="right">
                    {formatMs(operation.p95Ms)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {hidden > 0 && (
          <p className="text-xs text-muted-foreground">
            The {edge.operations.length} most called of {edge.operationCount} operations.
          </p>
        )}
      </div>
    </section>
  );
}
