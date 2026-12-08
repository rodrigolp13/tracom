// Address search (GSI for Japanese addresses, Nominatim for everything else) and public-transport directions (Transitous).
// These services are free and run on goodwill: one request per tap, never while typing.
import { h, btn, icon, toast } from './ui.js';
import { t, getLang, locale } from './i18n.js';
import { S, go, tryUpdate, today, nowTime, nameOf, fmtDate, longDate } from './state.js';
import { hasJapanese, parseGsi, parseNominatim, parsePlan, zonedToUtc, isDate, plansOn, compactRoute } from './core.js';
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

// Directions are planned in Plan: between two places that are on the plan. `stops`: a day's activities that have a place, in order.
export const stopsOn = (trip, day) => plansOn(trip, day).filter(p => p.time && trip.places.some(x => x.id === p.placeId));   // untimed activities are options, not stops
// A saved route still fits when it joins the same two places as the stops it sits between.
export const routeFits = (prev, p) => !!(p.route && prev && p.route.from === prev.placeId && p.route.to === p.placeId);
// Opens Directions. o: { day, from, to (place ids), plan: the activity whose way there is planned (optional) }
export function openDirections(o) {
  const trip = S.trip, stops = stopsOn(trip, o.day), p = trip.plans.find(x => x.id === o.plan), prev = p && stops[stops.findIndex(x => x.id === p.id) - 1];
  const saved = p && routeFits(prev, p) ? p.route : null;
  const when = p?.time ? ['by', p.time] : prev?.time ? ['at', prev.time] : o.day === today() ? ['now', nowTime()] : ['at', '09:00'];
  S.view.route = { day: o.day, from: o.from ?? '', to: o.to ?? '', when: when[0], time: when[1], results: saved ? [saved] : null, saved: !!saved, chosen: 0, error: '', busy: false };
  go('route');
}
const clock = (iso, tz) => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', ...(tz && { timeZone: tz }) }).format(Date.parse(iso));
const minutes = s => { const m = Math.max(1, Math.round(s / 60)), hh = Math.floor(m / 60); return hh ? `${hh} h ${m % 60} min` : `${m} min`; };
const here = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { timeout: 15000, enableHighAccuracy: true }) : no(new Error('no location')));
const tzCache = new Map();   // trip id -> the destination's time zone, learned from the first answer
const zoneOf = (trip, it) => it?.legs.find(l => l.tz)?.tz || tzCache.get(trip.id) || undefined;

async function search() {
  const r = S.view.route, trip = S.trip, to = trip.places.find(p => p.id === r.to);
  if (!to || r.busy) return;
  Object.assign(r, { busy: true, error: '', results: null, saved: false });
  S.render();
  try {
    let from;
    if (r.from === 'here') { try { from = await here(); } catch { throw Object.assign(new Error('here'), { userMessage: t('Your location isn’t available.') }); } }
    else from = trip.places.find(p => p.id === r.from);
    if (!from) throw Object.assign(new Error('from'), { userMessage: t('Choose where you start.') });
    r.fromPoint = { lat: from.lat, lng: from.lng };
    const ask = time => getJson(`${TRANSITOUS}?fromPlace=${from.lat},${from.lng}&toPlace=${to.lat},${to.lng}${time ? '&time=' + time : ''}${time && r.when === 'by' ? '&arriveBy=true' : ''}`);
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

// Chips for a route (in the list of routes and in Plan)
export const routeChips = it => h('span.legs', null, it.legs.map((l, k) => [k > 0 && h('span.sep', { 'aria-hidden': 'true' }, '›'), legLine(l)]));
export const routeLabel = (trip, it) => { const tz = zoneOf(trip, it); return `${clock(it.start, tz)} – ${clock(it.end, tz)} · ${minutes(it.duration)}`; };
const changes = x => x.legs.every(l => l.mode === 'walk') ? t('On foot') : x.transfers === 0 ? t('No changes') : x.transfers === 1 ? t('1 change') : t('{n} changes', { n: x.transfers });

export function routePage() {
  const trip = S.trip, r = S.view.route;
  if (!r) return [h('p.muted', null, t('Nothing planned.'))];
  const day = r.day, stops = stopsOn(trip, day);
  // the places on the plan: this day's stops first, in order, then the other days'
  const others = trip.plans.filter(p => p.date !== day && trip.places.some(x => x.id === p.placeId)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const seen = new Set(), options = [];
  for (const [p, label] of [...stops.map((p, i) => [p, `${i + 1}. ${nameOf(trip.places, p.placeId)}`]), ...others.map(p => [p, `${nameOf(trip.places, p.placeId)} · ${fmtDate(p.date)}`])])
    if (!seen.has(p.placeId)) { seen.add(p.placeId); options.push([p.placeId, label]); }
  const pick = (key, label, extra = []) => {
    const el = h('select', { 'aria-label': label, onchange: e => { r[key] = e.target.value; Object.assign(r, { results: null, saved: false, fromPoint: null, error: '' }); S.render(); } },
      h('option', { value: '' }, t('Choose a place on the plan')), extra.map(([v, l]) => h('option', { value: v }, l)), options.map(([v, l]) => h('option', { value: v }, l)));
    el.value = r[key];
    return h('label.field', null, h('span.label', null, label), el);
  };
  const to = trip.places.find(p => p.id === r.to);
  const it = r.results?.[r.chosen], tz = zoneOf(trip, it);
  // the activity this route leads to: the stop at `to` right after the stop at `from`
  const target = r.from !== 'here' && stops.find((p, i) => i > 0 && p.placeId === r.to && stops[i - 1].placeId === r.from);
  const save = () => tryUpdate(x => { const p = x.plans.find(y => y.id === target.id); if (p) p.route = compactRoute(it, r.from, r.to); }).then(ok => { if (ok) { toast(t('Directions saved to the plan.')); S.view.day = day; go('plan'); } });
  const unsave = () => tryUpdate(x => { const p = x.plans.find(y => y.id === target.id); if (p) p.route = null; }).then(ok => { if (ok) { r.saved = false; r.results = null; S.render(); } });
  const legs = it ? it.legs.filter(l => l.coords.length > 1).map(l => ({ coords: l.coords, color: l.mode === 'walk' ? '#5f6b73' : l.color || '#12324a', walk: l.mode === 'walk' })) : [];
  const fromPlace = trip.places.find(p => p.id === r.from), fromAt = r.from === 'here' ? r.fromPoint : fromPlace;
  const start = it && fromAt ? [{ id: '__from', name: fromPlace?.name ?? t('My location'), lat: fromAt.lat, lng: fromAt.lng }] : [];
  const note = h('p.muted.small');
  return [
    !options.length && h('section.card', null, h('p.muted', null, t('Add places to the plan first: directions join the places you plan to visit.'))),
    h('p.muted.small', null, longDate(day)),
    pick('from', t('From'), [['here', t('My location')]]), pick('to', t('To')),
    h('div.tabs', { role: 'group', 'aria-label': t('When') }, [['now', t('Leave now')], ['at', t('Leave at')], ['by', t('Arrive by')]].map(([v, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(r.when === v), onclick: () => { r.when = v; r.results = null; r.saved = false; S.render(); } }, label))),
    r.when !== 'now' && h('div.two', null,
      h('label.field', null, h('span.label', null, t('Date')), h('input', { type: 'date', value: r.day, onchange: e => { if (isDate(e.target.value)) { r.day = e.target.value; r.results = null; r.saved = false; S.render(); } } })),
      h('label.field', null, h('span.label', null, t('Time')), h('input', { type: 'time', value: r.time, onchange: e => { r.time = e.target.value.slice(0, 5); r.results = null; r.saved = false; } }))),
    r.when !== 'now' && h('p.muted.small', null, t('Times are on the local clock at the destination.')),
    r.saved ? h('p.saved-note', null, icon('check'), t('Saved in the plan. Find routes again to change it.')) : null,
    btn(r.busy ? t('Searching…') : t('Find routes'), () => { if (!r.from || !r.to) { r.error = t('Choose where you start and where you go.'); S.render(); } else if (r.from === r.to) { r.error = t('Choose two different places.'); S.render(); } else search(); }, 'primary.wide'),
    r.error && h('p.error', { role: 'alert' }, r.error),
    r.results && !r.results.length && h('p.muted', null, t('No public-transport route was found. A point far from any street, such as a mountain path, can cause this. Try a point nearby, another time, or Google Maps.')),
    it && to && mapBox({ key: trip.id + 'route' + r.chosen + it.start, trip, places: [...start, to], labels: new Map(), route: [], lines: [], legs, note, hint: '', onTap: () => {} }, 'inline'),
    it && note,
    r.results?.length > 0 && h('section.card.list', { 'aria-label': t('Routes') }, r.results.map((x, i) => h('button.row.route-option', { type: 'button', 'aria-pressed': String(i === r.chosen), onclick: () => { r.chosen = i; S.render(); } },
      h('span.grow', null, h('b', null, routeLabel(trip, x)), routeChips(x), h('small', null, changes(x)))))),
    it && !r.saved && target && btn([icon('check'), t('Save to the plan')], save, 'primary.wide.icon-label'),
    it && !r.saved && !target && r.from !== 'here' && h('p.muted.small', null, t('Only directions between two stops that follow each other on a day can be saved to the plan.')),
    r.saved && target && btn(t('Remove from the plan'), unsave, 'small'),
    it && h('section.card', null, h('h2', null, t('Step by step')), steps(it, tz)),
    to && h('a.btn.wide-link', { href: googleDirections(fromAt, to), target: '_blank', rel: 'noopener noreferrer' }, icon('nav'), t('Open in Google Maps')),
    h('p.muted.small.credit', null, t('Routes: '), h('a', { href: SOURCES, target: '_blank', rel: 'noopener noreferrer' }, 'Transitous'), t(' and its data sources, © OpenStreetMap contributors. Check times on the day.')),
  ];
}
