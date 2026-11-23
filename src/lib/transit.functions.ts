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
  type RawRoute,
  type Trip,
  type WalkOnly,
} from "./trips";
import { availableCataTrip, localAutocompleteInput, serviceStatus } from "./cata";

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
  if (p.location) return { location: { latLng: { latitude: p.location.lat, longitude: p.location.lng } } };
  return { address: p.address ?? p.label };
}

function credentials() {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const mapsKey = process.env["GOOGLE_MAPS_API_KEY"];
  if (!lovableKey || !mapsKey) throw new Error("Trip search isn't set up yet (missing map connection).");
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
    if (text.includes("API_KEY_HTTP_REFERRER_BLOCKED")) throw new Error('Google Maps server key is referrer-restricted. In Google Cloud Console, set the server key application restrictions to "None" or "IP addresses".');
    if (text.includes("API_KEY_SERVICE_BLOCKED")) throw new Error("Google Maps server key does not allow this API. In Google Cloud Console, add the requested Maps API to the server key's allowed APIs.");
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
    z.object({ input: z.string().trim().min(2).max(120), sessionToken: z.string().uuid() }).parse(input),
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
      .map((s) => ({ placeId: s.placePrediction?.placeId ?? "", text: s.placePrediction?.text?.text ?? "" }))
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
  walkOnly: WalkOnly;
  searchedAt: string;
  holiday: string | null;
  reducedService: boolean;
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
    const place = await gatewayFetch(`/places/v1/places/${encodeURIComponent(p.placeId)}${suffix}`, { fieldMask: "addressComponents" }) as { addressComponents?: { longText?: string; types?: string[] }[] };
    county = place.addressComponents?.find((c) => c.types?.includes("administrative_area_level_2"))?.longText;
  } else {
    const query = p.location ? `latlng=${p.location.lat},${p.location.lng}` : `address=${encodeURIComponent(p.address ?? p.label)}`;
    const json = await gatewayFetch(`/maps/api/geocode/json?${query}`, {}) as { status?: string; error_message?: string; results?: { address_components?: { long_name?: string; types?: string[] }[] }[] };
    if (json.status && json.status !== "OK" && json.status !== "ZERO_RESULTS") throw new Error(`Location lookup failed: ${json.status}. ${json.error_message ?? ""}`);
    county = json.results?.[0]?.address_components?.find((c) => c.types?.includes("administrative_area_level_2"))?.long_name;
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
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<PlanResult> => {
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

    const [lessWalking, fewerTransfers, walk, county] = await Promise.all([
      status.holiday ? Promise.resolve({ routes: [] }) : gatewayFetch("/routes/directions/v2:computeRoutes", {
        fieldMask: TRANSIT_MASK,
        body: { ...base, transitPreferences: { allowedTravelModes: ["BUS"], routingPreference: "LESS_WALKING" } },
      }),
      status.holiday ? Promise.resolve({ routes: [] }) : gatewayFetch("/routes/directions/v2:computeRoutes", {
        fieldMask: TRANSIT_MASK,
        body: { ...base, transitPreferences: { allowedTravelModes: ["BUS"], routingPreference: "FEWER_TRANSFERS" } },
      }),
      destinationCounty(data.destination),
      gatewayFetch("/routes/directions/v2:computeRoutes", {
        fieldMask: "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline",
        body: { origin: base.origin, destination: base.destination, travelMode: "WALK" },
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
      dedupeTrips(raw.map((r, i) => markServiceArea(normalizeRoute(r, `t${i}`), outsideCentreCounty(county))))
        .filter((t) => t.busRides > 0 && availableCataTrip(t, new Date(requestedMs)))
        .filter((t) => ref.mode !== "depart" || t.startMs == null || t.startMs >= requestedMs),
      ref,
    );
    const buses = groupByRoute(ranked).map((t) => anchorTrip(t, ref));

    const w = (walk as { routes?: { duration?: string; distanceMeters?: number; polyline?: { encodedPolyline?: string } }[] })
      .routes?.[0];
    const walkOnly: WalkOnly = w && parseDuration(w.duration) > 0 && parseDuration(w.duration) <= MAX_WALK_SECONDS
      ? { seconds: parseDuration(w.duration), meters: w.distanceMeters ?? 0, polyline: w.polyline?.encodedPolyline ?? "" }
      : null;

    const outsideCata = outsideCentreCounty(county) || buses.some((t) => t.outsideCata);
    const trips = compareOptions(buses, walkOnly, ref);
    return { trips, walkOnly, searchedAt: new Date().toISOString(), holiday: status.holiday,
      reducedService: status.reduced, outsideCata, emptyReason: emptyTripReason(buses, walkOnly, status.holiday, outsideCata) };
  });
