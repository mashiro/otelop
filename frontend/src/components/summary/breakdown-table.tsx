import { Button } from "@/components/ui/button";
import { Item, ItemContent } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSummaryBreakdown } from "@/hooks/use-service-summary";
import type { DistributionSection, Resolved } from "@/lib/apm-catalog";
import { breakdownRows } from "@/lib/apm-series";
import { formatErrorRate, formatRequests, rateWindowSeconds } from "@/lib/apm-stats";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { formatSeconds } from "./summary-format";
import { OpenInMetrics } from "./open-in-metrics";
import { SummarySection } from "./summary-section";
import { useOpenTraces } from "@/hooks/use-open-traces";

// One row per breakdown key: endpoints for inbound requests, peers for
// dependencies. Latency and errors come from separate breakdowns because
// percentiles cannot be merged across status groups.
export function BreakdownTable({
  title,
  description,
  source,
  service,
  section,
  window,
  scope,
  columns,
  countLabel,
  showAllPercentiles = false,
  linkMetric = true,
  children,
}: {
  title: string;
  description?: string;
  source?: string;
  service: string;
  section: Resolved<DistributionSection>;
  window: EventTimeWindow;
  scope: string;
  // Headers for the key columns; a single header joins the key values.
  columns: readonly string[];
  countLabel: string;
  showAllPercentiles?: boolean;
  // Sections that already link their metric in their own header pass false.
  linkMetric?: boolean;
  // Charts that belong with the table, such as a database's connection pool.
  children?: React.ReactNode;
}) {
  const { data, error, retry } = useSummaryBreakdown(service, section, window, scope);
  const openTraces = useOpenTraces();
  const rows = data
    ? breakdownRows(
        data.latency,
        data.errors,
        rateWindowSeconds(window),
        section,
        section.secondsPerUnit,
      )
    : [];
  const cells = (key: string[]) => {
    const values = section.rowKey?.(key) ?? key;
    return columns.length === 1 ? [values.filter(Boolean).join(" · ")] : values;
  };
  const percentiles = showAllPercentiles ? (["p50", "p95", "p99"] as const) : (["p95"] as const);
  return (
    <SummarySection
      title={title}
      source={source}
      description={description}
      action={linkMetric ? <OpenInMetrics service={service} metric={section.metric} /> : undefined}
    >
      <Item variant="muted">
        <ItemContent className="min-w-0">
          <div className="h-40 overflow-auto">
            <Table spacing="comfortable">
              <TableHeader surface="muted">
                <TableRow>
                  {columns.map((column) => (
                    <TableHead key={column}>{column}</TableHead>
                  ))}
                  <TableHead>{countLabel}</TableHead>
                  <TableHead align="right">Error</TableHead>
                  {percentiles.map((label) => (
                    <TableHead key={label} align="right">
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(error || rows.length === 0) && (
                  <TableRow>
                    <TableCell colSpan={columns.length + 2 + percentiles.length} emphasis="muted">
                      {error ? (
                        <div role="alert" className="flex items-center gap-3">
                          <span className="text-destructive">
                            Could not load {title.toLowerCase()}.
                          </span>
                          <Button variant="outline" size="sm" onClick={retry}>
                            Retry
                          </Button>
                        </div>
                      ) : data ? (
                        "No data in this window"
                      ) : (
                        <span role="status">Loading…</span>
                      )}
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((row) => (
                  <TableRow
                    key={JSON.stringify(row.key)}
                    interactive
                    onClick={() => void openTraces(section.traceFilters(row.key))}
                  >
                    {cells(row.key).map((value, index) => (
                      <TableCell
                        key={index}
                        variant="mono"
                        emphasis={index === 0 && columns.length > 1 ? "muted" : "default"}
                      >
                        {value || "—"}
                      </TableCell>
                    ))}
                    <TableCell>
                      <span className="flex min-w-40 items-center gap-2.5">
                        <Progress
                          value={row.share * 100}
                          aria-label={`${title} share`}
                          className="flex-1"
                        />
                        <span className="min-w-14 text-right font-mono text-xs">
                          {formatRequests({ rate: row.rate, total: row.count })}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell
                      variant="mono"
                      align="right"
                      tone={row.errorRate ? "destructive" : "none"}
                    >
                      {formatErrorRate(row.errorRate)}
                    </TableCell>
                    {percentiles.map((label) => (
                      <TableCell key={label} variant="mono" align="right">
                        {row[label] != null ? formatSeconds(row[label]) : "—"}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </ItemContent>
      </Item>
      {children}
    </SummarySection>
  );
}
