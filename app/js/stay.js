// Stay: the accommodation, the trip's home base. It is stored only on this phone (a preference) after a one-time
// setup and is never part of the deployed files. The map always shows it as the green home marker (map.js), each day's
// plan starts and ends there by default (plan.js), and you can walk to it like to any place.

import { gps, getPref, setPref, emit } from './store.js';
import { inTripArea } from './data.js';
import { distance, fmtDistance, walkMinutes, appleMapsUrl, googleMapsUrl } from './geo.js';
import { el, icon, sheetDialog, toast, toolButton } from './components.js';
import { startGps } from './gps.js';

const GEOCODER = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=';
const isDateTime = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v);

/** { address, lat, lng, name?, checkIn?, checkOut? } or null before setup. The times are 'YYYY-MM-DDTHH:MM'. */
export function getStay() {
  const s = getPref('stay');
  return s && typeof s.address === 'string' && Number.isFinite(s.lat) && Number.isFinite(s.lng) ? s : null;
}

/** The accommodation as a place record, so routing and the map treat it like any destination. */
export function stayPlace() {
  const s = getStay();
  return s && { id: 'stay', name: s.name || 'Stay', category: 'stay', address: s.address, lat: s.lat, lng: s.lng, links: {}, photos: [], items: [], sources: [] };
}

/** Walk home. Before setup, opens the setup sheet instead. */
export function goStay() {
  const place = stayPlace();
  if (place) emit('walk', place);
  else setupStay();
}

export const stayButton = () => toolButton('bed', 'Stay', goStay);

/** "Tue, Dec 15 · from 14:00" */
const fmtWhen = (value, word) => {
  const d = new Date(value);
  return `${new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(d)} · ${word} ${value.slice(11)}`;
};

/** The home marker's sheet: where it is, check-in and check-out, how far it is, and the ways to get there. */
export function openStay() {
  const stay = getStay();
  if (!stay) return setupStay();
  const place = stayPlace();
  const near = inTripArea(gps.position) ? distance(gps.position, place) : null; // from another country the distance means nothing
  const row = (label, value) => el('div', { class: 'stay-sheet__row' }, el('span', {}, label), el('b', { class: 'num' }, value));
  const link = (href, label) => el('a', { class: 'btn', href, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), label);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(stay.address);
      toast('Address copied');
    } catch {
      toast("Couldn't copy the address");
    }
  };
  const body = el('div', { class: 'stay-sheet' },
    el('p', { class: 'stay-sheet__addr' }, stay.address),
    isDateTime(stay.checkIn) && row('Check-in', fmtWhen(stay.checkIn, 'from')),
    isDateTime(stay.checkOut) && row('Check-out', fmtWhen(stay.checkOut, 'until')),
    near != null && row('From you', `${fmtDistance(near)} · ≈ ${walkMinutes(near)} min walk`),
    el('div', { class: 'stay-sheet__links' },
      link(appleMapsUrl(place), 'Apple Maps'),
      link(googleMapsUrl({ ...place, name: stay.name || '' }), 'Google Maps'),
      el('button', { class: 'btn', type: 'button', onclick: copy }, 'Copy address')),
    el('button', { class: 'text-link', type: 'button', onclick: () => { dialog.close(); setupStay(); } }, 'Edit stay'));
  const go = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { dialog.close(); goStay(); } }, el('span', { html: icon('walk') }), 'Navigate home');
  const dialog = sheetDialog({ title: stay.name || 'Your stay', body, actions: [go] });
}

/**
 * One-time setup: type the address and look it up (OpenStreetMap Nominatim, one request per tap),
 * use the current GPS position (when you are at the apartment), or type the coordinates.
 * The name and the check-in / check-out times are optional.
 */
export function setupStay() {
  const current = getStay();
  const name = el('input', { type: 'text', class: 'field', placeholder: 'e.g. the apartment or hotel name', value: current?.name ?? '', autocomplete: 'off' });
  const address = el('input', { type: 'text', class: 'field', placeholder: 'Street and number, city', value: current?.address ?? '', autocomplete: 'street-address', enterkeyhint: 'search' });
  const lat = el('input', { type: 'number', class: 'field field--num', step: 'any', placeholder: 'Latitude', value: current?.lat ?? '', inputmode: 'decimal' });
  const lng = el('input', { type: 'number', class: 'field field--num', step: 'any', placeholder: 'Longitude', value: current?.lng ?? '', inputmode: 'decimal' });
  const checkIn = el('input', { type: 'datetime-local', class: 'field', value: current?.checkIn ?? '' });
  const checkOut = el('input', { type: 'datetime-local', class: 'field', value: current?.checkOut ?? '' });
  const status = el('p', { class: 'hint' }, current ? 'Saved on this phone only.' : 'Look up the address, or use your location while you are there.');
  const save = el('button', { class: 'btn btn--primary', type: 'button' }, el('span', { html: icon('check') }), 'Save');

  const coords = () => {
    const a = Number(lat.value);
    const b = Number(lng.value);
    return Number.isFinite(a) && Number.isFinite(b) && lat.value !== '' && lng.value !== '' && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b } : null;
  };
  const sync = () => { save.disabled = !coords() || !address.value.trim(); };
  for (const input of [address, lat, lng]) input.addEventListener('input', sync);

  const lookup = el('button', { class: 'btn btn--small', type: 'button' }, el('span', { html: icon('search', 'i i--sm') }), 'Find address');
  lookup.addEventListener('click', async () => {
    const q = address.value.trim();
    if (!q) return address.focus();
    lookup.disabled = true;
    status.textContent = 'Looking up…';
    try {
      const res = await fetch(GEOCODER + encodeURIComponent(q), { signal: AbortSignal.timeout(10000) });
      const hit = (await res.json())[0];
      if (!hit) throw new Error('no match');
      lat.value = Number(hit.lat).toFixed(6);
      lng.value = Number(hit.lon).toFixed(6);
      status.textContent = `Found: ${hit.display_name}`;
    } catch {
      status.textContent = 'Address not found. Check it, use your location, or type the coordinates.';
    } finally {
      lookup.disabled = false;
      sync();
    }
  });

  const useHere = el('button', { class: 'btn btn--small', type: 'button' }, el('span', { html: icon('locate', 'i i--sm') }), 'Use my location');
  useHere.addEventListener('click', () => {
    startGps();
    if (!gps.position) return toast('No GPS position yet. Try again in a moment.');
    lat.value = gps.position.lat.toFixed(6);
    lng.value = gps.position.lng.toFixed(6);
    status.textContent = `Using your current position (±${Math.round(gps.position.accuracy)} m).`;
    sync();
  });

  const body = el('div', { class: 'form' },
    el('label', { class: 'form__label' }, 'Name (optional)', name),
    el('label', { class: 'form__label' }, 'Address', address),
    el('div', { class: 'form__row' }, lookup, useHere),
    el('div', { class: 'form__row' }, lat, lng),
    el('div', { class: 'form__row' },
      el('label', { class: 'form__label' }, 'Check-in (optional)', checkIn),
      el('label', { class: 'form__label' }, 'Check-out (optional)', checkOut)),
    status,
    current && el('button', { class: 'text-link text-link--danger', type: 'button', onclick: () => { setPref('stay', null); dialog.close(); toast('Stay removed'); } }, 'Remove stay'));

  const dialog = sheetDialog({ title: current ? 'Your stay' : 'Set up your stay', body, actions: [save] });
  save.addEventListener('click', () => {
    const c = coords();
    if (!c) return;
    setPref('stay', {
      address: address.value.trim(), lat: c.lat, lng: c.lng,
      ...(name.value.trim() && { name: name.value.trim() }),
      ...(isDateTime(checkIn.value) && { checkIn: checkIn.value }),
      ...(isDateTime(checkOut.value) && { checkOut: checkOut.value }),
    });
    dialog.close();
    toast('Stay saved on this phone');
  });
  sync();
}
