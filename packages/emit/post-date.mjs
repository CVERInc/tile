// A post needs a complete calendar day. Date.parse also accepts numbers, supplies
// missing fields and normalizes impossible days, so only pass it validated ISO input.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'];

function calendarDay(text) {
  const numeric = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(text);
  if (numeric) return [numeric[1], numeric[3], numeric[4]];

  // With the year last, only accept a single possible month/day reading.
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) {
    const [, a, b, year] = slash;
    if (Number(a) <= 12 && Number(b) <= 12 && Number(a) !== Number(b)) return null;
    return Number(a) > 12 ? [year, b, a] : [year, a, b];
  }

  const named = /^(?:([a-z]+) +(\d{1,2})|(\d{1,2}) +([a-z]+)),? +(\d{4})$/i.exec(text);
  if (!named) return null;
  const name = (named[1] || named[4]).toLowerCase();
  const month = MONTHS.findIndex((m) => name === m || name === m.slice(0, 3));
  return month < 0 ? null : [named[5], String(month + 1), named[2] || named[3]];
}

function validYear(date) {
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999;
}

// Keep the written calendar day alongside the instant. A Date has already
// lost its original offset, so only its UTC day is available.
function parsePostDate(value) {
  if (value instanceof Date) {
    return validYear(value) ? { day: value.toISOString().slice(0, 10), instant: value } : null;
  }
  if (typeof value !== 'string' || /[\r\n\u2028\u2029]/.test(value)) return null;
  const text = value.trim();
  // A feed's own UTC timestamp must round-trip, weekday included.
  const feed = /^[A-Z][a-z]{2}, (.+) GMT$/.exec(text);
  const stamp = feed ? feed[1] : text;
  const clock = /[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d+)?)? *(Z|[+-]\d{2}:?\d{2})?$/i.exec(stamp);
  const parts = calendarDay(clock ? stamp.slice(0, clock.index) : stamp);
  if (!parts) return null;
  const [year, month, day] = parts;
  const iso = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
  const midnight = new Date(iso);
  if (!validYear(midnight) || midnight.toISOString().slice(0, 10) !== iso) return null;
  if (!clock) return feed ? null : { day: iso, instant: midnight };

  const [, hh, mm, ss = '00', fraction = '', zone = 'Z'] = clock;
  const date = new Date(`${iso}T${hh}:${mm}:${ss}${fraction}${zone}`);
  if (feed && date.toUTCString() !== text) return null;
  return validYear(date) ? { day: iso, instant: date } : null;
}

/** Preserve the instant for RSS and ordering. A missing zone always means UTC. */
export function postDate(value) {
  return parsePostDate(value)?.instant ?? null;
}

/** Use the written day for display, archives and day-only metadata. */
export function isoDay(value) {
  return parsePostDate(value)?.day ?? '';
}
