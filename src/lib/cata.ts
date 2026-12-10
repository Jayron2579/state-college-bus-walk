// Local knowledge from the CATA Quick Reference + Student Trip Playbook (Fall 2026).
// Official catabus.com information overrides anything here.
import type { Trip } from "./trips";
import { isCataBus } from "./trips";

export const STATE_COLLEGE_CENTER = { lat: 40.7982, lng: -77.8599 };

/** Edit all holiday and break dates here; dates refer to America/New_York, inclusive. */
/**
 * CATA FY 2026/27 service calendar, read from catabus.com/wp-content/uploads/Service-Calendar-2026_27.pdf
 * (covers Aug 2026 – Jul 2027; re-check each summer). Dates are America/New_York, inclusive.
 */
export const SERVICE_CALENDAR = {
  holidays: [
    { date: "2026-11-26", name: "Thanksgiving Day" },
    { date: "2026-12-25", name: "Christmas Day" },
    { date: "2027-01-01", name: "New Year's Day" },
    { date: "2027-05-31", name: "Memorial Day" },
    { date: "2027-07-04", name: "Independence Day" },
  ],
  reducedPeriods: [
    { start: "2026-11-23", end: "2026-11-29" }, // Thanksgiving week
    { start: "2026-12-21", end: "2027-01-10" }, // Winter break
    { start: "2027-01-18", end: "2027-01-18" }, // MLK Day
    { start: "2027-03-08", end: "2027-03-14" }, // Spring break
    { start: "2027-05-10", end: "2027-07-31" }, // Summer (calendar ends Jul 31)
  ],
  /** Finals weeks: most routes normal, but express/Red Link only Mon–Tue and no Blue Loop on weekends. */
  litePeriods: [
    { start: "2026-12-14", end: "2026-12-20" },
    { start: "2027-05-03", end: "2027-05-09" },
  ],
  /** Service stops at `endsAt` (Eastern, 24h) on these dates. */
  earlyEnds: [
    { date: "2026-12-24", endsAt: "18:00", note: "Christmas Eve: CATA service ends at 6:00 PM." },
  ],
  suspendedLines: ["WL", "RL", "HU", "NE", "RC", "VE", "WE"],
  expressLines: ["HU", "NE", "RC", "VE", "WE"],
} as const;

export const REDUCED_SERVICE_NOTICE =
  "Reduced service: White Loop, Red Link and express routes (HU, NE, RC, VE, WE) are off. Blue Loop runs about every 30 min (weekdays 7:15am–8:45pm, Sat noon–7pm); other routes end at midnight.";

export const LITE_SERVICE_NOTICE =
  "Finals-week service (Full Service Lite): express routes and Red Link run Monday–Tuesday only, and Blue Loop doesn't run on weekends.";

export function serviceDate(when: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(when);
}

export function serviceStatus(when: Date) {
  const date = serviceDate(when);
  return {
    holiday: SERVICE_CALENDAR.holidays.find((h) => h.date === date)?.name ?? null,
    reduced: SERVICE_CALENDAR.reducedPeriods.some((p) => date >= p.start && date <= p.end),
    lite: SERVICE_CALENDAR.litePeriods.some((p) => date >= p.start && date <= p.end),
    note: SERVICE_CALENDAR.earlyEnds.find((e) => e.date === date)?.note ?? null,
  };
}

export function availableCataTrip(trip: Trip, when: Date): boolean {
  const status = serviceStatus(when);
  if (status.holiday) return false;
  return trip.segments.every((s) => {
    if (s.type !== "bus" || !isCataBus(s)) return true;
    const rideStatus = s.departTime ? serviceStatus(new Date(s.departTime)) : status;
    if (rideStatus.holiday) return false;
    // Early-end days (e.g. Christmas Eve): no CATA rides departing at or after the cutoff.
    const depart = s.departTime ? new Date(s.departTime) : when;
    const early = SERVICE_CALENDAR.earlyEnds.find((e) => e.date === serviceDate(depart));
    if (early && easternClock(depart) >= early.endsAt) return false;
    const line = s.lineShort.toUpperCase();
    if (rideStatus.reduced) {
      return !(
        (SERVICE_CALENDAR.suspendedLines as readonly string[]).includes(line) ||
        /white\s+loop|red\s+link/i.test(s.lineName)
      );
    }
    if (rideStatus.lite) {
      const day = easternWeekday(s.departTime ? new Date(s.departTime) : when);
      const monTue = day === 1 || day === 2;
      const weekend = day === 0 || day === 6;
      const express = (SERVICE_CALENDAR.expressLines as readonly string[]).includes(line);
      const redLink = line === "RL" || /red\s+link/i.test(s.lineName);
      const blueLoop = line === "BL" || /blue\s+loop/i.test(s.lineName);
      if ((express || redLink) && !monTue) return false;
      if (blueLoop && weekend) return false;
    }
    return true;
  });
}

/** "HH:MM" (24h) in State College. */
export function easternClock(when: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(when);
}

/** Day of week (0 = Sunday) in State College. */
export function easternWeekday(when: Date): number {
  const d = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
  }).format(when);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(d);
}

export function localAutocompleteInput(input: string): string {
  return /state college|university park|penn state|\bPA\b/i.test(input)
    ? input
    : `${input}, State College, PA`;
}

/** Student nicknames → what to search for. */
export const NICKNAMES: { names: string[]; query: string; label: string }[] = [
  {
    names: ["hub", "the hub"],
    query: "HUB-Robeson Center, University Park, PA",
    label: "The HUB (HUB-Robeson Center)",
  },
  { names: ["old main"], query: "Old Main, University Park, PA", label: "Old Main" },
  {
    names: ["pattee", "paterno", "pattee library", "paterno library"],
    query: "Pattee Library, University Park, PA",
    label: "Pattee / Paterno Library",
  },
  {
    names: ["beaver stadium", "stadium"],
    query: "Beaver Stadium, University Park, PA",
    label: "Beaver Stadium",
  },
  {
    names: ["bjc", "bryce jordan", "bryce jordan center"],
    query: "Bryce Jordan Center, University Park, PA",
    label: "BJC (Bryce Jordan Center)",
  },
  {
    names: ["downtown", "downtown state college"],
    query: "S Allen St & E College Ave, State College, PA",
    label: "Downtown (College & Allen)",
  },
  { names: ["toftrees"], query: "Toftrees, State College, PA", label: "Toftrees" },
  {
    names: ["westgate"],
    query: "Westgate Building, University Park, PA",
    label: "Westgate Building",
  },
  {
    names: ["mount nittany", "mt nittany", "hospital", "mount nittany medical center"],
    query: "Mount Nittany Medical Center, State College, PA",
    label: "Mount Nittany Medical Center",
  },
  {
    names: ["nittany mall", "mall"],
    query: "Nittany Mall, State College, PA",
    label: "Nittany Mall",
  },
  { names: ["east halls"], query: "East Halls, University Park, PA", label: "East Halls" },
  { names: ["west halls"], query: "West Halls, University Park, PA", label: "West Halls" },
  { names: ["north halls"], query: "North Halls, University Park, PA", label: "North Halls" },
  { names: ["south halls"], query: "South Halls, University Park, PA", label: "South Halls" },
  {
    names: ["pollock halls", "pollock"],
    query: "Pollock Halls, University Park, PA",
    label: "Pollock Halls",
  },
  {
    names: ["ist", "ist building", "westgate building"],
    query: "Westgate Building, University Park, PA",
    label: "Westgate (IST) Building",
  },
  { names: ["rec hall"], query: "Rec Hall, University Park, PA", label: "Rec Hall" },
  {
    names: ["willard", "willard building"],
    query: "Willard Building, University Park, PA",
    label: "Willard Building",
  },
  {
    names: ["kern", "kern building"],
    query: "Kern Graduate Building, University Park, PA",
    label: "Kern Building",
  },
  {
    names: ["walmart", "walmart atherton", "walmart north atherton"],
    query: "Walmart Supercenter, North Atherton Street, State College, PA",
    label: "Walmart (N Atherton St)",
  },
  {
    names: ["walmart benner", "walmart benner pike", "benner walmart"],
    query: "Walmart Supercenter, Benner Pike, State College, PA",
    label: "Walmart (Benner Pike)",
  },
  { names: ["wegmans"], query: "Wegmans, State College, PA", label: "Wegmans" },
  { names: ["target"], query: "Target, State College, PA", label: "Target (State College)" },
  {
    names: ["airport", "university park airport"],
    query: "University Park Airport, State College, PA",
    label: "University Park Airport",
  },
];

export const QUICK_PICKS = [
  "hub",
  "downtown",
  "bjc",
  "beaver stadium",
  "nittany mall",
  "mount nittany",
  "toftrees",
];

export function findNickname(input: string) {
  const q = input.trim().toLowerCase();
  if (!q) return undefined;
  return NICKNAMES.find((n) => n.names.includes(q));
}

/** Nicknames whose names start with what the person typed (shown above map suggestions). */
export function matchNicknames(input: string) {
  const q = input.trim().toLowerCase();
  if (q.length < 2) return [];
  return NICKNAMES.filter(
    (n) => n.names.some((name) => name.startsWith(q)) || n.label.toLowerCase().includes(q),
  ).slice(0, 3);
}

export type LatLngLite = { lat: number; lng: number };

/**
 * Deep links that open the Uber / Lyft app (or website) with pickup and drop-off filled in.
 * No prices: Uber and Lyft only give fare-estimate APIs to approved partners.
 */
export function rideshareLinks(input: {
  pickup?: LatLngLite | undefined;
  dropoff?: LatLngLite | undefined;
  pickupLabel: string;
  dropoffLabel: string;
  pickupIsMyLocation?: boolean;
}) {
  const { pickup, dropoff } = input;
  const uber = new URLSearchParams({ action: "setPickup" });
  if (pickup && !input.pickupIsMyLocation) {
    uber.set("pickup[latitude]", String(pickup.lat));
    uber.set("pickup[longitude]", String(pickup.lng));
    uber.set("pickup[nickname]", input.pickupLabel);
  } else uber.set("pickup", "my_location");
  if (dropoff) {
    uber.set("dropoff[latitude]", String(dropoff.lat));
    uber.set("dropoff[longitude]", String(dropoff.lng));
  }
  uber.set("dropoff[nickname]", input.dropoffLabel);
  const lyft = new URLSearchParams({ id: "lyft" });
  if (pickup && !input.pickupIsMyLocation) {
    lyft.set("pickup[latitude]", String(pickup.lat));
    lyft.set("pickup[longitude]", String(pickup.lng));
  }
  if (dropoff) {
    lyft.set("destination[latitude]", String(dropoff.lat));
    lyft.set("destination[longitude]", String(dropoff.lng));
  }
  return {
    uber: `https://m.uber.com/ul/?${uber.toString()}`,
    lyft: `https://lyft.com/ride?${lyft.toString()}`,
  };
}

export type Weather = { tempF: number; summary: string; bad: boolean };

/** WMO weather codes (Open-Meteo) → a short description. */
function describe(code: number): string {
  if (code >= 95) return "thunderstorms";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([66, 67].includes(code)) return "freezing rain";
  if ([56, 57].includes(code)) return "freezing drizzle";
  if (code >= 80) return "rain showers";
  if (code >= 61) return "rain";
  if (code >= 51) return "drizzle";
  if (code >= 45) return "fog";
  if (code >= 2) return "cloudy";
  return "clear";
}

/** Is it a bad time to walk? Rain, snow, storms, or 25°F and colder. */
export function weatherVerdict(input: { tempF: number; code: number; precipMm: number }): Weather {
  const summary = describe(input.code);
  const wet = input.precipMm >= 0.2 || (input.code >= 51 && input.code !== 45 && input.code !== 48);
  const bad = wet || input.tempF <= 25;
  return { tempF: Math.round(input.tempF), summary, bad };
}

/** Hourly forecast for State College from Open-Meteo (free, no key). Never fails the search. */
export async function weatherAt(whenMs: number): Promise<Weather | null> {
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=40.7982&longitude=-77.8599" +
      "&hourly=temperature_2m,precipitation,weather_code&temperature_unit=fahrenheit&timezone=UTC&past_days=1&forecast_days=7";
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      hourly?: {
        time: string[];
        temperature_2m: number[];
        precipitation: number[];
        weather_code: number[];
      };
    };
    const h = j.hourly;
    if (!h?.time.length) return null;
    let best = 0;
    let gap = Infinity;
    h.time.forEach((t, i) => {
      const d = Math.abs(Date.parse(`${t}:00Z`) - whenMs);
      if (d < gap) {
        gap = d;
        best = i;
      }
    });
    if (gap > 2 * 3600_000) return null;
    return weatherVerdict({
      tempF: h.temperature_2m[best] ?? 50,
      code: h.weather_code[best] ?? 0,
      precipMm: h.precipitation[best] ?? 0,
    });
  } catch {
    return null;
  }
}

/** Arrive-by searches aim this many minutes before the real deadline (class, exam, pickup). */
export const ARRIVE_BUFFER_MINUTES = 10;

export type Tip = {
  id: string;
  tone: "info" | "warn" | "walk";
  title: string;
  body: string;
  href?: string | undefined;
};

export const LINKS = {
  alerts: "https://catabus.com/rider-tools/riders/rider-alerts/",
  home: "https://catabus.com/",
  gameDay: "https://catabus.com/services-schedules/catabus/game-day-shuttle/",
  catago: "https://catabus.com/services-schedules/catago/",
  lyftPrograms: "https://transportation.psu.edu/lyft-programs",
  tokenTransit: "https://tokentransit.com/",
};

/** Context tips for a planned trip, following the Student Trip Playbook. */
export function tripTips(input: {
  trip?: Pick<Trip, "transfers" | "free" | "busRides" | "outsideCata"> | undefined;
  originLabel: string;
  destinationLabel: string;
  when: Date;
}): Tip[] {
  const { trip, when } = input;
  const places = `${input.originLabel} ${input.destinationLabel}`.toLowerCase();
  const tips: Tip[] = [];
  // State College time, whatever the phone's time zone is.
  const day = easternWeekday(when);
  const [hour, minute] = easternClock(when).split(":").map(Number) as [number, number];
  const weekend = day === 0 || day === 6;

  if (/airport|fullington|greyhound|megabus|pittsburgh|philadelphia|harrisburg/.test(places)) {
    tips.push({
      id: "out-of-scope",
      tone: "warn",
      title: "This is outside CATA's service",
      body: "CATA doesn't cover the airport or intercity trips. Fullington Trailways serves State College for intercity buses, or use Uber/Lyft (buttons below). Any bus trip shown can still get you to a pickup spot.",
    });
  }

  if (trip && trip.busRides > 0 && !trip.free && !trip.outsideCata) {
    tips.push({
      id: "fare",
      tone: "info",
      title: "$2.50 fare for this trip",
      body:
        trip.transfers > 0
          ? "One fare covers the whole one-way trip — transfers are free within 1 hour (not for the return trip). Pay cash or use the Token Transit app. RIDEpass is only for faculty, staff and grad students."
          : "Community routes cost $2.50 per one-way trip. Pay cash or use the Token Transit app (day passes too). RIDEpass is only for faculty, staff and grad students.",
      href: LINKS.tokenTransit,
    });
  }

  if (trip && trip.transfers > 0) {
    tips.push({
      id: "transfer",
      tone: "warn",
      title: "Leave 10 minutes early",
      body: "This trip has a transfer. Give yourself a buffer, especially if you have a class, exam or pickup to make.",
    });
  }

  if (!weekend && hour >= 8 && hour <= 17 && minute >= 40 && minute <= 59) {
    tips.push({
      id: "class-change",
      tone: "info",
      title: "Class change around :50",
      body: "Loops get crowded near class changes. Allow a few extra minutes, or walk if it's close.",
    });
  }

  if (hour >= 22 || hour < 6 || weekend) {
    tips.push({
      id: "late",
      tone: "warn",
      title:
        weekend && !(hour >= 22 || hour < 6)
          ? "Weekend schedules are lighter"
          : "Late night — check the last bus",
      body: "Loop hours drop and some routes are part-time. If service has ended, Penn State's Ride Smart by Lyft gives University Park students $10 ride credits from downtown to campus between 2 and 7 a.m.; CATAGO! or Uber/Lyft also work. Check current terms in the Lyft app.",
      href: LINKS.alerts,
    });
  }

  if (/stadium|bryce jordan|bjc/.test(places)) {
    tips.push({
      id: "events",
      tone: "info",
      title: "Game day or big event?",
      body: "Regular routes can be rerouted or packed. Check CATA's Game Day / Event Shuttles page and Service Calendar first.",
      href: LINKS.gameDay,
    });
  }

  if (/mount nittany|mt\.? nittany|medical center/.test(places)) {
    tips.push({
      id: "hospital",
      tone: "info",
      title: "Hospital options",
      body: "CATA's Demand Response hospital service runs weekdays 7 a.m.–8 p.m. (book by 5 p.m. the day before at 814-238-6100) and is free for Penn State students on trips to or from campus. Penn State's Medical Center Lyft Program also gives students up to four $20 ride credits per semester (7 a.m.–8 p.m.).",
      href: LINKS.lyftPrograms,
    });
  }

  return tips;
}
