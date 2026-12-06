// Address search (GSI for Japanese addresses, Nominatim for everything else) and public-transport directions (Transitous).
// These services are free and run on goodwill: one request per tap, never while typing.
import { h, btn, icon, iconBtn } from './ui.js';
import { t, getLang, locale } from './i18n.js';
import { S, go, today, nowTime, nameOf } from './state.js';
import { hasJapanese, parseGsi, parseNominatim, parsePlan, zonedToUtc, isDate } from './core.js';
import { mapBox } from './map.js';

const GSI = 'https://msearch.gsi.go.jp/address-search/AddressSearch?q=';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=';
const TRANSITOUS = 'https://api.transitous.org/api/v5/plan';
export const SOURCES = 'https://transitous.org/sources/';

async function getJson(url) {
  const r = await fetch(url, { referrerPolicy: 'strict-origin-when-cross-origin' });
  if (!r.ok) throw new Error('service ' + r.status);
  return r.json();
}
// -> [{ name, address, lat, lng }]. Japanese text goes to GSI first; Nominatim answers the rest.
export async function findAddress(query) {
  const q = encodeURIComponent(query.trim().slice(0, 300));
  const jobs = [...(hasJapanese(query) ? [getJson(GSI + q).then(parseGsi)] : []), getJson(NOMINATIM + q + '&accept-language=' + (getLang() === 'pt' ? 'pt,en' : 'en')).then(parseNominatim)];
  const answers = await Promise.allSettled(jobs);
  if (answers.every(x => x.status === 'rejected')) throw answers[0].reason;   // only when no service answered
  const all = answers.flatMap(x => x.value ?? []);
  return all.filter((x, i) => all.findIndex(y => Math.abs(y.lat - x.lat) < 1e-5 && Math.abs(y.lng - x.lng) < 1e-5) === i);
}
export const addressCredit = () => h('p.muted.small.credit', null, t('Address search: GSI (Japan) and Nominatim, © OpenStreetMap contributors.'));

// ---------- directions ----------
const MODE_LABEL = () => ({ walk: t('Walk'), bus: t('Bus'), tram: t('Tram'), metro: t('Metro'), train: t('Train'), fast: t('High-speed train'), ferry: t('Ferry'), cable: t('Cable car'), plane: t('Flight'), other: t('Other') });
const MODE_ICON = { walk: 'walk', bus: 'bus', tram: 'train', metro: 'train', train: 'train', fast: 'train', ferry: 'ferry', cable: 'cable', plane: 'flight', other: 'nav' };
export const googleDirections = (from, to) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lng}` : ''}&destination=${to.lat},${to.lng}&travelmode=transit`;

// The stay booked for the stage of `place` (or for today's stage) is the usual starting point.
function hotelFor(trip, place) {
  const stays = trip.bookings.filter(b => b.kind === 'stay' && b.status !== 'cancelled' && b.placeId && b.placeId !== place?.id && trip.places.some(p => p.id === b.placeId));
  const day = today(), stageNow = trip.stages.find(s => s.start <= day && day <= s.end)?.id;
  return (stays.find(b => place?.stageId && b.stageId === place.stageId) ?? stays.find(b => stageNow && b.stageId === stageNow) ?? null)?.placeId ?? '';
}
// Opens Directions to a place of the open trip; back returns to `from` (a page name).
export function openDirections(placeId, back = 'places') {
  const trip = S.trip, to = trip.places.find(p => p.id === placeId);
  const day = trip.start <= today() && today() <= trip.end ? today() : S.view.day && isDate(S.view.day) ? S.view.day : trip.start;
  S.view.route = { to: placeId, from: hotelFor(trip, to) || 'here', when: 'now', day, time: nowTime(), results: null, chosen: 0, error: '', busy: false, back };
  go('route');
}
const clock = (iso, tz) => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', ...(tz && { timeZone: tz }) }).format(Date.parse(iso));
const minutes = s => { const m = Math.max(1, Math.round(s / 60)), hh = Math.floor(m / 60); return hh ? `${hh} h ${m % 60} min` : `${m} min`; };
const here = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { timeout: 15000, enableHighAccuracy: true }) : no(new Error('no location')));
const tzCache = new Map();   // trip id -> the destination's time zone, learned from the first answer

async function search() {
  const r = S.view.route, trip = S.trip, to = trip.places.find(p => p.id === r.to);
  if (!to || r.busy) return;
  Object.assign(r, { busy: true, error: '', results: null });
  S.render();
  try {
    let from;
    if (r.from === 'here') { try { from = await here(); } catch { throw Object.assign(new Error('here'), { userMessage: t('Your location isn’t available.') }); } }
    else from = trip.places.find(p => p.id === r.from);
    if (!from) throw Object.assign(new Error('from'), { userMessage: t('Choose where you start.') });
    r.fromPoint = { lat: from.lat, lng: from.lng };
    const ask = time => getJson(`${TRANSITOUS}?fromPlace=${from.lat},${from.lng}&toPlace=${to.lat},${to.lng}${time ? '&time=' + time : ''}`);
    let json;
    if (r.when === 'now') json = await ask('');
    else {
      if (!isDate(r.day) || !/^\d\d:\d\d$/.test(r.time)) throw Object.assign(new Error('when'), { userMessage: t('Enter a valid date.') });
      // times are on the destination's clock; its time zone comes with the first answer
      let tz = tzCache.get(trip.id);
      json = await ask(zonedToUtc(r.day, r.time, tz ?? 'UTC'));
      const found = json?.itineraries?.[0]?.legs?.[0]?.from?.tz;
      if (!tz && typeof found === 'string' && found !== 'UTC') {
        try { zonedToUtc(r.day, r.time, found); tz = found; tzCache.set(trip.id, found); json = await ask(zonedToUtc(r.day, r.time, found)); } catch { /* unknown zone: keep the first answer */ }
      }
    }
    const zone = json?.itineraries?.[0]?.legs?.[0]?.from?.tz;
    if (typeof zone === 'string' && zone !== 'UTC') tzCache.set(trip.id, zone);
    r.results = parsePlan(json);
    r.chosen = 0;
  } catch (e) {
    console.warn('directions', e);
    r.error = e.userMessage ?? (navigator.onLine ? t('Directions aren’t available right now. Try again, or open Google Maps.') : t('Directions need an internet connection.'));
  }
  r.busy = false;
  if (S.view.route === r) S.render();
}

function legLine(l) {
  const label = MODE_LABEL()[l.mode];
  return h('span.leg-chip.m-' + l.mode, { style: l.color && l.mode !== 'walk' ? { '--lc': l.color, '--lc-ink': l.textColor || '#fff' } : null, title: label },
    icon(MODE_ICON[l.mode]), l.mode === 'walk' ? minutes((Date.parse(l.end) - Date.parse(l.start)) / 1000) : (l.line || label));
}
function steps(it, tz) {
  return h('ol.steps', null, it.legs.map(l => {
    const label = MODE_LABEL()[l.mode], mins = minutes((Date.parse(l.end) - Date.parse(l.start)) / 1000);
    const what = l.mode === 'walk' ? t('Walk {m} to {x}', { m: mins, x: l.to === 'END' ? t('the destination') : l.to })
      : [label, l.line, l.headsign && `→ ${l.headsign}`].filter(Boolean).join(' ');
    const where = l.mode === 'walk' ? '' : (l.stops > 1 ? t('{a} to {b} · {n} stops · {m}', { a: l.from, b: l.to, n: l.stops, m: mins }) : t('{a} to {b} · 1 stop · {m}', { a: l.from, b: l.to, m: mins }));
    return h('li', null, h('time', null, clock(l.start, l.tz || tz)), h('span.step-dot.m-' + l.mode, { style: l.color && l.mode !== 'walk' ? { '--lc': l.color } : null }),
      h('span.grow', null, h('b', null, what), where && h('small', null, where), l.agency && l.mode !== 'walk' && h('small', null, l.agency)));
  }));
}

export function routePage() {
  const trip = S.trip, r = S.view.route, to = r && trip.places.find(p => p.id === r.to);
  if (!to) return [h('section.card', null, h('p.muted', null, t('This place was deleted.'))), btn(t('Places'), () => go('places'), 'wide')];
  const places = [...trip.places].filter(p => p.id !== to.id).sort((a, b) => a.name.localeCompare(b.name));
  const from = h('select', { onchange: e => { r.from = e.target.value; r.results = null; S.render(); } },
    h('option', { value: 'here' }, t('My location')), places.map(p => h('option', { value: p.id }, p.name)));
  from.value = r.from;
  const it = r.results?.[r.chosen], tz = it?.legs.find(l => l.tz)?.tz || tzCache.get(trip.id) || undefined;
  const legs = it ? it.legs.filter(l => l.coords.length > 1).map(l => ({ coords: l.coords, color: l.mode === 'walk' ? '#5f6b73' : l.color || '#12324a', walk: l.mode === 'walk' })) : [];
  const start = r.fromPoint && it ? [{ id: '__from', name: r.from === 'here' ? t('My location') : nameOf(trip.places, r.from), lat: r.fromPoint.lat, lng: r.fromPoint.lng }] : [];
  const note = h('p.muted.small');
  return [
    h('div.route-head', null, h('div.route-to', null, icon('pin'), h('span.grow', null, h('small', null, t('To')), h('b', null, to.name)))),
    h('label.field', null, h('span.label', null, t('From')), from),
    h('div.tabs', { role: 'group', 'aria-label': t('When') }, [['now', t('Leave now')], ['at', t('Leave at')]].map(([v, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(r.when === v), onclick: () => { r.when = v; r.results = null; S.render(); } }, label))),
    r.when === 'at' && h('div.two', null,
      h('label.field', null, h('span.label', null, t('Date')), h('input', { type: 'date', value: r.day, onchange: e => { r.day = e.target.value; r.results = null; } })),
      h('label.field', null, h('span.label', null, t('Time')), h('input', { type: 'time', value: r.time, onchange: e => { r.time = e.target.value.slice(0, 5); r.results = null; } }))),
    r.when === 'at' && h('p.muted.small', null, t('Times are on the local clock at the destination.')),
    btn(r.busy ? t('Searching…') : t('Find routes'), search, 'primary.wide'),
    r.error && h('p.error', { role: 'alert' }, r.error),
    r.results && !r.results.length && h('p.muted', null, t('No public-transport route was found. A point far from any street, such as a mountain path, can cause this. Try a point nearby, another time, or Google Maps.')),
    it && mapBox({ key: trip.id + 'route' + r.chosen + it.start, trip, places: [...start, to], labels: new Map(), route: [], lines: [], legs, note, hint: '', onTap: () => {} }, 'inline'),
    it && note,
    r.results?.length > 0 && h('section.card.list', { 'aria-label': t('Routes') }, r.results.map((x, i) => h('button.row.route-option', { type: 'button', 'aria-pressed': String(i === r.chosen), onclick: () => { r.chosen = i; S.render(); } },
      h('span.grow', null, h('b', null, `${clock(x.start, tz)} – ${clock(x.end, tz)} · ${minutes(x.duration)}`),
        h('span.legs', null, x.legs.map((l, k) => [k > 0 && h('span.sep', { 'aria-hidden': 'true' }, '›'), legLine(l)])),
        h('small', null, x.legs.every(l => l.mode === 'walk') ? t('On foot') : x.transfers === 0 ? t('No changes') : x.transfers === 1 ? t('1 change') : t('{n} changes', { n: x.transfers })))))),
    it && h('section.card', null, h('h2', null, t('Step by step')), steps(it, tz)),
    h('a.btn.wide-link', { href: googleDirections(r.fromPoint ?? (r.from !== 'here' && trip.places.find(p => p.id === r.from)), to), target: '_blank', rel: 'noopener noreferrer' }, icon('nav'), t('Open in Google Maps')),
    h('p.muted.small.credit', null, t('Routes: '), h('a', { href: SOURCES, target: '_blank', rel: 'noopener noreferrer' }, 'Transitous'), t(' and its data sources, © OpenStreetMap contributors. Check times on the day.')),
  ];
}
export const routeBack = () => S.view.route?.back ?? 'places';
export const directionsBtn = (place, back) => iconBtn('route', `${t('Directions')}: ${place.name}`, () => openDirections(place.id, back), 'round');
