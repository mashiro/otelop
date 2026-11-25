import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Server } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { useTimeWindow } from "@/hooks/use-signal-route";
import { useServices } from "@/hooks/use-services";
import { useInboundStats } from "@/hooks/use-inbound-stats";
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
  const [query, setQuery] = useState("");
  const visible = services.filter((service) =>
    service.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-350 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Services</h1>
          <p className="text-sm text-muted-foreground">
            Every service.name that sent traces, metrics, or logs. Inbound figures come from
            http.server.request.duration.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Search services"
            placeholder="Search services…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-60"
          />
          <EventWindowControls />
        </div>
      </div>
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
          <Table spacing="comfortable">
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead>Runtime</TableHead>
                <TableHead align="right">Requests</TableHead>
                <TableHead align="right">Error</TableHead>
                <TableHead align="right">p95</TableHead>
                <TableHead>Signals</TableHead>
                <TableHead align="right">Last seen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((service) => (
                <ServiceRow key={service.name} service={service} window={window} />
              ))}
            </TableBody>
          </Table>
          {error && (
            <p role="alert" className="p-4 text-sm text-destructive">
              Could not load services.
            </p>
          )}
          {!loading && !error && visible.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">No matching services.</p>
          )}
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        — : the service does not report http.server.request.duration in this window.
      </p>
    </div>
  );
}

function ServiceRow({ service, window }: { service: ServiceSummary; window: EventTimeWindow }) {
  const navigate = useNavigate();
  const { stats } = useInboundStats(service.name, window);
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
          <SignalCount label="Traces" short="T" tone="trace" count={service.traceCount} />
          <SignalCount label="Metrics" short="M" tone="metric" count={service.metricCount} />
          <SignalCount label="Logs" short="L" tone="log" count={service.logCount} />
        </span>
      </TableCell>
      <TableCell align="right" emphasis="muted">
        {service.lastSeen ? formatRelativeTime(service.lastSeen) : "—"}
      </TableCell>
    </TableRow>
  );
}

function SignalCount({
  label,
  short,
  tone,
  count,
}: {
  label: string;
  short: string;
  tone: "trace" | "metric" | "log";
  count: number;
}) {
  return (
    <Badge variant="soft" tone={count > 0 ? tone : "muted"} size="counter">
      <span className="sr-only">{label}: </span>
      <span aria-hidden="true" className="text-3xs font-bold uppercase tracking-wider">
        {short}
      </span>
      <span className="font-mono text-xs font-semibold">{count}</span>
    </Badge>
  );
}
