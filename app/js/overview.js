// Trip page, trip settings and people.
import { h, svg, btn, icon, badge, form, confirmDelete, toast } from './ui.js';
import { t, locale } from './i18n.js';
import { S, go, update, upsert, removeFrom, fmtShort, planLines, fmtDate, fmtRange, longDate, today, nowTime, editMoney, readMoney, moneyError, dateError, nameOf } from './state.js';
import { uid, totals, addDays, daysBetween, sortedStages, bookingIssue, travellerInUse, nextUp, routeProgress, parseRate, MAX_DAYS, isDate } from './core.js';
import { cover, ternShape } from './photos.js';
import { shrinkPhoto } from './files.js';
import { googleMaps } from './map.js';
import { directionsBtn } from './nav.js';
import { tripFiles, removeTrip } from './transfer.js';
import { isSample, resetSample } from './sample.js';
import { settingsCard, syncedPill, deleteShared } from './sharing.js';
import { isShared, counted } from './share.js';

export const ISSUES = { 'stage-removed': 'Its stage was removed', 'outside-stage': 'Its dates don’t match the stage', 'partial-stay': 'Some nights in this stage have no stay', 'outside-trip': 'Its dates are outside the trip' };
export const dueText = d => d < today() ? t('Overdue since {d}', { d: fmtDate(d) }) : t('Due {d}', { d: fmtDate(d) });
export const inDays = n => n === 1 ? t('Tomorrow') : t('In {n} days', { n });
export function tripWhen(trip) {
  const now = today();
  if (now < trip.start) return inDays(daysBetween(now, trip.start));
  if (now > trip.end) return t('Trip finished');
  return t('Day {n} of {m}', { n: daysBetween(trip.start, now) + 1, m: daysBetween(trip.start, trip.end) + 1 });
}
export const tripDates = trip => fmtRange(trip.start, trip.end, { year: 'numeric' });

export function tripError(v) {
  if (!isDate(v.start) || !isDate(v.end)) return t('Enter a valid date.');
  if (v.end < v.start) return t('The end date must be on or after the start date.');
  if (daysBetween(v.start, v.end) >= MAX_DAYS) return t('Trips can be up to {n} days long.', { n: MAX_DAYS });
  if (!validCurrency(v.currency)) return t('Use a three-letter currency code, such as BRL or EUR.');
  if (v.budget && readMoney(v.budget, v.currency) == null) return moneyError(v.currency);
  return '';
}
export function validCurrency(code) {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  const known = Intl.supportedValuesOf?.('currency');
  return !known || known.includes(code);
}
export const tripFields = trip => [
  { name: 'name', label: t('Trip name'), required: true, max: 120, value: trip?.name },
  { name: 'destination', label: t('Destination'), max: 200, value: trip?.destination },
  { name: 'start', label: t('Start'), type: 'date', required: true, value: trip?.start },
  { name: 'end', label: t('End'), type: 'date', required: true, value: trip?.end },
  { name: 'file', label: t('Cover photo'), type: 'file', accept: 'image/*' },
  ...(trip?.cover ? [{ name: 'noCover', label: t('Remove the cover photo'), type: 'checkbox' }] : []),
  { name: 'currency', label: t('Main currency'), required: true, max: 3, value: trip?.currency ?? (locale() === 'pt-BR' ? 'BRL' : ''), hint: t('Three letters, such as BRL, EUR or JPY. It can’t change once there are expenses, currencies or repayments.') },
  { name: 'budget', label: t('Total budget'), type: 'money', value: trip ? editMoney(trip.budget, trip.currency) : '' },
  { name: 'lang', label: t('Language'), type: 'select', options: [['en', 'English'], ['pt', 'Português']], value: trip?.lang ?? (locale() === 'pt-BR' ? 'pt' : 'en') },
];
export const readTrip = v => ({ name: v.name, destination: v.destination, start: v.start, end: v.end, currency: v.currency, budget: readMoney(v.budget, v.currency), lang: v.lang });
// -> { cover, photos } or { error }
export async function readCover(v, current = '') {
  if (!v.file) return { cover: v.noCover ? '' : current, photos: [] };
  try { const p = await shrinkPhoto(v.file); return { cover: p.id, photos: [p] }; } catch { return { error: t('This photo can’t be opened. Try a JPEG or PNG.') }; }
}

export function editTrip() {
  const trip = S.trip;
  form(t('Edit trip'), tripFields(trip), async v => {
    v.currency = v.currency.toUpperCase();
    const err = tripError(v);
    if (err) return err;
    if (v.currency !== trip.currency && (trip.expenses.length || trip.currencies.length || trip.repayments.length)) return t('The main currency can’t be changed any more.');
    if (v.currency !== trip.currency && isShared(trip.id)) return t('The main currency can’t be changed in a shared trip.');   // sync-rules 4.7
    const c = await readCover(v, trip.cover);
    if (c.error) return c.error;
    await update(x => Object.assign(x, readTrip(v), { cover: c.cover }), c.photos);
  }, async () => isShared(trip.id) ? (deleteShared(trip), true) : await confirmDelete(trip.name) && removeTrip(trip.id));   // a shared trip: Delete for everyone, or Remove from this device
}

// ---------- set-up lists ----------
const simple = (title, list, extra = () => [], read = () => ({}), check = () => '', canDelete = () => '') => item => form(title,
  [{ name: 'name', label: t('Name'), required: true, max: 80, value: item?.name }, ...extra(item)],
  async v => {
    const err = check(v, item);
    if (err) return err;
    await update(x => upsert(x[list], { ...item, id: item?.id ?? uid(), name: v.name, ...read(v) }));
  },
  item && (async () => {
    const why = canDelete(item);
    if (why) { toast(why); return false; }
    if (!await confirmDelete(item.name)) return false;
    await update(x => {
      removeFrom(x[list], item.id);
      if (list === 'units') for (const p of x.travellers) if (p.unitId === item.id) p.unitId = '';
      if (list === 'categories') for (const e of x.expenses) if (e.categoryId === item.id) e.categoryId = '';
    });
    return true;
  }));

const editors = {
  travellers: i => simple(t('Traveller'), 'travellers', p => [{ name: 'unitId', label: t('Couple or group'), type: 'select', value: p?.unitId, options: [['', t('On their own')], ...S.trip.units.map(u => [u.id, u.name])] }],
    v => ({ unitId: v.unitId }), undefined, p => travellerInUse(S.trip, p.id) ? t('This person is part of an expense or repayment. Change those first.') : S.trip.travellers.length < 2 ? t('A trip needs at least one traveller.') : '')(i),
  units: i => simple(t('Couple or group'), 'units')(i),
  categories: i => simple(t('Category'), 'categories', c => [{ name: 'icon', label: t('Icon'), type: 'kinds', value: c?.icon }], v => ({ icon: v.icon }))(i),
  stages: i => simple(t('Stage'), 'stages', s => [
    { name: 'start', label: t('Arrival'), type: 'date', required: true, value: s?.start ?? sortedStages(S.trip).at(-1)?.end ?? S.trip.start },
    { name: 'end', label: t('Departure'), type: 'date', required: true, value: s?.end ?? S.trip.end, hint: t('Bookings linked to this stage will be flagged for review.') }],
    v => ({ start: v.start, end: v.end }), v => dateError(v.start, v.end))(i),
  currencies: c => form(t('Currency'), [
    ...(c ? [] : [{ name: 'code', label: t('Currency code'), required: true, max: 3 }]),
    { name: 'rate', label: c ? t('1 {a} in {b}', { a: c.code, b: S.trip.currency }) : t('Value of 1 unit in {b}', { b: S.trip.currency }), type: 'rate', required: true, value: c ? String(c.rate) : '', hint: t('Rates for new expenses. Expenses you already added keep their own rate.') }],
    async v => {
      const code = c?.code ?? v.code.toUpperCase(), rate = parseRate(v.rate);
      if (!validCurrency(code)) return t('Use a three-letter currency code, such as BRL or EUR.');
      if (!c && (code === S.trip.currency || S.trip.currencies.some(x => x.code === code))) return t('That currency is already on the list.');
      if (!rate) return t('Enter a rate greater than zero.');
      await update(x => upsert(x.currencies, { id: c?.id ?? uid(), code, rate }));
    }, c && (async () => { if (!await confirmDelete(c.code)) return false; await update(x => removeFrom(x.currencies, c.id)); return true; })),
};

function setupList(title, hint, list, items, line, open = false) {
  return h('details.card', { open: S.view['open-' + list] ?? open, ontoggle: e => { S.view['open-' + list] = e.target.open; } },
    h('summary', null, title, h('span.count', null, String(items.length))),
    hint && h('p.muted', null, hint),
    items.map(i => h('button.row', { type: 'button', onclick: () => editors[list](i) }, line(i))),
    btn('+ ' + t('Add'), () => editors[list](null), 'small'));
}

export const settingsPage = () => {
  const trip = S.trip;
  return [
    isSample(trip) && h('section.card', null, h('h2', null, t('Sample')), h('p.muted', null, t('Get a fresh sample with today’s dates.')), btn(t('Reset sample'), resetSample)),
    h('section.card', null, h('button.row', { type: 'button', onclick: editTrip }, badge('trip', 'move'), h('span.grow', null, h('b', null, t('Edit trip')), h('small', null, t('Name, dates, cover photo, budget and language'))), icon('next'))),
    settingsCard(trip),
    setupList(t('Stages'), t('Every place you stay in, from arrival to departure.'), 'stages', sortedStages(trip), s => [h('span', null, s.name), h('span.muted', null, fmtRange(s.start, s.end))]),
    setupList(t('Currencies'), t('Rates for new expenses. Expenses you already added keep their own rate.'), 'currencies', trip.currencies, c => [h('span', null, c.code), h('span.muted', null, `1 ${c.code} = ${new Intl.NumberFormat(locale(), { maximumSignificantDigits: 8 }).format(c.rate)} ${trip.currency}`)]),
    setupList(t('Categories'), '', 'categories', trip.categories, c => [badge(c.icon), h('span.grow', null, c.name)]),
    tripFiles(trip),
  ];
};
export const peoplePage = () => {
  const trip = S.trip;
  return [
    setupList(t('Travellers'), '', 'travellers', trip.travellers, p => [avatar(trip, p), h('span.grow', null, p.name), h('span.muted', null, nameOf(trip.units, p.unitId, t('On their own')))], true),
    setupList(t('Couples and groups'), t('A couple or family can count as one when you split a cost.'), 'units', trip.units, u => [h('span', null, u.name), h('span.muted', null, trip.travellers.filter(p => p.unitId === u.id).map(p => p.name).join(', '))], true),
  ];
};
const AVATARS = ['#12629a', '#2e7d32', '#7a4fc0', '#8a5300', '#a4402f', '#00707f', '#a02a62', '#4a5a66'];
export const avatar = (trip, p) => h('span.avatar', { 'aria-hidden': 'true', style: { background: AVATARS[trip.travellers.findIndex(x => x.id === p.id) % AVATARS.length] ?? AVATARS[7] } }, [...p.name][0].toUpperCase());

// ---------- trip page ----------
export function attention(trip) {
  const soon = addDays(today(), 14), out = [];
  for (const b of trip.bookings) {
    const issue = bookingIssue(trip, b);
    if (issue) out.push({ text: b.title, why: t(ISSUES[issue]), page: 'bookings', date: '' });
    if (b.status === 'needed' && b.due && b.due <= soon) out.push({ text: b.title, why: dueText(b.due), page: 'bookings', date: b.due });
  }
  for (const c of trip.checklist) if (!c.done && c.due && c.due <= soon) out.push({ text: c.text, why: dueText(c.due), page: 'checklist', date: c.due });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function countdown(p) {
  if (p.date !== today()) return inDays(daysBetween(today(), p.date));
  if (!p.time) return t('Today');
  const mins = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const left = mins(p.time) - mins(nowTime()), hours = Math.floor(left / 60), m = left % 60;
  return left <= 0 ? t('Now') : t('In {x}', { x: [hours && `${hours} h`, m && `${m} min`].filter(Boolean).join(' ') });
}
function nextCard() {
  const trip = S.trip, p = nextUp(trip, today(), nowTime());
  if (!p) return h('section', { id: 'next', hidden: true });
  const now = p.date === today(), place = trip.places.find(x => x.id === p.placeId);
  const [title, sub] = planLines(trip, p), under = [!now && [longDate(p.date), p.time].filter(Boolean).join(', '), sub].filter(Boolean).join(' · ');
  return h('section.card.next-up', { id: 'next' },
    h('div.next-head', null, h('span', null, t('Next up')), h('span', null, countdown(p))),
    h('div.next-row', null, h('button.next-main', { type: 'button', onclick: () => { S.view.day = p.date; go('plan'); } },
      now && p.time ? h('strong', null, p.time) : badge(p.icon), h('span', null, h('b', null, title), under && h('small', null, under))),
      place && directionsBtn(place, 'trip'),
      place && h('a.round-link', { href: googleMaps(place), target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${t('Open in Google Maps')}: ${place.name}`, title: t('Open in Google Maps') }, icon('nav'))));
}
// keeps the countdown right while the page stays open
const tick = () => { const old = document.getElementById('next'); if (old && S.trip) old.replaceWith(nextCard()); };
setInterval(tick, 30000);
addEventListener('visibilitychange', tick);

// The route as a flight path. The tern's position comes from the dates, not from GPS.
function flightPath(trip) {
  const stages = sortedStages(trip), n = stages.length, cell = Math.max(64, Math.min(110, Math.floor(320 / n))), W = cell * n, now = today();
  const at = i => cell * (i + 0.5), started = now >= stages[0].start, p = routeProgress(trip, now);
  const curve = i => { const s = i % 2 ? 26 : -26, a = at(i), b = at(i + 1); return [[a, 50], [a + cell * .35, 50 + s], [b - cell * .35, 50 + s], [b, 50]]; };
  const path = c => `M${c[0]}C${c[1]} ${c[2]} ${c[3]}`;
  const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const k = Math.floor(p), f = p - k, done = Array.from({ length: k }, (_, i) => path(curve(i)));
  let here = [at(k), 50], angle = 0;
  if (f > 0) {
    const c = curve(k), q = [0, 1, 2].map(i => mix(c[i], c[i + 1], f)), r = [0, 1].map(i => mix(q[i], q[i + 1], f));
    here = mix(r[0], r[1], f);
    angle = Math.atan2(r[1][1] - r[0][1], r[1][0] - r[0][0]) * 180 / Math.PI;
    done.push(path([c[0], q[0], r[0], here]));
  }
  const current = started && now <= trip.end ? k : -1;
  const art = svg('svg', { viewBox: `0 12 ${W} 64`, width: W, height: 64, 'aria-hidden': 'true' },
    ...Array.from({ length: n - 1 }, (_, i) => svg('path', { class: 'route-all', d: path(curve(i)) })), ...done.map(d => svg('path', { class: 'route-done', d })),
    ...stages.map((_, i) => svg('circle', { cx: at(i), cy: 50, r: 6, class: started && i <= p ? 'on' : '' })),
    svg('g', { transform: `translate(${here[0]} ${here[1] - (f > 0 ? 4 : 18)}) rotate(${angle})` }, ternShape()));
  const scroller = h('div.flight', null, h('div.flight-in', { style: { width: W + 'px' } }, art, h('ol', { style: { 'grid-template-columns': `repeat(${n}, 1fr)` } }, stages.map((s, i) => {
    const nights = daysBetween(s.start, s.end);
    return h('li' + (i === current ? '.on' : ''), { title: s.name, 'aria-current': i === current ? 'step' : null }, h('b', null, s.name), nights === 1 ? t('1 night') : t('{n} nights', { n: nights }));
  }))));
  queueMicrotask(() => { scroller.scrollLeft = here[0] - scroller.clientWidth / 2; });
  return scroller;
}

// Paid and still-to-pay against the budget (or against the total, when there is no budget or it is exceeded)
export function meter(trip, sum) {
  const max = Math.max(trip.budget ?? 0, sum.expected, 1);
  return h('div.meter', { 'aria-hidden': 'true' }, [['paid', sum.paid], ['topay', sum.toPay]].filter(x => x[1] > 0).map(([c, v]) => h('i.' + c, { style: { width: `${v / max * 100}%` } })));
}

export function tripPage() {
  const trip = S.trip, sum = totals(counted(trip)), todo = attention(trip), people = trip.travellers.length;
  const left = trip.budget == null ? null : trip.budget - sum.expected;
  const shortcut = (page, ic, kind, label) => h('a', { href: `#/trip/${trip.id}/${page}` }, badge(ic, kind, 'big'), label);
  const openStages = () => { S.view['open-stages'] = true; go('settings'); };
  return [
    cover('header.hero', null, trip.cover,
      h('div.hero-text', null, h('div.pill-row', null, h('span.pill', null, tripWhen(trip)), syncedPill(trip)), h('h1', null, trip.name), h('p', null, [tripDates(trip), people === 1 ? t('1 traveller') : t('{n} travellers', { n: people })].join(' · ')))),
    h('div.sheet', null,
      h('nav.shortcuts', { 'aria-label': t('More for this trip') }, shortcut('bookings', 'stay', 'stay', t('Bookings')), shortcut('checklist', 'list', 'nature', t('Checklist')), shortcut('places', 'pin', 'see', t('Places')), shortcut('people', 'people', 'move', t('People'))),
      nextCard(),
      todo.length > 0 && h('details.card.alert', { open: S.view.alerts, ontoggle: e => { S.view.alerts = e.target.open; } }, h('summary', null, icon('warn'), h('span.grow', null, t('Needs attention')), h('span.count', null, String(todo.length))), todo.map(x => h('button.row', { type: 'button', onclick: () => go(x.page) }, h('span.grow', null, h('b', null, x.text), h('small.warn', null, x.why)), icon('next')))),
      h('section.card', null, h('button.card-head', { type: 'button', onclick: openStages }, h('h2', null, t('Your route')), icon('next')),
        trip.stages.length ? flightPath(trip) : [h('p.muted', null, t('Add the places you’ll stay in to see your route here.')), btn('+ ' + t('Add'), openStages, 'small')]),
      h('section.card', null, h('button.card-head', { type: 'button', onclick: () => go('money') }, h('h2', null, t('Expenses')), icon('next')),
        h('p.big-line', null, h('strong', null, fmtShort(sum.expected)), h('small', null, trip.budget == null ? t('expected') : t('expected of {x}', { x: fmtShort(trip.budget) }))), meter(trip, sum),
        left < 0 && h('p.small.over', null, `${t('Over the budget')}: ${fmtShort(-left)}`))),
  ];
}
