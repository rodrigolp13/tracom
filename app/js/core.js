// Pure trip logic: no DOM, no storage. Money is always an integer in the currency's smallest unit.

export const SHARED = 'shared';            // payer id for money from a common fund
export const STATUSES = ['planned', 'reserved', 'paid'];
export const SPLITS = ['person', 'unit', 'shares'];
export const BLOCKS = ['heading', 'text', 'photo', 'table', 'tip', 'warning', 'days', 'map'];

// Icon types for activities and expense categories
export const KINDS = ['see', 'nature', 'food', 'buy', 'ticket', 'stay', 'move', 'flight', 'shield', 'phone', 'other'];
const GUESS = [['flight', /flight|ticket|passage|voo/i], ['stay', /accommod|hotel|lodg|hosped|^stay$/i], ['food', /food|restaurant|aliment|comida/i], ['move', /transport|train|trem|ônibus/i],
  ['ticket', /activit|museum|passeio|ingresso/i], ['buy', /shop|compra/i], ['shield', /insur|seguro/i], ['phone', /phone|internet|conect|celular/i]];
// used for categories saved before icons existed
export const guessKind = name => GUESS.find(([, re]) => re.test(name))?.[0] ?? 'other';

export const uid = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join('');

// ---------- money ----------
const decCache = new Map();
export function decimals(code) {
  if (!decCache.has(code)) {
    let d = 2;
    try { d = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits; } catch { /* unknown code */ }
    decCache.set(code, d);
  }
  return decCache.get(code);
}

// "1.234,56" / "1,234.56" / "1200" -> minor units. null when invalid or too precise for the currency.
export function parseMoney(text, code, lang = 'en') {
  let s = String(text ?? '').replace(/[\s\u00a0]/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const local = lang === 'pt' ? ',' : '.';
  const seps = s.replace(/\d/g, '');
  let dec = '';
  if (seps.includes('.') && seps.includes(',')) dec = seps.at(-1);
  else if (seps.length === 1) dec = seps === local || !/[.,]\d{3}$/.test(s) ? seps : '';
  if (dec && seps.split(dec).length > 2) return null;
  const [whole, frac = ''] = dec ? s.split(dec) : [s];
  if (/[.,]/.test(whole) && !/^\d{1,3}([.,]\d{3})+$/.test(whole)) return null;
  if (/[.,]/.test(frac)) return null;
  const d = decimals(code);
  if (frac.length > d) return null;
  const n = Number(whole.replace(/[.,]/g, '') + frac.padEnd(d, '0'));
  return Number.isSafeInteger(n) ? n : null;
}

export function parseRate(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  const n = /^\d*\.?\d+$/.test(s) ? Number(s) : NaN;
  return n > 0 && Number.isFinite(n) ? n : null;
}

// plain editable text, e.g. 123456 BRL -> "1234,56" in Portuguese
export function moneyText(minor, code, lang = 'en') {
  if (minor == null) return '';
  return (minor / 10 ** decimals(code)).toFixed(decimals(code)).replace('.', lang === 'pt' ? ',' : '.');
}

// rate = how much of the main currency one whole unit of `from` buys
export const convert = (minor, from, rate, main) =>
  from === main ? minor : Math.round(minor / 10 ** decimals(from) * rate * 10 ** decimals(main));

export const mainAmount = (trip, e) => e.amount == null ? null : convert(e.amount, e.currency, e.rate, trip.currency);

// ---------- splitting ----------
// Largest remainder: the parts always add up to exactly `total`.
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return weights.map(() => 0);
  const raw = weights.map(w => total * w / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length) if (weights[order[k][1]] > 0) { out[order[k][1]]++; left--; }
  return out;
}

// Units: couples/families share one; a traveller without one counts alone.
export function unitsOf(trip, people = trip.travellers) {
  const units = new Map();
  for (const p of people) {
    const u = trip.units.find(x => x.id === p.unitId);
    const key = u ? u.id : 'solo-' + p.id;
    if (!units.has(key)) units.set(key, { id: key, name: u ? u.name : p.name, members: [] });
    units.get(key).members.push(p);
  }
  return [...units.values()];
}

// -> Map(travellerId -> share), in the same unit as `total`
export function splitExpense(trip, e, total) {
  const people = trip.travellers.filter(p => e.split.people.includes(p.id));
  const out = new Map();
  if (e.split.mode === 'unit') {
    const units = unitsOf(trip, people);
    allocate(total, units.map(() => 1)).forEach((part, i) => {
      const m = units[i].members;
      allocate(part, m.map(() => 1)).forEach((x, j) => out.set(m[j].id, x));
    });
  } else {
    const w = people.map(p => e.split.mode === 'shares' ? (e.split.weights[p.id] ?? 0) : 1);
    allocate(total, w).forEach((x, i) => out.set(people[i].id, x));
  }
  return out;
}

// Only paid expenses count. Shared-fund payments and their shares stay out of who-owes-whom.
export function balances(trip) {
  const b = new Map(trip.travellers.map(p => [p.id, { id: p.id, name: p.name, paid: 0, share: 0, sent: 0, received: 0, net: 0 }]));
  for (const e of trip.expenses) {
    if (e.status !== 'paid' || e.amount == null || !b.has(e.payerId)) continue;
    const total = mainAmount(trip, e);
    b.get(e.payerId).paid += total;
    for (const [id, x] of splitExpense(trip, e, total)) b.get(id).share += x;
  }
  for (const r of trip.repayments) {
    if (!b.has(r.from) || !b.has(r.to)) continue;
    b.get(r.from).sent += r.amount;
    b.get(r.to).received += r.amount;
  }
  for (const x of b.values()) x.net = x.paid - x.share + x.sent - x.received;
  return [...b.values()];
}

export function unitBalances(trip) {
  const all = new Map(balances(trip).map(x => [x.id, x]));
  return unitsOf(trip).map(u => {
    const r = { id: u.id, name: u.name, members: u.members.map(m => m.id), paid: 0, share: 0, sent: 0, received: 0, net: 0 };
    for (const m of u.members) for (const k of ['paid', 'share', 'sent', 'received', 'net']) r[k] += all.get(m.id)[k];
    return r;
  });
}

// Short list of payments that brings every balance to zero.
export function transfers(list) {
  const owe = list.filter(x => x.net < 0).map(x => ({ x, left: -x.net })).sort((a, b) => b.left - a.left);
  const due = list.filter(x => x.net > 0).map(x => ({ x, left: x.net })).sort((a, b) => b.left - a.left);
  const out = [];
  for (let i = 0, j = 0; i < owe.length && j < due.length;) {
    const amount = Math.min(owe[i].left, due[j].left);
    out.push({ from: owe[i].x, to: due[j].x, amount });
    if (!(owe[i].left -= amount)) i++;
    if (!(due[j].left -= amount)) j++;
  }
  return out;
}

// ---------- totals ----------
export function totals(trip, filter = () => true) {
  const t = { planned: 0, paid: 0, toPay: 0 };
  for (const e of trip.expenses.filter(filter)) {
    const real = mainAmount(trip, e);
    t.planned += e.planned ?? 0;
    if (e.status === 'paid') t.paid += real ?? 0;
    else t.toPay += real ?? e.planned ?? 0;      // reserved items are still to be paid
  }
  return { ...t, expected: t.paid + t.toPay };
}

// ---------- dates (plain YYYY-MM-DD strings) ----------
export const isDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
export const MAX_DAYS = 400;
export function tripDays(trip) {
  const n = Math.min(daysBetween(trip.start, trip.end), MAX_DAYS - 1);
  return Array.from({ length: n + 1 }, (_, i) => addDays(trip.start, i));
}

// A stage runs from arrival to departure; on a travel day the place you arrive at wins.
export function stageOn(trip, date) {
  const hits = trip.stages.filter(s => s.start <= date && date <= s.end);
  return hits.sort((a, b) => b.start.localeCompare(a.start))[0] ?? null;
}

export const sortedStages = trip => [...trip.stages].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
export const plansOn = (trip, date) => trip.plans.filter(p => p.date === date)
  .map((p, i) => [p, i]).sort((a, b) => (a[0].time || '99').localeCompare(b[0].time || '99') || a[1] - b[1]).map(x => x[0]);
export const strayPlans = trip => trip.plans.filter(p => p.date < trip.start || p.date > trip.end);

// The first activity that hasn't started yet. Activities without a time are options ("if there's time"), never next.
export function nextUp(trip, day, time) {
  for (const d of [...new Set(trip.plans.map(p => p.date))].filter(d => d >= day && d >= trip.start && d <= trip.end).sort()) {
    const p = plansOn(trip, d).find(p => p.time && (d > day || p.time >= time));
    if (p) return p;
  }
  return null;
}

// How far along the route a date is: 0 = first stage, 1 = second, 1.5 = halfway from the second to the third...
export function routeProgress(trip, day) {
  const s = sortedStages(trip), i = s.findLastIndex(x => x.start <= day);
  if (i < 0) return 0;
  if (i === s.length - 1) return i;
  return i + Math.min(1, daysBetween(s[i].start, day) / daysBetween(s[i].start, s[i + 1].start));
}

// Why a booking needs another look after the route changed ('' = fine)
export function bookingIssue(trip, b) {
  if (b.status === 'cancelled') return '';
  if (b.stageId) {
    const s = trip.stages.find(x => x.id === b.stageId);
    if (!s) return 'stage-removed';
    if ((b.start && (b.start < s.start || b.start > s.end)) || (b.end && (b.end < s.start || b.end > s.end))) return 'outside-stage';
    // several hotels may share a stage: only complain when together they miss a night
    if (b.kind === 'stay' && b.start && b.end) {
      const stays = trip.bookings.filter(x => x.kind === 'stay' && x.status !== 'cancelled' && x.stageId === s.id && x.start && x.end);
      for (let d = s.start; d < s.end; d = addDays(d, 1)) if (!stays.some(x => x.start <= d && d < x.end)) return 'partial-stay';
    }
  }
  if ((b.start && (b.start < trip.start || b.start > trip.end)) || (b.end && (b.end < trip.start || b.end > trip.end))) return 'outside-trip';
  return '';
}

export const travellerInUse = (trip, id) =>
  trip.expenses.some(e => e.payerId === id || e.split.people.includes(id)) || trip.repayments.some(r => r.from === id || r.to === id);

// ---------- places ----------
const validPoint = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
export { validPoint };
// "35.68, 139.76" or a full Google Maps link. Short links hold no coordinates.
export function parsePoint(text) {
  let s = String(text ?? '').trim();
  try { s = decodeURIComponent(s); } catch { /* keep as typed */ }
  const n = '(-?\\d{1,3}(?:\\.\\d+)?)';
  for (const re of [`!3d${n}!4d${n}`, `[?&](?:q|query|ll|destination)=(?:loc:)?${n},\\s*\\+?${n}`, `@${n},${n}`, `^${n}\\s*[,; ]\\s*${n}$`]) {
    const m = s.match(new RegExp(re));
    if (m && validPoint(+m[1], +m[2])) return { lat: +m[1], lng: +m[2] };
  }
  return null;
}
// The Places search: every word must appear in the name, address, group or notes (accents and case ignored).
const fold = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const placeMatches = (p, query) => { const all = fold([p.name, p.address, p.group, p.notes].join(' ')); return fold(query).split(/\s+/).filter(Boolean).every(w => all.includes(w)); };

// ---------- address search and directions (answers from outside services: read known fields only) ----------
export const hasJapanese = s => /[぀-ヿ㐀-鿿]/.test(s);
const num = v => typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
const text = (v, max = 200) => typeof v === 'string' ? v.slice(0, max) : '';
// GSI (Japan's address search): [{ geometry: { coordinates: [lng, lat] }, properties: { title } }]
export const parseGsi = json => (Array.isArray(json) ? json : []).slice(0, 8).map(r => {
  const [lng, lat] = Array.isArray(r?.geometry?.coordinates) ? r.geometry.coordinates.map(num) : [];
  const title = text(r?.properties?.title, 300);
  return { name: title, address: title, lat, lng };
}).filter(r => r.name && validPoint(r.lat, r.lng));
// Nominatim (OpenStreetMap): [{ lat: "35.7", lon: "139.8", name, display_name }]
export const parseNominatim = json => (Array.isArray(json) ? json : []).slice(0, 8).map(r => {
  const address = text(r?.display_name, 300);
  return { name: (text(r?.name) || address.split(',')[0]).slice(0, 200), address, lat: num(r?.lat), lng: num(r?.lon) };
}).filter(r => r.address && validPoint(r.lat, r.lng));
// Google's encoded polyline (Transitous sends precision 6) -> [[lng, lat]]
export function decodePolyline(code, precision = 6) {
  const s = typeof code === 'string' ? code.slice(0, 200000) : '', k = 10 ** precision, out = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let r = 0, shift = 0, b;
    do { if (i >= s.length) return null; b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32 && shift < 35);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) {
    const a = next(), b = next();
    if (a == null || b == null) break;
    lat += a; lng += b;
    if (validPoint(lat / k, lng / k)) out.push([lng / k, lat / k]);
  }
  return out;
}
// Transitous modes, grouped the way a traveller names them
const MODES = { WALK: 'walk', BUS: 'bus', COACH: 'bus', TRAM: 'tram', SUBWAY: 'metro', METRO: 'metro', RAIL: 'train', REGIONAL_RAIL: 'train', REGIONAL_FAST_RAIL: 'train', SUBURBAN: 'train', LONG_DISTANCE: 'train', NIGHT_RAIL: 'train', HIGHSPEED_RAIL: 'fast', FERRY: 'ferry', FUNICULAR: 'cable', AERIAL_LIFT: 'cable', CABLE_CAR: 'cable', AIRPLANE: 'plane' };
export const modeOf = m => MODES[m] ?? 'other';
const iso = v => typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '';
const hex = v => typeof v === 'string' && /^[0-9a-f]{6}$/i.test(v) ? '#' + v : '';
// Transitous /plan -> [{ start, end, duration (s), transfers, legs: [{ mode, line, color, textColor, headsign, agency, from, to, tz, start, end, stops, coords }] }]
// Public transport first, then the walk (Transitous sends it apart, as `direct`; for short trips it can be the only answer).
export function parsePlan(json) {
  const out = [], list = v => Array.isArray(v) ? v.slice(0, 8) : [];
  for (const it of [...list(json?.itineraries), ...list(json?.direct)]) {
    const legs = (Array.isArray(it?.legs) ? it.legs.slice(0, 40) : []).map(l => ({
      mode: modeOf(l?.mode), line: text(l?.displayName || l?.routeShortName || l?.routeLongName, 80), color: hex(l?.routeColor), textColor: hex(l?.routeTextColor),
      headsign: text(l?.headsign), agency: text(l?.agencyName), from: text(l?.from?.name), to: text(l?.to?.name), tz: text(l?.from?.tz, 60),
      start: iso(l?.startTime), end: iso(l?.endTime), stops: Array.isArray(l?.intermediateStops) ? l.intermediateStops.length + 1 : 0,
      coords: decodePolyline(l?.legGeometry?.points, [5, 6, 7].includes(num(l?.legGeometry?.precision)) ? num(l.legGeometry.precision) : 6),
    })).filter(l => l.start && l.end);
    if (legs.length && iso(it.startTime) && iso(it.endTime)) out.push({ start: it.startTime, end: it.endTime, duration: Number.isFinite(it.duration) ? it.duration : 0, transfers: Number.isInteger(it.transfers) ? it.transfers : 0, legs });
  }
  return out;
}
// A route saved on an activity: how to get there from the stop before it (`from`, `to`: place ids).
// Kept small: at most about 400 points for the whole route, 5 decimals (about 1 m).
const LEG_MODES = ['walk', 'bus', 'tram', 'metro', 'train', 'fast', 'ferry', 'cable', 'plane', 'other'];
const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '';
export function cleanRoute(r) {
  if (!r || typeof r !== 'object') return null;
  const legs = (Array.isArray(r.legs) ? r.legs.slice(0, 40) : []).map(l => ({
    mode: LEG_MODES.includes(l?.mode) ? l.mode : 'other', line: text(l?.line, 80), color: color(l?.color), textColor: color(l?.textColor), headsign: text(l?.headsign), agency: text(l?.agency),
    from: text(l?.from), to: text(l?.to), tz: text(l?.tz, 60), start: iso(l?.start), end: iso(l?.end), stops: Number.isInteger(l?.stops) && l.stops >= 0 && l.stops < 1000 ? l.stops : 0,
    coords: (Array.isArray(l?.coords) ? l.coords.slice(0, 2000) : []).filter(c => Array.isArray(c) && validPoint(c[1], c[0])).map(c => [c[0], c[1]]),
  })).filter(l => l.start && l.end);
  const from = text(r.from, 64).replace(/[^\w-]/g, ''), to = text(r.to, 64).replace(/[^\w-]/g, '');
  if (!legs.length || !from || !to || !iso(r.start) || !iso(r.end)) return null;
  return { from, to, start: r.start, end: r.end, duration: Number.isFinite(r.duration) && r.duration >= 0 ? Math.round(r.duration) : 0, transfers: Number.isInteger(r.transfers) && r.transfers >= 0 ? r.transfers : 0, legs };
}
export function compactRoute(it, from, to) {
  const total = it.legs.reduce((n, l) => n + l.coords.length, 0), step = Math.max(1, Math.ceil(total / 400)), r5 = x => Math.round(x * 1e5) / 1e5;
  const thin = c => c.filter((_, i) => i % step === 0 || i === c.length - 1).map(([x, y]) => [r5(x), r5(y)]);
  return cleanRoute({ ...it, from, to, legs: it.legs.map(l => ({ ...l, coords: thin(l.coords) })) });
}
// A date and time on the destination's clock ("2027-01-10", "09:00", "Asia/Tokyo") -> that moment in UTC, as an ISO string
export function zonedToUtc(day, time, tz) {
  const wall = Date.parse(`${day}T${time}:00Z`);
  const offset = at => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  };
  const at = wall - offset(wall - offset(wall));
  return new Date(at).toISOString().replace('.000Z', 'Z');
}

// ---------- cleaning ----------
// Imported files come from other people: rebuild every object from known fields only.
const str = (v, max = 500) => typeof v === 'string' ? v.slice(0, max) : '';
const id = v => { const s = str(v, 64).replace(/[^\w-]/g, ''); return s && !s.startsWith('__') ? s : ''; };
const date = v => isDate(v) ? v : '';
const pick = (v, list) => list.includes(v) ? v : list[0];
const int = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
const cur = v => /^[A-Z]{3}$/.test(v) ? v : '';
const rate = v => typeof v === 'number' && v > 0 && Number.isFinite(v) ? v : null;
function rows(v, fn, max = 5000) {
  const seen = new Set(), out = [];
  for (const raw of Array.isArray(v) ? v.slice(0, max) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const r = { id: id(raw.id) || uid(), ...fn(raw) };
    if (r.skip || seen.has(r.id)) continue;
    seen.add(r.id); out.push(r);
  }
  return out;
}

export function cleanTrip(raw) {
  if (!raw || typeof raw !== 'object' || !date(raw.start) || !date(raw.end) || raw.end < raw.start || !cur(raw.currency)) return null;
  if (daysBetween(raw.start, raw.end) >= MAX_DAYS) return null;
  const t = {
    id: id(raw.id) || uid(), rev: int(raw.rev) ?? 0, name: str(raw.name, 120) || 'Trip', destination: str(raw.destination, 200),
    start: raw.start, end: raw.end, lang: pick(raw.lang, ['en', 'pt']), currency: raw.currency, budget: int(raw.budget),
    cover: id(raw.cover), sample: raw.sample === true, backedUp: int(raw.backedUp) ?? 0, updated: int(raw.updated) ?? 0,
  };
  t.currencies = rows(raw.currencies, c => ({ code: cur(c.code), rate: rate(c.rate), skip: !cur(c.code) || !rate(c.rate) || c.code === t.currency }), 60)
    .filter((c, i, a) => a.findIndex(x => x.code === c.code) === i);
  t.units = rows(raw.units, u => ({ name: str(u.name, 80), skip: !str(u.name) }), 100);
  t.travellers = rows(raw.travellers, p => ({ name: str(p.name, 80), unitId: id(p.unitId), skip: !str(p.name) || id(p.id) === SHARED }), 100);
  if (!t.travellers.length) return null;
  const known = new Set(t.travellers.map(p => p.id));
  t.categories = rows(raw.categories, c => ({ name: str(c.name, 80), icon: KINDS.includes(c.icon) ? c.icon : guessKind(str(c.name, 80)), skip: !str(c.name) }), 100);
  t.stages = rows(raw.stages, s => ({ name: str(s.name, 120), start: date(s.start), end: date(s.end), skip: !date(s.start) || !date(s.end) || s.end < s.start }), 200);
  t.places = rows(raw.places, p => ({ name: str(p.name, 200), lat: p.lat, lng: p.lng, stageId: id(p.stageId), group: str(p.group, 120), notes: str(p.notes, 5000), address: str(p.address, 300), icon: KINDS.includes(p.icon) ? p.icon : '', skip: !validPoint(p.lat, p.lng) }));
  t.lines = rows(raw.lines, l => {
    const coords = (Array.isArray(l.coords) ? l.coords : []).slice(0, 20000).filter(c => Array.isArray(c) && validPoint(c[1], c[0])).map(c => [c[0], c[1]]);
    return { name: str(l.name, 200), coords, skip: coords.length < 2 };
  }, 500);
  t.expenses = rows(raw.expenses, e => {
    const currency = cur(e.currency) || t.currency, r = currency === t.currency ? 1 : rate(e.rate);
    const amount = int(e.amount), weights = {};
    const people = (Array.isArray(e.split?.people) ? e.split.people.map(id) : []).filter((x, i, a) => known.has(x) && a.indexOf(x) === i);
    for (const p of people) { const w = e.split.weights?.[p]; if (typeof w === 'number' && w >= 0 && w <= 1e6) weights[p] = w; }
    const mode = pick(e.split?.mode, SPLITS);
    const payerId = id(e.payerId) === SHARED || known.has(id(e.payerId)) ? id(e.payerId) : '';
    const paidOk = amount != null && payerId && people.length && (mode !== 'shares' || Object.values(weights).some(w => w > 0));
    return {
      date: date(e.date), stageId: id(e.stageId), categoryId: id(e.categoryId), text: str(e.text), planned: int(e.planned),
      amount, currency, rate: r, method: str(e.method, 80), payerId,
      status: e.status === 'paid' && !paidOk ? 'reserved' : pick(e.status, STATUSES),
      split: { mode, people, weights }, skip: !r,
    };
  }, 20000);
  t.repayments = rows(raw.repayments, r => ({ date: date(r.date), from: id(r.from), to: id(r.to), amount: int(r.amount), skip: !int(r.amount) || !known.has(id(r.from)) || !known.has(id(r.to)) || id(r.from) === id(r.to) }));
  t.plans = rows(raw.plans, p => ({ date: date(p.date), time: /^\d\d:\d\d$/.test(p.time) ? p.time : '', text: str(p.text, 2000), placeId: id(p.placeId), icon: KINDS.includes(p.icon) ? p.icon : 'other', route: cleanRoute(p.route), skip: !date(p.date) }));
  t.bookings = rows(raw.bookings, b => ({
    title: str(b.title, 200), kind: pick(b.kind, ['stay', 'transport', 'activity', 'other']), status: pick(b.status, ['needed', 'booked', 'cancelled']),
    stageId: id(b.stageId), start: date(b.start), end: date(b.end), due: date(b.due), code: str(b.code, 120), notes: str(b.notes, 5000), placeId: id(b.placeId),
  }), 2000);
  t.checklist = rows(raw.checklist, c => ({ text: str(c.text), group: str(c.group, 80), due: date(c.due), done: c.done === true, skip: !str(c.text) }), 2000);
  t.guide = rows(raw.guide, b => {
    const type = BLOCKS.includes(b.type) ? b.type : '';
    const r = { type, title: str(b.title, 300), text: str(b.text, 50000), skip: !type };
    if (type === 'photo') Object.assign(r, { photoId: id(b.photoId), credit: str(b.credit, 500) });
    if (type === 'table') r.rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 300).filter(Array.isArray).map(x => x.slice(0, 12).map(c => str(c, 1000)));
    if (type === 'map') r.stageId = id(b.stageId);
    return r;
  }, 2000);
  for (const list of ['currencies', 'units', 'travellers', 'categories', 'stages', 'places', 'lines', 'expenses', 'repayments', 'plans', 'bookings', 'checklist', 'guide'])
    for (const r of t[list]) delete r.skip;
  return t;
}

export const photoIds = trip => [...new Set([trip.cover, ...trip.guide.filter(b => b.type === 'photo').map(b => b.photoId)].filter(Boolean))];

// Copy with a new id and new photo ids (photos belong to exactly one trip). Returns [trip, Map(oldPhoto -> newPhoto)]
export function copyTrip(trip) {
  const t = structuredCloneSafe(trip), map = new Map(photoIds(trip).map(p => [p, uid()]));
  t.id = uid(); t.rev = 0; t.backedUp = 0;
  if (t.cover) t.cover = map.get(t.cover);
  for (const b of t.guide) if (b.type === 'photo' && b.photoId) b.photoId = map.get(b.photoId);
  return [t, map];
}
const structuredCloneSafe = x => JSON.parse(JSON.stringify(x));
