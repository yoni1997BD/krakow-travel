// Map styles for MapLibre GL JS, both flat 2D walking maps.
// Classic (the default): the Design V4 palette on OpenFreeMap vector tiles and label fonts (OpenMapTiles schema,
// OpenStreetMap data), which need no API key. No POI icons, no 3D buildings, no terrain: only what helps on foot.
// Detailed Streets: MapTiler Streets v4 made 2D (flatStreets). The app's own layers sit on top of either (withOverlays).

const C = {
  land: '#ECE8E0',
  plaza: '#F3F0E9',
  building: '#DBD4C6',
  buildingEdge: '#C9C1B1',
  park: '#CADBB6',
  wood: '#BCD2A7',
  water: '#BED0D8',
  road: '#FFFFFF',
  roadEdge: '#D8D1C4',
  path: '#D3CBBC',
  rail: '#CDC6B9',
  label: '#6F6961',
  labelStrong: '#46423E',
  labelWater: '#5F7F8E',
  labelPark: '#557246',
  halo: '#F7F6F2',
  cobalt: '#2F45D8',
  marigold: '#F5B841',
  pine: '#1F7A57',
  ink: '#1F1D1B',
};

const REGULAR = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];
const ITALIC = ['Noto Sans Italic'];
const NAME = ['coalesce', ['get', 'name:latin'], ['get', 'name']]; // local (Polish) names

const MAJOR = ['motorway', 'trunk', 'primary'];
const MEDIUM = ['secondary', 'tertiary'];
const isLine = ['==', ['geometry-type'], 'LineString'];
const notTunnel = ['!=', ['get', 'brunnel'], 'tunnel'];
const roadClass = (...classes) => ['all', isLine, notTunnel, ['in', ['get', 'class'], ['literal', classes]]];

/** Line width that grows with zoom the way streets do: [zoom, px] pairs. */
const width = (...stops) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops.flat()];

const road = (id, filter, color, lineWidth, extra = {}) => ({
  id,
  type: 'line',
  source: 'openmaptiles',
  'source-layer': 'transportation',
  filter,
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': color, 'line-width': lineWidth },
  ...extra,
});

const label = (id, sourceLayer, extra) => ({ id, type: 'symbol', source: 'openmaptiles', 'source-layer': sourceLayer, ...extra });
const text = (color, haloWidth = 1.5) => ({ 'text-color': color, 'text-halo-color': C.halo, 'text-halo-width': haloWidth });

const EMPTY = { type: 'FeatureCollection', features: [] };

/** The Classic base map (the default). */
export const mapStyle = () => withOverlays(classicBase());

function classicBase() {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': C.land } },

      // Green and blue
      { id: 'wood', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': C.wood, 'fill-opacity': 0.7 } },
      { id: 'park', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'grass'], paint: { 'fill-color': C.park } },
      { id: 'cemetery', type: 'fill', source: 'openmaptiles', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'cemetery'], paint: { 'fill-color': C.park, 'fill-opacity': 0.6 } },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': C.water } },
      { id: 'waterway', type: 'line', source: 'openmaptiles', 'source-layer': 'waterway', filter: notTunnel, paint: { 'line-color': C.water, 'line-width': width([12, 1], [16, 4], [19, 10]) } },

      // Squares and pedestrian zones, then buildings
      { id: 'plaza', type: 'fill', source: 'openmaptiles', 'source-layer': 'transportation', filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'class'], 'pier']], paint: { 'fill-color': C.plaza } },
      { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': C.building, 'fill-outline-color': C.buildingEdge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.5, 1] } },

      // Streets: edges first, then fills, so junctions merge cleanly
      road('rail', ['all', isLine, notTunnel, ['==', ['get', 'class'], 'rail']], C.rail, width([12, 0.8], [16, 2], [19, 4]), { minzoom: 12 }),
      road('tram', ['all', isLine, notTunnel, ['==', ['get', 'class'], 'transit']], C.rail, width([14, 0.6], [17, 1.4], [19, 2.5]), { minzoom: 14 }),
      road('minor-edge', roadClass('minor', 'service'), C.roadEdge, width([14, 2.6], [16, 7], [18, 17], [20, 40]), { minzoom: 14 }),
      road('medium-edge', roadClass(...MEDIUM), C.roadEdge, width([12, 2], [14, 4.6], [16, 10], [18, 23], [20, 52]), { minzoom: 12 }),
      road('major-edge', roadClass(...MAJOR), C.roadEdge, width([11, 2.4], [14, 5.8], [16, 12.5], [18, 29], [20, 64]), { minzoom: 11 }),
      road('path', roadClass('path', 'track'), C.path, width([14, 0.7], [16, 1.6], [18, 3.2], [20, 6]), { minzoom: 14 }),
      road('service', roadClass('service'), C.road, width([14, 0.8], [16, 2.4], [18, 7], [20, 16]), { minzoom: 14 }),
      road('minor', roadClass('minor'), C.road, width([13, 0.8], [14, 1.6], [16, 5.2], [18, 14.5], [20, 36])),
      road('medium', roadClass(...MEDIUM), C.road, width([11, 0.8], [14, 3.2], [16, 8], [18, 20], [20, 48])),
      road('major', roadClass(...MAJOR), C.road, width([9, 0.8], [11, 1.4], [14, 4.4], [16, 10.5], [18, 26], [20, 60])),

      // Labels
      label('water-label', 'water_name', { filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': NAME, 'text-font': ITALIC, 'text-size': 12.5, 'text-max-width': 6 }, paint: text(C.labelWater, 1) }),
      label('river-label', 'waterway', { minzoom: 12, layout: { 'text-field': NAME, 'text-font': ITALIC, 'text-size': 12.5, 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-letter-spacing': 0.08 }, paint: text(C.labelWater, 1) }),
      label('street-label', 'transportation_name', {
        minzoom: 14,
        filter: ['in', ['get', 'class'], ['literal', [...MAJOR, ...MEDIUM, 'minor', 'path']]],
        layout: { 'text-field': NAME, 'text-font': REGULAR, 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10.5, 17, 13], 'symbol-placement': 'line', 'symbol-spacing': 300, 'text-max-angle': 30 },
        paint: text(C.label),
      }),
      label('housenumber', 'housenumber', { minzoom: 17.5, layout: { 'text-field': ['get', 'housenumber'], 'text-font': REGULAR, 'text-size': 10.5 }, paint: { 'text-color': '#8A8378', 'text-halo-color': C.building, 'text-halo-width': 1 } }),
      label('landmark-label', 'poi', {
        minzoom: 14.5,
        // Only the few landmarks people navigate by, plus railway stations. No shops, stops or icons.
        filter: ['any',
          ['all', ['<=', ['get', 'rank'], 2], ['in', ['get', 'class'], ['literal', ['castle', 'museum', 'monument', 'town_hall', 'park', 'place_of_worship']]]],
          ['all', ['==', ['get', 'class'], 'railway'], ['==', ['get', 'subclass'], 'station']]],
        layout: { 'text-field': NAME, 'text-font': REGULAR, 'text-size': 11.5, 'text-max-width': 8, 'text-padding': 8 },
        paint: text(['match', ['get', 'class'], 'park', C.labelPark, C.label]),
      }),
      label('quarter-label', 'place', {
        minzoom: 11,
        maxzoom: 16.5,
        filter: ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood']]],
        layout: { 'text-field': NAME, 'text-font': BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 12.5], 'text-transform': 'uppercase', 'text-letter-spacing': 0.1, 'text-max-width': 7 },
        paint: text(C.label, 1.8),
      }),
      label('town-label', 'place', {
        maxzoom: 13,
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
        layout: { 'text-field': NAME, 'text-font': BOLD, 'text-size': ['match', ['get', 'class'], 'city', 16, 13], 'text-max-width': 8 },
        paint: text(C.labelStrong, 2),
      }),
    ],
  };
}

// ---------- Detailed Streets: MapTiler Streets v4, adapted (loaded by basemap.js) ----------

// POI icons that would compete with the app's own places (only imported places are marked on the map),
// and car-only ones (parking, fuel, charging). Sights, ATMs, exchange, pharmacies and toilets stay.
const HIDDEN_LAYERS = new Set(['Food', 'Shopping', 'Accommodation', 'Mall', 'Transport', 'Parking special']);

/** Local (Polish) names, as on Classic: Streets v4 prefers English on some labels ("Main Square" for Rynek Główny). */
const localNames = (field) => JSON.parse(JSON.stringify(field).replaceAll('"name:en"', '"name"'));

/**
 * Streets v4 made strictly 2D and calm: no 3D building extrusions (the flat building layer continues at every zoom
 * instead), none of the POI icons above, local names, and no camera (center, zoom, pitch) so a switch never moves the map.
 */
export function flatStreets(style) {
  const layers = style.layers
    .filter((l) => l.type !== 'fill-extrusion' && !HIDDEN_LAYERS.has(l.id))
    .map((l) => {
      if (l.layout?.['text-field']) l = { ...l, layout: { ...l.layout, 'text-field': localNames(l.layout['text-field']) } };
      if (l.id !== 'Building') return l;
      const { maxzoom, ...flat } = l; // Streets v4 hands buildings over to the 3D layer at z15
      return flat;
    });
  const { maptiler_attribution: _, ...sources } = style.sources; // an attribution-only source with no tiles
  return { version: 8, glyphs: style.glyphs, sprite: style.sprite, sources, layers };
}

// ---------- The app's own layers, the same on every base map ----------

/** Filled in by map.js. A base map switch carries these sources over with their data (carryOverlays). */
const overlaySources = () => ({
  // GPS accuracy circle, the distance filter's circle and the active walking route.
  accuracy: { type: 'geojson', data: EMPTY },
  radius: { type: 'geojson', data: EMPTY },
  route: { type: 'geojson', data: EMPTY },
  // The daily plan: one line per planned leg (under the live route), a label point per leg and the numbered stops (above the places).
  'plan-route': { type: 'geojson', data: EMPTY },
  'plan-labels': { type: 'geojson', data: EMPTY },
  'plan-stops': { type: 'geojson', data: EMPTY },
  // Places closer than ~44 px merge into a numbered cluster until street level, so markers never pile up.
  // `dim` (All places next to a day's route) carries over to the clusters, so they step back as well.
  places: { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 44, clusterMaxZoom: 16, clusterProperties: { dim: ['any', ['get', 'dim']] } },
});
const OVERLAY_IDS = Object.keys(overlaySources());

/** Adds the app's layers to a base map: position and routes under its first label layer, so street names stay readable; markers on top. */
export function withOverlays(base) {
  const i = base.layers.findIndex((l) => l.type === 'symbol');
  const at = i < 0 ? base.layers.length : i;
  return {
    ...base,
    sources: { ...base.sources, ...overlaySources() },
    layers: [...base.layers.slice(0, at), ...UNDER_LABELS, ...base.layers.slice(at), ...ON_TOP],
  };
}

/** MapLibre setStyle transformStyle: the next base map keeps the current overlay data (places, plan, route, position). */
export function carryOverlays(previous, next) {
  if (!previous) return next;
  const sources = { ...next.sources };
  for (const id of OVERLAY_IDS) if (previous.sources[id]) sources[id] = previous.sources[id];
  return { ...next, sources };
}

// A planned leg is 'sel' (selected, or next to the selected stop), 'next' (into the next stop), 'done' (already walked),
// 'dim' (something else is selected) or plain. Legs may share a street or cross: every leg is its own line with a white
// outline and arrows in walking order, done and unselected legs fade, and the selected ones are drawn again on top.
const legState = ['get', 'state'];
const isSel = ['==', legState, 'sel'];
const legOpacity = (plain) => ['match', legState, ['dim', 'done'], 0.32, plain];
const legWidth = (...stops) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops.flatMap(([zoom, px]) => [zoom, ['case', ['in', legState, ['literal', ['sel', 'next']]], px * 1.25, px]])];
const round = { 'line-cap': 'round', 'line-join': 'round' };
const dimmed = ['coalesce', ['get', 'dim'], false];
const beside = { 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.9, 'text-justify': 'auto' };

const UNDER_LABELS = [
  { id: 'accuracy', type: 'fill', source: 'accuracy', paint: { 'fill-color': C.cobalt, 'fill-opacity': 0.12 } },
  { id: 'accuracy-edge', type: 'line', source: 'accuracy', paint: { 'line-color': C.cobalt, 'line-opacity': 0.35, 'line-width': 1 } },
  { id: 'radius', type: 'fill', source: 'radius', paint: { 'fill-color': C.cobalt, 'fill-opacity': 0.05 } },
  { id: 'radius-edge', type: 'line', source: 'radius', paint: { 'line-color': C.cobalt, 'line-opacity': 0.5, 'line-width': 1.5, 'line-dasharray': [2, 2] } },
  { id: 'plan-route-casing', type: 'line', source: 'plan-route', filter: ['!', isSel], layout: round, paint: { 'line-color': '#FFFFFF', 'line-opacity': legOpacity(1), 'line-width': legWidth([12, 6.5], [16, 9.5], [19, 13]) } },
  { id: 'plan-route-line', type: 'line', source: 'plan-route', filter: ['!', isSel], layout: round, paint: { 'line-color': C.cobalt, 'line-opacity': legOpacity(0.95), 'line-width': legWidth([12, 3.5], [16, 5.5], [19, 8]) } },
  { id: 'plan-route-sel-casing', type: 'line', source: 'plan-route', filter: isSel, layout: round, paint: { 'line-color': '#FFFFFF', 'line-width': legWidth([12, 6.5], [16, 9.5], [19, 13]) } },
  { id: 'plan-route-sel-line', type: 'line', source: 'plan-route', filter: isSel, layout: round, paint: { 'line-color': C.cobalt, 'line-width': legWidth([12, 3.5], [16, 5.5], [19, 8]) } },
  // Direction of travel: arrowheads along every leg, in walking order. The spacing is in pixels, so they thin out as you zoom out.
  { id: 'plan-route-arrow', type: 'symbol', source: 'plan-route', layout: { 'symbol-placement': 'line', 'symbol-spacing': 90, 'icon-image': 'plan-arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': legOpacity(1) } },
  { id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.ink, 'line-width': width([12, 6], [16, 10], [19, 14]) } },
  { id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.cobalt, 'line-width': width([12, 3], [16, 6], [19, 9]) } },
];

const ON_TOP = [
  // Imported places, above everything else. Badge images are added by map.js (one per category).
  // Next to a day's route (All places) they are `dim`: smaller and paler, and the clusters turn grey, so nothing
  // competes with the cobalt numbered stops.
  { id: 'place-cluster', type: 'circle', source: 'places', filter: ['has', 'point_count'], paint: { 'circle-color': ['case', dimmed, '#8A8378', C.ink], 'circle-radius': ['case', dimmed, 12, ['step', ['get', 'point_count'], 15, 10, 18, 50, 21]], 'circle-opacity': ['case', dimmed, 0.85, 1], 'circle-stroke-color': C.halo, 'circle-stroke-width': 2 } },
  { id: 'place-cluster-count', type: 'symbol', source: 'places', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': BOLD, 'text-size': ['case', dimmed, 11.5, 13], 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': C.halo } },
  { id: 'place-badge', type: 'symbol', source: 'places', filter: ['!', ['has', 'point_count']], layout: { 'icon-image': ['get', 'badge'], 'icon-size': ['case', dimmed, 0.8, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': ['case', dimmed, 0.8, 1] } },

  // Walking time and distance of each planned leg, beside its midpoint, on whichever side is free. A label that would
  // collide with another is left out, and none show below street level, except the selected leg's: that layer is
  // placed first (it is the higher one), so it always shows, at every zoom.
  { id: 'plan-leg-label', type: 'symbol', source: 'plan-labels', minzoom: 14, filter: ['!', isSel], layout: { 'text-field': ['get', 'label'], 'text-font': BOLD, 'text-size': 12, 'text-padding': 8, ...beside },
    paint: { 'text-color': C.ink, 'text-halo-color': '#FFFFFF', 'text-halo-width': 2, 'text-opacity': legOpacity(1) } },
  { id: 'plan-leg-label-sel', type: 'symbol', source: 'plan-labels', filter: isSel, layout: { 'text-field': ['get', 'label'], 'text-font': BOLD, 'text-size': 13.5, 'text-padding': 4, ...beside },
    paint: { 'text-color': C.cobalt, 'text-halo-color': '#FFFFFF', 'text-halo-width': 2.5 } },

  // Planned stops: cobalt circles numbered in itinerary order, never clustered. Each is one image with its number drawn in
  // (map.js), so where markers overlap the top one covers the others cleanly; the sort key keeps the next and the selected
  // stop on top. The next stop is larger with a marigold ring, the selected one larger with a halo, a done stop is green
  // with a check and a skipped one fades.
  { id: 'plan-stop-halo', type: 'circle', source: 'plan-stops', filter: ['any', ['get', 'sel'], ['get', 'next']], paint: {
    'circle-color': ['case', ['get', 'sel'], C.cobalt, C.marigold], 'circle-opacity': ['case', ['get', 'sel'], 0.28, 1],
    'circle-radius': ['case', ['get', 'sel'], 28, 21], 'circle-stroke-color': C.ink, 'circle-stroke-width': ['case', ['get', 'sel'], 0, 1.5] } },
  { id: 'plan-stop-num', type: 'symbol', source: 'plan-stops',
    layout: { 'icon-image': ['get', 'img'], 'icon-size': ['case', ['get', 'sel'], 1.3, ['get', 'next'], 1.18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'rank'] },
    paint: { 'icon-opacity': ['case', ['all', ['==', ['get', 'status'], 'skipped'], ['!', ['get', 'sel']]], 0.5, 1] } },
];

/** Required attribution for the Classic tiles (shown on the map by map.js). */
export const MAP_ATTRIBUTION = [
  ['OpenFreeMap', 'https://openfreemap.org'],
  ['© OpenMapTiles', 'https://www.openmaptiles.org/'],
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
];
