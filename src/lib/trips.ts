// Pure trip types, normalization, fare and ranking rules. No I/O — safe to import anywhere and test.

export type LatLng = { lat: number; lng: number };

export type WalkSegment = {
  type: "walk";
  seconds: number;
  meters: number;
  polyline: string[];
  instructions: string[];
};

export type BusSegment = {
  type: "bus";
  seconds: number;
  meters: number;
  polyline: string[];
  lineShort: string;
  lineName: string;
  color: string;
  textColor: string;
  lineUrl?: string | undefined;
  headsign: string;
  fromStop: string;
  toStop: string;
  fromLocation?: LatLng | undefined;
  toLocation?: LatLng | undefined;
  departText?: string | undefined;
  arriveText?: string | undefined;
  departTime?: string | undefined;
  arriveTime?: string | undefined;
  stopCount: number;
  agencies?: string[];
};

export type Segment = WalkSegment | BusSegment;

export type Trip = {
  id: string;
  totalSeconds: number;
  meters: number;
  walkSeconds: number;
  walkMeters: number;
  busSeconds: number;
  waitSeconds: number;
  busRides: number;
  transfers: number;
  free: boolean;
  fareText: string;
  outsideCata?: boolean;
  labels?: ComparisonLabel[];
  /** Set when this is the last scheduled run of its first bus tonight. */
  lastBus?: boolean;
  /** Optional suggestion: instead of waiting, walk back to the previous stop and meet the same bus there. */
  meetEarlier?: MeetEarlier | undefined;
  departText?: string | undefined;
  arriveText?: string | undefined;
  /** When you need to leave your starting point (ms since epoch), including the walk to the stop. */
  startMs?: number | undefined;
  /** When you reach the destination (ms since epoch), including the final walk. */
  endMs?: number | undefined;
  /** Later scheduled departures of the same bus route(s), e.g. ["11:06 AM", "12:00 PM"]. */
  laterDepartures: string[];
  segments: Segment[];
};

/** The time the rider asked about: leave at refMs, or arrive by refMs. */
export type TimeRef = { mode: "depart" | "arrive"; refMs: number };

export type WalkOnly = { seconds: number; meters: number; polyline: string } | null;
export type ComparisonLabel =
  | "Recommended"
  | "Fastest overall"
  | "Fastest bus"
  | "Walk only"
  | "Fewest transfers"
  | "Least walking"
  | "Cheapest";
export const WALK_RECOMMENDATION_SECONDS = 3 * 60;
export const MAX_WALK_SECONDS = 2 * 60 * 60;
/** Walks longer than this can still be listed, but never get "Recommended" over a bus. */
export const MAX_RECOMMENDED_WALK_SECONDS = 40 * 60;

/** CATA lines that are fare-free for everyone (Campus Service). */
export const FREE_LINES = ["BL", "WL", "RL"] as const;
export const COMMUNITY_FARE = "$2.50";

export function isFreeLine(short: string, name: string): boolean {
  const s = short.trim().toUpperCase();
  if ((FREE_LINES as readonly string[]).includes(s)) return true;
  return /\b(blue|white)\s+loop\b|\bred\s+link\b/i.test(name);
}

/**
 * One fare per one-way trip: free when every bus is a Loop/Link, otherwise $2.50.
 * Transfers are free within 1 hour on the same one-way trip, so a paid trip never costs more than one fare
 * as long as the whole ride fits in that hour.
 */
export function tripFare(buses: Pick<BusSegment, "lineShort" | "lineName">[]): {
  free: boolean;
  fareText: string;
} {
  if (buses.length === 0) return { free: true, fareText: "Free" };
  const free = buses.every((b) => isFreeLine(b.lineShort, b.lineName));
  return free ? { free: true, fareText: "Free" } : { free: false, fareText: COMMUNITY_FARE };
}

type Rankable = Pick<Trip, "totalSeconds" | "walkSeconds" | "transfers" | "free" | "busRides"> &
  Partial<Pick<Trip, "startMs" | "endMs">>;

/** Time spent waiting before you can leave (depart mode) or arriving too early (arrive mode). */
export function idleSeconds(t: Partial<Pick<Trip, "startMs" | "endMs">>, ref?: TimeRef): number {
  if (!ref) return 0;
  if (ref.mode === "depart")
    return t.startMs != null ? Math.max(0, (t.startMs - ref.refMs) / 1000) : 0;
  return t.endMs != null ? Math.max(0, (ref.refMs - t.endMs) / 1000) : 0;
}

export function tripScore(t: Rankable, ref?: TimeRef): number {
  if (ref?.mode === "depart" && t.endMs != null) return Math.max(0, (t.endMs - ref.refMs) / 1000);
  return t.totalSeconds + (ref?.mode === "depart" ? idleSeconds(t, ref) : 0);
}

/** Arrival-based ordering; no fare or bus-first penalty. Arrive-by favors the latest feasible departure. */
export function rankTrips<T extends Rankable>(trips: T[], ref?: TimeRef): T[] {
  return [...trips].sort((a, b) => {
    if (ref?.mode === "arrive" && a.startMs != null && b.startMs != null) {
      const aLate = a.endMs != null && a.endMs > ref.refMs;
      const bLate = b.endMs != null && b.endMs > ref.refMs;
      if (aLate !== bLate) return aLate ? 1 : -1;
      return b.startMs - a.startMs || a.walkSeconds - b.walkSeconds;
    }
    return (
      tripScore(a, ref) - tripScore(b, ref) ||
      a.walkSeconds - b.walkSeconds ||
      a.transfers - b.transfers
    );
  });
}

/** "Later buses" only lists runs within this long after the shown one. */
export const LATER_BUS_WINDOW_MS = 3 * 60 * 60 * 1000;
/** Bus options that don't leave within this long are collapsed into a "next bus" note. */
export const FAR_FUTURE_MS = 3 * 60 * 60 * 1000;

/**
 * Drop bus options that don't leave for hours when something sooner exists (a nearer bus or walking).
 * If nothing sooner exists, keep only the earliest far one. Returns the earliest dropped start time.
 */
export function trimFarFuture(
  buses: Trip[],
  requestedMs: number,
  hasWalk: boolean,
): { buses: Trip[]; nextBusMs?: number } {
  const far = (t: Trip) => t.startMs != null && t.startMs - requestedMs > FAR_FUTURE_MS;
  const near = buses.filter((t) => !far(t));
  const farOnes = buses.filter(far).sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  if (!farOnes.length) return { buses };
  const nextBusMs = farOnes[0]?.startMs;
  if (near.length || hasWalk) return { buses: near, ...(nextBusMs != null ? { nextBusMs } : {}) };
  return { buses: farOnes.slice(0, 1) };
}

/** Same buses between the same stops, ignoring departure time. */
export function routeKey(t: Trip): string {
  return t.segments
    .filter((s): s is BusSegment => s.type === "bus")
    .map((b) => `${b.lineShort.toUpperCase()}:${b.fromStop}>${b.toStop}`)
    .join("|");
}

/**
 * Collapse the same route at different times into one card (the best-ranked one),
 * listing up to 3 later scheduled departures. Input must already be ranked.
 */
export function groupByRoute(ranked: Trip[]): Trip[] {
  const groups = new Map<string, Trip[]>();
  for (const t of ranked) {
    const k = routeKey(t);
    const g = groups.get(k);
    if (g) g.push(t);
    else groups.set(k, [t]);
  }
  return [...groups.values()].map(([lead, ...rest]) => {
    if (!lead) throw new Error("Empty route group");
    const leadStart = lead.startMs ?? 0;
    const later = rest
      // Same evening only: a next-morning run isn't a "later bus" for this trip.
      .filter(
        (t) =>
          (t.startMs ?? 0) > leadStart &&
          (t.startMs ?? 0) - leadStart <= LATER_BUS_WINDOW_MS &&
          t.departText,
      )
      .sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0))
      .map((t) => t.departText as string);
    return { ...lead, laterDepartures: [...new Set(later)].slice(0, 3) };
  });
}

/** Should the app point out that walking the whole way beats the best bus? */
export function walkingIsFaster(
  best: Pick<Trip, "totalSeconds"> | undefined,
  walk: WalkOnly,
): boolean {
  if (!walk) return false;
  if (!best) return true;
  return (
    walk.seconds <= MAX_WALK_SECONDS &&
    walk.seconds <= best.totalSeconds + WALK_RECOMMENDATION_SECONDS
  );
}

/** Anchor headline duration to the rider's request exactly once, preserving scheduled leave-by time. */
export function anchorTrip(trip: Trip, ref: TimeRef): Trip {
  const totalSeconds = tripScore(trip, ref);
  return {
    ...trip,
    totalSeconds,
    waitSeconds: Math.max(0, totalSeconds - trip.walkSeconds - trip.busSeconds),
  };
}

export function compareOptions(
  buses: Trip[],
  walk: WalkOnly,
  ref: TimeRef,
  opts: { badWeather?: boolean } = {},
): Trip[] {
  const options = [...buses];
  if (walk && walk.seconds <= MAX_WALK_SECONDS) {
    const startMs = ref.mode === "depart" ? ref.refMs : ref.refMs - walk.seconds * 1000;
    options.push({
      id: "walk",
      totalSeconds: walk.seconds,
      meters: walk.meters,
      walkSeconds: walk.seconds,
      walkMeters: walk.meters,
      busSeconds: 0,
      waitSeconds: 0,
      busRides: 0,
      transfers: 0,
      free: true,
      fareText: "Free",
      startMs,
      endMs: startMs + walk.seconds * 1000,
      laterDepartures: [],
      segments: [
        {
          type: "walk",
          seconds: walk.seconds,
          meters: walk.meters,
          polyline: walk.polyline ? [walk.polyline] : [],
          instructions: [],
        },
      ],
    });
  }
  const ranked = rankTrips(options, ref);
  const fastest = ranked[0];
  const fastestBus = ranked.find((t) => t.busRides > 0);
  const walking = ranked.find((t) => t.busRides === 0);
  // Walking wins within 3 minutes of the bus, unless it's a long slog or the weather is bad
  // (then it has to be strictly faster). With no bus at all, the walk is still the answer.
  const walkEligible =
    !!walking &&
    !!walk &&
    (!fastestBus ||
      (walk.seconds <= MAX_RECOMMENDED_WALK_SECONDS &&
        (opts.badWeather
          ? walk.seconds < fastestBus.totalSeconds
          : walkingIsFaster(fastestBus, walk))));
  // A long walk lost its "Recommended": hand it to the bus only if the bus is close behind (≤15 min).
  // If every bus is far worse than a 40+ minute walk, recommend nothing — the UI points to a ride instead.
  const busCloseBehind =
    !!fastestBus && !!walking && tripScore(fastestBus, ref) - tripScore(walking, ref) <= 15 * 60;
  const recommended = walkEligible
    ? walking
    : fastest?.busRides === 0
      ? busCloseBehind
        ? fastestBus
        : undefined
      : fastest;
  const minTransfers = Math.min(...buses.map((t) => t.transfers));
  // Only label "Fewest transfers" when bus options actually differ in transfers.
  const transfersDiffer = new Set(buses.map((t) => t.transfers)).size > 1;
  const minWalk = Math.min(...options.map((t) => t.walkSeconds));
  const knownFares = options.filter((t) => !t.outsideCata);
  const hasFree = knownFares.some((t) => t.free);
  // One card per label: the best-ranked option that earns it.
  const fewestTransfersId = transfersDiffer
    ? ranked.find((t) => t.busRides > 0 && t.transfers === minTransfers)?.id
    : undefined;
  const walkSecs = new Set(options.map((t) => t.walkSeconds));
  const leastWalkingId =
    walkSecs.size > 1 ? ranked.find((t) => t.walkSeconds === minWalk)?.id : undefined;
  return ranked
    .map((t) => {
      const labels: ComparisonLabel[] = [];
      if (t.id === recommended?.id) labels.push("Recommended");
      if (t.id === fastest?.id) labels.push("Fastest overall");
      if (t.id === fastestBus?.id) labels.push("Fastest bus");
      if (!t.busRides) labels.push("Walk only");
      if (t.id === fewestTransfersId) labels.push("Fewest transfers");
      if (t.id === leastWalkingId) labels.push("Least walking");
      if (!t.outsideCata && (t.free || !hasFree)) labels.push("Cheapest");
      return { ...t, labels };
    })
    .sort((a, b) => Number(b.id === recommended?.id) - Number(a.id === recommended?.id));
}

export function isCataBus(
  bus: Pick<BusSegment, "lineShort" | "lineName" | "agencies" | "lineUrl">,
): boolean {
  const agencies = bus.agencies ?? [];
  if (agencies.length)
    return agencies.every((name) => /\bcata\b|centre area transportation authority/i.test(name));
  if (/fullington|megabus|greyhound|port authority|pittsburgh regional transit/i.test(bus.lineName))
    return false;
  return (
    /catabus\.com/i.test(bus.lineUrl ?? "") ||
    /^(BL|WL|RL|A|B|C|CC|F|G|H|HU|K|N|NE|P|R|RC|S|V|VE|W|WE|XB|XG)$/i.test(bus.lineShort) ||
    isFreeLine(bus.lineShort, bus.lineName)
  );
}

export function outsideCentreCounty(county: string | undefined): boolean {
  return county != null && !/^Centre( County)?$/i.test(county.trim());
}

export function markServiceArea(trip: Trip, outsideDestination: boolean): Trip {
  const outsideCata =
    outsideDestination || trip.segments.some((s) => s.type === "bus" && !isCataBus(s));
  return outsideCata
    ? { ...trip, outsideCata: true, free: false, fareText: "Fare varies by carrier" }
    : trip;
}

export function emptyTripReason(
  trips: Trip[],
  walk: WalkOnly,
  holiday: string | null,
  outside: boolean,
) {
  if (holiday) return "holiday";
  if (outside) return "outside";
  if (!trips.length && walk && walk.seconds <= 30 * 60) return "short-walk";
  return trips.length ? null : "no-service";
}

export function parseDuration(s: string | undefined): number {
  if (!s) return 0;
  const n = Number.parseFloat(s.replace(/s$/, ""));
  return Number.isFinite(n) ? n : 0;
}

// ---------- Normalizing a Google Routes "TRANSIT" route ----------

type RawStep = {
  travelMode?: string | undefined;
  distanceMeters?: number | undefined;
  staticDuration?: string | undefined;
  polyline?: { encodedPolyline?: string };
  navigationInstruction?: { instructions?: string };
  transitDetails?: {
    headsign?: string | undefined;
    stopCount?: number | undefined;
    stopDetails?: {
      departureStop?: {
        name?: string;
        location?: { latLng?: { latitude: number; longitude: number } };
      };
      arrivalStop?: {
        name?: string;
        location?: { latLng?: { latitude: number; longitude: number } };
      };
      departureTime?: string | undefined;
      arrivalTime?: string | undefined;
    };
    localizedValues?: {
      departureTime?: { time?: { text?: string } };
      arrivalTime?: { time?: { text?: string } };
    };
    transitLine?: {
      name?: string | undefined;
      nameShort?: string | undefined;
      color?: string | undefined;
      textColor?: string | undefined;
      uri?: string | undefined;
      agencies?: { name?: string }[];
    };
  };
};

export type RawRoute = {
  duration?: string | undefined;
  distanceMeters?: number | undefined;
  legs?: { steps?: RawStep[] }[];
};

const toLatLng = (l?: { latLng?: { latitude: number; longitude: number } }): LatLng | undefined =>
  l?.latLng ? { lat: l.latLng.latitude, lng: l.latLng.longitude } : undefined;

const shortName = (s: string) => (s.length <= 3 ? s.toUpperCase() : s);

export function normalizeRoute(route: RawRoute, id: string): Trip {
  const steps = (route.legs ?? []).flatMap((l) => l.steps ?? []);
  const segments: Segment[] = [];

  for (const step of steps) {
    const seconds = parseDuration(step.staticDuration);
    const meters = step.distanceMeters ?? 0;
    const poly = step.polyline?.encodedPolyline;
    if (step.travelMode === "TRANSIT" && step.transitDetails) {
      const td = step.transitDetails;
      const line = td.transitLine ?? {};
      segments.push({
        type: "bus",
        seconds,
        meters,
        polyline: poly ? [poly] : [],
        lineShort: shortName(line.nameShort ?? line.name ?? "Bus"),
        lineName: line.name ?? line.nameShort ?? "Bus",
        color: line.color ?? "#1d3c78",
        textColor: line.textColor ?? "#ffffff",
        lineUrl: line.uri,
        headsign: td.headsign ?? "",
        fromStop: td.stopDetails?.departureStop?.name ?? "Bus stop",
        toStop: td.stopDetails?.arrivalStop?.name ?? "Bus stop",
        fromLocation: toLatLng(td.stopDetails?.departureStop?.location),
        toLocation: toLatLng(td.stopDetails?.arrivalStop?.location),
        departText: td.localizedValues?.departureTime?.time?.text,
        arriveText: td.localizedValues?.arrivalTime?.time?.text,
        departTime: td.stopDetails?.departureTime,
        arriveTime: td.stopDetails?.arrivalTime,
        stopCount: td.stopCount ?? 0,
        agencies: (line.agencies ?? []).flatMap((a) => (a.name ? [a.name] : [])),
      });
    } else {
      const last = segments[segments.length - 1];
      const instruction = step.navigationInstruction?.instructions?.split("\n")[0];
      if (last && last.type === "walk") {
        last.seconds += seconds;
        last.meters += meters;
        if (poly) last.polyline.push(poly);
        if (instruction) last.instructions.push(instruction);
      } else {
        segments.push({
          type: "walk",
          seconds,
          meters,
          polyline: poly ? [poly] : [],
          instructions: instruction ? [instruction] : [],
        });
      }
    }
  }

  const buses = segments.filter((s): s is BusSegment => s.type === "bus");
  const walks = segments.filter((s): s is WalkSegment => s.type === "walk");
  const walkSeconds = walks.reduce((a, s) => a + s.seconds, 0);
  const walkMeters = walks.reduce((a, s) => a + s.meters, 0);
  const busSeconds = buses.reduce((a, s) => a + s.seconds, 0);
  const totalSeconds = parseDuration(route.duration) || walkSeconds + busSeconds;
  const { free, fareText } = tripFare(buses);

  const firstBusIdx = segments.findIndex((s) => s.type === "bus");
  let lastBusIdx = -1;
  segments.forEach((s, i) => {
    if (s.type === "bus") lastBusIdx = i;
  });
  const walkBefore = segments.slice(0, Math.max(0, firstBusIdx)).reduce((a, s) => a + s.seconds, 0);
  const walkAfter =
    lastBusIdx >= 0 ? segments.slice(lastBusIdx + 1).reduce((a, s) => a + s.seconds, 0) : 0;
  const firstDep = buses[0]?.departTime ? Date.parse(buses[0].departTime) : NaN;
  const lastBus = buses[buses.length - 1];
  const lastArr = lastBus?.arriveTime ? Date.parse(lastBus.arriveTime) : NaN;

  return {
    id,
    totalSeconds,
    meters: route.distanceMeters ?? walkMeters + buses.reduce((a, s) => a + s.meters, 0),
    walkSeconds,
    walkMeters,
    busSeconds,
    waitSeconds: Math.max(0, totalSeconds - walkSeconds - busSeconds),
    busRides: buses.length,
    transfers: Math.max(0, buses.length - 1),
    free,
    fareText,
    departText: buses[0]?.departText,
    arriveText: buses[buses.length - 1]?.arriveText,
    startMs: Number.isFinite(firstDep) ? firstDep - walkBefore * 1000 : undefined,
    endMs: Number.isFinite(lastArr) ? lastArr + walkAfter * 1000 : undefined,
    laterDepartures: [],
    segments,
  };
}

/** Same buses at the same times = same trip. */
export function tripKey(t: Trip): string {
  const buses = t.segments.filter((s): s is BusSegment => s.type === "bus");
  if (buses.length === 0) return "walk";
  return buses.map((b) => `${b.lineShort}@${b.departTime ?? ""}:${b.fromStop}`).join("|");
}

export function dedupeTrips(trips: Trip[]): Trip[] {
  const seen = new Set<string>();
  return trips.filter((t) => {
    const k = tripKey(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------- Meet the bus at the previous stop ----------

export type MeetEarlier = {
  lineShort: string;
  lineName: string;
  /** Stop the planner originally boarded at, and when the bus gets there. */
  originalStop: string;
  originalBusMs: number;
  /** The earlier (upstream) stop on the same bus run. */
  stopName: string;
  stopLocation?: LatLng | undefined;
  /** Leave your start by this time (ms). */
  leaveMs: number;
  /** When you'd reach the earlier stop. */
  reachStopMs: number;
  /** Scheduled bus time at the earlier stop. */
  busMs: number;
  walkSeconds: number;
  walkMeters: number;
  /** Encoded walking path from your start to the earlier stop (for the map). */
  walkPolyline?: string | undefined;
};

/** Reach the earlier stop at least this long before the bus. */
export const MEET_EARLIER_MARGIN_SECONDS = 3 * 60;
/** Only suggest it when you'd otherwise wait around at least this long. */
export const MEET_EARLIER_MIN_WAIT_SECONDS = 5 * 60;

export function metersBetween(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const ms = (iso: string | undefined) => (iso ? Date.parse(iso) : NaN);

/**
 * Is `candidate` the same bus run as `original`, boarded at an earlier stop?
 * Same line, departs 1–20 min earlier, and reaches the same drop-off stop at the same time.
 */
export function sameRunEarlier(original: BusSegment, candidate: BusSegment): boolean {
  if (original.lineShort.toUpperCase() !== candidate.lineShort.toUpperCase()) return false;
  if (candidate.fromStop === original.fromStop) return false;
  const lead = ms(original.departTime) - ms(candidate.departTime);
  if (!(lead >= 60_000 && lead <= 20 * 60_000)) return false;
  if (candidate.toStop !== original.toStop) return false;
  return Math.abs(ms(candidate.arriveTime) - ms(original.arriveTime)) <= 60_000;
}

/** Can you leave at leaveMs, walk walkSeconds, and still beat the bus by the safety margin? */
export function canMeetEarlier(leaveMs: number, walkSeconds: number, busMs: number): boolean {
  return leaveMs + walkSeconds * 1000 <= busMs - MEET_EARLIER_MARGIN_SECONDS * 1000;
}

// ---------- Last bus of the night ----------

/** Hour (0-23) in State College. */
export function easternHour(t: number): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hourCycle: "h23",
    }).format(t),
  );
}

/** Evening departures worth checking for a "last bus" warning. */
export function isEvening(t: number): boolean {
  const h = easternHour(t);
  return h >= 19 || h < 4;
}

/** No later run of the same bus within 2 hours (or none at all) → last one tonight. */
export function isLastRun(departMs: number, nextDepartMs: number | undefined): boolean {
  return nextDepartMs == null || nextDepartMs - departMs > 2 * 60 * 60 * 1000;
}

/** Late at night and the first bus is 3+ hours away → service is over for tonight. */
export function serviceOverTonight(
  requestedMs: number,
  firstBusStartMs: number | undefined,
): boolean {
  const h = easternHour(requestedMs);
  if (!(h >= 21 || h < 5)) return false;
  return firstBusStartMs == null || firstBusStartMs - requestedMs > 3 * 60 * 60 * 1000;
}

// ---------- Formatting ----------

export function formatMinutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}

export function formatMiles(meters: number): string {
  const mi = meters / 1609.344;
  if (mi < 0.1) return `${Math.round(meters * 3.281)} ft`;
  return `${mi.toFixed(mi < 10 ? 1 : 0)} mi`;
}

/** Google encoded polyline → coordinates. */
export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}
