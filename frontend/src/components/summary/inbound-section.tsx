import { useInboundStats } from "@/hooks/use-inbound-stats";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import type { InboundSection as Inbound, Resolved } from "@/lib/apm-catalog";
import { formatErrorRate, formatRate, formatRequests } from "@/lib/apm-stats";
import { densify, latencySeries, requestSeries } from "@/lib/apm-series";
import { formatDuration } from "@/lib/format";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { useTimeWindow } from "@/hooks/use-signal-route";
import { BreakdownTable } from "./breakdown-table";
import { OpenInMetrics } from "./open-in-metrics";
import { StatCard } from "./stat-card";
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
  section: Resolved<Inbound>;
  window: EventTimeWindow;
  scope: string;
}) {
  const {
    stats,
    error: statsFailed,
    retry: retryStats,
  } = useInboundStats(service, window, scope, section);
  const [, setWindow] = useTimeWindow();
  const selectWindow = (next: EventTimeWindow) => void setWindow(next);
  const statusSeries = useSummaryAggregate(
    service,
    section.metric,
    section.errorGroupBy,
    window,
    scope,
    { percentiles: false },
  );
  const percentiles = useSummaryAggregate(service, section.metric, [], window, scope);
  // A card's figure and its chart come from two requests; either failing
  // fails the card, and one button asks for both again.
  const retryOn = (series: { error: boolean; retry: () => void }) =>
    series.error || statsFailed
      ? () => {
          retryStats();
          series.retry();
        }
      : undefined;
  const bucketSeconds = statusSeries.bucketSeconds;
  const requests = requestSeries(statusSeries.series ?? [], bucketSeconds, section.isError);
  const domain = chartDomain(window, requests.rate);
  const range = { fromMs: domain[0].getTime(), toMs: domain[1].getTime() };
  const rate = densify(requests.rate, range, bucketSeconds, 0);
  const errorRate = densify(requests.errorRate, range, bucketSeconds, null);
  const latency: ChartLine[] = latencySeries(
    percentiles.series?.[0]?.points ?? [],
    section.secondsPerUnit,
  ).map((series) => ({
    label: series.label,
    color: LATENCY_COLORS[series.label as keyof typeof LATENCY_COLORS],
    points: densify(series.points, range, bucketSeconds, null),
  }));

  return (
    <>
      <SummarySection
        title={`Inbound · ${section.title}`}
        source={section.metric}
        action={<OpenInMetrics service={service} metric={section.metric} />}
      >
        <div className="grid gap-3 md:grid-cols-3">
          <StatCard
            prominent
            label={section.countLabel}
            action={<Hint>{stats?.rate === null ? "in window" : "per second"}</Hint>}
            value={stats ? formatRequests(stats) : "—"}
            note={stats?.rate != null ? `${stats.total.toLocaleString()} in window` : undefined}
          >
            <TimeSeriesChart
              label={`${section.countLabel} per second`}
              area
              loading={statusSeries.series === null}
              onRetry={retryOn(statusSeries)}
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
          </StatCard>
          <StatCard
            prominent
            label="Errors"
            action={<Hint>{section.errorRule}</Hint>}
            value={stats ? formatErrorRate(stats.errorRate) : "—"}
            note={stats ? `${stats.errors.toLocaleString()} errors` : undefined}
          >
            <TimeSeriesChart
              label="Error rate"
              area
              loading={statusSeries.series === null}
              onRetry={retryOn(statusSeries)}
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
          </StatCard>
          <StatCard
            prominent
            label="Latency"
            action={<Hint>p95</Hint>}
            value={stats?.p95 != null ? formatDuration(Math.round(stats.p95 * 1e9)) : "—"}
          >
            <TimeSeriesChart
              label="Latency percentiles"
              loading={percentiles.series === null}
              onRetry={retryOn(percentiles)}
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
          </StatCard>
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

function Hint({ children }: { children: string }) {
  return <span className="text-xs text-muted-foreground">{children}</span>;
}
