import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Group } from "@visx/group";
import { scaleLinear, scaleTime } from "@visx/scale";
import { AreaClosed, LinePath } from "@visx/shape";
import { AxisBottom, AxisLeft } from "@visx/axis";
import { ParentSize } from "@visx/responsive";
import { curveMonotoneX } from "@visx/curve";
import { useTooltipInPortal } from "@visx/tooltip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Item, ItemContent } from "@/components/ui/item";
import { CHART_TOOLTIP_CLASSNAME, ChartTooltipBody } from "@/components/common/chart-tooltip";
import { timeWindowFromDrag } from "@/components/metrics/metric-chart";
import type { ChartPoint } from "@/lib/apm-series";
import { axisMarginLeft, axisTickCount, formatAxisTicks } from "@/lib/chart-axis";
import type { EventTimeWindow } from "@/lib/event-time-window";

export interface ChartLine {
  label: string;
  // A CSS color, normally a chart or signal token (var(--chart-6)).
  color: string;
  points: ChartPoint[];
  // A limit drawn against the usage it bounds.
  dashed?: boolean;
}

// The left margin is sized from the y tick labels (see axisMarginLeft).
const MARGIN = { top: 6, right: 8, bottom: 22 };
const TICK_LABEL = {
  fontSize: 10,
  fontFamily: "var(--font-mono)",
  fill: "var(--muted-foreground)",
} as const;
const DAY_MS = 24 * 60 * 60 * 1000;

// Windows longer than a day repeat clock times, so their labels carry the date.
function timeFormatter([from, to]: [Date, Date], withSeconds = false) {
  return to.getTime() - from.getTime() > DAY_MS
    ? (date: Date) =>
        date.toLocaleString(undefined, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: withSeconds ? "2-digit" : undefined,
        })
    : (date: Date) =>
        date.toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: withSeconds ? "2-digit" : undefined,
        });
}

interface HoverState {
  hoverMs: number | null;
  setHoverMs: (ms: number | null) => void;
}

const ChartHoverContext = createContext<HoverState | null>(null);

// Charts inside share one hovered time, so a spike can be read across
// requests, errors, and latency at once.
export function ChartHoverProvider({ children }: { children: ReactNode }) {
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  return <ChartHoverContext value={{ hoverMs, setHoverMs }}>{children}</ChartHoverContext>;
}

export function TimeSeriesChart({
  lines,
  domain,
  formatValue,
  axisUnit,
  height = 140,
  area = false,
  loading = false,
  onRetry,
  label,
  onSelectWindow,
}: {
  lines: ChartLine[];
  domain: [Date, Date];
  formatValue: (value: number) => string;
  // Unit of the y ticks, as formatAxisTicks reads it ("By", "s", "/s", "ratio").
  axisUnit: string;
  height?: number;
  area?: boolean;
  loading?: boolean;
  // Set when the chart's data failed to load; a failure is neither loading
  // nor an empty window.
  onRetry?: () => void;
  label: string;
  onSelectWindow?: (window: EventTimeWindow) => void;
}) {
  return (
    // Charts sit on a muted surface so they read apart from the card around
    // them, as in the metric detail view.
    <Item variant="muted" size="xs">
      <ItemContent className="min-w-0">
        {onRetry ? (
          <div
            role="alert"
            style={{ height }}
            className="flex items-center justify-center gap-3 text-xs"
          >
            <span className="text-destructive">Could not load.</span>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </div>
        ) : loading ? (
          <Skeleton aria-label={`${label} loading`} className="w-full" style={{ height }} />
        ) : !lines.some((line) => line.points.some((point) => point.v !== null)) ? (
          <div
            style={{ height }}
            className="flex items-center justify-center text-xs text-muted-foreground"
          >
            No data in this window
          </div>
        ) : (
          <div style={{ height }} className="relative">
            <ParentSize>
              {({ width }) =>
                width > 0 && (
                  <Plot
                    width={width}
                    height={height}
                    lines={lines}
                    domain={domain}
                    formatValue={formatValue}
                    axisUnit={axisUnit}
                    area={area}
                    label={label}
                    onSelectWindow={onSelectWindow}
                  />
                )
              }
            </ParentSize>
          </div>
        )}
      </ItemContent>
    </Item>
  );
}

function nearestTime(points: readonly ChartPoint[], targetMs: number): number | null {
  let best: number | null = null;
  for (const point of points) {
    if (best === null || Math.abs(point.t - targetMs) < Math.abs(best - targetMs)) best = point.t;
  }
  return best;
}

function Plot({
  width,
  height,
  lines,
  domain,
  formatValue,
  axisUnit,
  area,
  label,
  onSelectWindow,
}: {
  width: number;
  height: number;
  lines: ChartLine[];
  domain: [Date, Date];
  formatValue: (value: number) => string;
  axisUnit: string;
  area: boolean;
  label: string;
  onSelectWindow?: (window: EventTimeWindow) => void;
}) {
  const shared = useContext(ChartHoverContext);
  const [localHoverMs, setLocalHoverMs] = useState<number | null>(null);
  const hoverMs = shared ? shared.hoverMs : localHoverMs;
  const setHoverMs = shared ? shared.setHoverMs : setLocalHoverMs;
  // Set only on the chart under the pointer, which alone shows a tooltip.
  const [pointerY, setPointerY] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ startX: number; endX: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // Cards clip their content, so the tooltip renders in a portal on <body>.
  const { containerRef, TooltipInPortal } = useTooltipInPortal({
    detectBounds: true,
    scroll: true,
  });

  const innerHeight = Math.max(0, height - MARGIN.top - MARGIN.bottom);
  const max = Math.max(0, ...lines.flatMap((line) => line.points.map((point) => point.v ?? 0)));
  const yScale = scaleLinear({ domain: [0, max || 1], range: [innerHeight, 0], nice: true });
  const yTicks = yScale.ticks(axisTickCount(innerHeight));
  const yLabels = formatAxisTicks(yTicks, axisUnit);
  const marginLeft = axisMarginLeft(yLabels);
  const innerWidth = Math.max(0, width - marginLeft - MARGIN.right);
  const xScale = scaleTime({ domain, range: [0, innerWidth] });
  const defined = (point: ChartPoint) => point.v !== null;
  const formatTick = timeFormatter(domain);
  const formatHoverTime = timeFormatter(domain, true);

  const plotX = (clientX: number) =>
    clientX - (svgRef.current?.getBoundingClientRect().left ?? 0) - marginLeft;
  const clampX = (x: number) => Math.max(0, Math.min(innerWidth, x));

  const hovered =
    hoverMs !== null && hoverMs >= domain[0].getTime() && hoverMs <= domain[1].getTime()
      ? hoverMs
      : null;
  const hoveredRows =
    hovered === null
      ? []
      : lines.map((line) => ({
          label: line.label,
          color: line.color,
          value: line.points.find((point) => point.t === hovered)?.v ?? null,
        }));

  return (
    <div ref={containerRef} className="relative">
      <svg ref={svgRef} width={width} height={height}>
        <Group left={marginLeft} top={MARGIN.top}>
          {yTicks.map((tick) => (
            <line
              key={tick}
              x1={0}
              x2={innerWidth}
              y1={yScale(tick)}
              y2={yScale(tick)}
              stroke="var(--border)"
              strokeWidth={0.5}
            />
          ))}
          <AxisLeft
            scale={yScale}
            tickValues={yTicks}
            tickFormat={(_, index) => yLabels[index] ?? ""}
            tickLabelProps={TICK_LABEL}
            hideAxisLine
            hideTicks
          />
          <AxisBottom
            scale={xScale}
            top={innerHeight}
            numTicks={Math.max(2, Math.floor(innerWidth / 110))}
            tickFormat={(value) => formatTick(value as Date)}
            tickLabelProps={TICK_LABEL}
            stroke="var(--border)"
            hideTicks
          />
          {lines.map((line) => (
            <g key={line.label} data-series={line.label} pointerEvents="none">
              {area && !line.dashed && (
                <AreaClosed
                  data={line.points}
                  x={(point) => xScale(point.t)}
                  y={(point) => yScale(point.v ?? 0)}
                  yScale={yScale}
                  defined={defined}
                  curve={curveMonotoneX}
                  fill={line.color}
                  fillOpacity={0.15}
                />
              )}
              <LinePath
                data={line.points}
                x={(point) => xScale(point.t)}
                y={(point) => yScale(point.v ?? 0)}
                defined={defined}
                curve={curveMonotoneX}
                stroke={line.color}
                strokeWidth={line.dashed ? 1.25 : 1.75}
                strokeDasharray={line.dashed ? "4 3" : undefined}
              />
              {line.points.map((point, index) =>
                point.v !== null &&
                line.points[index - 1]?.v == null &&
                line.points[index + 1]?.v == null ? (
                  // A bucket between gaps has no line segment to show it.
                  <circle
                    key={point.t}
                    cx={xScale(point.t)}
                    cy={yScale(point.v)}
                    r={2}
                    fill={line.color}
                  />
                ) : null,
              )}
            </g>
          ))}
          {hovered !== null && (
            <g pointerEvents="none">
              <line
                data-crosshair
                x1={xScale(hovered)}
                x2={xScale(hovered)}
                y1={0}
                y2={innerHeight}
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {hoveredRows.map((row) =>
                row.value === null ? null : (
                  <circle
                    key={row.label}
                    cx={xScale(hovered)}
                    cy={yScale(row.value)}
                    r={3.5}
                    fill="var(--background)"
                    stroke={row.color}
                    strokeWidth={2}
                  />
                ),
              )}
            </g>
          )}
          {drag && (
            <rect
              x={Math.min(drag.startX, drag.endX)}
              y={0}
              width={Math.abs(drag.endX - drag.startX)}
              height={innerHeight}
              fill="var(--muted-foreground)"
              fillOpacity={0.15}
              pointerEvents="none"
            />
          )}
          <rect
            x={0}
            y={0}
            width={innerWidth}
            height={innerHeight}
            fill="transparent"
            className="cursor-crosshair touch-none outline-none"
            aria-label={`${label}. Drag horizontally to select a time range.`}
            tabIndex={-1}
            onMouseMove={(event) => {
              if (drag) return;
              const target = nearestTime(
                lines[0]?.points ?? [],
                xScale.invert(plotX(event.clientX)).getTime(),
              );
              setHoverMs(target);
              const top = svgRef.current?.getBoundingClientRect().top ?? 0;
              setPointerY(event.clientY - top);
            }}
            onMouseLeave={() => {
              setHoverMs(null);
              setPointerY(null);
            }}
            onPointerDown={(event) => {
              if (event.button !== 0 || !onSelectWindow) return;
              const x = clampX(plotX(event.clientX));
              setDrag({ startX: x, endX: x });
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (drag) setDrag({ ...drag, endX: clampX(plotX(event.clientX)) });
            }}
            onPointerUp={(event) => {
              if (!drag) return;
              setDrag(null);
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
              const next = timeWindowFromDrag(
                domain,
                drag.startX,
                plotX(event.clientX),
                innerWidth,
              );
              if (next) onSelectWindow?.(next);
            }}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && drag) setDrag(null);
            }}
          />
        </Group>
      </svg>
      {hovered !== null && pointerY !== null && (
        <TooltipInPortal
          left={xScale(hovered) + marginLeft}
          top={pointerY}
          unstyled
          applyPositionStyle
          className={CHART_TOOLTIP_CLASSNAME}
        >
          <ChartTooltipBody
            time={formatHoverTime(new Date(hovered))}
            rows={hoveredRows.map((row) => ({
              label: row.label,
              color: row.color,
              value: row.value === null ? "—" : formatValue(row.value),
            }))}
          />
        </TooltipInPortal>
      )}
    </div>
  );
}
