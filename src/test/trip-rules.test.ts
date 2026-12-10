import { describe, expect, it } from "vitest";
import {
  rankTrips,
  tripFare,
  walkingIsFaster,
  normalizeRoute,
  isFreeLine,
  anchorTrip,
  compareOptions,
  markServiceArea,
  outsideCentreCounty,
  emptyTripReason,
  sameRunEarlier,
  canMeetEarlier,
  isLastRun,
  serviceOverTonight,
  trimFarFuture,
  groupByRoute,
  type Trip,
  type BusSegment,
} from "@/lib/trips";
import {
  tripTips,
  availableCataTrip,
  serviceStatus,
  localAutocompleteInput,
  rideshareLinks,
  weatherVerdict,
  findNickname,
  matchNicknames,
} from "@/lib/cata";

const base = { transfers: 0, walkSeconds: 0, busRides: 1, free: true };

describe("fares", () => {
  it("Blue Loop, White Loop and Red Link are free", () => {
    expect(isFreeLine("BL", "Blue Loop")).toBe(true);
    expect(isFreeLine("WL", "White Loop")).toBe(true);
    expect(isFreeLine("RL", "Red Link")).toBe(true);
  });

  it("community routes cost $2.50", () => {
    expect(tripFare([{ lineShort: "N", lineName: "Martin St/Aaron Dr" }])).toEqual({
      free: false,
      fareText: "$2.50",
    });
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

describe("arrival-based ranking", () => {
  it("a faster walk ranks above a bus", () => {
    const ranked = rankTrips([
      { ...base, id: "walk", busRides: 0, totalSeconds: 300 },
      { ...base, id: "bus", totalSeconds: 900 },
    ]);
    expect(ranked[0]?.id).toBe("walk");
  });

  it("a faster paid route wins over a free Loop", () => {
    const ranked = rankTrips([
      { ...base, id: "paid", free: false, totalSeconds: 10 * 60 },
      { ...base, id: "free", free: true, totalSeconds: 14 * 60 },
    ]);
    expect(ranked[0]?.id).toBe("paid");
  });

  it("less walking wins between otherwise equal trips", () => {
    const ranked = rankTrips([
      { ...base, id: "more-walk", totalSeconds: 900, walkSeconds: 600 },
      { ...base, id: "less-walk", totalSeconds: 900, walkSeconds: 120 },
    ]);
    expect(ranked[0]?.id).toBe("less-walk");
  });
});

const requested = Date.parse("2026-11-23T19:00:00Z"); // Mon 2 PM Eastern
const ref = { mode: "depart" as const, refMs: requested };
function option(id: string, minutes: number, startMinutes = 0, short = "BL"): Trip {
  return normalizeRoute(
    {
      duration: `${minutes * 60}s`,
      legs: [
        {
          steps: [
            {
              travelMode: "TRANSIT",
              staticDuration: `${minutes * 60}s`,
              transitDetails: {
                transitLine: {
                  nameShort: short,
                  name: short === "BL" ? "Blue Loop" : "Community route",
                  agencies: [{ name: "Centre Area Transportation Authority" }],
                },
                stopDetails: {
                  departureTime: new Date(requested + startMinutes * 60000).toISOString(),
                  arrivalTime: new Date(requested + (startMinutes + minutes) * 60000).toISOString(),
                },
              },
            },
          ],
        },
      ],
    },
    id,
  );
}

describe("tested comparison regressions", () => {
  it("1: an 88-minute wait plus 13-minute journey headlines as 101 minutes", () => {
    const trip = anchorTrip(option("late", 13, 88), ref);
    expect(trip.totalSeconds).toBe(101 * 60);
    expect(trip.waitSeconds).toBe(88 * 60);
    expect(compareOptions([trip, anchorTrip(option("early", 25), ref)], null, ref)[0]?.id).toBe(
      "early",
    );
  });
  it("2: N arriving at 9:16 beats Blue Loop at 9:26 regardless of fare", () => {
    const options = compareOptions(
      [anchorTrip(option("BL", 26), ref), anchorTrip(option("N", 16, 0, "N"), ref)],
      null,
      ref,
    );
    expect(options[0]?.id).toBe("N");
    expect(options[0]?.labels).toContain("Recommended");
    expect(options[0]?.labels).toContain("Fastest overall");
    expect(options[0]?.labels).toContain("Fastest bus");
    expect(options[1]?.labels).toContain("Cheapest");
  });
  it("3: a 9-minute walk goes before a 10-minute Blue Loop", () => {
    const options = compareOptions(
      [anchorTrip(option("bus", 10), ref)],
      { seconds: 9 * 60, meters: 700, polyline: "" },
      ref,
    );
    expect(options[0]?.id).toBe("walk");
    expect(options[0]?.labels).toContain("Recommended");
    expect(options[0]?.labels).toContain("Walk only");
  });
  it("3: walking is recommended at exactly 3 minutes slower, but not beyond", () => {
    const bus = anchorTrip(option("bus", 10), ref);
    expect(
      compareOptions([bus], { seconds: 13 * 60, meters: 1000, polyline: "" }, ref)[0]?.id,
    ).toBe("walk");
    expect(
      compareOptions([bus], { seconds: 13 * 60 + 1, meters: 1000, polyline: "" }, ref)[0]?.id,
    ).toBe("bus");
  });
  it("4: walk options have request-anchored timing and complete journey metrics", () => {
    const walk = compareOptions([], { seconds: 540, meters: 700, polyline: "" }, ref)[0];
    expect(walk).toMatchObject({
      totalSeconds: 540,
      startMs: requested,
      endMs: requested + 540000,
      walkSeconds: 540,
      walkMeters: 700,
      busSeconds: 0,
      transfers: 0,
      fareText: "Free",
    });
  });
  it("4: bus cards count initial and transfer waits once, alongside walking", () => {
    const bus = { ...option("bus", 20, 10), walkSeconds: 120, busSeconds: 900, transfers: 1 };
    expect(anchorTrip(bus, ref)).toMatchObject({
      totalSeconds: 1800,
      waitSeconds: 780,
      walkSeconds: 120,
      busSeconds: 900,
      transfers: 1,
    });
  });
  it.each([
    ["2026-11-26T17:27:00Z", "Thanksgiving Day"],
    ["2026-12-25T17:00:00Z", "Christmas Day"],
    ["2027-01-01T17:00:00Z", "New Year's Day"],
  ])("5: %s has no CATA buses and retains walking", (date, holiday) => {
    const when = new Date(date);
    expect(serviceStatus(when).holiday).toBe(holiday);
    expect(availableCataTrip(option("CC", 15, 0, "CC"), when)).toBe(false);
    expect(
      compareOptions(
        [],
        { seconds: 600, meters: 800, polyline: "" },
        { mode: "depart", refMs: when.getTime() },
      )[0]?.id,
    ).toBe("walk");
  });
  it.each([
    "2026-11-23",
    "2026-11-29",
    "2026-12-21",
    "2027-01-10",
    "2027-01-18",
    "2027-03-08",
    "2027-03-14",
    "2027-06-15",
  ])("6: reduced period includes %s", (date) => {
    expect(serviceStatus(new Date(`${date}T17:00:00Z`)).reduced).toBe(true);
  });
  it.each(["2026-11-22", "2026-11-30", "2026-12-20", "2027-01-11", "2027-03-15", "2027-05-07"])(
    "6: regular service resumes outside periods on %s",
    (date) => {
      expect(serviceStatus(new Date(`${date}T17:00:00Z`)).reduced).toBe(false);
    },
  );
  it.each(["WL", "RL", "HU", "NE", "RC", "VE", "WE"])(
    "6: %s is off during reduced service",
    (short) => {
      expect(availableCataTrip(option(short, 15, 0, short), new Date(requested))).toBe(false);
    },
  );
  it("6: Blue Loop and community routes remain during reduced service", () => {
    expect(availableCataTrip(option("BL", 15), new Date(requested))).toBe(true);
    expect(availableCataTrip(option("N", 15, 0, "N"), new Date(requested))).toBe(true);
  });
  it("5: midnight service checks use Eastern date, not server UTC", () => {
    expect(serviceStatus(new Date("2026-11-27T02:00:00Z")).holiday).toBe("Thanksgiving Day");
  });
  it("7: short-trip empty results recommend walking, not a service outage", () => {
    expect(emptyTripReason([], { seconds: 540, meters: 700, polyline: "" }, null, false)).toBe(
      "short-walk",
    );
    expect(
      emptyTripReason([], { seconds: 540, meters: 700, polyline: "" }, "Thanksgiving Day", false),
    ).toBe("holiday");
  });
  it.each(["Fullington Trailways", "Port Authority", "Megabus"])(
    "8: %s never receives the CATA fare",
    (agency) => {
      const bus = option("N", 16, 0, "N");
      bus.segments.forEach((s) => {
        if (s.type === "bus") s.agencies = [agency];
      });
      expect(markServiceArea(bus, false)).toMatchObject({
        outsideCata: true,
        free: false,
        fareText: "Fare varies by carrier",
      });
      expect(
        tripTips({
          trip: markServiceArea(bus, false),
          originLabel: "HUB",
          destinationLabel: "Pittsburgh",
          when: new Date(requested),
        }).some((t) => t.id === "fare"),
      ).toBe(false);
    },
  );
  it("8: an outside-Centre-County destination never gets CATA fare", () => {
    expect(outsideCentreCounty("Allegheny County")).toBe(true);
    expect(outsideCentreCounty("Centre County")).toBe(false);
    expect(outsideCentreCounty(undefined)).toBe(false);
    expect(markServiceArea(option("N", 16, 0, "N"), true).fareText).not.toBe("$2.50");
  });
  it("8: 2-hour walk remains, longer walks and 59-hour airport walks are hidden", () => {
    expect(compareOptions([], { seconds: 7200, meters: 10000, polyline: "" }, ref)).toHaveLength(1);
    expect(compareOptions([], { seconds: 7201, meters: 10000, polyline: "" }, ref)).toHaveLength(0);
    expect(
      compareOptions([], { seconds: 59 * 3600 + 42 * 60, meters: 200000, polyline: "" }, ref),
    ).toHaveLength(0);
  });
  it("9: ambiguous Allen/College intersection searches include State College", () => {
    expect(localAutocompleteInput("Allen St and College Ave")).toBe(
      "Allen St and College Ave, State College, PA",
    );
    expect(localAutocompleteInput("HUB, University Park, PA")).toBe("HUB, University Park, PA");
  });
  it("arrive-by walking leaves nine minutes before the requested arrival", () => {
    const walk = compareOptions(
      [],
      { seconds: 540, meters: 700, polyline: "" },
      { mode: "arrive", refMs: requested },
    )[0];
    expect(walk?.startMs).toBe(requested - 540000);
    expect(walk?.endMs).toBe(requested);
  });
});

describe("walking comparison", () => {
  it("flags when walking the whole way is faster than the best bus", () => {
    expect(
      walkingIsFaster({ totalSeconds: 900 }, { seconds: 600, meters: 800, polyline: "" }),
    ).toBe(true);
    expect(
      walkingIsFaster({ totalSeconds: 900 }, { seconds: 1800, meters: 2400, polyline: "" }),
    ).toBe(false);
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
                transitDetails: {
                  transitLine: { nameShort: "WL", name: "White Loop" },
                  stopCount: 5,
                },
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
    const tips = tripTips({
      trip: { transfers: 1, free: false, busRides: 2 },
      originLabel: "HUB",
      destinationLabel: "Toftrees",
      when: monday,
    });
    expect(tips.some((t) => t.id === "transfer")).toBe(true);
  });
  it("flags the airport as outside CATA", () => {
    const tips = tripTips({
      originLabel: "HUB",
      destinationLabel: "University Park Airport",
      when: monday,
    });
    expect(tips.some((t) => t.id === "out-of-scope")).toBe(true);
  });
  it("never shows a fare tip for a free trip", () => {
    const tips = tripTips({
      trip: { transfers: 0, free: true, busRides: 1 },
      originLabel: "HUB",
      destinationLabel: "Old Main",
      when: monday,
    });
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

describe("December additions", () => {
  const bus = (over: Partial<BusSegment> = {}): BusSegment => ({
    type: "bus",
    seconds: 600,
    meters: 3000,
    polyline: [],
    lineShort: "N",
    lineName: "Martin St/Aaron Dr",
    color: "#000",
    textColor: "#fff",
    headsign: "Aaron Dr",
    fromStop: "College & Allen",
    toStop: "Aaron Dr",
    departTime: "2026-12-10T01:20:00Z",
    arriveTime: "2026-12-10T01:35:00Z",
    stopCount: 6,
    ...over,
  });

  it("recognizes the same bus run boarded one stop back", () => {
    const earlier = bus({ fromStop: "College & Atherton", departTime: "2026-12-10T01:17:00Z" });
    expect(sameRunEarlier(bus(), earlier)).toBe(true);
  });
  it("rejects a different run or a different line", () => {
    expect(
      sameRunEarlier(
        bus(),
        bus({
          fromStop: "X",
          departTime: "2026-12-10T01:17:00Z",
          arriveTime: "2026-12-10T01:55:00Z",
        }),
      ),
    ).toBe(false);
    expect(
      sameRunEarlier(
        bus(),
        bus({ fromStop: "X", lineShort: "V", departTime: "2026-12-10T01:17:00Z" }),
      ),
    ).toBe(false);
  });
  it("only suggests walking back with 3 minutes to spare", () => {
    const busMs = Date.parse("2026-12-10T01:17:00Z");
    expect(canMeetEarlier(busMs - 10 * 60000, 6 * 60, busMs)).toBe(true);
    expect(canMeetEarlier(busMs - 8 * 60000, 6 * 60, busMs)).toBe(false);
  });
  it("flags the last run of the night", () => {
    const dep = Date.parse("2026-12-10T04:00:00Z");
    expect(isLastRun(dep, undefined)).toBe(true);
    expect(isLastRun(dep, dep + 9 * 3600000)).toBe(true);
    expect(isLastRun(dep, dep + 20 * 60000)).toBe(false);
  });
  it("says service is over late at night when the next bus is hours away", () => {
    const late = Date.parse("2026-12-10T06:30:00Z"); // 1:30 AM Eastern
    expect(serviceOverTonight(late, late + 5 * 3600000)).toBe(true);
    expect(serviceOverTonight(late, late + 15 * 60000)).toBe(false);
    const afternoon = Date.parse("2026-12-09T19:00:00Z");
    expect(serviceOverTonight(afternoon, undefined)).toBe(false);
  });
  it("only labels Fewest transfers when bus options differ", () => {
    const ref = { mode: "depart" as const, refMs: Date.parse("2026-12-09T15:00:00Z") };
    const t = (id: string, transfers: number): Trip => ({
      id,
      totalSeconds: 900,
      meters: 1,
      walkSeconds: 60,
      walkMeters: 50,
      busSeconds: 800,
      waitSeconds: 0,
      busRides: transfers + 1,
      transfers,
      free: true,
      fareText: "Free",
      laterDepartures: [],
      segments: [],
    });
    expect(
      compareOptions([t("a", 0), t("b", 0)], null, ref).some((x) =>
        x.labels?.includes("Fewest transfers"),
      ),
    ).toBe(false);
    expect(
      compareOptions([t("a", 0), t("b", 1)], null, ref).find((x) => x.id === "a")?.labels,
    ).toContain("Fewest transfers");
  });
  it("builds Uber and Lyft links with pickup and drop-off", () => {
    const l = rideshareLinks({
      pickup: { lat: 40.79, lng: -77.86 },
      dropoff: { lat: 40.85, lng: -77.84 },
      pickupLabel: "HUB",
      dropoffLabel: "Walmart",
    });
    expect(l.uber).toContain("dropoff%5Blatitude%5D=40.85");
    expect(l.lyft).toContain("destination%5Blatitude%5D=40.85");
    expect(
      rideshareLinks({ pickupLabel: "My location", dropoffLabel: "X", pickupIsMyLocation: true })
        .uber,
    ).toContain("pickup=my_location");
  });
});

describe("walk recommendations: length cap and weather", () => {
  const ref = { mode: "depart" as const, refMs: Date.parse("2026-12-09T15:00:00Z") };
  const busTrip = (secs: number): Trip => ({
    id: "bus",
    totalSeconds: secs,
    meters: 1,
    walkSeconds: 300,
    walkMeters: 400,
    busSeconds: secs - 300,
    waitSeconds: 0,
    busRides: 1,
    transfers: 0,
    free: true,
    fareText: "Free",
    laterDepartures: [],
    segments: [],
    startMs: ref.refMs,
    endMs: ref.refMs + secs * 1000,
  });
  it("a 45-minute walk hands Recommended to a bus that's only a little slower", () => {
    const out = compareOptions([busTrip(2800)], { seconds: 2700, meters: 3500, polyline: "" }, ref);
    expect(out.find((x) => x.id === "bus")?.labels).toContain("Recommended");
  });
  it("if every bus is far worse than a long walk, nothing is Recommended", () => {
    const out = compareOptions(
      [busTrip(80000)],
      { seconds: 6800, meters: 8500, polyline: "" },
      ref,
    );
    expect(out.some((x) => x.labels?.includes("Recommended"))).toBe(false);
  });
  it("with no bus at all, a walk up to 40 min is Recommended, a longer one isn't", () => {
    const short = compareOptions([], { seconds: 1800, meters: 2400, polyline: "" }, ref);
    expect(short[0]?.labels).toContain("Recommended");
    const long = compareOptions([], { seconds: 6800, meters: 9000, polyline: "" }, ref);
    expect(long[0]?.labels).not.toContain("Recommended");
  });
  it("in bad weather, a walk 2 min slower than the bus loses", () => {
    const walk = { seconds: 720, meters: 900, polyline: "" };
    expect(compareOptions([busTrip(600)], walk, ref)[0]?.id).toBe("walk");
    expect(compareOptions([busTrip(600)], walk, ref, { badWeather: true })[0]?.id).toBe("bus");
  });
  it("classifies weather", () => {
    expect(weatherVerdict({ tempF: 30, code: 73, precipMm: 0.5 })).toMatchObject({
      bad: true,
      summary: "snow",
    });
    expect(weatherVerdict({ tempF: 20, code: 0, precipMm: 0 }).bad).toBe(true);
    expect(weatherVerdict({ tempF: 45, code: 2, precipMm: 0 }).bad).toBe(false);
  });
});

describe("far-future buses and later-bus lists", () => {
  const req = Date.parse("2026-12-10T02:45:00Z");
  const t = (id: string, startMs: number): Trip => ({
    id,
    totalSeconds: 900,
    meters: 1,
    walkSeconds: 60,
    walkMeters: 50,
    busSeconds: 800,
    waitSeconds: 0,
    busRides: 1,
    transfers: 0,
    free: true,
    fareText: "Free",
    laterDepartures: [],
    segments: [],
    startMs,
    endMs: startMs + 900_000,
    departText: new Date(startMs).toISOString(),
  });
  it("hides bus options 3+ hours away when walking or a sooner bus exists", () => {
    const out = trimFarFuture(
      [t("soon", req + 600_000), t("tomorrow", req + 22 * 3600_000)],
      req,
      false,
    );
    expect(out.buses.map((b) => b.id)).toEqual(["soon"]);
    expect(out.nextBusMs).toBe(req + 22 * 3600_000);
    expect(trimFarFuture([t("tomorrow", req + 22 * 3600_000)], req, true).buses).toHaveLength(0);
  });
  it("keeps just the earliest far bus when there is nothing sooner", () => {
    const out = trimFarFuture([t("b", req + 9 * 3600_000), t("a", req + 8 * 3600_000)], req, false);
    expect(out.buses.map((b) => b.id)).toEqual(["a"]);
  });
  it("doesn't list a next-morning run as a later bus", () => {
    const route = (id: string, startMs: number): Trip => ({
      ...t(id, startMs),
      segments: [
        {
          type: "bus",
          seconds: 600,
          meters: 1,
          polyline: [],
          lineShort: "V",
          lineName: "Vairo",
          color: "#000",
          textColor: "#fff",
          headsign: "",
          fromStop: "A",
          toStop: "B",
          stopCount: 3,
        },
      ],
    });
    const grouped = groupByRoute([
      route("tonight", req),
      route("in-30", req + 1800_000),
      route("morning", req + 9 * 3600_000),
    ]);
    expect(grouped[0]?.laterDepartures).toHaveLength(1);
  });
  it("walmart nickname points at North Atherton, and both stores show when typing it", () => {
    expect(findNickname("walmart")?.label).toContain("N Atherton");
    expect(matchNicknames("walmart").map((n) => n.label)).toEqual(
      expect.arrayContaining(["Walmart (N Atherton St)", "Walmart (Benner Pike)"]),
    );
  });
});

describe("finals-week Full Service Lite and holidays from the CATA calendar", () => {
  const bus = (short: string, departTime: string): Trip => ({
    id: short,
    totalSeconds: 900,
    meters: 1,
    walkSeconds: 60,
    walkMeters: 50,
    busSeconds: 800,
    waitSeconds: 0,
    busRides: 1,
    transfers: 0,
    free: true,
    fareText: "Free",
    laterDepartures: [],
    segments: [
      {
        type: "bus",
        seconds: 600,
        meters: 1,
        polyline: [],
        lineShort: short,
        lineName: short,
        color: "#000",
        textColor: "#fff",
        headsign: "",
        fromStop: "A",
        toStop: "B",
        stopCount: 3,
        departTime,
        agencies: ["CATA"],
      },
    ],
  });
  it("Dec 14 (Mon) runs express; Dec 16 (Wed) doesn't; Blue Loop off on Sat Dec 19", () => {
    expect(serviceStatus(new Date("2026-12-16T17:00:00Z")).lite).toBe(true);
    expect(
      availableCataTrip(bus("VE", "2026-12-14T17:00:00Z"), new Date("2026-12-14T17:00:00Z")),
    ).toBe(true);
    expect(
      availableCataTrip(bus("VE", "2026-12-16T17:00:00Z"), new Date("2026-12-16T17:00:00Z")),
    ).toBe(false);
    expect(
      availableCataTrip(bus("BL", "2026-12-19T17:00:00Z"), new Date("2026-12-19T17:00:00Z")),
    ).toBe(false);
    expect(
      availableCataTrip(bus("WL", "2026-12-19T17:00:00Z"), new Date("2026-12-19T17:00:00Z")),
    ).toBe(true);
  });
  it("Memorial Day and July 4th 2027 have no service; Christmas Eve ends early", () => {
    expect(serviceStatus(new Date("2027-05-31T17:00:00Z")).holiday).toBe("Memorial Day");
    expect(serviceStatus(new Date("2027-07-04T17:00:00Z")).holiday).toBe("Independence Day");
    expect(serviceStatus(new Date("2026-12-24T17:00:00Z")).note).toContain("6:00 PM");
  });
});

describe("Eastern-time rules", () => {
  it("tips use State College time, not the device's", () => {
    // 2:50 PM Eastern on a Monday = 19:50 UTC; a phone set to UTC would read 7:50 PM.
    const tips = tripTips({
      originLabel: "HUB",
      destinationLabel: "Old Main",
      when: new Date("2026-12-07T19:50:00Z"),
    });
    expect(tips.some((t) => t.id === "class-change")).toBe(true);
    expect(tips.some((t) => t.id === "late")).toBe(false);
  });
  it("no CATA rides at or after 6 PM on Christmas Eve", () => {
    const bus = (departTime: string): Trip => ({
      id: "x",
      totalSeconds: 900,
      meters: 1,
      walkSeconds: 60,
      walkMeters: 50,
      busSeconds: 800,
      waitSeconds: 0,
      busRides: 1,
      transfers: 0,
      free: true,
      fareText: "Free",
      laterDepartures: [],
      segments: [
        {
          type: "bus",
          seconds: 600,
          meters: 1,
          polyline: [],
          lineShort: "N",
          lineName: "N",
          color: "#000",
          textColor: "#fff",
          headsign: "",
          fromStop: "A",
          toStop: "B",
          stopCount: 3,
          departTime,
          agencies: ["CATA"],
        },
      ],
    });
    expect(availableCataTrip(bus("2026-12-24T22:30:00Z"), new Date("2026-12-24T22:30:00Z"))).toBe(
      true,
    ); // 5:30 PM
    expect(availableCataTrip(bus("2026-12-24T23:05:00Z"), new Date("2026-12-24T23:05:00Z"))).toBe(
      false,
    ); // 6:05 PM
  });
});
