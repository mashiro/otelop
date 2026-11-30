import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import type { RuntimePanel, RuntimeSeries } from "@/lib/apm-catalog";
import { densify, limitReading, runtimeSeries } from "@/lib/apm-series";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { useTimeWindow } from "@/hooks/use-signal-route";
import { SummarySection } from "./summary-section";
import { OpenInMetrics } from "./open-in-metrics";
import { TimeSeriesChart, type ChartLine } from "./time-series-chart";
import { chartDomain, formatRuntimeValue } from "./summary-format";

const RUNTIME_AXIS_UNITS = {
  By: "By",
  "By/s": "By/s",
  cores: "{cores}",
  count: "{count}",
  s: "s",
  "s/s": "s/s",
} as const;

const PANEL_COLORS = ["var(--chart-1)", "var(--chart-4)", "var(--chart-7)", "var(--chart-5)"];

export interface PlacedPanel {
  panel: RuntimePanel;
  limit: RuntimeSeries | undefined;
}

export function RuntimeSection({
  service,
  panels,
  label,
  window,
  scope,
}: {
  service: string;
  panels: readonly PlacedPanel[];
  label: string;
  window: EventTimeWindow;
  scope: string;
}) {
  return (
    <SummarySection title="Runtime" description={label}>
      <RuntimeGrid service={service} panels={panels} window={window} scope={scope} />
    </SummarySection>
  );
}

export function RuntimeGrid({
  service,
  panels,
  window,
  scope,
  narrow = false,
}: {
  service: string;
  panels: readonly PlacedPanel[];
  window: EventTimeWindow;
  scope: string;
  // Inside a half-width section, four columns would squeeze each chart.
  narrow?: boolean;
}) {
  return (
    <div
      className={narrow ? "grid gap-3 sm:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-4"}
    >
      {panels.map(({ panel, limit }, index) => (
        <RuntimeCard
          key={panel.metric}
          service={service}
          panel={panel}
          limit={limit}
          color={PANEL_COLORS[index % PANEL_COLORS.length]}
          window={window}
          scope={scope}
        />
      ))}
    </div>
  );
}

const groupByFor = (series: RuntimeSeries | undefined) =>
  series?.match ? [series.match.attribute] : [];

function RuntimeCard({
  service,
  panel,
  limit,
  color,
  window,
  scope,
}: {
  service: string;
  panel: RuntimePanel;
  limit: RuntimeSeries | undefined;
  color: string;
  window: EventTimeWindow;
  scope: string;
}) {
  const { series, bucketSeconds } = useSummaryAggregate(
    service,
    panel.metric,
    groupByFor(panel),
    window,
    scope,
  );
  const limitSeries = useSummaryAggregate(
    service,
    limit?.metric ?? "",
    groupByFor(limit),
    window,
    scope,
    limit !== undefined,
  ).series;
  const [, setWindow] = useTimeWindow();
  const raw = runtimeSeries(series ?? [], panel, bucketSeconds);
  const domain = chartDomain(window, raw);
  const range = { fromMs: domain[0].getTime(), toMs: domain[1].getTime() };
  const lines: ChartLine[] = [
    { label: panel.title, color, points: densify(raw, range, bucketSeconds, null) },
  ];
  const limitPoints = limit
    ? runtimeSeries(limitSeries ?? [], { ...limit, kind: "level" }, bucketSeconds)
    : [];
  const reading = limitReading(raw, limitPoints);
  if (reading?.near) {
    lines.push({
      label: "limit",
      color: "var(--muted-foreground)",
      points: densify(limitPoints, range, bucketSeconds, null),
      dashed: true,
    });
  }
  const latest = raw.findLast((point) => point.v !== null)?.v;
  const format = (value: number) => formatRuntimeValue(value, panel.unit);
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>
          <span className="flex flex-col gap-0.5">
            <span>{panel.title}</span>
            <code className="font-mono text-xs">{panel.metric}</code>
          </span>
        </CardDescription>
        <CardTitle>
          <span className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold">
              {latest != null ? format(latest) : "—"}
            </span>
            {reading && (
              <span className="text-xs font-normal text-muted-foreground">
                of {format(reading.value)}
              </span>
            )}
          </span>
        </CardTitle>
        <CardAction>
          <OpenInMetrics service={service} metric={panel.metric} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <TimeSeriesChart
          label={`${panel.title} over the window`}
          height={96}
          loading={series === null}
          onSelectWindow={(next) => void setWindow(next)}
          domain={domain}
          formatValue={format}
          axisUnit={RUNTIME_AXIS_UNITS[panel.unit]}
          lines={lines}
        />
      </CardContent>
    </Card>
  );
}
