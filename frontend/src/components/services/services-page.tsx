import { useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Server } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ServicesMap } from "./services-map";
import { SignalCountBadge } from "@/components/common/signal-count-badge";
import { SIGNALS } from "@/lib/signals";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { EventWindowControls } from "@/components/common/event-window-controls";
import { EmptyMatches } from "@/components/common/empty-state";
import { useTimeWindow } from "@/hooks/use-signal-route";
import { useServices } from "@/hooks/use-services";
import { useBusiestInboundStats } from "@/hooks/use-inbound-stats";
import { useReportedMetricsByService } from "@/hooks/use-service-summary";
import type { ReportedMetrics } from "@/lib/apm-catalog";
import { eventWindowSearch } from "@/lib/route-search";
import { formatErrorRate, formatRequests } from "@/lib/apm-stats";
import { formatDuration, formatRelativeTime } from "@/lib/format";
import { sdkLanguageLabel } from "@/lib/sdk-language";
import type { EventTimeWindow } from "@/lib/event-time-window";
import type { ServicesQuery } from "@/gql/graphql";

type ServiceSummary = ServicesQuery["services"][number];

export function ServicesPage() {
  const [window] = useTimeWindow();
  const { services, loading, error } = useServices(window);
  const { reportedByService, error: reportedError } = useReportedMetricsByService(window);
  const [query, setQuery] = useState("");
  const view = useSearch({ strict: false, select: (search) => search.view ?? "list" });
  const navigate = useNavigate();
  const visible = services.filter((service) =>
    service.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <Tabs
      value={view}
      onValueChange={(value) =>
        void navigate({
          to: ".",
          search: (previous) => ({ ...previous, view: value === "map" ? "map" : undefined }),
        })
      }
      className="mx-auto min-h-0 w-full max-w-350 flex-1 gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Services</h1>
          <p className="text-sm text-muted-foreground">
            {view === "map"
              ? "Calls between services, read from the spans of traces that start in this window."
              : "Every service.name that sent traces, metrics, or logs. Inbound figures cover its busiest protocol: HTTP, RPC, or messaging."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TabsList aria-label="Services view">
            <TabsTrigger value="list">List</TabsTrigger>
            <TabsTrigger value="map">Map</TabsTrigger>
          </TabsList>
          <Input
            type="search"
            aria-label="Search services"
            placeholder="Search services…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 sm:w-60 sm:flex-none"
          />
          <EventWindowControls />
        </div>
      </div>
      {/* Kept mounted: the map's zoom and selected call are its own. */}
      <TabsContent value="map" keepMounted className="flex min-h-0 flex-col">
        <Card size="flush" className="min-h-0 flex-1">
          {/* A failed refresh keeps the services already listed, and the map with them. */}
          {error && services.length === 0 ? (
            <p role="alert" className="p-4 text-sm text-destructive">
              Could not load services.
            </p>
          ) : (
            <ServicesMap
              services={services}
              servicesLoading={loading}
              shown={view === "map"}
              window={window}
              query={query}
            />
          )}
        </Card>
      </TabsContent>
      <TabsContent value="list" className="flex min-h-0 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {!loading && !error && services.length === 0 ? (
            <Card size="flush" className="flex-1">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon" aria-hidden="true">
                    <Server />
                  </EmptyMedia>
                  <EmptyTitle>No services yet</EmptyTitle>
                  <EmptyDescription>
                    Send OTLP traces, logs, or metrics to otelop. Each service.name appears here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </Card>
          ) : (
            <Card size="flush" className="min-h-0 overflow-auto">
              {!loading && !error && visible.length === 0 ? (
                <EmptyMatches label="services" />
              ) : (
                <Table spacing="comfortable">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Service</TableHead>
                      <TableHead>SDK</TableHead>
                      <TableHead align="right">Requests</TableHead>
                      <TableHead align="right">Error</TableHead>
                      <TableHead align="right">p95</TableHead>
                      <TableHead>Signals</TableHead>
                      <TableHead align="right">Last seen</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((service) => (
                      <ServiceRow
                        key={service.name}
                        service={service}
                        window={window}
                        reported={
                          reportedByService && (reportedByService.get(service.name) ?? NONE)
                        }
                      />
                    ))}
                  </TableBody>
                </Table>
              )}
              {error && (
                <p role="alert" className="p-4 text-sm text-destructive">
                  Could not load services.
                </p>
              )}
              {reportedError && !error && (
                <p role="alert" className="p-4 text-sm text-destructive">
                  Could not load inbound figures.
                </p>
              )}
            </Card>
          )}
          <p className="text-xs text-muted-foreground">
            — : the service reports no inbound duration metric in this window.
          </p>
        </div>
      </TabsContent>
    </Tabs>
  );
}

const NONE: ReportedMetrics = new Map();

function ServiceRow({
  service,
  window,
  reported,
}: {
  service: ServiceSummary;
  window: EventTimeWindow;
  // null until the reported metrics are known.
  reported: ReportedMetrics | null;
}) {
  const navigate = useNavigate();
  const { stats } = useBusiestInboundStats(service.name, window, reported);
  const open = () =>
    navigate({
      to: "/summary",
      search: { service: service.name, ...eventWindowSearch(window) },
    });
  return (
    <TableRow interactive onClick={() => void open()}>
      <TableCell variant="mono" emphasis="strong">
        {service.name}
      </TableCell>
      <TableCell emphasis="muted">{sdkLanguageLabel(service.sdkLanguage)}</TableCell>
      <TableCell variant="mono" align="right">
        {stats ? formatRequests(stats) : "—"}
      </TableCell>
      <TableCell variant="mono" align="right" tone={stats?.errorRate ? "destructive" : "none"}>
        {stats ? formatErrorRate(stats.errorRate) : "—"}
      </TableCell>
      <TableCell variant="mono" align="right">
        {stats?.p95 != null ? formatDuration(Math.round(stats.p95 * 1e9)) : "—"}
      </TableCell>
      <TableCell>
        <span className="flex gap-1.5">
          <SignalCountBadge signal={SIGNALS.traces} count={service.traceCount} muteWhenEmpty />
          <SignalCountBadge signal={SIGNALS.metrics} count={service.metricCount} muteWhenEmpty />
          <SignalCountBadge signal={SIGNALS.logs} count={service.logCount} muteWhenEmpty />
        </span>
      </TableCell>
      <TableCell align="right" emphasis="muted">
        {service.lastSeen ? formatRelativeTime(service.lastSeen) : "—"}
      </TableCell>
    </TableRow>
  );
}
