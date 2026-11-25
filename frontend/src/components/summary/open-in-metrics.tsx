import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpTooltip } from "@/components/common/help-tooltip";

// Every summary panel leads to the metric it is built from, in one place.
export function OpenInMetrics({ service, metric }: { service: string; metric: string }) {
  return (
    <HelpTooltip content="Open in Metrics">
      <Button
        variant="ghost-muted"
        size="icon-sm"
        nativeButton={false}
        role="link"
        render={
          <Link
            to="/metrics/$serviceName/$name"
            params={{ serviceName: service, name: metric }}
            search={true}
            aria-label={`Open ${metric} in Metrics`}
          />
        }
      >
        <ArrowUpRight />
      </Button>
    </HelpTooltip>
  );
}
