import { createFileRoute, Link } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowDownUp,
  Bus,
  Car,
  CloudSnow,
  Moon,
  Undo2,
  Footprints,
  Info,
  Loader2,
  LogOut,
  Phone,
  Radio,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { PlaceInput } from "@/components/PlaceInput";
import { TripCard } from "@/components/TripCard";
import { planTrip, type PlaceRef, type PlanResult } from "@/lib/transit.functions";
import {
  NICKNAMES,
  QUICK_PICKS,
  LINKS,
  tripTips,
  REDUCED_SERVICE_NOTICE,
  LITE_SERVICE_NOTICE,
  rideshareLinks,
  ARRIVE_BUFFER_MINUTES,
  weatherAt,
} from "@/lib/cata";
import { formatMinutes } from "@/lib/trips";
import { cn } from "@/lib/utils";

const TripMap = lazy(() => import("@/components/TripMap"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Route Cause: The Bus Stop Buddy — best CATA bus routes" },
      {
        name: "description",
        content:
          "Compare scheduled CATA buses and walking around Penn State and State College, including waits, arrival times, fares and holiday service.",
      },
      { property: "og:title", content: "Route Cause: The Bus Stop Buddy — best CATA bus routes" },
      {
        property: "og:description",
        content:
          "Compare scheduled CATA buses and walking around Penn State and State College, including waits, arrival times, fares and holiday service.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const { user, loading, signOut } = useAuth();

  return (
    <div className="min-h-screen">
      <header className="bg-signage-gradient text-signage-foreground">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Bus className="size-5" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-signage text-xl tracking-wide">
                Route <span className="text-accent">Cause</span>
              </span>
              <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] opacity-80">
                The Bus Stop Buddy
              </span>
            </span>
          </Link>
          {user && (
            <button
              onClick={() => signOut()}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm opacity-80 hover:opacity-100"
            >
              <LogOut className="size-4" /> Sign out
            </button>
          )}
        </div>
      </header>

      {loading ? (
        <div className="flex h-[60vh] items-center justify-center text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : user ? (
        <Planner />
      ) : (
        <Welcome />
      )}
    </div>
  );
}

function Welcome() {
  return (
    <main>
      <section className="bg-signage-gradient text-signage-foreground">
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-10 md:pb-24 md:pt-16">
          <p className="mb-3 font-mono text-xs uppercase tracking-[0.2em] text-accent">
            CATA · Penn State · State College
          </p>
          <h1 className="font-signage max-w-3xl text-5xl leading-[0.95] md:text-7xl">
            Ride the bus.
            <br />
            <span className="text-accent">Know the walk.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg opacity-85">
            Compare buses and walking around town — with arrival times, fares, and every minute of
            walking spelled out, not buried.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild variant="accent" size="lg" className="h-12 px-6 text-base">
              <Link to="/auth">Sign in to plan a trip</Link>
            </Button>
          </div>
        </div>
      </section>
      <section className="mx-auto grid max-w-7xl gap-4 px-4 py-10 md:grid-cols-3">
        {[
          {
            icon: Bus,
            title: "Arrive sooner",
            body: "Compare door-to-door travel, including the wait for your first bus.",
          },
          {
            icon: Footprints,
            title: "Walking, honestly",
            body: "Every trip shows walking time and distance up front — and we'll tell you when just walking is faster.",
          },
          {
            icon: Radio,
            title: "Real CATA schedules",
            body: "Scheduled times from CATA, plus how to check live arrivals: the Penn State Go app or texting CATA your stop number.",
          },
        ].map((f) => (
          <div key={f.title} className="rounded-2xl border bg-card p-5 shadow-[var(--shadow-card)]">
            <f.icon className="size-6 text-primary" />
            <h2 className="mt-3 text-lg font-bold">{f.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{f.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}

type Timing = "now" | "depart" | "arrive";

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Planner() {
  const plan = useServerFn(planTrip);
  const [origin, setOrigin] = useState<PlaceRef | null>(null);
  const [destination, setDestination] = useState<PlaceRef | null>(null);
  const [timing, setTiming] = useState<Timing>("now");
  const [timeValue, setTimeValue] = useState("");
  const [buffer, setBuffer] = useState(true);
  const [result, setResult] = useState<PlanResult | null>(null);
  const [searchedFor, setSearchedFor] = useState<{
    o: string;
    d: string;
    when: Date;
    deadline: Date | null;
  } | null>(null);
  const [selected, setSelected] = useState(0);
  const [focusMeet, setFocusMeet] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    if (!origin || !destination) {
      setError("Pick where you're starting and where you're going.");
      return;
    }
    setBusy(true);
    setError(null);
    const chosen = timing === "now" || !timeValue ? new Date() : new Date(timeValue);
    // Arrive-by: aim 10 minutes early so a class, exam or pickup isn't cut close.
    const when =
      timing === "arrive" && buffer
        ? new Date(chosen.getTime() - ARRIVE_BUFFER_MINUTES * 60000)
        : chosen;
    try {
      const weather = await weatherAt(when.getTime());
      const r = await plan({
        data: {
          origin,
          destination,
          timing,
          time: when.toISOString(),
          weather,
        },
      });
      setResult(r);
      setSearchedFor({
        o: origin.label,
        d: destination.label,
        when,
        deadline: timing === "arrive" && buffer ? chosen : null,
      });
      setSelected(0);
      setFocusMeet(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong finding trips.");
    } finally {
      setBusy(false);
    }
  };

  const selectedTrip = result?.trips[selected];

  const planReturn = () => {
    if (!origin || !destination) return;
    setOrigin(destination);
    setDestination(origin);
    setTiming("depart");
    const back = (selectedTrip?.endMs ?? Date.now()) + 2 * 60 * 60000;
    setTimeValue(toLocalInput(new Date(back)));
    setResult(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const rides =
    result && searchedFor
      ? rideshareLinks({
          pickup: result.rideshare.pickup,
          dropoff: result.rideshare.dropoff,
          pickupLabel: searchedFor.o,
          dropoffLabel: searchedFor.d,
          pickupIsMyLocation: searchedFor.o === "My location",
        })
      : null;
  const showWalk = selectedTrip?.busRides === 0;

  const tips = useMemo(
    () =>
      searchedFor
        ? tripTips({
            trip: selectedTrip,
            originLabel: searchedFor.o,
            destinationLabel: searchedFor.d,
            when: searchedFor.when,
          })
        : [],
    [searchedFor, selectedTrip],
  );

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,440px)_1fr]">
      <div className="space-y-5">
        <section className="rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)]">
          <div className="relative space-y-3">
            <PlaceInput
              label="From"
              marker="A"
              value={origin}
              onChange={setOrigin}
              placeholder="Dorm, apartment, or 'HUB'"
              allowLocate
            />
            <button
              type="button"
              onClick={() => {
                setOrigin(destination);
                setDestination(origin);
              }}
              className="absolute right-12 top-[58px] z-10 flex size-8 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-[var(--shadow-card)] hover:text-primary"
              aria-label="Swap start and destination"
            >
              <ArrowDownUp className="size-4" />
            </button>
            <PlaceInput
              label="To"
              marker="B"
              value={destination}
              onChange={setDestination}
              placeholder="Where to? Try 'BJC' or 'downtown'"
            />
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {QUICK_PICKS.map((k) => {
              const n = NICKNAMES.find((x) => x.names.includes(k));
              if (!n) return null;
              return (
                <Button
                  key={k}
                  type="button"
                  size="sm"
                  variant="chip"
                  onClick={() => setDestination({ label: n.label, address: n.query })}
                >
                  {n.label.replace(/ \(.*\)/, "")}
                </Button>
              );
            })}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 text-sm font-semibold">
            {(["now", "depart", "arrive"] as Timing[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTiming(t);
                  if (t !== "now" && !timeValue)
                    setTimeValue(toLocalInput(new Date(Date.now() + 15 * 60000)));
                }}
                className={cn(
                  "rounded-lg py-2",
                  timing === t ? "bg-card shadow-[var(--shadow-card)]" : "text-muted-foreground",
                )}
              >
                {t === "now" ? "Leave now" : t === "depart" ? "Depart at" : "Arrive by"}
              </button>
            ))}
          </div>
          {timing === "arrive" && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={buffer}
                onChange={(e) => setBuffer(e.target.checked)}
                className="size-4 accent-primary"
              />
              Get me there {ARRIVE_BUFFER_MINUTES} min early (class, exam, pickup)
            </label>
          )}
          {timing !== "now" && (
            <input
              type="datetime-local"
              value={timeValue}
              onChange={(e) => setTimeValue(e.target.value)}
              className="mt-2 h-11 w-full rounded-xl border border-input bg-card px-3 font-mono text-sm"
              aria-label="Trip time"
            />
          )}

          <Button
            variant="accent"
            size="lg"
            className="mt-4 h-12 w-full text-base"
            onClick={search}
            disabled={busy}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Bus />} Find bus routes
          </Button>
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        </section>

        {result && (
          <section className="space-y-3" aria-live="polite">
            {result.holiday && (
              <div className="border-l-4 border-accent bg-accent/15 p-3 text-sm font-bold">
                No CATA bus service on {result.holiday}
              </div>
            )}
            {result.serviceNote && (
              <p className="border-l-4 border-accent bg-accent/15 p-3 text-sm font-bold">
                {result.serviceNote}
              </p>
            )}
            {result.liteService && (
              <p className="border-l-4 border-accent bg-accent/15 p-3 text-sm">
                {LITE_SERVICE_NOTICE}
              </p>
            )}
            {result.reducedService && (
              <p className="border-l-4 border-accent bg-accent/15 p-3 text-sm">
                {REDUCED_SERVICE_NOTICE}
              </p>
            )}
            {searchedFor?.deadline && (
              <p className="border-l-4 border-primary bg-card p-3 text-sm">
                Aiming to arrive by{" "}
                <strong>
                  {searchedFor.when.toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </strong>
                , {ARRIVE_BUFFER_MINUTES} min before your{" "}
                {searchedFor.deadline.toLocaleTimeString("en-US", {
                  hour: "numeric",
                  minute: "2-digit",
                })}{" "}
                deadline.
              </p>
            )}
            {result.weather?.bad && (
              <div className="flex gap-3 rounded-xl border border-primary/30 bg-card p-3 text-sm">
                <CloudSnow className="mt-0.5 size-4 shrink-0 text-primary" />
                <p>
                  <strong>
                    {result.weather.tempF}°F, {result.weather.summary}
                  </strong>{" "}
                  around then. Long walks only win if they're actually faster than the bus.
                </p>
              </div>
            )}
            {result.serviceOver && (
              <div className="flex gap-3 rounded-2xl border border-accent bg-accent/15 p-4 text-sm">
                <Moon className="mt-0.5 size-5 shrink-0" />
                <div>
                  <p className="font-bold">Buses are done for tonight.</p>
                  <p className="mt-1">
                    {result.serviceOver.nextBusMs ? (
                      <>
                        The next bus for this trip isn't until{" "}
                        <strong>
                          {new Date(result.serviceOver.nextBusMs).toLocaleString("en-US", {
                            weekday: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </strong>
                        .{" "}
                      </>
                    ) : null}
                    Penn State's{" "}
                    <a
                      className="underline"
                      href={LINKS.lyftPrograms}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Ride Smart by Lyft
                    </a>{" "}
                    ($10 credits, downtown → campus, 2–7 a.m.),{" "}
                    <a className="underline" href={LINKS.catago} target="_blank" rel="noreferrer">
                      CATAGO!
                    </a>
                    , or the Uber/Lyft buttons below can get you there now.
                  </p>
                </div>
              </div>
            )}
            {result.outsideCata && (
              <p className="border-l-4 border-accent bg-accent/15 p-3 text-sm">
                <strong>Outside CATA service</strong> · CATA fares do not apply to other carriers or
                destinations outside Centre County. For intercity trips, Fullington Trailways serves
                State College, or use Uber/Lyft below.
              </p>
            )}
            {result.emptyReason === "short-walk" && (
              <p className="border-l-4 border-walk bg-walk-soft p-3 text-sm font-bold">
                Walking is the best way for this trip.
              </p>
            )}
            {result.emptyReason === "no-service" && (
              <div className="rounded-2xl border bg-card p-5 text-sm">
                <p className="font-bold">No scheduled bus options returned for that time.</p>
                <p className="mt-1 text-muted-foreground">
                  Check{" "}
                  <a className="underline" href={LINKS.alerts} target="_blank" rel="noreferrer">
                    CATA rider alerts
                  </a>{" "}
                  or try another time. CATAGO! or Penn State’s Ride Smart by Lyft may be
                  alternatives.
                </p>
              </div>
            )}
            {result.trips.length > 0 &&
              !result.trips.some((t) => t.labels?.includes("Recommended")) && (
                <p className="border-l-4 border-accent bg-accent/15 p-3 text-sm">
                  <strong>No great bus or walking option for this trip.</strong>{" "}
                  {result.rideshare.driveSeconds
                    ? `It's about a ${formatMinutes(result.rideshare.driveSeconds)} drive. `
                    : ""}
                  Uber or Lyft (below) is probably your best bet.
                </p>
              )}
            {result.nextBusMs && !result.serviceOver && (
              <p className="text-xs text-muted-foreground">
                The next bus option (
                {new Date(result.nextBusMs).toLocaleString("en-US", {
                  timeZone: "America/New_York",
                  weekday: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}
                ) is hours away, so it&apos;s hidden.
              </p>
            )}
            {result.trips.map((t, i) => (
              <TripCard
                key={t.id}
                trip={t}
                rank={i}
                selected={selected === i}
                onSelect={() => {
                  setSelected(i);
                  setFocusMeet(0);
                }}
                onFocusMeet={() => {
                  setSelected(i);
                  setFocusMeet(Date.now());
                  if (window.innerWidth < 1024)
                    document
                      .getElementById("trip-map")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                onShowMap={() => {
                  setSelected(i);
                  document
                    .getElementById("trip-map")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              />
            ))}

            {rides && (
              <div className="rounded-2xl border bg-card p-4 text-sm shadow-[var(--shadow-card)]">
                <div className="flex items-center gap-2 font-bold">
                  <Car className="size-4 text-primary" /> Rather take a car?
                  {result.rideshare.driveSeconds ? (
                    <span className="font-normal text-muted-foreground">
                      about {formatMinutes(result.rideshare.driveSeconds)} drive
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button asChild variant="outline">
                    <a href={rides.uber} target="_blank" rel="noreferrer">
                      Open in Uber
                    </a>
                  </Button>
                  <Button asChild variant="outline">
                    <a href={rides.lyft} target="_blank" rel="noreferrer">
                      Open in Lyft
                    </a>
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Opens the app with your trip filled in. Price is shown there; we can't see live
                  fares.
                </p>
              </div>
            )}

            <Button variant="outline" className="w-full" onClick={planReturn}>
              <Undo2 /> Plan the return trip
            </Button>

            {tips.length > 0 && (
              <div className="space-y-2">
                {tips.map((tip) => (
                  <div
                    key={tip.id}
                    className={cn(
                      "flex gap-3 rounded-xl border p-3 text-sm",
                      tip.tone === "warn" ? "border-accent bg-accent/15" : "bg-card",
                    )}
                  >
                    {tip.tone === "warn" ? (
                      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    ) : (
                      <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                    )}
                    <div>
                      <div className="font-bold">{tip.title}</div>
                      <p className="text-muted-foreground">
                        {tip.body}
                        {tip.href && (
                          <>
                            {" "}
                            <a
                              href={tip.href}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium underline hover:text-primary"
                            >
                              Learn more
                            </a>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <LiveHelp />
          </section>
        )}

        {!result && <HowWeRank />}
      </div>

      <div
        id="trip-map"
        className="relative h-[70vh] scroll-mt-3 lg:sticky lg:top-6 lg:h-[calc(100vh-7rem)]"
      >
        <ClientOnly fallback={<div className="h-full w-full rounded-2xl border bg-muted" />}>
          <Suspense fallback={<div className="h-full w-full rounded-2xl border bg-muted" />}>
            <TripMap
              trip={selectedTrip}
              walkOnly={result?.walkOnly}
              showWalkOnly={showWalk}
              focusMeet={focusMeet}
            />
          </Suspense>
        </ClientOnly>
        {result && (
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            className="absolute left-3 top-3 z-10 rounded-full bg-card px-3 py-1.5 text-xs font-bold shadow-[var(--shadow-card)] lg:hidden"
          >
            ↑ Back to trips
          </button>
        )}
      </div>
    </main>
  );
}

function LiveHelp() {
  return (
    <div className="rounded-2xl bg-signage p-4 text-sm text-signage-foreground">
      <div className="font-signage text-base">Where's my bus right now?</div>
      <p className="mt-1 opacity-80">
        Times above are scheduled, not live. For CATA live arrivals:
      </p>
      <ul className="mt-2 space-y-1.5">
        <li className="flex items-center gap-2">
          <Smartphone className="size-4 text-accent" /> Penn State Go app — live bus locations
        </li>
        <li className="flex items-center gap-2">
          <Radio className="size-4 text-accent" /> Text{" "}
          <span className="font-mono font-bold">CB</span> + stop number to{" "}
          <span className="font-mono font-bold">321-123</span>
        </li>
        <li className="flex items-center gap-2">
          <Phone className="size-4 text-accent" /> CATA: (814) 238-2282, Mon–Fri 7am–6pm
        </li>
      </ul>
      <a
        href={LINKS.alerts}
        target="_blank"
        rel="noreferrer"
        className="mt-3 inline-block font-semibold text-accent underline"
      >
        Check CATA rider alerts & detours
      </a>
    </div>
  );
}

function HowWeRank() {
  return (
    <section className="rounded-2xl border border-dashed p-4 text-sm">
      <h2 className="font-signage text-base">How trips are picked</h2>
      <ul className="mt-2 space-y-1.5 text-muted-foreground">
        <li>
          <strong className="text-foreground">Arrival first.</strong> Compare the whole trip,
          including waiting for the first bus.
        </li>
        <li>
          <strong className="text-foreground">Fares shown.</strong> Blue Loop, White Loop and Red
          Link are free. Community routes are $2.50, with free transfers within an hour.
        </li>
        <li>
          <strong className="text-foreground">Walking stays visible.</strong> Every trip shows its
          walking minutes and distance, and the walk-only option is recommended when it is within 3
          minutes of the fastest bus, unless the walk is over 40 minutes or it's raining, snowing or
          freezing (then it has to actually be faster). Walks over 2 hours are hidden.
        </li>
      </ul>
    </section>
  );
}
