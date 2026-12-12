// Opening hours: reads the free-text `hours` field (content/SCHEMA.md) and works out whether a place is open
// right now in Kraków (Europe/Warsaw), whatever timezone the phone is set to.
// Hours that are missing or can't be read stay "unknown": the app never assumes a place is open.
// Published hours are not live availability: a place can still be closed for a holiday or a private event.
// No DOM here; checked by dev/selftest.html.

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']; // Monday = 0
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_MIN = 1440;

/** "Mon–Fri" → [0..4], "Sun–Thu" → [6, 0, 1, 2, 3], "Daily" → all seven, "Sat" → [5]; null when it isn't a day expression. */
function parseDays(text) {
  const t = text.trim().toLowerCase();
  if (t === 'daily' || t === 'every day') return [0, 1, 2, 3, 4, 5, 6];
  const m = t.match(/^([a-z]{3})[a-z]*\.?\s*(?:[–-]\s*([a-z]{3})[a-z]*\.?)?$/);
  if (!m) return null;
  const from = DAYS.indexOf(m[1]);
  const to = m[2] ? DAYS.indexOf(m[2]) : from;
  if (from < 0 || to < 0) return null;
  const days = [];
  for (let d = from; ; d = (d + 1) % 7) {
    days.push(d);
    if (d === to) break;
  }
  return days;
}

/** "7:00" / "07.30" → minutes from midnight, or null. */
function parseTime(text) {
  const m = text.match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 ? minutes : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Dec 18" → ['12-18'], "Dec 18–19" → ['12-18', '12-19']; null when it isn't a date expression. */
function parseDates(text) {
  const m = text.trim().toLowerCase().match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?$/);
  const month = m ? MONTHS.indexOf(m[1]) + 1 : 0;
  if (!month) return null;
  const from = Number(m[2]);
  const to = Number(m[3] ?? m[2]);
  if (from < 1 || to > 31 || to < from) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return Array.from({ length: to - from + 1 }, (_, i) => `${pad(month)}-${pad(from + i)}`);
}

/**
 * Parses "Mon–Fri 7:00–15:30 · Sat 9:00–15:00 · Sun closed · Dec 17 7:30–16:00 (note)" into periods
 * [{ days: [0..6], open, close }] in minutes from midnight; `close` is past DAY_MIN when it is after midnight
 * ("Fri–Sat 9:00–1:00"). A segment that starts with a date ("Dec 17 …", "Dec 24–26 closed") is an exception:
 * on that date it replaces the weekday rule ({ dates: ['12-17'], open, close }, or `closed: true`).
 * Returns [] for a place that only lists closed days and null when the text can't be read.
 */
export function parseHours(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.replace(/\s*\([^)]*\)\s*$/, '').trim(); // a trailing "(source note)"
  const periods = [];
  for (const segment of clean.split(/\s*·\s*/)) {
    const m = segment.trim().match(/^(.+?)\s+(?:(closed)|(\d{1,2}[:.]\d{2})\s*[–-]\s*(\d{1,2}[:.]\d{2}))$/i);
    if (!m) return null;
    const dates = parseDates(m[1]);
    const days = dates ? null : parseDays(m[1]);
    if (!days && !dates) return null;
    if (m[2]) {
      if (dates) periods.push({ dates, closed: true });
      continue;
    }
    const open = parseTime(m[3]);
    let close = parseTime(m[4]);
    if (open == null || close == null) return null;
    if (close <= open) close += DAY_MIN; // closes after midnight
    periods.push(dates ? { dates, open, close } : { days, open, close });
  }
  return periods;
}

const warsaw = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });

/** The clock in Kraków right now: { day: 0..6 (Monday = 0), minutes since midnight, date: 'YYYY-MM-DD' }. */
export function warsawNow(now = new Date()) {
  const parts = Object.fromEntries(warsaw.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    day: DAYS.indexOf(parts.weekday.slice(0, 3).toLowerCase()),
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** 'YYYY-MM-DD' shifted by whole days (calendar arithmetic, no timezone involved). */
export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * { state: 'open', closesIn } | { state: 'closed', opensIn? } | { state: 'unknown' }, with the minutes until the
 * place closes or next opens (opensIn is missing when it never opens in the coming week).
 */
export function hoursStatus(text, now = new Date()) {
  const periods = parseHours(text);
  if (!periods) return { state: 'unknown' };
  const { day, minutes, date } = warsawNow(now);
  let closesIn = null;
  let opensIn = Infinity;
  // Yesterday's periods may still be running past midnight; then today and the next six days for the next opening.
  for (let offset = -1; offset < 7; offset++) {
    const d = (day + offset + 7) % 7;
    const md = addDays(date, offset).slice(5); // 'MM-DD'
    const exceptions = periods.filter((p) => p.dates?.includes(md));
    for (const p of exceptions.length ? exceptions : periods) {
      if (p.closed || !(p.dates ?? p.days).includes(p.dates ? md : d)) continue;
      const start = p.open + offset * DAY_MIN - minutes; // minutes from now
      const end = p.close + offset * DAY_MIN - minutes;
      if (start <= 0 && end > 0) closesIn = Math.max(closesIn ?? 0, end);
      else if (start > 0) opensIn = Math.min(opensIn, start);
    }
  }
  if (closesIn != null) return { state: 'open', closesIn };
  return opensIn < Infinity ? { state: 'closed', opensIn } : { state: 'closed' };
}

/** Kraków clock time `delta` minutes from now, e.g. "18:00", with the weekday when it is not today ("Tue 8:00"). */
export function clockIn(delta, now = new Date()) {
  const { day, minutes } = warsawNow(now);
  const total = minutes + delta;
  const dayShift = Math.floor(total / DAY_MIN);
  const t = ((total % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const clock = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  return dayShift ? `${DAY_LABELS[(day + dayShift) % 7]} ${clock}` : clock;
}

/** One line for the place sheet: "Open now · closes 18:00", "Closed · opens 9:00", "Closed · opens Tue 8:00", or null when unknown. */
export function hoursSummary(text, now = new Date()) {
  const s = hoursStatus(text, now);
  if (s.state === 'open') return `Open now · closes ${clockIn(s.closesIn, now)}`;
  if (s.state === 'closed') return s.opensIn == null ? 'Closed' : `Closed · opens ${clockIn(s.opensIn, now)}`;
  return null;
}

// ---------- Events (data/events.json): dates and times are Kraków local time ----------

const toMin = (hhmm) => parseTime(hhmm ?? '') ?? 0;
const ASSUMED_LENGTH_MIN = 120; // an event without an end time counts as over two hours after it starts

/** Calendar days of an event. One that ends at or before its start time ends the next morning (a club night). */
export function eventWindow(ev) {
  const endKnown = Boolean(ev.end && parseTime(ev.end) != null);
  const overnight = endKnown && toMin(ev.end) <= toMin(ev.start);
  return { startDate: ev.date, endDate: overnight ? addDays(ev.date, 1) : ev.date, endKnown };
}

/** 'upcoming' | 'live' | 'ended' in Kraków time. */
export function eventState(ev, now = new Date()) {
  const { date, minutes } = warsawNow(now);
  const at = (d, m) => Math.round(Date.parse(`${d}T00:00:00Z`) / 60000) + m; // minutes on a Kraków calendar
  const w = eventWindow(ev);
  const t = at(date, minutes);
  const timed = parseTime(ev.start ?? '') != null; // no start time: it counts as running all that day
  const start = at(w.startDate, timed ? toMin(ev.start) : 0);
  const end = w.endKnown ? at(w.endDate, toMin(ev.end)) : timed ? start + ASSUMED_LENGTH_MIN : at(w.startDate, DAY_MIN);
  return t < start ? 'upcoming' : t < end ? 'live' : 'ended';
}

const short = (hhmm) => hhmm.replace(/^0(\d)/, '$1');

/** "18:00–19:00", "22:30–6:00 (Sat)" for a night that ends the next day, or "from 22:00" without an end time. */
export function eventTime(ev) {
  if (!ev.start) return 'time to be confirmed';
  const w = eventWindow(ev);
  if (!w.endKnown) return `from ${short(ev.start)}`;
  const nextDay = w.endDate !== w.startDate ? ` (${DAY_LABELS[DAYS.indexOf(weekdayOf(w.endDate))]})` : '';
  return `${short(ev.start)}–${short(ev.end)}${nextDay}`;
}

// ---------- Store promotions (data/shops/): end dates read from the research headlines ----------

const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** 'YYYY-MM-DD' → "Wed 16 Dec". */
export const dayMonth = (date) => DAY_MONTH.format(new Date(`${date}T00:00:00Z`));

/**
 * Where a confirmed promotion stands on `today` (Kraków date): { active, label, urgent }.
 * `ends` is its last day, `endsOnly` a single-day offer, `endsPart` other offers in it run longer or are undated
 * (so it stays active). `label` is null while it simply runs through the trip (ends on or after `tripEnd`).
 */
export function promoTiming({ ends, endsOnly, endsPart }, today, tripEnd) {
  if (!ends) return { active: true, label: null, urgent: false };
  const say = (text) => (endsPart ? `One offer ${text}` : text[0].toUpperCase() + text.slice(1));
  if (today > ends) return { active: Boolean(endsPart), label: say(`ended ${dayMonth(ends)}`), urgent: false };
  if (endsOnly) return { active: true, label: say(today === ends ? 'today only' : `only ${dayMonth(ends)}`), urgent: true };
  if (today === ends) return { active: true, label: say('ends today'), urgent: true };
  if (ends < tripEnd) return { active: true, label: say(`ends ${dayMonth(ends)}`), urgent: true };
  return { active: true, label: null, urgent: false };
}

/** 'mon'..'sun' of a 'YYYY-MM-DD' calendar date. */
function weekdayOf(date) {
  return DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7];
}
