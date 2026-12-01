// The look of every time-series tooltip (Metrics detail and Summary charts).
// Each chart keeps its own positioning (TooltipWithBounds or a portal) and
// formats its own time and values; only the presentation is shared.
export const CHART_TOOLTIP_CLASSNAME =
  "pointer-events-none z-50 max-w-80 rounded-lg border border-border bg-card px-3 py-2 shadow-sm backdrop-blur-md";

export interface ChartTooltipRow {
  label: string;
  color: string;
  value: string;
}

export function ChartTooltipBody({ time, rows }: { time: string; rows: ChartTooltipRow[] }) {
  return (
    <>
      <div className="mb-1.5 font-mono text-3xs text-muted-foreground">{time}</div>
      <div className="space-y-1">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start gap-2 text-xs">
            <span
              className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: row.color }}
            />
            <span className="min-w-0 flex-1 break-words font-mono text-3xs leading-tight text-muted-foreground">
              {row.label}
            </span>
            <span className="shrink-0 font-mono font-semibold" style={{ color: row.color }}>
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
