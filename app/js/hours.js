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

/**
 * Parses "Mon–Fri 7:00–15:30 · Sat 9:00–15:00 · Sun closed (note)" into periods
 * [{ days: [0..6], open, close }] in minutes from midnight; `close` is past DAY_MIN when it is after midnight
 * ("Fri–Sat 9:00–1:00"). Returns [] for a place that only lists closed days and null when the text can't be read.
 */
export function parseHours(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const clean = text.replace(/\s*\([^)]*\)\s*$/, '').trim(); // a trailing "(source note)"
  const periods = [];
  for (const segment of clean.split(/\s*·\s*/)) {
    const m = segment.trim().match(/^(.+?)\s+(?:(closed)|(\d{1,2}[:.]\d{2})\s*[–-]\s*(\d{1,2}[:.]\d{2}))$/i);
    if (!m) return null;
    const days = parseDays(m[1]);
    if (!days) return null;
    if (m[2]) continue;
    const open = parseTime(m[3]);
    let close = parseTime(m[4]);
    if (open == null || close == null) return null;
    if (close <= open) close += DAY_MIN; // closes after midnight
    periods.push({ days, open, close });
  }
  return periods;
}

const warsaw = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });

/** The clock in Kraków right now: { day: 0..6 (Monday = 0), minutes: minutes since midnight }. */
export function warsawNow(now = new Date()) {
  const parts = Object.fromEntries(warsaw.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: DAYS.indexOf(parts.weekday.slice(0, 3).toLowerCase()), minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

/**
 * { state: 'open', closesIn } | { state: 'closed', opensIn? } | { state: 'unknown' }, with the minutes until the
 * place closes or next opens (opensIn is missing when it never opens in the coming week).
 */
export function hoursStatus(text, now = new Date()) {
  const periods = parseHours(text);
  if (!periods) return { state: 'unknown' };
  const { day, minutes } = warsawNow(now);
  let closesIn = null;
  let opensIn = Infinity;
  // Yesterday's periods may still be running past midnight; then today and the next six days for the next opening.
  for (let offset = -1; offset < 7; offset++) {
    const d = (day + offset + 7) % 7;
    for (const p of periods) {
      if (!p.days.includes(d)) continue;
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
