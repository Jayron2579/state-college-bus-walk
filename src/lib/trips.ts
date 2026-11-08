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
  departText?: string | undefined;
  arriveText?: string | undefined;
  segments: Segment[];
};

export type WalkOnly = { seconds: number; meters: number; polyline: string } | null;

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

// Ranking weights (bus-first, free-first). Units: minutes of "cost".
export const RANKING = {
  walkMinuteExtra: 0.5, // each walking minute counts 1.5x travel time
  transferMinutes: 4, // each transfer costs 4 extra minutes
  paidFareMinutes: 10, // a $2.50 fare counts like 10 extra minutes, so free Loops/Link win close calls
} as const;

export function tripScore(t: Pick<Trip, "totalSeconds" | "walkSeconds" | "transfers" | "free">): number {
  const minutes = t.totalSeconds / 60;
  const walk = t.walkSeconds / 60;
  return (
    minutes +
    walk * RANKING.walkMinuteExtra +
    t.transfers * RANKING.transferMinutes +
    (t.free ? 0 : RANKING.paidFareMinutes)
  );
}

/** Bus-first ordering: any trip with a bus ride comes before trips without one; then by score. */
export function rankTrips<T extends Pick<Trip, "totalSeconds" | "walkSeconds" | "transfers" | "free" | "busRides">>(
  trips: T[],
): T[] {
  return [...trips].sort((a, b) => {
    const aBus = a.busRides > 0 ? 0 : 1;
    const bBus = b.busRides > 0 ? 0 : 1;
    if (aBus !== bBus) return aBus - bBus;
    return tripScore(a) - tripScore(b);
  });
}

/** Should the app point out that walking the whole way beats the best bus? */
export function walkingIsFaster(best: Pick<Trip, "totalSeconds"> | undefined, walk: WalkOnly): boolean {
  if (!walk) return false;
  if (!best) return true;
  return walk.seconds <= best.totalSeconds;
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
      departureStop?: { name?: string; location?: { latLng?: { latitude: number; longitude: number } } };
      arrivalStop?: { name?: string; location?: { latLng?: { latitude: number; longitude: number } } };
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
        lineShort: line.nameShort ?? line.name ?? "Bus",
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
