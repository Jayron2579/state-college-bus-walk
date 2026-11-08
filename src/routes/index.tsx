import { createFileRoute, Link } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowDownUp,
  Bus,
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
import { formatMiles, formatMinutes, walkingIsFaster } from "@/lib/trips";
import { NICKNAMES, QUICK_PICKS, LINKS, tripTips } from "@/lib/cata";
import { cn } from "@/lib/utils";

const TripMap = lazy(() => import("@/components/TripMap"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Route Cause: The Bus Stop Buddy — best CATA bus routes" },
      {
        name: "description",
        content: "Bus-first trip finder for Penn State and State College: free Loops first, real CATA schedules, and every walk shown clearly.",
      },
      { property: "og:title", content: "Route Cause: The Bus Stop Buddy — best CATA bus routes" },
      {
        property: "og:description",
        content: "Bus-first trip finder for Penn State and State College: free Loops first, real CATA schedules, and every walk shown clearly.",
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
          <p className="mb-3 font-mono text-xs uppercase tracking-[0.2em] text-accent">CATA · Penn State · State College</p>
          <h1 className="font-signage max-w-3xl text-5xl leading-[0.95] md:text-7xl">
            Ride the bus.
            <br />
            <span className="text-accent">Know the walk.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg opacity-85">
            The best bus route for every trip around town — free Loops first — with every minute of walking spelled out, not buried.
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
          { icon: Bus, title: "Bus first", body: "We rank bus trips ahead of everything else, and favor the free Blue Loop, White Loop and Red Link." },
          { icon: Footprints, title: "Walking, honestly", body: "Every trip shows walking time and distance up front — and we'll tell you when just walking is faster." },
          { icon: Radio, title: "Real CATA schedules", body: "Scheduled times from CATA, with quick links to Penn State Go for live bus locations." },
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
  const [result, setResult] = useState<PlanResult | null>(null);
  const [searchedFor, setSearchedFor] = useState<{ o: string; d: string; when: Date } | null>(null);
  const [selected, setSelected] = useState(0);
  const [showWalk, setShowWalk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    if (!origin || !destination) {
      setError("Pick where you're starting and where you're going.");
      return;
    }
    setBusy(true);
    setError(null);
    const when = timing === "now" || !timeValue ? new Date() : new Date(timeValue);
    try {
      const r = await plan({
        data: {
          origin,
          destination,
          timing,
          time: timing === "now" || !timeValue ? undefined : when.toISOString(),
        },
      });
      setResult(r);
      setSearchedFor({ o: origin.label, d: destination.label, when });
      setSelected(0);
      setShowWalk(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong finding trips.");
    } finally {
      setBusy(false);
    }
  };

  const best = result?.trips[0];
  const selectedTrip = result?.trips[selected];
  const walkFaster = result ? walkingIsFaster(best, result.walkOnly) : false;

  const tips = useMemo(
    () =>
      searchedFor
        ? tripTips({ trip: selectedTrip, originLabel: searchedFor.o, destinationLabel: searchedFor.d, when: searchedFor.when })
        : [],
    [searchedFor, selectedTrip],
  );

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,440px)_1fr]">
      <div className="space-y-5">
        <section className="rounded-2xl border bg-card p-4 shadow-[var(--shadow-card)]">
          <div className="relative space-y-3">
            <PlaceInput label="From" marker="A" value={origin} onChange={setOrigin} placeholder="Dorm, apartment, or 'HUB'" allowLocate />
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
            <PlaceInput label="To" marker="B" value={destination} onChange={setDestination} placeholder="Where to? Try 'BJC' or 'downtown'" />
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
                  if (t !== "now" && !timeValue) setTimeValue(toLocalInput(new Date(Date.now() + 15 * 60000)));
                }}
                className={cn("rounded-lg py-2", timing === t ? "bg-card shadow-[var(--shadow-card)]" : "text-muted-foreground")}
              >
                {t === "now" ? "Leave now" : t === "depart" ? "Depart at" : "Arrive by"}
              </button>
            ))}
          </div>
          {timing !== "now" && (
            <input
              type="datetime-local"
              value={timeValue}
              onChange={(e) => setTimeValue(e.target.value)}
              className="mt-2 h-11 w-full rounded-xl border border-input bg-card px-3 font-mono text-sm"
              aria-label="Trip time"
            />
          )}

          <Button variant="accent" size="lg" className="mt-4 h-12 w-full text-base" onClick={search} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Bus />} Find bus routes
          </Button>
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        </section>

        {result && (
          <section className="space-y-3" aria-live="polite">
            {result.walkOnly && (
              <button
                type="button"
                onClick={() => setShowWalk((s) => !s)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border-2 p-3 text-left transition",
                  walkFaster ? "border-walk bg-walk-soft" : "border-dashed border-border bg-card",
                  showWalk && "ring-2 ring-walk/30",
                )}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-walk text-walk-foreground">
                  <Footprints className="size-5" />
                </span>
                <div className="flex-1">
                  <div className="text-sm font-bold">
                    {walkFaster ? "Walking is faster for this trip" : "Or walk the whole way"}
                  </div>
                  <div className="font-mono text-sm text-walk">
                    {formatMinutes(result.walkOnly.seconds)} · {formatMiles(result.walkOnly.meters)}
                  </div>
                </div>
                <span className="text-xs font-semibold text-muted-foreground">{showWalk ? "Hide on map" : "Show on map"}</span>
              </button>
            )}

            {result.trips.length === 0 ? (
              <div className="rounded-2xl border bg-card p-5 text-sm">
                <p className="font-bold">No bus trips found for that time.</p>
                <p className="mt-1 text-muted-foreground">
                  The bus may not be running then (late night, weekends and breaks have fewer routes). Try another time, check{" "}
                  <a className="underline" href={LINKS.alerts} target="_blank" rel="noreferrer">
                    CATA rider alerts
                  </a>
                  , or consider CATAGO! or Penn State's Ride Smart by Lyft.
                </p>
              </div>
            ) : (
              result.trips.map((t, i) => (
                <TripCard
                  key={t.id}
                  trip={t}
                  rank={i}
                  selected={!showWalk && selected === i}
                  onSelect={() => {
                    setSelected(i);
                    setShowWalk(false);
                  }}
                />
              ))
            )}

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
                            <a href={tip.href} target="_blank" rel="noreferrer" className="font-medium underline hover:text-primary">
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

      <div className="h-[55vh] lg:sticky lg:top-6 lg:h-[calc(100vh-7rem)]">
        <ClientOnly fallback={<div className="h-full w-full rounded-2xl border bg-muted" />}>
          <Suspense fallback={<div className="h-full w-full rounded-2xl border bg-muted" />}>
            <TripMap trip={selectedTrip} walkOnly={result?.walkOnly} showWalkOnly={showWalk} />
          </Suspense>
        </ClientOnly>
      </div>
    </main>
  );
}

function LiveHelp() {
  return (
    <div className="rounded-2xl bg-signage p-4 text-sm text-signage-foreground">
      <div className="font-signage text-base">Where's my bus right now?</div>
      <p className="mt-1 opacity-80">
        Times above are CATA's schedule, not live. For live arrivals:
      </p>
      <ul className="mt-2 space-y-1.5">
        <li className="flex items-center gap-2">
          <Smartphone className="size-4 text-accent" /> Penn State Go app — live bus locations
        </li>
        <li className="flex items-center gap-2">
          <Radio className="size-4 text-accent" /> Text <span className="font-mono font-bold">CB</span> + stop number to{" "}
          <span className="font-mono font-bold">321-123</span>
        </li>
        <li className="flex items-center gap-2">
          <Phone className="size-4 text-accent" /> CATA: (814) 238-2282, Mon–Fri 7am–6pm
        </li>
      </ul>
      <a href={LINKS.alerts} target="_blank" rel="noreferrer" className="mt-3 inline-block font-semibold text-accent underline">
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
          <strong className="text-foreground">Bus first.</strong> Trips with a bus ride always come first, favoring less walking.
        </li>
        <li>
          <strong className="text-foreground">Free first.</strong> Blue Loop, White Loop and Red Link are free. Community routes are
          $2.50, with free transfers within an hour.
        </li>
        <li>
          <strong className="text-foreground">Walking stays visible.</strong> Every trip shows its walking minutes and distance, and the
          full walk is always shown for comparison.
        </li>
      </ul>
    </section>
  );
}
