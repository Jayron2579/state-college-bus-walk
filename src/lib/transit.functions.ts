import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  dedupeTrips,
  groupByRoute,
  normalizeRoute,
  parseDuration,
  rankTrips,
  type RawRoute,
  type Trip,
  type WalkOnly,
} from "./trips";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/google_maps";
const CENTER = { latitude: 40.7982, longitude: -77.8599 };

const placeSchema = z.object({
  label: z.string().min(1).max(200),
  placeId: z.string().min(1).max(300).optional(),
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

async function gatewayFetch(path: string, init: { body: unknown; fieldMask: string }) {
  const { lovableKey, mapsKey } = credentials();
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${lovableKey}`,
      "X-Connection-Api-Key": mapsKey,
      "Content-Type": "application/json",
      "X-Goog-FieldMask": init.fieldMask,
    },
    body: JSON.stringify(init.body),
  });
  if (res.status === 403) {
    const text = await res.text();
    console.error(`Google Maps 403: ${text}`);
    throw new Error("Google Maps denied this request (403). The map connection's key may be restricted.");
  }
  if (!res.ok) {
    const text = await res.text();
    console.error(`Gateway request failed [${res.status}]: ${text}`);
    throw new Error(`Trip lookup failed [${res.status}]: ${text.slice(0, 300)}`);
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
        input: data.input,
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
};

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
    const base = {
      origin: waypoint(data.origin),
      destination: waypoint(data.destination),
      travelMode: "TRANSIT",
      computeAlternativeRoutes: true,
      ...(data.timing === "depart" && data.time ? { departureTime: data.time } : {}),
      ...(data.timing === "arrive" && data.time ? { arrivalTime: data.time } : {}),
    };

    const [lessWalking, fewerTransfers, walk] = await Promise.all([
      gatewayFetch("/routes/directions/v2:computeRoutes", {
        fieldMask: TRANSIT_MASK,
        body: { ...base, transitPreferences: { allowedTravelModes: ["BUS"], routingPreference: "LESS_WALKING" } },
      }),
      gatewayFetch("/routes/directions/v2:computeRoutes", {
        fieldMask: TRANSIT_MASK,
        body: { ...base, transitPreferences: { allowedTravelModes: ["BUS"], routingPreference: "FEWER_TRANSFERS" } },
      }).catch(() => ({ routes: [] })),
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
      refMs: data.time ? Date.parse(data.time) : Date.now(),
    };
    const ranked = rankTrips(
      dedupeTrips(raw.map((r, i) => normalizeRoute(r, `t${i}`))).filter((t) => t.busRides > 0),
      ref,
    );
    const trips = groupByRoute(ranked).slice(0, 4);

    const w = (walk as { routes?: { duration?: string; distanceMeters?: number; polyline?: { encodedPolyline?: string } }[] })
      .routes?.[0];
    const walkOnly: WalkOnly = w
      ? { seconds: parseDuration(w.duration), meters: w.distanceMeters ?? 0, polyline: w.polyline?.encodedPolyline ?? "" }
      : null;

    return { trips, walkOnly, searchedAt: new Date().toISOString() };
  });
