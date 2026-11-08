import { describe, expect, it } from "vitest";
import { rankTrips, tripFare, walkingIsFaster, normalizeRoute, isFreeLine } from "@/lib/trips";
import { tripTips } from "@/lib/cata";

const base = { transfers: 0, walkSeconds: 0, busRides: 1, free: true };

describe("fares", () => {
  it("Blue Loop, White Loop and Red Link are free", () => {
    expect(isFreeLine("BL", "Blue Loop")).toBe(true);
    expect(isFreeLine("WL", "White Loop")).toBe(true);
    expect(isFreeLine("RL", "Red Link")).toBe(true);
  });

  it("community routes cost $2.50", () => {
    expect(tripFare([{ lineShort: "N", lineName: "Martin St/Aaron Dr" }])).toEqual({ free: false, fareText: "$2.50" });
  });

  it("a Loop + community transfer is still one $2.50 fare", () => {
    expect(
      tripFare([
        { lineShort: "N", lineName: "Martin St/Aaron Dr" },
        { lineShort: "BL", lineName: "Blue Loop" },
      ]).fareText,
    ).toBe("$2.50");
  });
});

describe("bus-first ranking", () => {
  it("a bus trip ranks above a faster trip with no bus", () => {
    const ranked = rankTrips([
      { ...base, id: "walk", busRides: 0, totalSeconds: 300 },
      { ...base, id: "bus", totalSeconds: 900 },
    ]);
    expect(ranked[0]?.id).toBe("bus");
  });

  it("a free Loop wins over a paid route that is only a few minutes faster", () => {
    const ranked = rankTrips([
      { ...base, id: "paid", free: false, totalSeconds: 10 * 60 },
      { ...base, id: "free", free: true, totalSeconds: 14 * 60 },
    ]);
    expect(ranked[0]?.id).toBe("free");
  });

  it("less walking wins between otherwise equal trips", () => {
    const ranked = rankTrips([
      { ...base, id: "more-walk", totalSeconds: 900, walkSeconds: 600 },
      { ...base, id: "less-walk", totalSeconds: 900, walkSeconds: 120 },
    ]);
    expect(ranked[0]?.id).toBe("less-walk");
  });
});

describe("walking comparison", () => {
  it("flags when walking the whole way is faster than the best bus", () => {
    expect(walkingIsFaster({ totalSeconds: 900 }, { seconds: 600, meters: 800, polyline: "" })).toBe(true);
    expect(walkingIsFaster({ totalSeconds: 900 }, { seconds: 1800, meters: 2400, polyline: "" })).toBe(false);
  });
});

describe("normalizing a route", () => {
  it("merges consecutive walk steps and totals walking", () => {
    const trip = normalizeRoute(
      {
        duration: "1000s",
        legs: [
          {
            steps: [
              { travelMode: "WALK", staticDuration: "60s", distanceMeters: 100 },
              { travelMode: "WALK", staticDuration: "120s", distanceMeters: 150 },
              {
                travelMode: "TRANSIT",
                staticDuration: "600s",
                distanceMeters: 4000,
                transitDetails: { transitLine: { nameShort: "WL", name: "White Loop" }, stopCount: 5 },
              },
              { travelMode: "WALK", staticDuration: "60s", distanceMeters: 50 },
            ],
          },
        ],
      },
      "x",
    );
    expect(trip.segments.map((s) => s.type)).toEqual(["walk", "bus", "walk"]);
    expect(trip.walkSeconds).toBe(240);
    expect(trip.walkMeters).toBe(300);
    expect(trip.free).toBe(true);
    expect(trip.waitSeconds).toBe(160);
  });
});

describe("trip tips", () => {
  const monday = new Date(2026, 10, 9, 14, 0);
  it("tells riders to leave 10 minutes early when there is a transfer", () => {
    const tips = tripTips({ trip: { transfers: 1, free: false, busRides: 2 }, originLabel: "HUB", destinationLabel: "Toftrees", when: monday });
    expect(tips.some((t) => t.id === "transfer")).toBe(true);
  });
  it("flags the airport as outside CATA", () => {
    const tips = tripTips({ originLabel: "HUB", destinationLabel: "University Park Airport", when: monday });
    expect(tips.some((t) => t.id === "out-of-scope")).toBe(true);
  });
  it("never shows a fare tip for a free trip", () => {
    const tips = tripTips({ trip: { transfers: 0, free: true, busRides: 1 }, originLabel: "HUB", destinationLabel: "Old Main", when: monday });
    expect(tips.some((t) => t.id === "fare")).toBe(false);
  });
});

describe("departure timing", () => {
  it("a bus leaving soon beats the same trip leaving an hour later", () => {
    const now = Date.parse("2026-11-09T15:00:00Z");
    const ranked = rankTrips(
      [
        { ...base, id: "later", totalSeconds: 1500, startMs: now + 60 * 60000 },
        { ...base, id: "soon", totalSeconds: 1500, startMs: now + 10 * 60000 },
      ],
      { mode: "depart", refMs: now },
    );
    expect(ranked[0]?.id).toBe("soon");
  });
});
