// Pure geometry and formatting helpers (no DOM, no map library). Checked by dev/selftest.html.

const rad = (deg) => (deg * Math.PI) / 180;

/** Straight-line distance in metres between two { lat, lng } points. */
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function fmtDistance(metres) {
  const rounded = Math.round(metres / 10) * 10;
  return rounded < 1000 ? `${rounded} m` : `${(metres / 1000).toFixed(1)} km`;
}

export function fmtDuration(seconds) {
  const min = Math.max(1, Math.round(seconds / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Rough walking time for a straight-line distance: streets add about 25%, pace is about 80 m a minute. */
export const walkMinutes = (metres) => Math.max(1, Math.round((metres * 1.25) / 80));

/** 24-hour clock time, e.g. "15:40". */
export const fmtClock = (date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;

/** Valhalla encodes route shapes as polylines with 6 decimal places. Returns [[lat, lng], ...]. */
export function decodePolyline6(str) {
  const coords = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = str.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lng += next();
    coords.push([lat / 1e6, lng / 1e6]);
  }
  return coords;
}

/**
 * Where a position sits relative to a path of [lat, lng] pairs.
 * off = metres from the position to the nearest point of the path,
 * remaining = metres from that nearest point to the end of the path.
 */
export function pathProgress(pos, coords) {
  // Flat-earth projection around the position: accurate to well under 1% over a few kilometres.
  const kx = Math.cos(rad(pos.lat)) * 111320;
  const ky = 110540;
  const xy = ([lat, lng]) => [(lng - pos.lng) * kx, (lat - pos.lat) * ky];
  if (coords.length < 2) return { off: coords.length ? Math.hypot(...xy(coords[0])) : Infinity, remaining: 0 };

  let best = { off: Infinity, remaining: 0 };
  let tail = 0; // length of the path after the current segment
  for (let i = coords.length - 2; i >= 0; i--) {
    const [ax, ay] = xy(coords[i]);
    const [bx, by] = xy(coords[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, remaining: tail + (1 - t) * len };
    tail += len;
  }
  return best;
}

/** Walking directions in Apple Maps (opens the Maps app on iPhone, the website elsewhere). */
export const appleMapsUrl = (place) =>
  `https://maps.apple.com/directions?destination=${place.lat},${place.lng}&mode=walking`;

/** The place in Google Maps: searching name + address finds the business listing, not just a pin. */
export const googleMapsUrl = (place) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.address ? `${place.name}, ${place.address}` : `${place.lat},${place.lng}`)}`;
