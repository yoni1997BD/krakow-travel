// Flights: the trip's flights and boarding passes. Like the stay (stay.js) they live only on this phone and are never
// part of the deployed files (boarding passes carry passport numbers and the booking code). Details are a preference
// ('flights'); the files sit in Cache Storage (DOCS, kept by sw.js across deploys).
//
// They arrive as a one-time import file (.json, format below) made on the computer and sent to the phone, or as a
// boarding pass (PDF or image) added to a flight on the phone. Import file:
// { kind: 'krakow-flights', airline?, booking?, manage? (https), flights: [{ id, no, from, fromCity?, to, toCity?,
//   dep: 'YYYY-MM-DDTHH:MM', arr, dur?, terminal?, gateCloses?, board?, steps?: [['HH:MM', label]],
//   pax?: [{ name, seat?, bags? }] }], passes?: [{ id, flight, name, seat?, file, pdf (base64), png? (base64 preview) }] }
// Importing again replaces flights and passes with the same id and keeps the others.

import { getPref, setPref } from './store.js';
import { el, icon, sheetDialog, toast } from './components.js';
import { openLightbox } from './gallery.js';

const DOCS = 'flight-docs';
const docUrl = (passId, kind) => new URL(`flight-docs/${encodeURIComponent(passId)}.${kind}`, location.href).href; // a cache key only, never fetched
const isTime = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** { airline?, booking?, manage?, flights: [...], passes: [{ id, flight, name, seat?, file, type, preview? }] } or null. */
export function getFlights() {
  const f = getPref('flights');
  return f && Array.isArray(f.flights) && f.flights.length ? f : null;
}

/** The next flight that hasn't landed, else the last one. */
export function nextFlight() {
  const flights = getFlights()?.flights ?? [];
  const now = Date.now();
  // ponytail: departure and arrival are local airport times read in the phone's time zone, so "landed" can be off by the
  // Israel–Poland difference (1 h). Store UTC offsets if that ever matters.
  return flights.find((f) => new Date(f.arr) > now) ?? flights.at(-1) ?? null;
}

const fmtDay = (v) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(v));

/** "XY 1234 · Mon, Jan 5 · 09:00 AAA → BBB" for the Home tile. */
export const flightLine = (f) => `${f.no} · ${fmtDay(f.dep)} · ${f.dep.slice(11)} ${f.from} → ${f.to}`;

// ---------- Files ----------

async function putDoc(passId, kind, blob) {
  const cache = await caches.open(DOCS);
  await cache.put(docUrl(passId, kind), new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }));
}

async function getDoc(passId, kind) {
  const res = await (await caches.open(DOCS)).match(docUrl(passId, kind));
  return res ? res.blob() : null;
}

const fromBase64 = (b64, type) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });

/** Shows the pass in the photo viewer (the preview image, or the file itself when it is an image); PDFs open in the browser. */
async function viewPasses(passes, start) {
  const shown = [];
  for (const p of passes) {
    const blob = (p.preview && (await getDoc(p.id, 'png'))) || (p.type.startsWith('image/') && (await getDoc(p.id, 'file')));
    if (blob) shown.push({ pass: p, src: URL.createObjectURL(blob) });
  }
  const at = shown.findIndex((s) => s.pass === passes[start]);
  if (at < 0) return openFile(passes[start]);
  openLightbox(shown.map((s) => ({ src: s.src, caption: [s.pass.name, s.pass.seat && `seat ${s.pass.seat}`].filter(Boolean).join(' · ') })), at);
}

async function openFile(pass) {
  const blob = await getDoc(pass.id, 'file');
  if (!blob) return toast('This boarding pass is missing. Import it again.');
  window.open(URL.createObjectURL(blob), '_blank');
}

/** The phone's share sheet (Save to Files, AirDrop, WhatsApp…) where it can share files; a plain download elsewhere. */
async function savePass(pass) {
  const blob = await getDoc(pass.id, 'file');
  if (!blob) return toast('This boarding pass is missing. Import it again.');
  const file = new File([blob], pass.file, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: pass.file });
    } catch {
      // closed the share sheet
    }
    return;
  }
  const a = el('a', { href: URL.createObjectURL(file), download: pass.file });
  document.body.append(a);
  a.click();
  a.remove();
}

// ---------- Import ----------

function cleanFlight(f) {
  if (!f || !str(f.id) || !str(f.no) || !str(f.from) || !str(f.to) || !isTime(f.dep) || !isTime(f.arr)) return null;
  return {
    id: f.id, no: f.no, from: f.from, to: f.to, dep: f.dep, arr: f.arr,
    fromCity: str(f.fromCity), toCity: str(f.toCity), dur: str(f.dur), terminal: str(f.terminal), gateCloses: str(f.gateCloses), board: str(f.board),
    steps: Array.isArray(f.steps) ? f.steps.filter((s) => Array.isArray(s) && str(s[0]) && str(s[1])).map(([t, l]) => [t, l]) : [],
    pax: Array.isArray(f.pax) ? f.pax.filter((p) => str(p?.name)).map((p) => ({ name: p.name, seat: str(p.seat), bags: str(p.bags) })) : [],
  };
}

async function importPack(file) {
  const pack = JSON.parse(await file.text());
  if (pack?.kind !== 'krakow-flights') throw new Error('not a flights file');
  const flights = (pack.flights ?? []).map(cleanFlight).filter(Boolean);
  const ids = new Set(flights.map((f) => f.id));
  const current = getFlights();
  const known = new Set([...ids, ...(current?.flights ?? []).map((f) => f.id)]);
  const passes = [];
  for (const p of pack.passes ?? []) {
    if (!str(p?.id) || !known.has(p.flight) || !str(p.name) || typeof p.pdf !== 'string') continue;
    await putDoc(p.id, 'file', fromBase64(p.pdf, 'application/pdf'));
    if (typeof p.png === 'string') await putDoc(p.id, 'png', fromBase64(p.png, 'image/png'));
    passes.push({ id: p.id, flight: p.flight, name: p.name, seat: str(p.seat), file: str(p.file) ?? `${p.id}.pdf`, type: 'application/pdf', preview: typeof p.png === 'string' });
  }
  const passIds = new Set(passes.map((p) => p.id));
  setPref('flights', {
    airline: str(pack.airline) ?? current?.airline,
    booking: str(pack.booking) ?? current?.booking,
    manage: /^https:\/\//.test(pack.manage ?? '') ? pack.manage : current?.manage,
    flights: [...(current?.flights ?? []).filter((f) => !ids.has(f.id)), ...flights].sort((a, b) => a.dep.localeCompare(b.dep)),
    passes: [...(current?.passes ?? []).filter((p) => !passIds.has(p.id)), ...passes],
  });
  return { flights: flights.length, passes: passes.length };
}

/** A boarding pass (PDF or image) picked on the phone, added to one flight. */
async function addPass(flight, file) {
  const data = getFlights();
  const id = `${flight.id}-${Date.now().toString(36)}`;
  const name = file.name.replace(/\.[^.]+$/, '');
  await putDoc(id, 'file', file);
  setPref('flights', { ...data, passes: [...data.passes, { id, flight: flight.id, name, file: file.name, type: file.type || 'application/pdf' }] });
}

async function removePass(pass) {
  const cache = await caches.open(DOCS);
  await Promise.all(['file', 'png'].map((k) => cache.delete(docUrl(pass.id, k))));
  const data = getFlights();
  setPref('flights', { ...data, passes: data.passes.filter((p) => p.id !== pass.id) });
}

async function removeAll() {
  await caches.delete(DOCS);
  setPref('flights', null);
}


/** Destructive buttons ask for a second tap within 4 s instead of a dialog. */
function twoTap(button, again, action) {
  const label = button.innerHTML;
  let armed = false;
  button.addEventListener('click', () => {
    if (armed) return action();
    armed = true;
    button.textContent = again;
    setTimeout(() => { armed = false; button.innerHTML = label; }, 4000);
  });
  return button;
}

const pickFile = (accept, onfile) => {
  const input = el('input', { type: 'file', accept });
  input.addEventListener('change', () => input.files[0] && onfile(input.files[0]));
  input.click();
};

// ---------- The Flights sheet ----------

function flightCard(f, passes, refresh) {
  const mine = passes.filter((p) => p.flight === f.id);
  const landed = new Date(f.arr) < Date.now();
  const facts = [f.terminal, f.gateCloses && `gate closes ${f.gateCloses}`, f.board && `board by the ${f.board.toLowerCase()}`].filter(Boolean);
  const add = () => pickFile('application/pdf,image/*', async (file) => {
    try {
      await addPass(f, file);
      toast('Boarding pass saved on this phone');
    } catch {
      toast("Couldn't save the file");
    }
    refresh();
  });
  return el('section', { class: `flight${landed ? ' is-past' : ''}` },
    el('div', { class: 'flight__head' },
      el('span', { class: 'tag' }, `To ${f.toCity ?? f.to}`),
      el('span', { class: 'flight__day' }, fmtDay(f.dep)),
      landed && el('span', { class: 'tag tag--muted' }, 'Landed')),
    el('div', { class: 'flight__route' },
      el('div', {}, el('b', { class: 'num' }, f.dep.slice(11)), el('span', {}, f.from), f.fromCity && el('small', {}, f.fromCity)),
      el('div', { class: 'flight__line' }, el('span', { html: icon('plane', 'i i--sm') }), f.dur && el('small', { class: 'num' }, f.dur)),
      el('div', {}, el('b', { class: 'num' }, f.arr.slice(11)), el('span', {}, f.to), f.toCity && el('small', {}, f.toCity))),
    el('p', { class: 'flight__meta' }, el('b', {}, f.no), facts.length > 0 && ` · ${facts.join(' · ')}`),
    el('div', { class: 'flight__passes' },
      mine.length > 0 ? mine.map((p, i) => el('div', { class: 'pass' },
        el('button', { class: 'pass__view', type: 'button', onclick: () => viewPasses(mine, i) },
          el('span', { html: icon('ticket') }),
          el('span', {}, el('b', {}, p.name), el('small', {}, [p.seat && `Seat ${p.seat}`, 'boarding pass'].filter(Boolean).join(' · ')))),
        el('button', { class: 'pass__icon', type: 'button', 'aria-label': `Save ${p.name}'s boarding pass`, onclick: () => savePass(p), html: icon('download') }),
        twoTap(el('button', { class: 'pass__icon pass__icon--remove', type: 'button', 'aria-label': `Remove ${p.name}'s boarding pass`, html: icon('close', 'i i--sm') }), 'Sure?',
          async () => { await removePass(p); toast('Boarding pass removed'); refresh(); })))
        : el('p', { class: 'hint' }, 'No boarding passes yet. Add them after check-in.'),
      el('button', { class: 'text-link', type: 'button', onclick: add }, el('span', { html: icon('plus', 'i i--sm') }), 'Add boarding pass (PDF or photo)')),
    f.pax.length > 0 && el('ul', { class: 'flight__pax' }, f.pax.map((p) => {
      const seat = p.seat ?? mine.find((x) => x.name === p.name)?.seat;
      return el('li', {}, el('span', {}, el('b', {}, p.name), p.bags && el('small', {}, p.bags)), el('span', { class: `flight__seat num${seat ? '' : ' is-unset'}` }, seat ? `Seat ${seat}` : 'Seat at check-in'));
    })),
    f.steps.length > 0 && el('details', { class: 'flight__steps' },
      el('summary', {}, 'At the airport'),
      el('ol', {}, f.steps.map(([t, label]) => el('li', {}, el('b', { class: 'num' }, t), label)))));
}

/** Flights and boarding passes. Before the import it explains how to bring them in. */
export function openFlights() {
  const body = el('div', { class: 'flights' });
  const importFile = () => pickFile('.json,application/json', async (file) => {
    try {
      const n = await importPack(file);
      toast(`Imported ${n.flights} flights and ${n.passes} boarding passes`);
    } catch {
      toast("That isn't a flights file");
    }
    render();
  });

  function render() {
    const data = getFlights();
    if (!data) {
      body.replaceChildren(
        el('p', {}, 'Send the flights file (krakow-flights.json) from your computer to this phone, then import it here.'),
        el('p', { class: 'hint' }, 'It stays on this phone only and is never uploaded.'),
        el('button', { class: 'btn btn--primary', type: 'button', onclick: importFile }, el('span', { html: icon('plus') }), 'Import flights file'));
      return;
    }
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(data.booking);
        toast('Booking code copied');
      } catch {
        toast("Couldn't copy the code");
      }
    };
    body.replaceChildren(...[
      data.booking && el('div', { class: 'flights__booking' },
        el('span', {}, el('small', {}, data.airline ? `${data.airline} booking` : 'Booking'), el('b', { class: 'num' }, data.booking)),
        el('button', { class: 'btn btn--small', type: 'button', onclick: copy }, 'Copy'),
        data.manage && el('a', { class: 'btn btn--small', href: data.manage, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), 'Manage')),
      ...data.flights.map((f) => flightCard(f, data.passes, render)),
      el('p', { class: 'hint' }, 'Times are local at each airport. Saved on this phone only.'),
      el('button', { class: 'text-link', type: 'button', onclick: importFile }, el('span', { html: icon('plus', 'i i--sm') }), 'Import a flights file'),
      twoTap(el('button', { class: 'text-link text-link--danger', type: 'button' }, 'Remove flights from this phone'), 'Tap again to remove everything',
        async () => { await removeAll(); toast('Flights removed from this phone'); render(); }),
    ].filter(Boolean));
  }
  render();
  sheetDialog({ title: 'Flights', body });
}
