import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useInboundStats } from "@/hooks/use-inbound-stats";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import { ERROR_GROUP_BY, type InboundSection as Inbound } from "@/lib/apm-catalog";
import { formatErrorRate, formatRate, formatRequests } from "@/lib/apm-stats";
import { densify, latencySeries, requestSeries } from "@/lib/apm-series";
import { formatDuration } from "@/lib/format";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { useTimeWindow } from "@/hooks/use-signal-route";
import { BreakdownTable } from "./breakdown-table";
import { OpenInMetrics } from "./open-in-metrics";
import { SummarySection } from "./summary-section";
import { TimeSeriesChart, type ChartLine } from "./time-series-chart";
import { chartDomain, formatSeconds } from "./summary-format";

const LATENCY_COLORS = { p50: "var(--chart-6)", p95: "var(--chart-5)", p99: "var(--chart-2)" };

export function InboundSection({
  service,
  section,
  window,
  scope,
}: {
  service: string;
  section: Inbound;
  window: EventTimeWindow;
  scope: string;
}) {
  const { stats } = useInboundStats(service, window, scope, section);
  const [, setWindow] = useTimeWindow();
  const selectWindow = (next: EventTimeWindow) => void setWindow(next);
  const statusSeries = useSummaryAggregate(service, section.metric, ERROR_GROUP_BY, window, scope);
  const percentiles = useSummaryAggregate(service, section.metric, [], window, scope);
  const bucketSeconds = statusSeries.bucketSeconds;
  const requests = requestSeries(statusSeries.series ?? [], bucketSeconds);
  const domain = chartDomain(window, requests.rate);
  const range = { fromMs: domain[0].getTime(), toMs: domain[1].getTime() };
  const rate = densify(requests.rate, range, bucketSeconds, 0);
  const errorRate = densify(requests.errorRate, range, bucketSeconds, null);
  const latency: ChartLine[] = latencySeries(percentiles.series?.[0]?.points ?? []).map(
    (series) => ({
      label: series.label,
      color: LATENCY_COLORS[series.label as keyof typeof LATENCY_COLORS],
      points: densify(series.points, range, bucketSeconds, null),
    }),
  );

  return (
    <>
      <SummarySection
        title={`Inbound · ${section.title}`}
        source={section.metric}
        action={<OpenInMetrics service={service} metric={section.metric} />}
      >
        <div className="grid gap-3 md:grid-cols-3">
          <KpiCard
            title={section.countLabel}
            hint={stats?.rate === null ? "in window" : "per second"}
            value={stats ? formatRequests(stats) : "—"}
            sub={stats?.rate != null ? `${stats.total.toLocaleString()} in window` : ""}
          >
            <TimeSeriesChart
              label={`${section.countLabel} per second`}
              area
              loading={statusSeries.series === null}
              onSelectWindow={selectWindow}
              domain={domain}
              formatValue={formatRate}
              axisUnit="/s"
              lines={[
                {
                  label: `${section.countLabel.toLowerCase()}/s`,
                  color: "var(--chart-6)",
                  points: rate,
                },
              ]}
            />
          </KpiCard>
          <KpiCard
            title="Errors"
            hint="error.type set"
            value={stats ? formatErrorRate(stats.errorRate) : "—"}
            sub={stats ? `${stats.errors.toLocaleString()} errors` : ""}
          >
            <TimeSeriesChart
              label="Error rate"
              area
              loading={statusSeries.series === null}
              onSelectWindow={selectWindow}
              domain={domain}
              formatValue={(value) => formatErrorRate(value)}
              axisUnit="ratio"
              lines={[
                {
                  label: "error %",
                  color: "var(--destructive)",
                  points: errorRate,
                },
              ]}
            />
          </KpiCard>
          <KpiCard
            title="Latency"
            hint="p95"
            value={stats?.p95 != null ? formatDuration(Math.round(stats.p95 * 1e9)) : "—"}
            sub=""
          >
            <TimeSeriesChart
              label="Latency percentiles"
              loading={percentiles.series === null}
              onSelectWindow={selectWindow}
              domain={domain}
              formatValue={formatSeconds}
              axisUnit="s"
              lines={latency}
            />
            <ul
              className="flex flex-wrap gap-x-4 gap-y-1 text-xs"
              aria-label="Latency over the window"
            >
              {latency.map((line) => {
                const value = stats?.[line.label as "p50" | "p95" | "p99"];
                return (
                  <li key={line.label} className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full"
                      style={{ background: line.color }}
                    />
                    <span className="text-muted-foreground">{line.label}</span>
                    <span className="font-mono">{value != null ? formatSeconds(value) : "—"}</span>
                  </li>
                );
              })}
            </ul>
          </KpiCard>
        </div>
      </SummarySection>
      <BreakdownTable
        title={section.breakdownTitle}
        description={`by ${section.groupBy.join(" and ")}`}
        service={service}
        section={section}
        window={window}
        scope={scope}
        columns={section.columns}
        countLabel={section.countLabel}
        showAllPercentiles
        linkMetric={false}
      />
    </>
  );
}

function KpiCard({
  title,
  hint,
  value,
  sub,
  children,
}: {
  title: string;
  hint: string;
  value: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardAction>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight">{value}</span>
            <span className="text-xs text-muted-foreground">{sub}</span>
          </div>
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
