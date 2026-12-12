// Stay: the accommodation, stored only on this phone (a preference) after a one-time setup.
// It is never part of the deployed files. On the map it behaves like a place you can walk to.

import { gps, getPref, setPref, emit } from './store.js';
import { el, icon, sheetDialog, toast, toolButton } from './components.js';
import { startGps } from './gps.js';

const GEOCODER = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=';

/** { address, lat, lng } or null before setup. */
export function getStay() {
  const s = getPref('stay');
  return s && typeof s.address === 'string' && Number.isFinite(s.lat) && Number.isFinite(s.lng) ? s : null;
}

/** The accommodation as a place record, so routing and the map treat it like any destination. */
export function stayPlace() {
  const s = getStay();
  return s && { id: 'stay', name: 'Stay', category: 'stay', address: s.address, lat: s.lat, lng: s.lng, links: {}, photos: [], items: [], sources: [] };
}

/** Walk home. Before setup, opens the setup sheet instead. */
export function goStay() {
  const place = stayPlace();
  if (place) emit('walk', place);
  else setupStay();
}

export const stayButton = () => toolButton('bed', 'Stay', goStay);

/**
 * One-time setup: type the address and look it up (OpenStreetMap Nominatim, one request per tap),
 * use the current GPS position (when you are at the apartment), or type the coordinates.
 */
export function setupStay() {
  const current = getStay();
  const address = el('input', { type: 'text', class: 'field', placeholder: 'Street and number, city', value: current?.address ?? '', autocomplete: 'street-address', enterkeyhint: 'search' });
  const lat = el('input', { type: 'number', class: 'field field--num', step: 'any', placeholder: 'Latitude', value: current?.lat ?? '', inputmode: 'decimal' });
  const lng = el('input', { type: 'number', class: 'field field--num', step: 'any', placeholder: 'Longitude', value: current?.lng ?? '', inputmode: 'decimal' });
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
    el('label', { class: 'form__label' }, 'Address', address),
    el('div', { class: 'form__row' }, lookup, useHere),
    el('div', { class: 'form__row' }, lat, lng),
    status,
    current && el('button', { class: 'text-link text-link--danger', type: 'button', onclick: () => { setPref('stay', null); dialog.close(); toast('Stay removed'); } }, 'Remove stay'));

  const dialog = sheetDialog({ title: current ? 'Your stay' : 'Set up your stay', body, actions: [save] });
  save.addEventListener('click', () => {
    const c = coords();
    if (!c) return;
    setPref('stay', { address: address.value.trim(), lat: c.lat, lng: c.lng });
    dialog.close();
    toast('Stay saved on this phone');
  });
  sync();
}
