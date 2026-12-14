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

/** The point halfway along a path of [lat, lng] pairs (where a leg's distance label sits), as [lat, lng]. */
export function pathMidpoint(coords) {
  const lengths = coords.slice(1).map(([lat, lng], i) => distance({ lat: coords[i][0], lng: coords[i][1] }, { lat, lng }));
  let left = lengths.reduce((sum, m) => sum + m, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]) {
      const t = lengths[i] ? left / lengths[i] : 0;
      return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t];
    }
    left -= lengths[i];
  }
  return coords[coords.length - 1];
}

/** Cost of visiting `order` (indexes into `cost`) from the fixed `start` to the fixed `end`; either may be null. */
export function tourCost(cost, order, start = null, end = null) {
  let sum = 0;
  let prev = start;
  for (const i of order) {
    if (prev != null) sum += cost[prev][i];
    prev = i;
  }
  return end != null && prev != null ? sum + cost[prev][end] : sum;
}

/**
 * Reorders the stops of a day's walk to shorten it. `cost[i][j]` is the walk from point i to point j (seconds or metres),
 * `order` the current sequence of point indexes, `start` / `end` the fixed first and last point (null: none), and `locked`
 * the positions in `order` that keep their stop. Returns a new order with the same stops, never worse than the given one.
 * ponytail: a nearest-neighbour seed plus swap / move / reverse local search. It is not guaranteed optimal; for a day of
 * up to ~20 stops it lands on or next to the best order in milliseconds. Use an exact search only if that ever shows.
 */
export function optimizeOrder(cost, order, { start = null, end = null, locked = [] } = {}) {
  const slots = order.map((_, pos) => pos).filter((pos) => !locked.includes(pos)); // the positions that may change
  const build = (items) => { const seq = [...order]; slots.forEach((pos, k) => { seq[pos] = items[k]; }); return seq; };
  const total = (items) => tourCost(cost, build(items), start, end);

  function improve(items) {
    let best = total(items);
    for (let better = true; better;) {
      better = false;
      for (let a = 0; a < items.length; a++) {
        for (let b = 0; b < items.length; b++) {
          if (a === b) continue;
          const moved = [...items];
          moved.splice(b, 0, moved.splice(a, 1)[0]);
          const candidates = [moved];
          if (a < b) {
            const swapped = [...items];
            [swapped[a], swapped[b]] = [swapped[b], swapped[a]];
            candidates.push(swapped, [...items.slice(0, a), ...items.slice(a, b + 1).reverse(), ...items.slice(b + 1)]);
          }
          for (const candidate of candidates) {
            const c = total(candidate);
            if (c < best - 1e-9) {
              best = c;
              items = candidate;
              better = true;
            }
          }
        }
      }
    }
    return { items, cost: best };
  }

  // Seed 2: from each point, go to the nearest free stop not used yet.
  const greedy = [];
  const left = new Set(slots.map((pos) => order[pos]));
  let prev = start;
  order.forEach((stop, pos) => {
    if (!slots.includes(pos)) { prev = stop; return; }
    const pick = [...left].reduce((x, y) => (prev != null && cost[prev][y] < cost[prev][x] ? y : x));
    left.delete(pick);
    greedy.push(pick);
    prev = pick;
  });

  const current = slots.map((pos) => order[pos]);
  const results = [improve(current), improve(greedy)];
  const winner = results[1].cost < results[0].cost - 1e-9 ? results[1] : results[0];
  return winner.cost < total(current) - 1e-9 ? build(winner.items) : [...order];
}

/** Walking directions in Apple Maps (opens the Maps app on iPhone, the website elsewhere). */
export const appleMapsUrl = (place) =>
  `https://maps.apple.com/directions?destination=${place.lat},${place.lng}&mode=walking`;

/** The place in Google Maps: searching name + address finds the business listing, not just a pin. */
export const googleMapsUrl = (place) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.address ? `${place.name}, ${place.address}` : `${place.lat},${place.lng}`)}`;
