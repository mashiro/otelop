import { Link } from "@tanstack/react-router";
import { ChartLine } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useScope, useTimeWindow } from "@/hooks/use-signal-route";
import { useReportedMetrics } from "@/hooks/use-service-summary";
import {
  APM_CATALOG,
  panelLimit,
  runtimeLabel,
  summaryPlan,
  type RuntimePanel,
} from "@/lib/apm-catalog";
import { InboundSection } from "./inbound-section";
import { DependencySection } from "./dependency-section";
import { RuntimeSection } from "./runtime-section";
import { SummarySection } from "./summary-section";
import { ChartHoverProvider } from "./time-series-chart";

export function ServiceSummary() {
  const { scope, query } = useScope();
  const [window] = useTimeWindow();
  const { reported, error, retry } = useReportedMetrics(query, window);
  const service = scope.service;
  if (error) {
    return (
      <Card size="flush" className="h-full">
        <div role="alert" className="flex items-center gap-3 p-4 text-sm text-destructive">
          Could not load the summary.
          <Button variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }
  if (!service || !reported) {
    return (
      <Card size="flush" className="h-full">
        <p className="p-4 text-sm text-muted-foreground">Loading summary…</p>
      </Card>
    );
  }
  const plan = summaryPlan(reported);
  if (plan.isEmpty) return <NoStandardMetrics service={service} />;
  const place = (panels: readonly RuntimePanel[]) =>
    panels.map((panel) => ({ panel, limit: panelLimit(panel, reported) }));

  return (
    // Like the other tabs, the summary scrolls inside one panel rather than
    // under the tab bar.
    <ChartHoverProvider>
      <Card size="flush" className="h-full">
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-6 p-4">
            {plan.inbound.map((section) => (
              <InboundSection
                key={section.id}
                service={service}
                section={section}
                window={window}
                scope={query}
              />
            ))}
            {plan.dependencies.length > 0 && (
              <SummarySection title="Dependencies" description="outbound calls this service made">
                <div className="grid gap-3 lg:grid-cols-2">
                  {plan.dependencies.map(({ section, panels }) => (
                    <DependencySection
                      key={section.id}
                      service={service}
                      section={section}
                      panels={place(panels)}
                      window={window}
                      scope={query}
                    />
                  ))}
                </div>
              </SummarySection>
            )}
            {plan.runtime.length > 0 && (
              <RuntimeSection
                service={service}
                panels={place(plan.runtime)}
                label={runtimeLabel(plan.runtime)}
                window={window}
                scope={query}
              />
            )}
            {plan.missing.length > 0 && (
              <p className="border-t border-border pt-3 text-xs text-muted-foreground">
                Not reported by this service: {plan.missing.join(", ")}. Each section appears once
                the service sends its OpenTelemetry semantic-convention metrics.
              </p>
            )}
          </div>
        </ScrollArea>
      </Card>
    </ChartHoverProvider>
  );
}

const EXPECTED = [
  {
    name: "Inbound",
    metrics: APM_CATALOG.inbound.map((section) => section.metric).join(", "),
  },
  {
    name: "Dependencies",
    metrics: APM_CATALOG.dependencies.map((dependency) => dependency.metric).join(", "),
  },
  {
    name: "Runtime",
    metrics: APM_CATALOG.runtime.map((panel) => panel.metric).join(", "),
  },
];

function NoStandardMetrics({ service }: { service: string }) {
  return (
    <Card size="flush" className="flex-1 overflow-y-auto">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon" aria-hidden="true">
            <ChartLine />
          </EmptyMedia>
          <EmptyTitle>No standard metrics from this service</EmptyTitle>
          <EmptyDescription>
            The summary is built from OpenTelemetry semantic-convention metrics. Metrics and logs
            that {service} sends in its own names are in the Metrics and Logs tabs.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex gap-2">
            <Button nativeButton={false} role="link" render={<Link to="/metrics" search={true} />}>
              Open Metrics
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link to="/logs" search={true} />}
            >
              Open Logs
            </Button>
          </div>
          <div className="flex w-full max-w-xl flex-col gap-2 border-t border-border pt-4 text-left text-sm">
            <p className="text-xs text-muted-foreground">
              Each section appears when the service sends
            </p>
            <dl className="flex flex-col gap-2">
              {EXPECTED.map((section) => (
                <div key={section.name} className="flex gap-3">
                  <dt className="w-28 shrink-0">{section.name}</dt>
                  <dd className="min-w-0 font-mono text-xs break-words text-muted-foreground">
                    {section.metrics}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </EmptyContent>
      </Empty>
    </Card>
  );
}
