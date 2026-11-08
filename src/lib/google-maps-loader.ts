// Loads the Maps JavaScript API once (browser only). Call from useEffect.
let loading: Promise<typeof google> | null = null;

declare global {
  interface Window {
    __initCataMap?: () => void;
  }
}

export function loadGoogleMaps(): Promise<typeof google> {
  if (typeof window === "undefined") return Promise.reject(new Error("browser only"));
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  if (loading) return loading;
  const key = import.meta.env["VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY"];
  const channel = import.meta.env["VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_TRACKING_ID"];
  loading = new Promise((resolve, reject) => {
    window.__initCataMap = () => resolve(window.google);
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${key}&loading=async&callback=__initCataMap&channel=${channel}&language=en&region=US`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error("Map failed to load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}
