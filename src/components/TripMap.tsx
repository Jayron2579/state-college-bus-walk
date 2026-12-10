import { useEffect, useRef, useState } from "react";
import { loadGoogleMaps } from "@/lib/google-maps-loader";
import { decodePolyline, type Trip, type WalkOnly } from "@/lib/trips";
import { STATE_COLLEGE_CENTER } from "@/lib/cata";

// Map line colors come from CSS tokens so the map matches the design system.
function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export default function TripMap({
  trip,
  walkOnly,
  showWalkOnly,
  focusMeet,
}: {
  trip?: Trip | undefined;
  walkOnly?: WalkOnly | undefined;
  showWalkOnly?: boolean;
  /** Zoom in on the "meet the bus one stop back" walk. Changes value each time it's requested. */
  focusMeet?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const overlays = useRef<(google.maps.Polyline | google.maps.Marker)[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps()
      .then((g) => {
        if (cancelled || !el.current) return;
        mapRef.current = new g.maps.Map(el.current, {
          center: STATE_COLLEGE_CENTER,
          zoom: 14,
          clickableIcons: false,
          disableDefaultUI: true,
          zoomControl: true,
          styles: [
            { featureType: "poi", stylers: [{ visibility: "off" }] },
            { featureType: "transit.station.bus", stylers: [{ visibility: "on" }] },
          ],
        });
        setReady(true);
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    overlays.current.forEach((o) => o.setMap(null));
    overlays.current = [];
    const bounds = new google.maps.LatLngBounds();
    const walkColor = cssVar("--walk", "#2f8a4f");
    const ink = cssVar("--foreground", "#1b2540");

    const drawWalk = (encoded: string) => {
      const path = decodePolyline(encoded);
      path.forEach((p) => bounds.extend(p));
      overlays.current.push(
        new google.maps.Polyline({
          map,
          path,
          strokeOpacity: 0,
          icons: [
            {
              icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 3,
                fillColor: walkColor,
                fillOpacity: 1,
                strokeColor: walkColor,
                strokeOpacity: 1,
              },
              offset: "0",
              repeat: "10px",
            },
          ],
        }),
      );
      return path;
    };

    let first: google.maps.LatLngLiteral | undefined;
    let last: google.maps.LatLngLiteral | undefined;

    if (showWalkOnly && walkOnly?.polyline) {
      const path = drawWalk(walkOnly.polyline);
      first = path[0];
      last = path[path.length - 1];
    } else if (trip) {
      for (const seg of trip.segments) {
        for (const enc of seg.polyline) {
          let path: google.maps.LatLngLiteral[];
          if (seg.type === "walk") path = drawWalk(enc);
          else {
            path = decodePolyline(enc);
            path.forEach((p) => bounds.extend(p));
            overlays.current.push(
              new google.maps.Polyline({
                map,
                path,
                strokeColor: ink,
                strokeWeight: 9,
                strokeOpacity: 0.9,
              }),
              new google.maps.Polyline({
                map,
                path,
                strokeColor: seg.color,
                strokeWeight: 5,
                strokeOpacity: 1,
              }),
            );
          }
          if (!first) first = path[0];
          last = path[path.length - 1] ?? last;
        }
        if (seg.type === "bus" && seg.fromLocation) {
          overlays.current.push(
            new google.maps.Marker({
              map,
              position: seg.fromLocation,
              title: `Board ${seg.lineName} at ${seg.fromStop}`,
              label: {
                text: seg.lineShort.slice(0, 3),
                color: seg.textColor,
                fontSize: "11px",
                fontWeight: "700",
              },
              icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 13,
                fillColor: seg.color,
                fillOpacity: 1,
                strokeColor: "#ffffff",
                strokeWeight: 2,
              },
            }),
          );
        }
      }
    }

    // Optional "meet the bus one stop back" walk, in the accent color.
    const meet = !showWalkOnly ? trip?.meetEarlier : undefined;
    const meetBounds = new google.maps.LatLngBounds();
    if (meet?.walkPolyline) {
      const accent = cssVar("--accent", "#f5b82e");
      const path = decodePolyline(meet.walkPolyline);
      path.forEach((p) => {
        bounds.extend(p);
        meetBounds.extend(p);
      });
      overlays.current.push(
        new google.maps.Polyline({
          map,
          path,
          strokeOpacity: 0,
          icons: [
            {
              icon: {
                path: "M 0,-1 0,1",
                strokeColor: accent,
                strokeOpacity: 1,
                strokeWeight: 4,
                scale: 3,
              },
              offset: "0",
              repeat: "14px",
            },
          ],
        }),
      );
      if (meet.stopLocation) {
        overlays.current.push(
          new google.maps.Marker({
            map,
            position: meet.stopLocation,
            title: `Meet the ${meet.lineShort} at ${meet.stopName}`,
            label: { text: "1↩", color: "#1b2540", fontSize: "10px", fontWeight: "700" },
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 12,
              fillColor: accent,
              fillOpacity: 1,
              strokeColor: "#ffffff",
              strokeWeight: 2,
            },
          }),
        );
      }
    }

    if (first)
      overlays.current.push(
        new google.maps.Marker({
          map,
          position: first,
          title: "Start",
          label: { text: "A", color: "#ffffff", fontWeight: "700" },
        }),
      );
    if (last)
      overlays.current.push(
        new google.maps.Marker({
          map,
          position: last,
          title: "Destination",
          label: { text: "B", color: "#ffffff", fontWeight: "700" },
        }),
      );
    if (focusMeet && !meetBounds.isEmpty()) map.fitBounds(meetBounds, 64);
    else if (!bounds.isEmpty()) map.fitBounds(bounds, 48);
  }, [ready, trip, walkOnly, showWalkOnly, focusMeet]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border bg-muted">
      <div ref={el} className="h-full w-full" />
      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">
          The map couldn't load right now. Your trip details are still listed.
        </div>
      )}
    </div>
  );
}
