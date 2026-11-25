import { Link } from "@tanstack/react-router";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useInboundStats } from "@/hooks/use-inbound-stats";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import type { DistributionSection } from "@/lib/apm-catalog";
import { formatErrorRate, formatRate, formatRequests } from "@/lib/apm-stats";
import { densify, latencySeries, requestSeries } from "@/lib/apm-series";
import { formatDuration } from "@/lib/format";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { BreakdownTable } from "./breakdown-table";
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
  section: DistributionSection;
  window: EventTimeWindow;
  scope: string;
}) {
  const { stats } = useInboundStats(service, window, scope, section);
  const statusSeries = useSummaryAggregate(
    service,
    section.metric,
    section.errors.groupBy,
    window,
    scope,
  );
  const percentiles = useSummaryAggregate(service, section.metric, [], window, scope);
  const bucketSeconds = statusSeries.bucketSeconds;
  const requests = requestSeries(statusSeries.series ?? [], section.errors, bucketSeconds);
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
        title="Inbound"
        source={section.metric}
        action={
          <Link
            to="/metrics/$serviceName/$name"
            params={{ serviceName: service, name: section.metric }}
            search={true}
            className="text-xs text-muted-foreground hover:text-foreground hover:underline"
          >
            Open in Metrics →
          </Link>
        }
      >
        <div className="grid gap-3 md:grid-cols-3">
          <KpiCard
            title="Requests"
            hint={stats?.rate === null ? "in window" : "per second"}
            value={stats ? formatRequests(stats) : "—"}
            sub={stats?.rate != null ? `${stats.total.toLocaleString()} in window` : ""}
          >
            <TimeSeriesChart
              label="Requests per second"
              area
              domain={domain}
              formatValue={formatRate}
              lines={[{ label: "req/s", color: "var(--chart-6)", points: rate }]}
            />
          </KpiCard>
          <KpiCard
            title="Errors"
            hint="5xx or error.type"
            value={stats ? formatErrorRate(stats.errorRate) : "—"}
            sub={stats ? `${stats.errors.toLocaleString()} errors` : ""}
          >
            <TimeSeriesChart
              label="Error rate"
              area
              domain={domain}
              formatValue={(value) => formatErrorRate(value)}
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
            sub={stats?.p50 != null ? `p50 ${formatDuration(Math.round(stats.p50 * 1e9))}` : ""}
          >
            <TimeSeriesChart
              label="Latency percentiles"
              domain={domain}
              formatValue={formatSeconds}
              lines={latency}
            />
            <ul className="flex gap-3 text-xs text-muted-foreground" aria-label="Legend">
              {latency.map((line) => (
                <li key={line.label} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-0.5 w-2.5"
                    style={{ background: line.color }}
                  />
                  {line.label}
                </li>
              ))}
            </ul>
          </KpiCard>
        </div>
      </SummarySection>
      <BreakdownTable
        title="Endpoints"
        description="by http.request.method and http.route"
        service={service}
        section={section}
        window={window}
        scope={scope}
        columns={["Method", "Route"]}
        countLabel="Requests"
        showAllPercentiles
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
