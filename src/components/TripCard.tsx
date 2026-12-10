import { useState } from "react";
import {
  Bus,
  ChevronDown,
  Footprints,
  Repeat,
  Clock,
  Moon,
  Undo2,
  Map as MapIcon,
} from "lucide-react";
import { formatMiles, formatMinutes, type BusSegment, type Trip } from "@/lib/trips";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

function LineBadge({ seg, className }: { seg: BusSegment; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-9 items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-xs font-bold",
        className,
      )}
      style={{ backgroundColor: seg.color, color: seg.textColor }}
    >
      {seg.lineShort}
    </span>
  );
}

const clock = (ms: number) =>
  new Date(ms).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  });

/** One-line summary following the playbook: route, board at, get off at, walk. */
function headline(trip: Trip) {
  const buses = trip.segments.filter((s): s is BusSegment => s.type === "bus");
  const first = buses[0];
  const last = buses[buses.length - 1];
  if (!first || !last) return "Walk to your destination";
  const names = buses.map((b) => b.lineName).join(" → ");
  return `Take ${names} from ${first.fromStop} to ${last.toStop}`;
}

export function TripTimeline({ trip }: { trip: Trip }) {
  const total = trip.segments.reduce((a, s) => a + s.seconds, 0) || 1;
  return (
    <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
      {trip.segments.map((s, i) => (
        <div
          key={i}
          className={cn("h-full rounded-full", s.type === "walk" && "bg-walk-stripe")}
          style={{
            flexGrow: Math.max(s.seconds / total, 0.04),
            ...(s.type === "bus" ? { backgroundColor: s.color } : {}),
          }}
        />
      ))}
    </div>
  );
}

export function TripCard({
  trip,
  rank,
  selected,
  onSelect,
  onShowMap,
  onFocusMeet,
}: {
  trip: Trip;
  rank: number;
  selected: boolean;
  onSelect: () => void;
  /** Phones: the map sits below every card, so offer a jump to it. */
  onShowMap?: () => void;
  /** Zoom the map to the "meet it one stop back" walk. */
  onFocusMeet?: () => void;
}) {
  const [open, setOpen] = useState(rank === 0);

  return (
    <article
      className={cn(
        "animate-rise overflow-hidden rounded-2xl border bg-card shadow-[var(--shadow-card)] transition",
        selected ? "border-primary ring-2 ring-primary/20" : "hover:border-primary/40",
      )}
      style={{ animationDelay: `${rank * 60}ms` }}
    >
      <Button
        variant="ghost"
        type="button"
        onClick={onSelect}
        className="block h-auto w-full whitespace-normal rounded-none p-4 text-left hover:bg-transparent"
      >
        <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
            {(trip.labels ?? []).map((label) => (
              <span
                key={label}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-bold uppercase",
                  label === "Recommended"
                    ? "bg-signage text-signage-foreground"
                    : "bg-secondary text-secondary-foreground",
                )}
              >
                {label}
              </span>
            ))}
          </div>
          <span
            className={cn(
              "rounded-md px-2 py-0.5 text-xs font-bold",
              trip.free ? "bg-free text-free-foreground" : "border border-border text-foreground",
            )}
          >
            {trip.fareText}
          </span>
        </div>

        {trip.outsideCata && (
          <p className="mb-2 text-sm font-bold text-accent-foreground">Outside CATA service</p>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="font-signage text-3xl leading-none tabular">
              {formatMinutes(trip.totalSeconds)}
            </div>
            {trip.startMs != null && trip.endMs != null ? (
              <div className="mt-1 font-mono text-xs text-muted-foreground">
                <div>
                  Depart <strong className="text-foreground">{clock(trip.startMs)}</strong>
                </div>
                <div>
                  Arrive <strong className="text-foreground">{clock(trip.endMs)}</strong> (scheduled
                  · Eastern)
                </div>
              </div>
            ) : (
              <div className="mt-1 font-mono text-xs text-muted-foreground">
                Depart {trip.departText ?? "unavailable"} · arrive{" "}
                {trip.arriveText ?? "unavailable"} (scheduled)
              </div>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            {trip.segments
              .filter((s): s is BusSegment => s.type === "bus")
              .map((b, i) => (
                <LineBadge key={i} seg={b} />
              ))}
          </div>
        </div>

        <p className="mt-3 text-sm font-medium leading-snug">{headline(trip)}</p>

        {trip.lastBus && (
          <p className="mt-2 flex items-center gap-1.5 rounded-md bg-accent/20 px-2 py-1 text-xs font-bold">
            <Moon className="size-3.5" /> Last{" "}
            {trip.segments.find((s): s is BusSegment => s.type === "bus")?.lineName ?? "bus"}{" "}
            tonight. Don't miss it.
          </p>
        )}

        {trip.meetEarlier && (
          <div
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onFocusMeet?.();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                onFocusMeet?.();
              }
            }}
            className="mt-2 cursor-pointer rounded-lg border border-walk/40 bg-walk-soft p-2 text-xs text-walk hover:border-walk"
          >
            <div className="flex items-center gap-1.5 font-bold">
              <Undo2 className="size-3.5" /> Skip the wait: meet the bus one stop back
            </div>
            <p className="mt-0.5 text-foreground">
              Leave at <strong>{time(trip.meetEarlier.leaveMs)}</strong>, walk{" "}
              {formatMinutes(trip.meetEarlier.walkSeconds)} (
              {formatMiles(trip.meetEarlier.walkMeters)}) to{" "}
              <strong>{trip.meetEarlier.stopName}</strong>, arrive{" "}
              {time(trip.meetEarlier.reachStopMs)}. The {trip.meetEarlier.lineShort} gets there at{" "}
              <strong>{time(trip.meetEarlier.busMs)}</strong>,{" "}
              {Math.round((trip.meetEarlier.originalBusMs - trip.meetEarlier.busMs) / 60000)} min
              before it reaches {trip.meetEarlier.originalStop}. Same bus, same arrival.{" "}
              <span className="font-semibold text-walk underline">Show this walk on the map</span>
            </p>
          </div>
        )}

        {trip.laterDepartures.length > 0 && (
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            Later buses: {trip.laterDepartures.join(", ")}
          </p>
        )}

        <div className="mt-3">
          <TripTimeline trip={trip} />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-walk-soft px-2 py-1.5 text-walk">
            <div className="flex items-center gap-1 font-bold">
              <Footprints className="size-3.5" /> Walking
            </div>
            <div className="mt-0.5 font-mono font-bold tabular">
              {formatMinutes(trip.walkSeconds)} · {formatMiles(trip.walkMeters)}
            </div>
          </div>
          <div className="rounded-lg bg-muted px-2 py-1.5">
            <div className="flex items-center gap-1 font-bold text-muted-foreground">
              <Bus className="size-3.5" /> On the bus
            </div>
            <div className="mt-0.5 font-mono font-bold tabular">
              {trip.busRides > 0 ? formatMinutes(trip.busSeconds) : "None"}
            </div>
          </div>
          <div className="rounded-lg bg-muted px-2 py-1.5">
            <div className="flex items-center gap-1 font-bold text-muted-foreground">
              <Repeat className="size-3.5" /> Transfers
            </div>
            <div className="mt-0.5 font-mono font-bold tabular">{trip.transfers}</div>
          </div>
          <div className="rounded-lg bg-muted px-2 py-1.5">
            <div className="flex items-center gap-1 font-bold text-muted-foreground">
              <Clock className="size-3.5" /> Waiting
            </div>
            <div className="mt-0.5 font-mono font-bold tabular">
              {trip.waitSeconds > 0 ? formatMinutes(trip.waitSeconds) : "0 min"}
            </div>
          </div>
        </div>
      </Button>

      {onShowMap && (
        <Button
          variant="ghost"
          type="button"
          onClick={onShowMap}
          className="flex h-auto w-full items-center justify-center gap-1.5 rounded-none border-t px-4 py-2 text-xs font-semibold uppercase text-primary hover:bg-muted lg:hidden"
        >
          <MapIcon className="size-4" /> Show on map
        </Button>
      )}
      <Button
        variant="ghost"
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-auto w-full items-center justify-between rounded-none border-t px-4 py-2 text-xs font-semibold uppercase text-muted-foreground hover:bg-muted"
        aria-expanded={open}
      >
        Step by step
        <ChevronDown className={cn("size-4 transition", open && "rotate-180")} />
      </Button>

      {open && (
        <ol className="space-y-0 px-4 pb-4">
          {trip.segments.map((s, i) => {
            const next = trip.segments[i + 1];
            const isLast = i === trip.segments.length - 1;
            if (s.type === "walk") {
              const to =
                next?.type === "bus"
                  ? next.fromStop
                  : isLast
                    ? "your destination"
                    : "the next stop";
              return (
                <li key={i} className="relative flex gap-3 py-2">
                  <div className="flex w-8 flex-col items-center">
                    <span className="flex size-8 items-center justify-center rounded-full bg-walk text-walk-foreground">
                      <Footprints className="size-4" />
                    </span>
                    {!isLast && <span className="mt-1 w-1 flex-1 rounded-full bg-walk-stripe" />}
                  </div>
                  <div className="flex-1 pt-1">
                    <div className="text-sm font-semibold">
                      Walk {formatMinutes(s.seconds)}{" "}
                      <span className="text-walk">· {formatMiles(s.meters)}</span>
                    </div>
                    <div className="text-sm text-muted-foreground">to {to}</div>
                    {s.instructions.length > 0 && (
                      <details className="mt-1 text-xs text-muted-foreground">
                        <summary className="cursor-pointer select-none">Walking directions</summary>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {s.instructions.map((ins, j) => (
                            <li key={j}>{ins}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </li>
              );
            }
            return (
              <li key={i} className="relative flex gap-3 py-2">
                <div className="flex w-8 flex-col items-center">
                  <span
                    className="flex size-8 items-center justify-center rounded-full"
                    style={{ backgroundColor: s.color, color: s.textColor }}
                  >
                    <Bus className="size-4" />
                  </span>
                  {!isLast && (
                    <span
                      className="mt-1 w-1 flex-1 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                  )}
                </div>
                <div className="flex-1 pt-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <LineBadge seg={s} /> {s.lineName}
                    {s.headsign && (
                      <span className="font-normal text-muted-foreground">toward {s.headsign}</span>
                    )}
                  </div>
                  <div className="mt-1 text-sm">
                    Board at <strong>{s.fromStop}</strong>
                    {s.departText && (
                      <span className="font-mono text-muted-foreground"> · {s.departText}</span>
                    )}
                  </div>
                  <div className="text-sm">
                    Get off at <strong>{s.toStop}</strong>
                    {s.arriveText && (
                      <span className="font-mono text-muted-foreground"> · {s.arriveText}</span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {s.stopCount} {s.stopCount === 1 ? "stop" : "stops"} ·{" "}
                    {formatMinutes(s.seconds)} ride
                    {s.lineUrl && (
                      <>
                        {" · "}
                        <a
                          href={s.lineUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline hover:text-primary"
                        >
                          Route map
                        </a>
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </article>
  );
}
