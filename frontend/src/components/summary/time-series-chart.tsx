import { Group } from "@visx/group";
import { scaleLinear, scaleTime } from "@visx/scale";
import { AreaClosed, LinePath } from "@visx/shape";
import { AxisBottom, AxisLeft } from "@visx/axis";
import { ParentSize } from "@visx/responsive";
import { curveMonotoneX } from "@visx/curve";
import type { ChartPoint } from "@/lib/apm-series";

export interface ChartLine {
  label: string;
  // A CSS color, normally a chart or signal token (var(--chart-6)).
  color: string;
  points: ChartPoint[];
}

const MARGIN = { top: 6, right: 8, bottom: 22, left: 56 };
const TICK_LABEL = {
  fontSize: 10,
  fontFamily: "var(--font-mono)",
  fill: "var(--muted-foreground)",
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

// Windows longer than a day repeat clock times, so their ticks carry the date.
function tickFormatter([from, to]: [Date, Date]) {
  return to.getTime() - from.getTime() > DAY_MS
    ? (date: Date) =>
        date.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit" })
    : (date: Date) => date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function TimeSeriesChart({
  lines,
  domain,
  formatValue,
  height = 140,
  area = false,
  label,
}: {
  lines: ChartLine[];
  domain: [Date, Date];
  formatValue: (value: number) => string;
  height?: number;
  area?: boolean;
  label: string;
}) {
  return (
    <div style={{ height }} role="img" aria-label={label}>
      <ParentSize>
        {({ width }) =>
          width > 0 && (
            <Plot
              width={width}
              height={height}
              lines={lines}
              domain={domain}
              formatValue={formatValue}
              area={area}
            />
          )
        }
      </ParentSize>
    </div>
  );
}

function Plot({
  width,
  height,
  lines,
  domain,
  formatValue,
  area,
}: {
  width: number;
  height: number;
  lines: ChartLine[];
  domain: [Date, Date];
  formatValue: (value: number) => string;
  area: boolean;
}) {
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = Math.max(0, height - MARGIN.top - MARGIN.bottom);
  const max = Math.max(0, ...lines.flatMap((line) => line.points.map((point) => point.v ?? 0)));
  const xScale = scaleTime({ domain, range: [0, innerWidth] });
  const yScale = scaleLinear({ domain: [0, max || 1], range: [innerHeight, 0], nice: true });
  const defined = (point: ChartPoint) => point.v !== null;
  const formatTick = tickFormatter(domain);
  return (
    <svg width={width} height={height} aria-hidden="true">
      <Group left={MARGIN.left} top={MARGIN.top}>
        {yScale.ticks(3).map((tick) => (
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
          numTicks={3}
          tickFormat={(value) => formatValue(value as number)}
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
          <g key={line.label} data-series={line.label}>
            {area && (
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
              strokeWidth={1.75}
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
      </Group>
    </svg>
  );
}
