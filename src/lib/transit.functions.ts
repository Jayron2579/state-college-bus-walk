import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  dedupeTrips,
  anchorTrip,
  compareOptions,
  emptyTripReason,
  markServiceArea,
  outsideCentreCounty,
  MAX_WALK_SECONDS,
  groupByRoute,
  normalizeRoute,
  parseDuration,
  rankTrips,
  trimFarFuture,
  sameRunEarlier,
  canMeetEarlier,
  isEvening,
  isLastRun,
  serviceOverTonight,
  metersBetween,
  MEET_EARLIER_MARGIN_SECONDS,
  MEET_EARLIER_MIN_WAIT_SECONDS,
  type BusSegment,
  type LatLng,
  type MeetEarlier,
  type RawRoute,
  type Trip,
  type WalkOnly,
} from "./trips";
import {
  availableCataTrip,
  localAutocompleteInput,
  serviceStatus,
  weatherAt,
  type Weather,
} from "./cata";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/google_maps";
const CENTER = { latitude: 40.7982, longitude: -77.8599 };

const placeSchema = z.object({
  label: z.string().min(1).max(200),
  placeId: z.string().min(1).max(300).optional(),
  sessionToken: z.string().uuid().optional(),
  address: z.string().min(1).max(300).optional(),
  location: z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .optional(),
});
export type PlaceRef = z.infer<typeof placeSchema>;

function waypoint(p: PlaceRef) {
  if (p.placeId) return { placeId: p.placeId };
  if (p.location)
    return { location: { latLng: { latitude: p.location.lat, longitude: p.location.lng } } };
  return { address: p.address ?? p.label };
}

function credentials() {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const mapsKey = process.env["GOOGLE_MAPS_API_KEY"];
  if (!lovableKey || !mapsKey)
    throw new Error("Trip search isn't set up yet (missing map connection).");
  return { lovableKey, mapsKey };
}

async function gatewayFetch(path: string, init: { body?: unknown; fieldMask?: string }) {
  const { lovableKey, mapsKey } = credentials();
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    method: init.body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${lovableKey}`,
      "X-Connection-Api-Key": mapsKey,
      "Content-Type": "application/json",
      ...(init.fieldMask ? { "X-Goog-FieldMask": init.fieldMask } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (res.status === 403) {
    const text = await res.text();
    console.error(`Google Maps 403: ${text}`);
    if (text.includes("API_KEY_HTTP_REFERRER_BLOCKED"))
      throw new Error(
        'Google Maps server key is referrer-restricted. In Google Cloud Console, set the server key application restrictions to "None" or "IP addresses".',
      );
    if (text.includes("API_KEY_SERVICE_BLOCKED"))
      throw new Error(
        "Google Maps server key does not allow this API. In Google Cloud Console, add the requested Maps API to the server key's allowed APIs.",
      );
    throw new Error(`Google Maps request denied [403]: ${text}`);
  }
  if (!res.ok) {
    const text = await res.text();
    console.error(`Gateway request failed [${res.status}]: ${text}`);
    throw new Error(`Trip lookup failed [${res.status}]: ${text}`);
  }
  return res.json();
}

export type Suggestion = { placeId: string; text: string };

export const suggestPlaces = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ input: z.string().trim().min(2).max(120), sessionToken: z.string().uuid() })
      .parse(input),
  )
  .handler(async ({ data }): Promise<Suggestion[]> => {
    const json = (await gatewayFetch("/places/v1/places:autocomplete", {
      fieldMask: "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",
      body: {
        input: localAutocompleteInput(data.input),
        sessionToken: data.sessionToken,
        includedRegionCodes: ["us"],
        locationBias: { circle: { center: CENTER, radius: 20000 } },
      },
    })) as { suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string } } }[] };
    return (json.suggestions ?? [])
      .map((s) => ({
        placeId: s.placePrediction?.placeId ?? "",
        text: s.placePrediction?.text?.text ?? "",
      }))
      .filter((s) => s.placeId && s.text)
      .slice(0, 5);
  });

const TRANSIT_MASK = [
  "routes.duration",
  "routes.distanceMeters",
  "routes.legs.steps.travelMode",
  "routes.legs.steps.staticDuration",
  "routes.legs.steps.distanceMeters",
  "routes.legs.steps.polyline.encodedPolyline",
  "routes.legs.steps.navigationInstruction.instructions",
  "routes.legs.steps.transitDetails",
].join(",");

export type PlanResult = {
  trips: Trip[];
  /** Coordinates + driving time for the Uber/Lyft buttons. */
  rideshare: {
    pickup?: LatLng | undefined;
    dropoff?: LatLng | undefined;
    driveSeconds?: number | undefined;
  };
  /** Weather at trip time in State College (null if the forecast is unavailable). */
  weather: Weather | null;
  /** First bus option that was hidden for leaving hours from now. */
  nextBusMs?: number | undefined;
  /** Late night with no bus for hours. */
  serviceOver: { nextBusMs?: number | undefined } | null;
  walkOnly: WalkOnly;
  searchedAt: string;
  holiday: string | null;
  reducedService: boolean;
  /** Finals-week "Full Service Lite". */
  liteService: boolean;
  /** One-off schedule note for the day (e.g. early end on Christmas Eve). */
  serviceNote: string | null;
  outsideCata: boolean;
  emptyReason: "holiday" | "outside" | "short-walk" | "no-service" | null;
};

// One bounded lookup per destination; avoid repeated billable county checks.
const countyCache = new Map<string, { county: string | undefined; expires: number }>();
async function destinationCounty(p: PlaceRef): Promise<string | undefined> {
  const key = JSON.stringify(waypoint(p));
  const cached = countyCache.get(key);
  if (cached && cached.expires > Date.now() && !p.sessionToken) return cached.county;
  let county: string | undefined;
  if (p.placeId) {
    const suffix = p.sessionToken ? `?sessionToken=${encodeURIComponent(p.sessionToken)}` : "";
    const place = (await gatewayFetch(
      `/places/v1/places/${encodeURIComponent(p.placeId)}${suffix}`,
      { fieldMask: "addressComponents" },
    )) as { addressComponents?: { longText?: string; types?: string[] }[] };
    county = place.addressComponents?.find((c) =>
      c.types?.includes("administrative_area_level_2"),
    )?.longText;
  } else {
    const query = p.location
      ? `latlng=${p.location.lat},${p.location.lng}`
      : `address=${encodeURIComponent(p.address ?? p.label)}`;
    const json = (await gatewayFetch(`/maps/api/geocode/json?${query}`, {})) as {
      status?: string;
      error_message?: string;
      results?: { address_components?: { long_name?: string; types?: string[] }[] }[];
    };
    if (json.status && json.status !== "OK" && json.status !== "ZERO_RESULTS")
      throw new Error(`Location lookup failed: ${json.status}. ${json.error_message ?? ""}`);
    county = json.results?.[0]?.address_components?.find((c) =>
      c.types?.includes("administrative_area_level_2"),
    )?.long_name;
  }
  if (countyCache.size >= 100) countyCache.clear();
  countyCache.set(key, { county, expires: Date.now() + 60 * 60 * 1000 });
  return county;
}

export const planTrip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        origin: placeSchema,
        destination: placeSchema,
        timing: z.enum(["now", "depart", "arrive"]),
        time: z.string().datetime().optional(),
        // Looked up in the browser (the server can't always reach the forecast service).
        weather: z
          .object({ tempF: z.number(), summary: z.string().max(40), bad: z.boolean() })
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<PlanResult> => {
    // Repeat searches (same places, same minute) reuse the last answer instead of ~15 billable Maps calls.
    const cacheKey = JSON.stringify([
      waypoint(data.origin),
      waypoint(data.destination),
      data.timing,
      data.time ? Math.floor(Date.parse(data.time) / 60_000) : Math.floor(Date.now() / 60_000),
      data.weather?.bad ?? null,
    ]);
    const hit = planCache.get(cacheKey);
    if (hit && hit.expires > Date.now()) return hit.result;
    const result = await planUncached(data);
    if (planCache.size >= 50) planCache.clear();
    planCache.set(cacheKey, { result, expires: Date.now() + 5 * 60_000 });
    return result;
  });

const planCache = new Map<string, { result: PlanResult; expires: number }>();

type PlanInput = {
  origin: PlaceRef;
  destination: PlaceRef;
  timing: "now" | "depart" | "arrive";
  time?: string | undefined;
  weather?: Weather | null | undefined;
};

async function planUncached(data: PlanInput): Promise<PlanResult> {
  const requestedMs = data.time ? Date.parse(data.time) : Date.now();
  const status = serviceStatus(new Date(requestedMs));
  const base = {
    origin: waypoint(data.origin),
    destination: waypoint(data.destination),
    travelMode: "TRANSIT",
    computeAlternativeRoutes: true,
    ...(data.timing !== "arrive" ? { departureTime: new Date(requestedMs).toISOString() } : {}),
    ...(data.timing === "arrive" && data.time ? { arrivalTime: data.time } : {}),
  };

  const weatherP: Promise<Weather | null> =
    data.weather !== undefined ? Promise.resolve(data.weather) : weatherAt(requestedMs);
  const [lessWalking, fewerTransfers, county, walk, drive] = await Promise.all([
    status.holiday
      ? Promise.resolve({ routes: [] })
      : gatewayFetch("/routes/directions/v2:computeRoutes", {
          fieldMask: TRANSIT_MASK,
          body: {
            ...base,
            transitPreferences: { allowedTravelModes: ["BUS"], routingPreference: "LESS_WALKING" },
          },
        }),
    status.holiday
      ? Promise.resolve({ routes: [] })
      : gatewayFetch("/routes/directions/v2:computeRoutes", {
          fieldMask: TRANSIT_MASK,
          body: {
            ...base,
            transitPreferences: {
              allowedTravelModes: ["BUS"],
              routingPreference: "FEWER_TRANSFERS",
            },
          },
        }),
    destinationCounty(data.destination),
    gatewayFetch("/routes/directions/v2:computeRoutes", {
      fieldMask: "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline",
      body: { origin: base.origin, destination: base.destination, travelMode: "WALK" },
    }).catch(() => ({ routes: [] })),
    gatewayFetch("/routes/directions/v2:computeRoutes", {
      fieldMask: "routes.duration,routes.legs.startLocation,routes.legs.endLocation",
      body: { origin: base.origin, destination: base.destination, travelMode: "DRIVE" },
    }).catch(() => ({ routes: [] })),
  ]);

  const raw: RawRoute[] = [
    ...((lessWalking as { routes?: RawRoute[] }).routes ?? []),
    ...((fewerTransfers as { routes?: RawRoute[] }).routes ?? []),
  ];
  const ref = {
    mode: data.timing === "arrive" ? ("arrive" as const) : ("depart" as const),
    refMs: requestedMs,
  };
  const ranked = rankTrips(
    dedupeTrips(
      raw.map((r, i) => markServiceArea(normalizeRoute(r, `t${i}`), outsideCentreCounty(county))),
    )
      .filter((t) => t.busRides > 0 && availableCataTrip(t, new Date(requestedMs)))
      .filter((t) => ref.mode !== "depart" || t.startMs == null || t.startMs >= requestedMs),
    ref,
  );
  const grouped = groupByRoute(ranked).map((t) => anchorTrip(t, ref));

  const w = (
    walk as {
      routes?: {
        duration?: string;
        distanceMeters?: number;
        polyline?: { encodedPolyline?: string };
      }[];
    }
  ).routes?.[0];
  const walkOnly: WalkOnly =
    w && parseDuration(w.duration) > 0 && parseDuration(w.duration) <= MAX_WALK_SECONDS
      ? {
          seconds: parseDuration(w.duration),
          meters: w.distanceMeters ?? 0,
          polyline: w.polyline?.encodedPolyline ?? "",
        }
      : null;

  // Hide bus options hours away when walking or a sooner bus exists (depart mode only).
  const trimmed =
    ref.mode === "depart" ? trimFarFuture(grouped, requestedMs, !!walkOnly) : { buses: grouped };
  const buses = trimmed.buses;
  const outsideCata = outsideCentreCounty(county) || buses.some((t) => t.outsideCata);
  const weather = await weatherP;
  let trips = compareOptions(buses, walkOnly, ref, { badWeather: weather?.bad ?? false });

  const d = (drive as { routes?: DriveRoute[] }).routes?.[0];
  const rideshare = {
    pickup: latLng(d?.legs?.[0]?.startLocation) ?? data.origin.location,
    dropoff: latLng(d?.legs?.[0]?.endLocation) ?? data.destination.location,
    driveSeconds: d?.duration ? parseDuration(d.duration) : undefined,
  };

  const firstBusStart = grouped
    .map((t) => t.startMs)
    .filter((x): x is number => x != null)
    .sort((a, b) => a - b)[0];
  const serviceOver =
    ref.mode === "depart" && !status.holiday && serviceOverTonight(requestedMs, firstBusStart)
      ? { nextBusMs: firstBusStart }
      : null;

  if (ref.mode === "depart" && !status.holiday && !serviceOver) {
    trips = await addLastBusFlags(trips, base);
    trips = await addMeetEarlier(trips, base, requestedMs);
  }

  return {
    trips,
    walkOnly,
    rideshare,
    serviceOver,
    weather,
    nextBusMs: trimmed.nextBusMs,
    searchedAt: new Date().toISOString(),
    holiday: status.holiday,
    reducedService: status.reduced,
    liteService: status.lite,
    serviceNote: status.note,
    outsideCata,
    emptyReason: emptyTripReason(buses, walkOnly, status.holiday, outsideCata),
  };
}

type GLatLng = { latLng?: { latitude: number; longitude: number } };
type DriveRoute = {
  duration?: string;
  legs?: { startLocation?: GLatLng; endLocation?: GLatLng }[];
};
const latLng = (l?: GLatLng): LatLng | undefined =>
  l?.latLng ? { lat: l.latLng.latitude, lng: l.latLng.longitude } : undefined;
const firstBus = (t: Trip) => t.segments.find((s): s is BusSegment => s.type === "bus");
const msOf = (iso?: string) => (iso ? Date.parse(iso) : NaN);

type TransitBase = { origin: unknown; destination: unknown };

async function transitRoutes(
  origin: unknown,
  destination: unknown,
  departIso: string,
): Promise<Trip[]> {
  const json = (await gatewayFetch("/routes/directions/v2:computeRoutes", {
    fieldMask: TRANSIT_MASK,
    body: {
      origin,
      destination,
      travelMode: "TRANSIT",
      computeAlternativeRoutes: true,
      departureTime: departIso,
      transitPreferences: { allowedTravelModes: ["BUS"] },
    },
  })) as { routes?: RawRoute[] };
  return (json.routes ?? []).map((r, i) => normalizeRoute(r, `x${i}`));
}

/** Evening only: is there another run of this trip's first bus within 2 hours? */
async function addLastBusFlags(trips: Trip[], base: TransitBase): Promise<Trip[]> {
  const targets = trips.filter((t) => t.busRides > 0).slice(0, 2);
  const flags = await Promise.all(
    targets.map(async (t) => {
      const b = firstBus(t);
      const dep = msOf(b?.departTime);
      if (!b || !Number.isFinite(dep) || !isEvening(dep)) return [t.id, false] as const;
      try {
        const later = await transitRoutes(
          base.origin,
          base.destination,
          new Date(dep + 60_000).toISOString(),
        );
        const next = later
          .map(firstBus)
          .filter(
            (x): x is BusSegment => !!x && x.lineShort.toUpperCase() === b.lineShort.toUpperCase(),
          )
          .map((x) => msOf(x.departTime))
          .filter((x) => Number.isFinite(x) && x > dep)
          .sort((x, y) => x - y)[0];
        return [t.id, isLastRun(dep, next)] as const;
      } catch {
        return [t.id, false] as const;
      }
    }),
  );
  const last = new Map(flags);
  return trips.map((t) => (last.get(t.id) ? { ...t, lastBus: true } : t));
}

/**
 * Instead of standing at the stop, walk back to the previous stop on the same bus run and meet it there.
 * Google gives no stop order, so: look up nearby bus stops, ask Routes for trips from each, and keep the ones
 * whose first bus is the same run arriving earlier. Never fails the search.
 */
async function addMeetEarlier(
  trips: Trip[],
  base: TransitBase,
  requestedMs: number,
): Promise<Trip[]> {
  const idx = trips.findIndex((t) => t.busRides > 0);
  const trip = trips[idx];
  const b = trip ? firstBus(trip) : undefined;
  const dep = msOf(b?.departTime);
  if (!trip || !b?.fromLocation || !Number.isFinite(dep) || trip.startMs == null) return trips;
  if ((trip.startMs - requestedMs) / 1000 < MEET_EARLIER_MIN_WAIT_SECONDS) return trips;
  try {
    const nearby = (await gatewayFetch("/places/v1/places:searchNearby", {
      fieldMask: "places.displayName,places.location",
      body: {
        includedTypes: ["bus_stop"],
        maxResultCount: 10,
        rankPreference: "DISTANCE",
        locationRestriction: {
          circle: {
            center: { latitude: b.fromLocation.lat, longitude: b.fromLocation.lng },
            radius: 600,
          },
        },
      },
    })) as {
      places?: {
        displayName?: { text?: string };
        location?: { latitude: number; longitude: number };
      }[];
    };
    const candidates = (nearby.places ?? [])
      .flatMap((p) =>
        p.location
          ? [
              {
                name: p.displayName?.text ?? "Bus stop",
                location: { lat: p.location.latitude, lng: p.location.longitude },
              },
            ]
          : [],
      )
      .filter((c) => metersBetween(c.location, b.fromLocation!) > 30)
      .slice(0, 4);
    const matches = (
      await Promise.all(
        candidates.map(async (c) => {
          const from = {
            location: { latLng: { latitude: c.location.lat, longitude: c.location.lng } },
          };
          const routes = await transitRoutes(
            from,
            base.destination,
            new Date(requestedMs).toISOString(),
          ).catch(() => []);
          const run = routes
            .map(firstBus)
            .find((x): x is BusSegment => !!x && sameRunEarlier(b, x));
          if (!run) return null;
          const walk = (await gatewayFetch("/routes/directions/v2:computeRoutes", {
            fieldMask: "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline",
            body: { origin: base.origin, destination: from, travelMode: "WALK" },
          }).catch(() => ({ routes: [] }))) as {
            routes?: {
              duration?: string;
              distanceMeters?: number;
              polyline?: { encodedPolyline?: string };
            }[];
          };
          const w = walk.routes?.[0];
          const walkSeconds = parseDuration(w?.duration);
          const busMs = msOf(run.departTime);
          if (
            !walkSeconds ||
            walkSeconds > 15 * 60 ||
            !canMeetEarlier(requestedMs, walkSeconds, busMs)
          )
            return null;
          const leaveMs = Math.max(
            requestedMs,
            busMs - MEET_EARLIER_MARGIN_SECONDS * 1000 - walkSeconds * 1000,
          );
          const m: MeetEarlier = {
            lineShort: b.lineShort,
            lineName: b.lineName,
            originalStop: b.fromStop,
            originalBusMs: dep,
            stopName: run.fromStop || c.name,
            stopLocation: c.location,
            leaveMs,
            reachStopMs: leaveMs + walkSeconds * 1000,
            busMs,
            walkSeconds,
            walkMeters: w?.distanceMeters ?? 0,
            walkPolyline: w?.polyline?.encodedPolyline,
          };
          return m;
        }),
      )
    ).filter((m): m is MeetEarlier => m != null);
    // Meet the bus as early as you can (furthest back along the route).
    const best = matches.sort((x, y) => x.busMs - y.busMs)[0];
    if (!best) return trips;
    return trips.map((t, i) => (i === idx ? { ...t, meetEarlier: best } : t));
  } catch (e) {
    console.error("meet-earlier lookup failed", e);
    return trips;
  }
}
