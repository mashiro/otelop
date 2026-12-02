import { useState, useEffect, useRef } from "react";
import { useParentSize } from "@visx/responsive";
import { ChevronDown, ChevronRight, CircleAlert, Search, Link2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { traceServiceColors, traceTimeline, type TimelineRange } from "./trace-timeline";
import {
  buildTree,
  spanPath,
  matchingSpanIds,
  toNsOffset,
  visibleSpans as computeVisibleSpans,
} from "./span-tree";
import { Button } from "@/components/ui/button";
import { SpanRowButton } from "@/components/ui/span-row-button";
import { Toggle } from "@/components/ui/toggle";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDuration, createDurationFormatter } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { TraceData, SpanData } from "@/types/telemetry";

const ERROR_COLOR = "var(--destructive)";

interface Props {
  trace: TraceData;
  onSelectSpan: (span: SpanData) => void;
  onOpenLinks?: (span: SpanData) => void;
  selectedSpan: SpanData | null;
  // A request from outside (the trace's map) to show a span's row, counted so
  // that asking again for the span already selected shows it again. It is
  // acted on when that span is the selected one, which the router makes it a
  // render later.
  reveal?: { spanId: string; count: number };
  range?: TimelineRange;
}

export function SpanWaterfall(props: Props) {
  const { parentRef, width } = useParentSize();
  // Hidden behind another tab the waterfall measures no width. It keeps the
  // last one, so its collapsed spans and search are there when it returns.
  const [shownWidth, setShownWidth] = useState(0);
  if (width > 0 && width !== shownWidth) setShownWidth(width);

  return (
    <div ref={parentRef} className="h-full">
      {shownWidth > 0 && <WaterfallInner key={props.trace.traceId} {...props} width={shownWidth} />}
    </div>
  );
}

function WaterfallInner({
  trace,
  onSelectSpan,
  onOpenLinks,
  selectedSpan,
  reveal,
  width,
  range = [0, 100],
}: Props & { width: number }) {
  const selectedRowRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    selectedRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedSpan?.spanId, reveal?.count]);
  const flatSpans = buildTree(trace.spans);
  const [hoveredSpanId, setHoveredSpanId] = useState<string | null>(null);
  const selectedId = selectedSpan?.spanId;
  const [search, setSearch] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const revealed = reveal && reveal.spanId === selectedId ? reveal.count : undefined;
  const [collapse, setCollapse] = useState(() => ({
    selectedId,
    revealed,
    collapsed: new Set<string>(),
  }));
  let collapsedSet = collapse.collapsed;
  if (
    collapse.selectedId !== selectedId ||
    (revealed !== undefined && collapse.revealed !== revealed)
  ) {
    // A selection made elsewhere (the trace's map, a link) must have a row:
    // a filter left behind that hides it gives way. Filtering afterwards
    // still narrows the list around a selection.
    const shown = matchingSpanIds(trace.spans, { query: search, errorsOnly });
    if (selectedId && shown && !shown.has(selectedId)) {
      setSearch("");
      setErrorsOnly(false);
    }
    collapsedSet = new Set(collapsedSet);
    for (const id of spanPath(trace.spans, selectedId)) {
      if (id !== selectedId) collapsedSet.delete(id);
    }
    setCollapse({ selectedId, revealed: revealed ?? collapse.revealed, collapsed: collapsedSet });
  }
  const setCollapsedSet = (collapsed: Set<string>) => setCollapse({ ...collapse, collapsed });
  const matchingIds = matchingSpanIds(trace.spans, { query: search, errorsOnly });
  const visibleSpans = computeVisibleSpans(flatSpans, collapsedSet, matchingIds);
  const serviceColorMap = traceServiceColors(trace.spans);
  const { start: baseNs, duration: totalNs } = traceTimeline(trace);
  const viewStart = (totalNs * range[0]) / 100;
  const viewEnd = (totalNs * range[1]) / 100;
  const viewDuration = Math.max(1, viewEnd - viewStart);
  const formatTick = createDurationFormatter(Math.min(viewDuration, totalNs));
  const labelWidth = Math.min(260, Math.max(150, width * 0.27));
  const serviceWidth = width < 650 ? 100 : 140;
  const timelineWidth = Math.max(0, width - labelWidth - serviceWidth - 24);
  const tickCount = Math.min(5, Math.max(1, Math.floor(timelineWidth / 100)));
  const gridTemplateColumns = `${labelWidth}px ${serviceWidth}px minmax(0, 1fr)`;
  const allCollapsed = flatSpans
    .filter((row) => row.hasChildren)
    .every((row) => collapsedSet.has(row.span.spanId));

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label="Trace waterfall">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div className="relative w-48">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Find span"
            placeholder="Find span…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-7"
          />
        </div>
        <Toggle variant="outline" size="sm" pressed={errorsOnly} onPressedChange={setErrorsOnly}>
          <CircleAlert data-icon="inline-start" />
          Errors only
        </Toggle>
        <Button
          size="sm"
          variant="ghost"
          disabled={matchingIds !== null}
          onClick={() => {
            setCollapsedSet(
              allCollapsed
                ? new Set()
                : new Set(flatSpans.filter((row) => row.hasChildren).map((row) => row.span.spanId)),
            );
          }}
        >
          {allCollapsed ? "Expand all" : "Collapse all"}
        </Button>
        {matchingIds && (
          <span className="text-xs text-muted-foreground">
            {visibleSpans.length} of {flatSpans.length} spans · including parents
          </span>
        )}
      </div>
      <div
        className="grid h-9 shrink-0 border-b border-border text-2xs text-muted-foreground"
        style={{ gridTemplateColumns }}
      >
        <span className="flex items-center px-2 text-xs font-medium">Operation / Span</span>
        <span className="flex items-center border-x border-border px-3 text-xs font-medium">
          Service
        </span>
        <div className="relative mx-3 font-mono">
          {Array.from({ length: tickCount + 1 }, (_, i) => (
            <div
              key={i}
              className="absolute inset-y-0"
              style={{ left: `${(i / tickCount) * 100}%` }}
            >
              <span
                className={cn(
                  "absolute bottom-0 h-2 border-l border-border",
                  i === tickCount && "-translate-x-full",
                )}
              />
              <span
                className={cn(
                  "absolute top-1 px-1 font-mono whitespace-nowrap",
                  i === tickCount
                    ? "-translate-x-full"
                    : i === 0
                      ? "translate-x-0"
                      : "-translate-x-1/2",
                )}
              >
                {formatTick(viewStart + (viewDuration * i) / tickCount)}
              </span>
            </div>
          ))}
          {Array.from({ length: tickCount }, (_, i) => (
            <span
              key={i}
              className="absolute bottom-0 h-1 border-l border-border"
              style={{ left: `${((i + 0.5) / tickCount) * 100}%` }}
            />
          ))}
        </div>
      </div>
      {visibleSpans.length === 0 && (
        <p className="p-4 text-sm text-muted-foreground">No matching spans.</p>
      )}
      <ScrollArea className="min-h-0 flex-1" aria-label="Span rows">
        <div className="grid min-h-full" style={{ gridTemplateColumns }}>
          <ScrollAreaPrimitive.Root className="relative flex min-w-0 flex-col">
            <ScrollAreaPrimitive.Viewport
              aria-label="Span tree"
              className="flex-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ScrollAreaPrimitive.Content className="w-max min-w-full! pb-3">
                {visibleSpans.map(({ span, depth, hasChildren }) => {
                  const isSelected = selectedSpan?.spanId === span.spanId;
                  const isError = span.statusCode === "Error";
                  const color = isError ? ERROR_COLOR : serviceColorMap.get(span.serviceName)!;
                  const indent = depth * 16;
                  return (
                    <div
                      key={span.spanId}
                      className="relative h-8"
                      onMouseEnter={() => setHoveredSpanId(span.spanId)}
                      onMouseLeave={() => setHoveredSpanId(null)}
                    >
                      {depth > 0 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 w-px opacity-15"
                          style={{ left: 20 + (depth - 1) * 16, background: color }}
                        />
                      )}
                      <Tooltip>
                        <TooltipTrigger
                          aria-label={`${span.name}, ${span.serviceName}, ${formatDuration(span.duration)}${isError ? ", Error" : ""}`}
                          aria-pressed={isSelected}
                          onClick={() => onSelectSpan(span)}
                          render={
                            <SpanRowButton
                              variant="tree"
                              hovered={hoveredSpanId === span.spanId}
                              reserveLinks={span.linkCount > 0}
                              style={{
                                paddingLeft: 36 + indent,
                                background: isSelected
                                  ? "color-mix(in oklch, var(--trace) 10%, transparent)"
                                  : undefined,
                              }}
                            />
                          }
                        >
                          <span
                            className={cn(
                              "whitespace-nowrap text-xs select-none",
                              !isSelected && "text-foreground/80",
                            )}
                          >
                            {span.name}
                          </span>
                          {isError && (
                            <CircleAlert
                              aria-label="Error"
                              className="size-3.5 shrink-0 text-destructive"
                            />
                          )}
                        </TooltipTrigger>
                        <TooltipContent>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="break-words">{span.name}</span>
                            <span className="break-words text-muted-foreground">
                              {span.serviceName}
                            </span>
                          </span>
                        </TooltipContent>
                      </Tooltip>
                      {span.linkCount > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="absolute right-1 top-0 h-8"
                          aria-label={`Links for ${span.name} (${span.linkCount})`}
                          onClick={() => (onOpenLinks ?? onSelectSpan)(span)}
                        >
                          <Link2 />
                          {span.linkCount}
                        </Button>
                      )}
                      {hasChildren && (
                        <Button
                          variant="ghost-toggle"
                          size="icon-xs"
                          className="absolute top-1"
                          style={{ left: 8 + indent }}
                          aria-label={`${!matchingIds && collapsedSet.has(span.spanId) ? "Expand" : "Collapse"} ${span.name}`}
                          aria-expanded={matchingIds !== null || !collapsedSet.has(span.spanId)}
                          disabled={matchingIds !== null}
                          onClick={() => {
                            const next = new Set(collapsedSet);
                            if (next.has(span.spanId)) next.delete(span.spanId);
                            else next.add(span.spanId);
                            setCollapsedSet(next);
                          }}
                        >
                          {!matchingIds && collapsedSet.has(span.spanId) ? (
                            <ChevronRight />
                          ) : (
                            <ChevronDown />
                          )}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </ScrollAreaPrimitive.Content>
            </ScrollAreaPrimitive.Viewport>
            <ScrollBar orientation="horizontal" className="sticky! bottom-0 -mt-2.5 shrink-0" />
          </ScrollAreaPrimitive.Root>
          <div className="min-w-0 border-x border-border pb-3" aria-label="Span services">
            {visibleSpans.map(({ span }) => (
              <Tooltip key={span.spanId}>
                <TooltipTrigger
                  aria-label={`${span.name} service ${span.serviceName}`}
                  onClick={() => onSelectSpan(span)}
                  onMouseEnter={() => setHoveredSpanId(span.spanId)}
                  onMouseLeave={() => setHoveredSpanId(null)}
                  render={
                    <SpanRowButton
                      variant="service"
                      hovered={hoveredSpanId === span.spanId}
                      selected={selectedSpan?.spanId === span.spanId}
                    />
                  }
                >
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: serviceColorMap.get(span.serviceName) }}
                  />
                  <span className="truncate">{span.serviceName || "unknown"}</span>
                </TooltipTrigger>
                <TooltipContent>{span.serviceName || "unknown"}</TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div className="relative min-w-0 bg-muted/20 pb-3" aria-label="Span timeline">
            <div className="pointer-events-none absolute inset-y-0 inset-x-3" aria-hidden="true">
              {Array.from({ length: tickCount + 1 }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    "absolute inset-y-0 border-l border-border",
                    i === tickCount && "-translate-x-full",
                  )}
                  style={{ left: `${(i / tickCount) * 100}%` }}
                />
              ))}
            </div>
            {visibleSpans.map(({ span }) => {
              const isSelected = selectedSpan?.spanId === span.spanId;
              const isError = span.statusCode === "Error";
              const color = isError ? ERROR_COLOR : serviceColorMap.get(span.serviceName)!;
              const offset = toNsOffset(span.startEpochNs, baseNs);
              const spanEnd = offset + Math.max(0, span.duration);
              const intersects = spanEnd >= viewStart && offset <= viewEnd;
              const start = Math.max(0, Math.min(100, ((offset - viewStart) / viewDuration) * 100));
              const duration = Math.max(
                0,
                Math.min(
                  100 - start,
                  ((Math.min(spanEnd, viewEnd) - Math.max(offset, viewStart)) / viewDuration) * 100,
                ),
              );
              const durationLabel = formatDuration(span.duration);
              const barWidth = Math.max(3, (timelineWidth * duration) / 100);
              const barStart = Math.min(timelineWidth - 3, (timelineWidth * start) / 100);
              const labelInside = barWidth > 50;
              const labelOnLeft = !labelInside && barStart + barWidth / 2 > timelineWidth / 2;
              const durationLeft = labelInside
                ? barStart + barWidth / 2
                : labelOnLeft
                  ? barStart - 4
                  : barStart + barWidth + 4;

              return (
                <button
                  key={span.spanId}
                  type="button"
                  ref={isSelected ? selectedRowRef : undefined}
                  aria-label={`${span.name} timeline`}
                  onMouseEnter={() => setHoveredSpanId(span.spanId)}
                  onMouseLeave={() => setHoveredSpanId(null)}
                  aria-pressed={isSelected}
                  onClick={() => onSelectSpan(span)}
                  className={cn(
                    "relative block h-8 w-full cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    hoveredSpanId === span.spanId && "bg-trace/5",
                  )}
                  style={{
                    background: isSelected
                      ? "color-mix(in oklch, var(--trace) 10%, transparent)"
                      : undefined,
                  }}
                >
                  {intersects && (
                    <span className="absolute inset-y-0 inset-x-3 overflow-hidden">
                      <span
                        className="absolute top-1/2 h-4 -translate-y-1/2 rounded-xs"
                        style={{
                          left: `min(${start}%, calc(100% - 3px))`,
                          width: `max(3px, ${duration}%)`,
                          background: `linear-gradient(to right, color-mix(in oklch, ${color} 90%, transparent), color-mix(in oklch, ${color} 60%, transparent))`,
                        }}
                      />
                      <span
                        className={cn(
                          "absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-center font-mono text-3xs font-medium tabular-nums",
                          labelInside ? "text-white/90" : "text-muted-foreground",
                          labelInside
                            ? "-translate-x-1/2"
                            : labelOnLeft
                              ? "-translate-x-full"
                              : "translate-x-0",
                        )}
                        style={{ left: durationLeft }}
                      >
                        {durationLabel}
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
