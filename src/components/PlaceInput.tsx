import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { MapPin, LocateFixed, Sparkles, Star } from "lucide-react";
import { useSavedPlaces } from "@/lib/saved-places";
import { suggestPlaces, type PlaceRef, type Suggestion } from "@/lib/transit.functions";
import { findNickname, matchNicknames } from "@/lib/cata";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  marker: "A" | "B";
  value: PlaceRef | null;
  onChange: (p: PlaceRef | null) => void;
  placeholder: string;
  allowLocate?: boolean;
};

export function PlaceInput({ label, marker, value, onChange, placeholder, allowLocate }: Props) {
  const suggest = useServerFn(suggestPlaces);
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [locating, setLocating] = useState(false);
  const token = useRef<string>("");
  const reqId = useRef(0);
  // Typing into a filled field clears the selected place; don't let that wipe what was just typed.
  const typing = useRef(false);

  useEffect(() => {
    if (typing.current && !value) {
      typing.current = false;
      return;
    }
    typing.current = false;
    setText(value?.label ?? "");
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const q = text.trim();
    if (q.length < 2 || q === value?.label) {
      setItems([]);
      return;
    }
    if (!token.current) token.current = crypto.randomUUID();
    const id = ++reqId.current;
    const t = setTimeout(() => {
      suggest({ data: { input: q, sessionToken: token.current } })
        .then((r) => id === reqId.current && setItems(r))
        .catch(() => id === reqId.current && setItems([]));
    }, 300);
    return () => clearTimeout(t);
  }, [text, open, suggest, value?.label]);

  const nicknames = open ? matchNicknames(text) : [];
  const saved = useSavedPlaces();
  const q = text.trim().toLowerCase();
  const savedMatches = open
    ? saved.places
        .filter(
          (p) => p.label !== value?.label && (q.length < 2 || p.label.toLowerCase().includes(q)),
        )
        .slice(0, 4)
    : [];

  const choose = (p: PlaceRef) => {
    ++reqId.current;
    onChange(p);
    setText(p.label);
    setOpen(false);
    setItems([]);
    token.current = "";
  };

  const commitTyped = () => {
    const q = text.trim();
    if (!q || q === value?.label) return;
    const nick = findNickname(q);
    if (nick) choose({ label: nick.label, address: nick.query });
    else choose({ label: q, address: `${q}, State College, PA` });
  };

  const locate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        choose({
          label: "My location",
          location: { lat: pos.coords.latitude, lng: pos.coords.longitude },
        });
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const showList = open && (savedMatches.length > 0 || nicknames.length > 0 || items.length > 0);

  return (
    <div className="relative">
      <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </label>
      <div className="flex items-center gap-2 rounded-xl border border-input bg-card px-3 shadow-[var(--shadow-card)] focus-within:border-ring">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-signage text-xs font-bold text-signage-foreground">
          {marker}
        </span>
        <input
          className="h-12 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            if (value) {
              typing.current = true;
              onChange(null);
            }
          }}
          onFocus={() => setOpen(true)}
          onBlur={() =>
            setTimeout(() => {
              commitTyped();
              setOpen(false);
            }, 150)
          }
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitTyped();
            }
          }}
          aria-label={label}
          autoComplete="off"
        />
        {value && value.label !== "My location" && (
          <button
            type="button"
            onClick={() => saved.toggle(value)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-primary"
            aria-label={saved.isSaved(value) ? "Remove from saved places" : "Save this place"}
            title={saved.isSaved(value) ? "Remove from saved places" : "Save this place"}
          >
            <Star
              className={cn("size-4", saved.isSaved(value) && "fill-accent text-accent-foreground")}
            />
          </button>
        )}
        {allowLocate && (
          <button
            type="button"
            onClick={locate}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-primary"
            aria-label="Use my location"
            title="Use my location"
          >
            <LocateFixed className={cn("size-4", locating && "animate-pulse")} />
          </button>
        )}
      </div>
      {showList && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border bg-popover shadow-[var(--shadow-lift)]">
          {savedMatches.map((p) => (
            <li key={`saved-${p.label}`}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(p)}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-muted"
              >
                <Star className="size-4 shrink-0 fill-accent text-accent-foreground" />
                <span className="truncate font-medium">{p.label}</span>
              </button>
            </li>
          ))}
          {nicknames.map((n) => (
            <li key={n.label}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose({ label: n.label, address: n.query })}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-muted"
              >
                <Sparkles className="size-4 text-accent-foreground" />
                <span className="font-medium">{n.label}</span>
              </button>
            </li>
          ))}
          {items.map((s) => (
            <li key={s.placeId}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  choose({
                    label: s.text,
                    placeId: s.placeId,
                    ...(token.current ? { sessionToken: token.current } : {}),
                  })
                }
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-muted"
              >
                <MapPin className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{s.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
