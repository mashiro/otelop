import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useSummaryAggregate } from "@/hooks/use-service-summary";
import type { RuntimePanel } from "@/lib/apm-catalog";
import { runtimeSeries } from "@/lib/apm-series";
import type { EventTimeWindow } from "@/lib/event-time-window";
import { SummarySection } from "./summary-section";
import { TimeSeriesChart } from "./time-series-chart";
import { chartDomain, formatRuntimeValue } from "./summary-format";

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
  const points = runtimeSeries(series?.[0]?.points ?? [], panel, bucketSeconds);
  const latest = points.findLast((point) => point.v !== null)?.v;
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
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-2">
          <span className="font-mono text-xl font-semibold">
            {latest != null ? format(latest) : "—"}
          </span>
          <TimeSeriesChart
            label={`${panel.title} over the window`}
            area
            height={72}
            domain={chartDomain(window, points)}
            formatValue={format}
            lines={[{ label: panel.title, color, points }]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
