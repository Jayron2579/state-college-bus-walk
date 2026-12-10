// Saved places live in this browser only (localStorage) — no account data, no database.
import { useCallback, useEffect, useState } from "react";
import type { PlaceRef } from "./transit.functions";

const KEY = "routecause.savedPlaces";
const MAX = 8;
const EVENT = "routecause:saved-places";

function read(): PlaceRef[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as PlaceRef[]) : [];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.label === "string") : [];
  } catch {
    return [];
  }
}

function write(list: PlaceRef[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* storage unavailable: saving just doesn't stick */
  }
}

/** Autocomplete session tokens are single-use, so never store them. */
function clean(p: PlaceRef): PlaceRef {
  const { sessionToken: _drop, ...rest } = p;
  return rest;
}

export function useSavedPlaces() {
  const [places, setPlaces] = useState<PlaceRef[]>([]);
  useEffect(() => {
    const sync = () => setPlaces(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const isSaved = useCallback(
    (p: PlaceRef | null) => !!p && places.some((x) => x.label === p.label),
    [places],
  );
  const toggle = useCallback((p: PlaceRef) => {
    const list = read();
    write(
      list.some((x) => x.label === p.label)
        ? list.filter((x) => x.label !== p.label)
        : [clean(p), ...list],
    );
  }, []);
  return { places, isSaved, toggle };
}
