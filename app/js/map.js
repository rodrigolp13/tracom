// Online map, offline sketch, and the Places page.
import { h, svg, btn, icon, badge, form, field, showDialog, confirmDelete, toast } from './ui.js';
import { t } from './i18n.js';
import { S, go, update, tryUpdate, upsert, removeFrom, nameOf, stageOptions } from './state.js';
import { uid, parsePoint, sortedStages, placeMatches } from './core.js';
import { readMap } from './files.js';
import { FILE_ERRORS } from './transfer.js';
import { findAddress, addressCredit } from './nav.js';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const COLORS = ['#d63b2e', '#00798a', '#6b4fbb', '#b85c00', '#2e7d32', '#ad1457', '#1565c0', '#5d4037'];
const colorOf = (trip, p) => { const i = sortedStages(trip).findIndex(s => s.id === p.stageId); return i < 0 ? '#12324a' : COLORS[i % COLORS.length]; };
export const googleMaps = p => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

// With `day`, a new place can also be added to that day's plan. `found`: a result of the address search ({ name, address }).
export function editPlace(p, point, day, found) {
  form(t('Place'), [
    { name: 'name', label: t('Name'), required: true, max: 200, value: p?.name ?? found?.name },
    { name: 'icon', label: t('Type'), type: 'kinds', value: p?.icon || 'see' },
    { name: 'address', label: t('Address'), max: 300, value: p?.address ?? found?.address },
    { name: 'point', label: t('Coordinates or Google Maps link'), required: true, value: p ? `${p.lat}, ${p.lng}` : point ? `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}` : '', hint: t('For example 35.68, 139.76. Short links (maps.app.goo.gl) don’t contain coordinates; open one and copy the full link.') },
    ...(day && !p ? [{ name: 'add', label: t('Add to this day'), type: 'checkbox', value: true }] : []),
    { name: 'stageId', label: t('Stage'), type: 'select', options: stageOptions(S.trip, p?.stageId), value: p?.stageId ?? S.view.newStage },
    { name: 'notes', label: t('Notes'), type: 'textarea', rows: 3, value: p?.notes },
  ], async v => {
    const at = parsePoint(v.point), id = p?.id ?? uid();
    if (!at) return t('No coordinates found there.');
    await update(x => {
      upsert(x.places, { group: '', ...p, id, name: v.name, icon: v.icon, address: v.address, ...at, stageId: v.stageId, notes: v.notes });
      if (v.add) x.plans.push({ id: uid(), date: day, time: '', text: '', placeId: id, icon: v.icon });
    });
  }, p && (async () => {
    if (!await confirmDelete(p.name)) return false;
    await update(x => { removeFrom(x.places, p.id); for (const y of [...x.plans, ...x.bookings]) if (y.placeId === p.id) y.placeId = ''; });
    return true;
  }));
}
export function locate(day) {
  const fail = () => toast(t('Your location isn’t available.'));
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(p => editPlace(null, { lat: p.coords.latitude, lng: p.coords.longitude }, day), fail, { timeout: 15000, enableHighAccuracy: true });
}
// Add a place by address or name: search, then pick one result. Coordinates and Google Maps links skip the search.
export function findPlace(day) {
  const input = h('input', { type: 'search', maxlength: 300, autocomplete: 'off', enterkeyhint: 'search' });
  const msg = h('p.error', { role: 'alert', hidden: true }), list = h('div.list.found', { 'aria-live': 'polite' });
  const say = text => { msg.textContent = text; msg.hidden = !text; };
  let busy = false;
  const pick = r => { d.close(); editPlace(null, { lat: r.lat, lng: r.lng }, day, r); };
  async function run() {
    const q = input.value.trim();
    say('');
    if (!q) return say(t('Fill in “{x}”.', { x: t('Address or name') }));
    const at = parsePoint(q);
    if (at) return pick({ name: '', address: '', ...at });
    if (busy) return;
    busy = true;
    list.replaceChildren(h('p.muted', null, t('Searching…')));
    let found;
    try { found = await findAddress(q); } catch (e) {
      console.warn('address', e);
      list.replaceChildren();
      say(navigator.onLine ? t('The address search isn’t available right now. Try again later.') : t('The address search needs an internet connection.'));
      return;
    } finally { busy = false; }
    list.replaceChildren(...(found.length ? found.map(r => h('button.row', { type: 'button', onclick: () => pick(r) }, icon('pin'), h('span.grow', null, h('b', null, r.name), r.address !== r.name && h('small', null, r.address))))
      : [h('p.muted', null, t('Nothing found. Check the address, or try the building or street name.'))]));
  }
  const d = showDialog(h('dialog.editor', { 'aria-label': t('Add place') }, h('form', { novalidate: true, onsubmit: ev => { ev.preventDefault(); run(); } },
    h('header.editor-top', null, btn(t('Cancel'), () => d.close(), 'text-btn'), h('h2', null, t('Add place')), h('span')),
    field('query', t('Address or name'), input, t('Japanese addresses work best in Japanese, as on a booking confirmation. You can also paste coordinates or a Google Maps link.')),
    h('button.primary.wide', { type: 'submit' }, t('Search')), msg, list,
    btn(t('Enter coordinates instead'), () => { d.close(); editPlace(null, null, day); }, 'small'), addressCredit())));
  input.focus();
}
function importMap() {
  form(t('Import KML or KMZ'), [
    { name: 'file', label: t('Import KML or KMZ'), type: 'file', accept: '.kml,.kmz', required: true, hint: t('In Google My Maps, use Export to KML/KMZ and choose the whole map.') },
    { name: 'stageId', label: t('Stage'), type: 'select', options: stageOptions(S.trip) },
  ], async v => {
    let r;
    try { r = await readMap(v.file); } catch (e) { return t(e.message === 'too-big' ? FILE_ERRORS['too-big'] : 'This file isn’t a valid KML or KMZ map.'); }
    if (!r.places.length && !r.lines.length) return t(r.linked ? 'This file only links to an online map. In Google My Maps, export again without the “keep data up to date” option.' : 'Nothing to import was found in this file.');
    // same limits as cleanTrip, so a reload never drops imported data
    const places = r.places.slice(0, Math.max(0, 5000 - S.trip.places.length)).map(p => ({ ...p, name: p.name.slice(0, 200), group: p.group.slice(0, 120), notes: p.notes.slice(0, 5000), stageId: v.stageId }));
    const lines = r.lines.filter(l => l.coords.length <= 20000).slice(0, Math.max(0, 500 - S.trip.lines.length)).map(l => ({ ...l, name: l.name.slice(0, 200) }));
    if (live) live.key = null;      // show everything that was imported
    await update(x => { x.places.push(...places); x.lines.push(...lines); });
    toast(t('Imported {a} places and {b} lines. Skipped: {c}.', { a: places.length, b: lines.length, c: r.skipped + r.places.length - places.length + r.lines.length - lines.length }));
  });
}

// Offline drawing (also used in the guide and when printing): pins at true relative positions, no background.
export function sketch(trip, places, route = [], labels = new Map()) {
  const W = 640, H = 400, pad = 60, y = lat => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360)) * 180 / Math.PI;
  const pts = places.map(p => [p.lng, y(p.lat)]), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min((W - 2 * pad) / Math.max(x1 - x0, 0.005), (H - 2 * pad) / Math.max(y1 - y0, 0.005));
  const at = p => [W / 2 + (p.lng - (x0 + x1) / 2) * k, H / 2 - (y(p.lat) - (y0 + y1) / 2) * k];
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sketch', role: 'img', 'aria-label': t('Sketch of the places') }, svg('rect', { width: W, height: H, rx: 14, class: 'sketch-bg' }));
  if (route.length > 1) el.append(svg('polyline', { points: route.map(p => at(p).join(',')).join(' '), class: 'sketch-route' }));
  const boxes = [];
  for (const p of places) {
    const [x, yy] = at(p), n = labels.get(p.id);
    el.append(svg('circle', { cx: x, cy: yy, r: n ? 15 : 7, fill: n ? '#12324a' : colorOf(trip, p), class: 'sketch-pin' }));
    if (n) el.append(svg('text', { x, y: yy + 5, class: 'sketch-num' }, n));
  }
  for (const p of places) {
    const [x, yy] = at(p), gap = labels.get(p.id) ? 20 : 12, text = p.name.length > 24 ? p.name.slice(0, 23) + '…' : p.name, w = text.length * 8 + 4, left = x + gap + w > W;
    const box = [left ? x - gap - w : x + gap, yy - 9, w, 18];
    // labels that would overlap are left out; the list below the map has every name
    if (boxes.some(b => box[0] < b[0] + b[2] && b[0] < box[0] + box[2] && box[1] < b[1] + b[3] && b[1] < box[1] + box[3])) continue;
    boxes.push(box);
    el.append(svg('text', { x: left ? x - gap : x + gap, y: yy + 5, 'text-anchor': left ? 'end' : 'start' }, text));
  }
  return el;
}

// One map is kept while moving between days, so changing the day doesn't reload it.
let live = null;
export function closeMap() { const l = live; live = null; clearTimeout(l?.timer); l?.map?.remove(); }
addEventListener('online', () => { if (live?.failed) { closeMap(); S.render(); } });

// state: { key, trip, places, labels, route, lines, note, hint, onTap }. A new `key` moves the view to fit the places.
export function mapBox(state, cls) {
  const fresh = !live;
  live ??= { box: h('div.map-box'), markers: [] };
  const l = live;
  l.state = state;
  queueMicrotask(() => { if (live === l && l.box.isConnected) { if (fresh) start(l); else draw(l); } });
  return h('div.map.' + cls, null, l.box);
}
function bounds(l) {
  const all = [...l.state.places.map(p => [p.lng, p.lat]), ...l.state.lines.flatMap(x => x.coords), ...(l.state.legs ?? []).flatMap(x => x.coords)];
  if (!all.length) return null;
  const b = new l.gl.LngLatBounds();
  for (const c of all) b.extend(c);
  return b;
}
const FIT = { padding: { top: 90, bottom: 60, left: 50, right: 50 }, maxZoom: 15 };

function fail(l) {
  if (live !== l || l.failed) return;
  clearTimeout(l.timer);
  l.map?.remove();
  Object.assign(l, { map: null, failed: true });
  draw(l);
}
function draw(l) {
  const s = l.state;
  if (l.failed) {
    l.box.replaceChildren(s.places.length ? sketch(s.trip, s.places, s.route, s.labels) : '');
    s.note.replaceChildren(t('The online map isn’t available, so this is a simple sketch of your places.'), ' ', btn(t('Try the online map'), () => { closeMap(); S.render(); }, 'small'));
    return;
  }
  s.note.textContent = s.hint;
  if (!l.map) return;
  for (const m of l.markers) m.remove();
  l.markers = s.places.map(p => {
    const n = s.labels.get(p.id);
    const pin = h('button.pin' + (n ? '.num' : ''), { type: 'button', 'aria-label': (n ? n + '. ' : '') + p.name, title: p.name, style: { '--pin': n ? (p.id === s.current ? '#d63b2e' : '#12324a') : colorOf(s.trip, p) }, onclick: ev => { ev.stopPropagation(); if (!p.id.startsWith('__')) editPlace(p); } }, n && h('b', null, n));
    return new l.gl.Marker({ element: pin, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(l.map);
  });
  if (l.ready) {
    const set = (id, coords) => l.map.getSource(id).setData({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: coords } });
    set('imported', s.lines.map(x => x.coords));
    set('day', s.dashes ?? (s.route.length > 1 ? [s.route.map(p => [p.lng, p.lat])] : []));
    // directions: one line per leg in its line's colour, walking dotted
    l.map.getSource('legs').setData({ type: 'FeatureCollection', features: (s.legs ?? []).map(x => ({ type: 'Feature', properties: { color: x.color, walk: x.walk }, geometry: { type: 'LineString', coordinates: x.coords } })) });
  }
  l.map.resize();
  if (l.key !== s.key) {
    l.key = s.key;
    const b = bounds(l);
    if (b) l.map.fitBounds(b, { ...FIT, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 });
  }
}
async function start(l) {
  draw(l);
  if (!navigator.onLine) return fail(l);
  try {
    l.gl = await import('../vendor/maplibre/maplibre-gl.mjs');
    if (live !== l) return;
    const b = bounds(l);
    const map = l.map = new l.gl.Map({ container: l.box, style: STYLE, attributionControl: { compact: false }, center: [0, 20], zoom: 1, ...(b && { bounds: b, fitBoundsOptions: FIT }) });
    l.key = l.state.key;
    map.addControl(new l.gl.NavigationControl({ showCompass: false }), 'top-left');
    l.timer = setTimeout(() => fail(l), 15000);
    map.on('load', () => {
      clearTimeout(l.timer);
      for (const [id, color, dash] of [['imported', '#6b4fbb'], ['day', '#d63b2e', [0.1, 2.2]]]) {
        map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id, type: 'line', source: id, layout: { 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': dash ? 4 : 3, ...(dash && { 'line-dasharray': dash }) } });
      }
      map.addSource('legs', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'legs-ride', type: 'line', source: 'legs', filter: ['!', ['get', 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 6 } });
      map.addLayer({ id: 'legs-walk', type: 'line', source: 'legs', filter: ['get', 'walk'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-dasharray': [0.1, 2] } });
      l.ready = true;
      l.box.dataset.ready = 'yes';
      draw(l);
    });
    map.on('error', e => { console.warn('map', e.error?.message); if (!l.ready && !map.isStyleLoaded() && /style|fetch|network/i.test(e.error?.message ?? '')) fail(l); });
    map.on('click', e => l.state.onTap({ lat: e.lngLat.lat, lng: e.lngLat.wrap().lng }));
    draw(l);
  } catch (e) { console.warn(e); fail(l); }
}

export function placesPage() {
  const trip = S.trip;
  let filter = S.view.mapFilter ?? '';
  if (filter && !trip.stages.some(s => s.id === filter)) filter = S.view.mapFilter = '';
  const places = filter ? trip.places.filter(p => p.stageId === filter) : trip.places;
  const select = h('select', { 'aria-label': t('Stage'), onchange: e => { S.view.mapFilter = e.target.value; S.render(); } },
    h('option', { value: '' }, t('All places')), sortedStages(trip).map(s => h('option', { value: s.id }, s.name)));
  select.value = filter;
  S.view.newStage = filter;
  const note = h('p.muted');
  const booked = p => trip.bookings.filter(b => b.placeId === p.id && b.status !== 'cancelled');
  // the search hides rows as you type, without redrawing the page (the box keeps its focus)
  const rows = places.map(p => {
    const bk = booked(p);
    return [p, h('div.row', null, p.icon && badge(p.icon),
      h('button.text', { type: 'button', onclick: () => editPlace(p) }, h('b', null, h('i.dot', { style: { background: colorOf(trip, p) } }), p.name),
        h('small', null, [p.stageId && nameOf(trip.stages, p.stageId, t('Removed stage')), p.group].filter(Boolean).join(' · ')),
        bk.length > 0 && h('small.booked', null, icon('stay'), bk.map(b => b.title).join(', '))),
      h('a.icon-btn.round', { href: googleMaps(p), target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${t('Open in Google Maps')}: ${p.name}`, title: t('Open in Google Maps') }, icon('nav')))];
  });
  const none = h('p.muted', { hidden: true }, t('No place matches your search.'));
  const apply = q => { let shown = 0; for (const [p, row] of rows) { row.hidden = !placeMatches(p, q); shown += !row.hidden; } none.hidden = !(q.trim() && rows.length && !shown); };
  const search = h('input', { type: 'search', 'aria-label': t('Search places'), placeholder: t('Search places'), value: S.view.placeQuery ?? '', autocomplete: 'off',
    oninput: e => { S.view.placeQuery = e.target.value; apply(e.target.value); } });
  apply(search.value);
  return [select, mapBox({ key: trip.id + 'places' + filter, trip, places, labels: new Map(), route: [], lines: filter ? [] : trip.lines, note, hint: t('Tap the map to add a place.'), onTap: at => editPlace(null, at) }, 'inline'), note,
    h('div.stack', null, btn('+ ' + t('Add place'), () => findPlace(), 'primary'), btn(t('Use my location'), () => locate()), btn(t('Import KML or KMZ'), importMap), btn([icon('stay'), t('Bookings')], () => go('bookings'))),
    places.length > 0 && h('div.search', null, icon('search'), search),
    h('section.card.list', null, !places.length && h('p.muted', null, t('No places yet.')), none, rows.map(r => r[1])),
    !filter && trip.lines.length > 0 && h('section.card', null, h('h2', null, t('Imported lines')), trip.lines.map(l => h('div.row', null, h('span', null, l.name || t('Line')),
      btn(t('Delete'), async () => { if (await confirmDelete(l.name || t('Line'))) tryUpdate(x => removeFrom(x.lines, l.id)); }, 'small')))),
  ];
}
