import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import type { RuntimePanel } from "@/lib/apm-catalog";
import { densify, runtimeSeries } from "@/lib/apm-series";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { useTimeWindow } from "@/hooks/use-signal-route";
import { SummarySection } from "./summary-section";
import { OpenInMetrics } from "./open-in-metrics";
import { TimeSeriesChart } from "./time-series-chart";
import { chartDomain, formatRuntimeValue } from "./summary-format";

const RUNTIME_AXIS_UNITS = { By: "By", cores: "{cores}", count: "{count}" } as const;

const PANEL_COLORS = ["var(--chart-1)", "var(--chart-4)", "var(--chart-7)", "var(--chart-5)"];

export function RuntimeSection({
  service,
  panels,
  label,
  window,
  scope,
}: {
  service: string;
  panels: readonly RuntimePanel[];
  label: string;
  window: EventTimeWindow;
  scope: string;
}) {
  return (
    <SummarySection title="Runtime" description={label}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {panels.map((panel, index) => (
          <RuntimeCard
            key={panel.metric}
            service={service}
            panel={panel}
            color={PANEL_COLORS[index % PANEL_COLORS.length]}
            window={window}
            scope={scope}
          />
        ))}
      </div>
    </SummarySection>
  );
}

function RuntimeCard({
  service,
  panel,
  color,
  window,
  scope,
}: {
  service: string;
  panel: RuntimePanel;
  color: string;
  window: EventTimeWindow;
  scope: string;
}) {
  const { series, bucketSeconds } = useSummaryAggregate(service, panel.metric, [], window, scope);
  const [, setWindow] = useTimeWindow();
  const raw = runtimeSeries(series?.[0]?.points ?? [], panel, bucketSeconds);
  const domain = chartDomain(window, raw);
  const points = densify(
    raw,
    { fromMs: domain[0].getTime(), toMs: domain[1].getTime() },
    bucketSeconds,
    null,
  );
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
        <CardAction>
          <OpenInMetrics service={service} metric={panel.metric} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-2">
          <span className="font-mono text-xl font-semibold">
            {latest != null ? format(latest) : "—"}
          </span>
          <TimeSeriesChart
            label={`${panel.title} over the window`}
            height={72}
            loading={series === null}
            onSelectWindow={(next) => void setWindow(next)}
            domain={domain}
            formatValue={format}
            axisUnit={RUNTIME_AXIS_UNITS[panel.unit]}
            lines={[{ label: panel.title, color, points }]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
