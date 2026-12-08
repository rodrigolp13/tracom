// Plan (map and day timeline), bookings and checklist.
import { h, btn, icon, iconBtn, badge, form, confirmDelete, toast } from './ui.js';
import { t } from './i18n.js';
import { S, go, update, tryUpdate, upsert, removeFrom, fmtDate, fmtRange, longDate, today, nowTime, dateError, nameOf, stageOptions, planLines, planText } from './state.js';
import { uid, tripDays, stageOn, plansOn, strayPlans, bookingIssue, nextUp } from './core.js';
import { ISSUES, dueText } from './overview.js';
import { mapBox, editPlace, locate } from './map.js';
import { findAddress, openDirections, routeLabel, routeFits, routeChips, stopsOn } from './nav.js';

const BOOKING_KINDS = () => [['stay', t('Stay')], ['transport', t('Transport')], ['activity', t('Activity')], ['other', t('Other')]];
const STATES = () => [['needed', t('To book')], ['booked', t('Booked')], ['cancelled', t('Cancelled')]];
export const bookingKind = k => BOOKING_KINDS().find(x => x[0] === k)[1];
export const bookingState = s => STATES().find(x => x[0] === s)[1];
const remove = (list, item, name) => item && (async () => { if (!await confirmDelete(name)) return false; await update(x => removeFrom(x[list], item.id)); return true; });

export function currentDay() {
  const days = tripDays(S.trip);
  if (!days.includes(S.view.day)) S.view.day = days.includes(today()) ? today() : days[0];
  return S.view.day;
}
export function editPlan(p, date = currentDay()) {
  form(t('Activity'), [
    { name: 'text', label: t('What to do'), type: 'textarea', rows: 2, value: p?.text },
    { name: 'icon', label: t('Type'), type: 'kinds', value: p?.icon ?? 'see' },
    { name: 'date', label: t('Date'), type: 'date', required: true, value: p?.date ?? date },
    { name: 'time', label: t('Time'), type: 'time', value: p?.time, hint: t('Leave it empty for an option, if there’s time.') },
    { name: 'placeId', label: t('Place'), type: 'select', value: p?.placeId, options: placeOptions(),   // the activity takes the place's type
      onchange: (id, sets) => { const k = S.trip.places.find(x => x.id === id)?.icon; if (k) sets.get('icon')(k); } },
  ], async v => (!v.text && !v.placeId ? t('Write what to do or choose a place.') : dateError(v.date)) || void await update(x => upsert(x.plans, { id: p?.id ?? uid(), date: v.date, time: v.time.slice(0, 5), text: v.text, placeId: v.placeId, icon: v.icon,
    route: p && p.placeId === v.placeId && p.date === v.date ? p.route : null })), remove('plans', p, p && planText(S.trip, p)));   // a saved route only fits the same place and day
}
export function editBooking(b) {
  form(t('Booking'), [
    { name: 'title', label: t('Name'), required: true, max: 200, value: b?.title },
    { name: 'kind', label: t('Type'), type: 'select', options: BOOKING_KINDS(), value: b?.kind },
    { name: 'status', label: t('Status'), type: 'select', options: STATES(), value: b?.status },
    { name: 'stageId', label: t('Stage'), type: 'select', options: stageOptions(S.trip, b?.stageId), value: b?.stageId },
    { name: 'start', label: t('Start'), type: 'date', value: b?.start }, { name: 'end', label: t('End'), type: 'date', value: b?.end },
    { name: 'due', label: t('Book by'), type: 'date', value: b?.due }, { name: 'code', label: t('Booking code'), max: 120, value: b?.code },
    { name: 'placeId', label: t('Place'), type: 'select', value: b?.placeId, options: placeOptions() },
    { name: 'address', label: t('Or find its address'), max: 300, hint: t('The first result becomes a new place, named after the booking. Japanese addresses work best in Japanese.') },
    { name: 'notes', label: t('Notes'), type: 'textarea', rows: 3, value: b?.notes },
  ], async v => {
    const error = dateError(v.start, v.end) || dateError(v.due);
    if (error) return error;
    const { address, ...fields } = v;
    let place = null;
    if (address) {
      let found;
      try { found = await findAddress(address); } catch { return navigator.onLine ? t('The address search isn’t available right now. Try again later.') : t('The address search needs an internet connection.'); }
      if (!found.length) return t('Nothing found. Check the address, or try the building or street name.');
      place = { id: uid(), name: v.title.slice(0, 200), address: found[0].address || address, lat: found[0].lat, lng: found[0].lng, stageId: v.stageId, group: '', notes: '' };
      fields.placeId = place.id;
    }
    await update(x => { if (place) x.places.push(place); upsert(x.bookings, { id: b?.id ?? uid(), ...fields }); });
    if (place) toast(t('Place added: {x}', { x: place.address }));
  }, remove('bookings', b, b?.title));
}
const placeOptions = () => [['', t('None')], ...[...S.trip.places].sort((a, b) => a.name.localeCompare(b.name)).map(x => [x.id, x.name])];
function editItem(c) {
  const groups = [...new Set(S.trip.checklist.map(x => x.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  form(t('Item'), [
    { name: 'text', label: t('Item'), required: true, max: 500, value: c?.text },
    { name: 'group', label: t('Group'), type: 'group', max: 80, value: c?.group ?? S.view.lastGroup ?? '', options: [['', t('Other')], ...groups.map(g => [g, g])] },
    { name: 'due', label: t('Due date'), type: 'date', value: c?.due }, { name: 'done', label: t('Done'), type: 'checkbox', value: c?.done },
  ], async v => { const e = dateError(v.due); if (e) return e; await update(x => upsert(x.checklist, { id: c?.id ?? uid(), ...v })); S.view.lastGroup = v.group; }, remove('checklist', c, c?.text));
}

export function planPage() {
  const trip = S.trip, day = currentDay(), all = plansOn(trip, day), items = all.filter(p => p.time), extras = all.filter(p => !p.time), stage = stageOn(trip, day), stray = strayPlans(trip);
  const next = nextUp(trip, today(), nowTime()), nextId = next?.date === today() ? next.id : '';
  const placeOf = p => trip.places.find(x => x.id === p.placeId);
  // stops with a place are numbered; a place visited twice shows both numbers on one pin
  const numbers = new Map(), labels = new Map(), route = [];
  for (const p of items) {
    const at = placeOf(p);
    if (!at) continue;
    route.push(at);
    numbers.set(p.id, route.length);
    labels.set(at.id, labels.has(at.id) ? `${labels.get(at.id)}·${route.length}` : String(route.length));
  }
  // between two stops: the saved route, drawn for real, or a dotted straight line and a link to plan it
  const stops = stopsOn(trip, day), legs = [], dashes = [];
  stops.forEach((p, i) => {
    if (!i) return;
    const prev = stops[i - 1], a = placeOf(prev), b = placeOf(p);
    if (routeFits(prev, p)) for (const l of p.route.legs) { if (l.coords.length > 1) legs.push({ coords: l.coords, color: l.mode === 'walk' ? '#5f6b73' : l.color || '#12324a', walk: l.mode === 'walk' }); }
    else dashes.push([[a.lng, a.lat], [b.lng, b.lat]]);
  });
  const way = (prev, p) => {
    const fits = routeFits(prev, p), open = () => { S.view.day = day; openDirections({ day, from: prev.placeId, to: p.placeId, plan: p.id }); };
    return h('li.way', null, h('time'), h('span.way-line', { 'aria-hidden': 'true' }),
      h('button.way-btn' + (fits ? '.saved' : ''), { type: 'button', onclick: open, 'aria-label': fits ? `${t('Directions')}: ${routeLabel(trip, p.route)}` : t('Directions from {a} to {b}', { a: numbers.get(prev.id), b: numbers.get(p.id) }) },
        fits ? [h('span.grow', null, h('small', null, routeLabel(trip, p.route)), routeChips(p.route))] : [icon('route'), h('span.grow', null, t('Directions from {a} to {b}', { a: numbers.get(prev.id), b: numbers.get(p.id) }))]));
  };
  const inStage = trip.places.filter(p => stage && p.stageId === stage.id);
  const marked = [...new Set([...route, ...extras.map(placeOf).filter(Boolean)])];   // options keep an unnumbered pin
  const places = marked.length ? marked : inStage.length ? inStage : trip.places;
  const note = h('p.muted.small');
  const strip = h('div.dates', { role: 'group', 'aria-label': t('Days') }, tripDays(trip).map(d => h('button' + (d === today() ? '.today' : ''), {
    type: 'button', 'aria-pressed': String(d === day), 'aria-label': longDate(d), onclick: () => { S.view.day = d; S.render(); },
  }, h('small', null, fmtDate(d, { weekday: 'short' }).replace('.', '')), h('b', null, String(Number(d.slice(8)))))));
  queueMicrotask(() => { const on = strip.querySelector('[aria-pressed=true]'); if (on) strip.scrollLeft = on.offsetLeft - strip.clientWidth / 2 + on.offsetWidth / 2; });
  const weekday = fmtDate(day, { weekday: 'long' });
  return [
    h('div.map-top', null, mapBox({ key: trip.id + day, trip, places, labels, route, dashes, legs, lines: [], current: next?.placeId && nextId ? next.placeId : '', note,
      hint: dashes.length ? t('Dotted lines join a day’s places in order. Plan the way between two of them with Directions.') : route.length > 1 ? t('The lines are the directions saved in the plan.') : t('Tap the map to add a place.'), onTap: at => { S.view.newStage = stage?.id; editPlace(null, at, day); } }, 'full'),
      iconBtn('locate', t('Use my location'), () => { S.view.newStage = stage?.id; locate(day); }, 'round.map-btn')),
    h('div.sheet.over-map', null,
      strip,
      h('div.day-head', null, h('h1', null, [weekday[0].toUpperCase() + weekday.slice(1), stage?.name].filter(Boolean).join(' · ')), h('small', null, fmtDate(day, { day: 'numeric', month: 'long' }) + (day === today() ? ` · ${t('Today')}` : ''))),
      stray.length > 0 && h('section.card.alert', null, h('h2', null, icon('warn'), t('Outside the trip dates')), stray.map(p => h('button.row', { type: 'button', onclick: () => editPlan(p) }, badge(p.icon), h('span.grow', null, h('b.pre', null, planText(trip, p)), h('small', null, longDate(p.date)))))),
      items.length ? h('ol.timeline', null, items.map(p => {
        const [title, sub] = planLines(trip, p), under = [p.id === nextId && t('Next up'), sub].filter(Boolean).join(' · '), k = stops.indexOf(p);
        return [k > 0 && way(stops[k - 1], p), h('li' + (p.id === nextId ? '.current' : ''), null, h('time', null, p.time), h('span.stop' + (numbers.has(p.id) ? '' : '.none'), null, numbers.get(p.id) && String(numbers.get(p.id))),
          h('button.card', { type: 'button', onclick: () => editPlan(p) }, badge(p.icon), h('span.grow', null, h('b.pre', null, title), under && h('small.pre', null, under))))];
      })) : !extras.length && h('p.muted.empty-day', null, t('Nothing planned.')),
      extras.length > 0 && h('section.card.maybe', null, h('h2', null, t('If there’s time')), extras.map(p => {
        const [title, sub] = planLines(trip, p);
        return h('button.row', { type: 'button', onclick: () => editPlan(p) }, badge(p.icon), h('span.grow', null, h('b.pre', null, title), sub && h('small.pre', null, sub)));
      })),
      btn('+ ' + t('Add to this day'), () => editPlan(null, day), 'wide'),
      btn([icon('route'), t('Directions')], () => { S.view.day = day; openDirections({ day, from: stops[0]?.placeId, to: stops[1]?.placeId }); }, 'wide.icon-label'), note),
  ];
}

export function bookingsPage() {
  const trip = S.trip, kinds = { stay: 'stay', transport: 'move', activity: 'ticket', other: 'other' };
  const list = [...trip.bookings].sort((a, b) => (a.start || '9').localeCompare(b.start || '9'));
  return [h('div.stack.two-btn', null, btn('+ ' + t('Add booking'), () => editBooking(null), 'primary'), btn([icon('pin'), t('Places')], () => go('places'))),
    h('section.card.list', null, !list.length && h('p.muted', null, t('No bookings yet.')), list.map(b => {
      const issue = bookingIssue(trip, b);
      const place = trip.places.find(p => p.id === b.placeId);
      return h('div.row', null, h('button.text.booking', { type: 'button', onclick: () => editBooking(b) }, badge(kinds[b.kind]),
        h('span.grow', null, h('b', null, b.title), h('small', null, [fmtRange(b.start, b.end), b.stageId && nameOf(trip.stages, b.stageId, t('Removed stage')), b.code].filter(Boolean).join(' · ')),
          place && h('small.booked', null, icon('pin'), place.address || place.name),
          issue && h('small.warn', null, '⚠ ' + t(ISSUES[issue])), b.status === 'needed' && b.due && h('small', null, dueText(b.due))),
        h('span.tag.' + b.status, null, bookingState(b.status))));
    }))];
}

export function checklistPage() {
  const trip = S.trip, names = [...new Set(trip.checklist.map(c => c.group))];
  return [btn('+ ' + t('Add item'), () => editItem(null), 'primary.wide'),
    !trip.checklist.length && h('section.card', null, h('p.muted', null, t('No items yet.'))),
    names.map(g => {
      const items = trip.checklist.filter(c => c.group === g), done = items.filter(c => c.done).length;
      return h('section.card', null, h('div.group-head', null, h('h2', null, g || t('Other')), h('small', null, t('{n} of {m} done', { n: done, m: items.length }))),
        h('div.meter', { 'aria-hidden': 'true' }, done > 0 && h('i.paid', { style: { width: `${done / items.length * 100}%` } })),
        items.map(c => h('div.row.item' + (c.done ? '.done' : ''), null,
          h('input', { type: 'checkbox', checked: c.done, 'aria-label': c.text, onchange: async e => {
            const on = e.target.checked;
            if (!await tryUpdate(x => { const y = x.checklist.find(y => y.id === c.id); if (y) y.done = on; })) e.target.checked = !on;
          } }),
          h('button.text', { type: 'button', onclick: () => editItem(c) }, h('span', null, c.text), c.due && !c.done && h('small', null, dueText(c.due))))));
    })];
}
