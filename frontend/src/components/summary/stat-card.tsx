import type { ReactNode } from "react";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

// One figure over its chart. Every summary card is this one, so their
// spacing cannot drift apart.
export function StatCard({
  label,
  action,
  value,
  note,
  prominent = false,
  children,
}: {
  label: ReactNode;
  action: ReactNode;
  value: string;
  note?: string;
  // The headline figures of a section; the rest read one step smaller.
  prominent?: boolean;
  children: ReactNode;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardAction>{action}</CardAction>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2">
            <span
              className={
                prominent
                  ? "font-mono text-2xl font-semibold tracking-tight"
                  : "font-mono text-xl font-semibold"
              }
            >
              {value}
            </span>
            {note && <span className="text-xs text-muted-foreground">{note}</span>}
          </div>
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
