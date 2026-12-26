export type Fix = { latitude: number; longitude: number; accuracy: number; at: number };
export type GeoFailure = "GEO_DENIED" | "GEO_UNAVAILABLE";

/**
 * Lee la ubicación solo mientras se ficha. Acepta enseguida una lectura buena
 * (30 m o menos); si no llega, usa la mejor de los primeros 10 segundos.
 */
export function locate(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject("GEO_UNAVAILABLE" satisfies GeoFailure);
    let best: Fix | null = null;
    let done = false;
    const finish = (failure?: GeoFailure) => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(watch);
      clearTimeout(soft); clearTimeout(hard);
      if (best && failure !== "GEO_DENIED") resolve(best);
      else reject(failure ?? "GEO_UNAVAILABLE");
    };
    let waitedEnough = false;
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      if (!best || coords.accuracy < best.accuracy) {
        best = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, at: Date.now() };
      }
      if (best.accuracy <= 30 || waitedEnough) finish();
    }, (error) => {
      if (error.code === error.PERMISSION_DENIED) finish("GEO_DENIED");
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });
    const soft = setTimeout(() => { waitedEnough = true; if (best) finish(); }, 10000);
    const hard = setTimeout(() => finish("GEO_UNAVAILABLE"), 25000);
  });
}
