// The open trip, saving, and shared formatting.
import { saveTrip } from './store.js';
import { t, locale, getLang } from './i18n.js';
import { toast } from './ui.js';
import { decimals, isDate, parseMoney, moneyText } from './core.js';

// keep(id): photos a shared trip must keep beyond its own (versions waiting for a choice). saved(id): called after each save.
// guard(id, before, after): the key of an item that must not be edited (it's waiting for a choice), or ''.
export const S = { trips: [], trip: null, render: () => {}, view: {}, keep: () => [], saved: () => {}, guard: () => '' };

let queue = Promise.resolve();
// Runs fn after the saves already waiting and before the next one. Syncing merges in here, so it never loses an edit.
export function exclusive(fn) {
  const job = queue.then(fn);
  queue = job.catch(() => {});
  return job;
}
// Every change goes through here: edit a copy, save it, and only then show it.
export function update(change, newPhotos = [], { touch = true } = {}) {
  const id = S.trip.id;
  const job = queue.then(async () => {
    const current = S.trips.find(x => x.id === id);
    const next = structuredClone(current);
    change(next);
    const held = S.guard(id, current, next);
    if (held) {   // this item has versions to choose from: choose first (sync-rules 4.7)
      S.view.chooseKey = held;
      toast(t('This has two versions. Choose one first.'), { label: t('Choose'), run: () => go('choose') });
      throw Object.assign(new Error('disputed'), { userMessage: t('This has two versions. Choose one first.') });
    }
    if (touch) next.updated = Date.now();
    let saved;
    try { saved = await saveTrip(next, newPhotos, false, { keep: S.keep(id) }); } catch (e) {
      if (e.message === 'conflict') toast(t('This trip was changed in another tab. Reload to continue.'), { label: t('Reload'), run: () => location.reload() });
      else toast(t('Could not save. Your last change was not stored.'));
      throw e;
    }
    S.trips = S.trips.map(x => x.id === id ? saved : x);
    if (S.trip?.id === id) { S.trip = saved; S.render(); }
    S.saved(id);
  });
  queue = job.catch(() => {});
  return job;
}
// For buttons outside forms: update() has already told the user what went wrong.
export const tryUpdate = (...a) => update(...a).then(() => true, e => { console.error(e); return false; });

export const upsert = (list, item) => { const i = list.findIndex(x => x.id === item.id); if (i < 0) list.push(item); else list[i] = item; };
export const removeFrom = (list, id) => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); };

// "¥" instead of "JP¥", unless two currencies in the trip share a symbol (such as USD and CAD)
const narrow = (code, opts) => new Intl.NumberFormat(locale(), { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', ...opts });
const symbol = code => narrow(code).formatToParts(0).find(p => p.type === 'currency').value;
const clashes = new WeakMap();
function moneyFormat(code, opts) {
  if (!clashes.has(S.trip)) {
    const symbols = [...new Set([S.trip.currency, ...S.trip.currencies.map(c => c.code), ...S.trip.expenses.map(e => e.currency)])].map(symbol);
    clashes.set(S.trip, new Set(symbols.filter((s, i) => symbols.indexOf(s) !== i)));
  }
  return narrow(code, clashes.get(S.trip).has(symbol(code)) ? { ...opts, currencyDisplay: 'symbol' } : opts);
}
export const fmtMoney = (minor, code = S.trip.currency) => moneyFormat(code).format(minor / 10 ** decimals(code));
// leaves out zero cents: R$420, but R$26.25
export const fmtShort = (minor, code = S.trip.currency) => moneyFormat(code, minor % 10 ** decimals(code) ? {} : { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(minor / 10 ** decimals(code));
export const fmtRate = (code, rate) => `${fmtShort(10 ** decimals(code), code)} = ${moneyFormat(S.trip.currency, { maximumSignificantDigits: 8 }).format(rate)}`;
export const fmtDate = (d, opts = { day: 'numeric', month: 'short' }) => d ? new Intl.DateTimeFormat(locale(), { ...opts, timeZone: 'UTC' }).format(Date.parse(d + 'T00:00:00Z')) : '';
const utc = d => Date.parse(d + 'T00:00:00Z');
export const fmtRange = (a, b, opts = {}) => {
  const f = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC', ...opts });
  return a && b && a < b ? f.formatRange(utc(a), utc(b)) : a || b ? f.format(utc(a || b)) : '';
};
// the place comes first, as on its map pin; the activity says what to do there
export function planLines(trip, p) {
  const place = trip.places.find(x => x.id === p.placeId)?.name;
  return place && place !== p.text ? [place, p.text] : [p.text, ''];
}
export const planText = (trip, p) => planLines(trip, p).filter(Boolean).join(': ');
export const go = page => { location.hash = `#/trip/${S.trip.id}/${page}`; };
export const longDate = d => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const editMoney = (minor, code) => moneyText(minor, code, getLang());
export const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const readMoney = (text, code) => text === '' ? null : parseMoney(text, code, getLang());
export const moneyError = code => t('Check the amount. {c} uses {n} decimal places.', { c: code, n: decimals(code) });
// returns an error for the first non-empty date that isn't real, or whose end comes first
export const dateError = (a, b = '') => [a, b].some(d => d && !isDate(d)) ? t('Enter a valid date.') : a && b && b < a ? t('The end date must be on or after the start date.') : '';

export const nameOf = (list, id, missing = '') => list.find(x => x.id === id)?.name ?? missing;
export const stageOptions = (trip, current = '') => [['', t('No stage')], ...[...trip.stages].sort((a, b) => a.start.localeCompare(b.start)).map(s => [s.id, s.name]),
  ...(current && !trip.stages.some(s => s.id === current) ? [[current, t('Removed stage')]] : [])];
