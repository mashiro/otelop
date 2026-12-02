import { useNavigate } from "@tanstack/react-router";
import { Waypoints } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { EmptyMatches } from "@/components/common/empty-state";
import { ServiceMapView } from "@/components/service-map/service-map-view";
import {
  REMOTE_KIND_LABELS,
  formatCallErrors,
  formatCalls,
} from "@/components/service-map/service-map-format";
import { useOpenTraces } from "@/hooks/use-open-traces";
import { useServiceMap } from "@/hooks/use-service-map";
import { eventWindowKey, type EventTimeWindow } from "@/lib/event-time-window";
import { eventWindowSearch } from "@/lib/route-search";
import { sdkLanguageLabel } from "@/lib/sdk-language";
import { buildServiceMap, matchServiceMap, operationTraceFilters } from "@/lib/service-map";
import type { ServicesQuery } from "@/gql/graphql";

export function ServicesMap({
  services,
  servicesLoading,
  shown,
  window,
  query,
}: {
  services: ServicesQuery["services"];
  // The map waits for the list: drawn from the calls alone, it would gain
  // the services that make none a moment later.
  servicesLoading: boolean;
  // False behind the list, where the map is kept for its zoom and selected
  // call but is not read.
  shown: boolean;
  window: EventTimeWindow;
  query: string;
}) {
  const navigate = useNavigate();
  const openTraces = useOpenTraces();
  const { edges, loading, error, retry } = useServiceMap(window, shown);
  const languages = new Map(services.map((service) => [service.name, service.sdkLanguage]));
  const all =
    edges && !servicesLoading
      ? buildServiceMap(
          edges,
          services.map((service) => service.name),
        )
      : undefined;
  const graph = all && matchServiceMap(all, query);
  return (
    <ServiceMapView
      graph={graph}
      viewKey={`${eventWindowKey(window)}\n${query.trim().toLowerCase()}`}
      shown={shown}
      label="Service map"
      loading={loading || servicesLoading}
      error={error}
      retry={retry}
      empty={
        all?.nodes.length ? (
          <EmptyMatches label="services" />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" aria-hidden="true">
                <Waypoints />
              </EmptyMedia>
              <EmptyTitle>No services yet</EmptyTitle>
              <EmptyDescription>
                Send OTLP traces to otelop. Calls between services appear here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      }
      nodeDetail={(node) =>
        node.kind === "SERVICE"
          ? languages.get(node.label)
            ? sdkLanguageLabel(languages.get(node.label))
            : "Service"
          : REMOTE_KIND_LABELS[node.kind]
      }
      onOpenNode={(node) =>
        // A linked service may have nothing retained to summarize, and an
        // address that spells a service's name is not that service.
        node.kind === "SERVICE" && languages.has(node.label)
          ? () =>
              void navigate({
                to: "/summary",
                search: { service: node.label, ...eventWindowSearch(window) },
              })
          : undefined
      }
      linkLabel={({ edge }) =>
        edge.errors > 0
          ? `${formatCalls(edge.calls)} · ${formatCallErrors(edge)}`
          : formatCalls(edge.calls)
      }
      onOpenOperation={(edge, operation) => () =>
        void openTraces(operationTraceFilters(edge, operation), operation.spanService)
      }
    />
  );
}
