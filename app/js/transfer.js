// Backups, copies, Excel and printing.
import { h, btn, toast, ask } from './ui.js';
import { t } from './i18n.js';
import { S, fmtMoney, fmtRange, longDate, nameOf, planText } from './state.js';
import { saveTrip, deleteTrip, getPhoto } from './store.js';
import { makeBackup, readBackup, makeXlsx, saveFile, fileName } from './files.js';
import { copyTrip, decimals, totals, mainAmount, splitExpense, balances, stageOn, tripDays, plansOn, strayPlans, bookingIssue, sortedStages } from './core.js';
import { ISSUES } from './overview.js';
import { groups, payerName, statusName, splitName } from './money.js';
import { bookingKind, bookingState } from './plan.js';
import { guideContent } from './guide.js';
import { counted, isShared, shareOf, replaceWith } from './share.js';
import { replaceSheet } from './sharing.js';

export const FILE_ERRORS = { 'bad-file': 'This file isn’t a valid TRACOM backup.', 'newer-file': 'This backup was made by a newer version of the app.', 'too-big': 'This file is too big.' };

export async function backup(trips) {
  try {
    const stamp = Date.now();
    const name = trips.length === 1 ? fileName(trips[0].name) : 'TRACOM';
    if (!await saveFile(await makeBackup(trips), `${name}-${new Date(stamp).toISOString().slice(0, 10)}.travel.zip`)) return;
    for (const x of trips) {
      const saved = await saveTrip({ ...S.trips.find(y => y.id === x.id), backedUp: stamp }, [], false, { keep: S.keep(x.id) });
      S.trips = S.trips.map(y => y.id === saved.id ? saved : y);
      if (S.trip?.id === saved.id) S.trip = saved;
    }
    S.render();
    toast(t('Backup file created. Check that it was saved.'));
  } catch (e) { console.error(e); toast(t('That didn’t work. Nothing was changed.')); }
}

// into: a shared trip to replace (Replace shared trip from a backup). A backup of a shared trip replaces it for
// everyone only on the owner's device, after confirming; elsewhere it can only be kept as a separate copy (sync-rules part 8).
export async function restore(file, into) {
  let list;
  try { list = await readBackup(file); } catch (e) { console.error(e); return toast(t(FILE_ERRORS[e.message] ?? FILE_ERRORS['bad-file'])); }
  let n = 0;
  try {
    for (const { trip, photos } of into ? list.slice(0, 1) : list) {
      const target = into ?? (isShared(trip.id) ? trip.id : null), old = S.trips.find(x => x.id === trip.id);
      let choice;
      if (target && shareOf(target)?.owner) choice = await replaceSheet(S.trips.find(x => x.id === target), { name: trip.name, saved: file.lastModified }) ? 'shared' : null;
      else if (target) choice = await ask(t('This trip is shared'), t('Only the trip’s owner can replace it for everyone. You can keep the file as a separate copy on this device.'), [['both', t('Keep as a copy')]]);
      else choice = old ? await ask(t('This trip is already on this device'), t('Replace “{x}” with the version in the file, or keep both?', { x: old.name }), [['both', t('Keep both')], ['replace', t('Replace'), 'danger']]) : 'new';
      if (!choice) continue;
      // photos always get fresh ids, so a file can't overwrite another trip's photos
      const [next, map] = copyTrip(trip);
      if (choice === 'shared') next.id = target; else if (choice !== 'both') next.id = trip.id; else next.name = t('{x} (copy)', { x: trip.name });
      next.backedUp = Date.now();
      next.updated = Math.min(next.updated, next.backedUp);
      const saved = await saveTrip(next, photos.map(p => ({ id: map.get(p.id), blob: p.blob })), choice === 'replace' || choice === 'shared');
      S.trips = [...S.trips.filter(x => x.id !== saved.id), saved];
      if (choice === 'shared') {
        try { await replaceWith(target); toast(t('The shared trip was replaced for everyone.')); } catch (e) { console.error(e); toast(t('Saved on this device, but it couldn’t be sent. Check your connection, then replace it again.')); }
        S.render();
        return;
      }
      n++;
    }
  } catch (e) { console.error(e); toast(t('Could not save. Your last change was not stored.')); S.render(); return; }
  S.render();
  if (n) toast(t('Trips restored: {n}', { n }));
}

async function duplicate(trip) {
  try {
    const [next, map] = copyTrip(trip), photos = [];
    for (const [from, to] of map) { const blob = await getPhoto(from); if (blob) photos.push({ id: to, blob }); }
    Object.assign(next, { name: t('{x} (copy)', { x: trip.name }), sample: false, updated: Date.now() });
    const saved = await saveTrip(next, photos);
    S.trips = [...S.trips, saved];
    location.hash = `#/trip/${saved.id}/trip`;
    toast(t('Copy created.'));
  } catch (e) { console.error(e); toast(t('Could not save. Your last change was not stored.')); }
}

export async function removeTrip(id) {
  await deleteTrip(id);
  S.trips = S.trips.filter(x => x.id !== id);
  location.hash = '#/';
  return true;
}

function workbook(trip) {
  const d = decimals(trip.currency), m = v => ({ money: v, decimals: d }), day = v => ({ date: v });
  const sum = totals(counted(trip)), g = groups(counted(trip)), sumRow = (name, s) => [name, m(s.planned), m(s.paid), m(s.toPay), m(s.expected)];
  const cols = [t('Planned'), t('Paid'), t('Still to pay'), t('Expected total')].map(x => `${x} (${trip.currency})`);
  const stage = id => id && nameOf(trip.stages, id, t('Removed stage')), place = id => nameOf(trip.places, id);
  return [
    { name: t('Summary'), widths: [34, 20, 20, 20, 24], rows: [[trip.name, ...cols], sumRow(t('Total'), sum), [t('Budget'), m(trip.budget)], [],
      [t('By category')], ...g.category.map(r => sumRow(r.name, r.sum)), [], [t('By stage')], ...g.stage.map(r => sumRow(r.name, r.sum))] },
    { name: t('Expenses'), widths: [12, 40, 18, 18, 14, 16, 9, 12, 16, 18, 18, 26, ...trip.travellers.map(() => 16)], rows: [
      [t('Date'), t('Description'), t('Category'), t('Stage'), t('Status'), t('Actual amount'), t('Currency'), t('Rate'), t('Actual ({c})', { c: trip.currency }), t('Planned amount ({c})', { c: trip.currency }), t('Paid by'), t('How to split'), ...trip.travellers.map(p => t('Share of {x}', { x: p.name }))],
      ...[...trip.expenses].sort((a, b) => a.date.localeCompare(b.date)).map(e => {
        const real = mainAmount(trip, e), parts = real == null ? new Map() : splitExpense(trip, e, real);
        return [day(e.date), e.text, nameOf(trip.categories, e.categoryId), stage(e.stageId), statusName(e.status), { money: e.amount, decimals: decimals(e.currency) }, e.currency, e.rate, m(real), m(e.planned), payerName(trip, e.payerId), splitName(e.split.mode), ...trip.travellers.map(p => m(parts.get(p.id) ?? null))];
      })] },
    { name: t('Who owes whom'), widths: [24, 18, 18, 18, 18, 18], rows: [[t('Person'), t('Paid'), t('Share'), t('Repaid'), t('Was repaid'), t('Balance')], ...balances(counted(trip)).map(x => [x.name, m(x.paid), m(x.share), m(x.sent), m(x.received), m(x.net)])] },
    { name: t('Repayments'), widths: [12, 24, 24, 16], rows: [[t('Date'), t('From'), t('To'), t('Amount')], ...trip.repayments.map(r => [day(r.date), nameOf(trip.travellers, r.from), nameOf(trip.travellers, r.to), m(r.amount)])] },
    { name: t('Stages'), widths: [28, 12, 12], rows: [[t('Stage'), t('Arrival'), t('Departure')], ...sortedStages(trip).map(s => [s.name, day(s.start), day(s.end)])] },
    { name: t('Itinerary'), widths: [12, 22, 8, 70, 28], rows: [[t('Date'), t('Stage'), t('Time'), t('What to do'), t('Place')],
      ...tripDays(trip).flatMap(x => { const p = plansOn(trip, x), s = stageOn(trip, x)?.name; return p.length ? p.map(y => [day(x), s, y.time, y.text, place(y.placeId)]) : [[day(x), s]]; }),
      ...strayPlans(trip).map(y => [day(y.date), t('Outside the trip dates'), y.time, y.text, place(y.placeId)])] },
    { name: t('Bookings'), widths: [34, 14, 14, 22, 12, 12, 12, 18, 40, 36], rows: [[t('Name'), t('Type'), t('Status'), t('Stage'), t('Start'), t('End'), t('Book by'), t('Booking code'), t('Notes'), t('Review')],
      ...trip.bookings.map(b => [b.title, bookingKind(b.kind), bookingState(b.status), stage(b.stageId), day(b.start), day(b.end), day(b.due), b.code, b.notes, t(ISSUES[bookingIssue(trip, b)] ?? '')])] },
    { name: t('Checklist'), widths: [50, 22, 12, 8], rows: [[t('Item'), t('Group'), t('Due date'), t('Done')], ...trip.checklist.map(c => [c.text, c.group, day(c.due), c.done ? t('Yes') : t('No')])] },
    { name: t('Map'), widths: [34, 12, 12, 22, 22, 50], rows: [[t('Place'), t('Latitude'), t('Longitude'), t('Stage'), t('Group'), t('Notes')], ...trip.places.map(p => [p.name, p.lat, p.lng, stage(p.stageId), p.group, p.notes])] },
  ];
}

function summaryContent(trip) {
  const sum = totals(counted(trip));
  return [h('h1', null, trip.name), h('p', null, [trip.destination, fmtRange(trip.start, trip.end)].filter(Boolean).join(' · ')),
    h('table.data', null, h('tbody', null, [[t('Budget'), trip.budget], [t('Planned'), sum.planned], [t('Paid'), sum.paid], [t('Still to pay'), sum.toPay], [t('Expected total'), sum.expected]].filter(r => r[1] != null).map(([a, b]) => h('tr', null, h('td', null, a), h('td', null, fmtMoney(b)))))),
    h('h2', null, t('Itinerary')),
    tripDays(trip).map(d => h('section.print-day', null, h('h3', null, [longDate(d), stageOn(trip, d)?.name].filter(Boolean).join(' · ')), h('ul', null, plansOn(trip, d).map(p => h('li', null, [p.time, planText(trip, p)].filter(Boolean).join(' — ')))))),
    trip.bookings.length > 0 && [h('h2', null, t('Bookings')), h('ul', null, trip.bookings.filter(b => b.status !== 'cancelled').map(b => h('li', null, [b.title, fmtRange(b.start, b.end), bookingState(b.status), b.code].filter(Boolean).join(' · '))))]];
}

export async function print(trip, only) {
  const what = only ?? await ask(t('What to print'), t('Choose what to print, then pick “Save as PDF” in the print window.'), [['summary', t('Summary and itinerary')], ['guide', t('Guide')]]);
  if (!what) return;
  const box = document.getElementById('print');
  box.replaceChildren(h('div', null, what === 'guide' ? [h('h1', null, trip.name), await guideContent(trip)] : summaryContent(trip)));
  await Promise.all([...box.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
  const title = document.title;
  document.title = trip.name;
  window.print();
  document.title = title;
}

export const tripFiles = trip => h('section.card', null, h('h2', null, t('Files')),
  h('div.stack', null, btn(t('Back up or send a copy'), () => backup([trip]), 'primary'),
    btn(t('Export to Excel'), async () => { try { if (await saveFile(makeXlsx(workbook(trip)), fileName(trip.name) + '.xlsx')) toast(t('File created.')); } catch (e) { console.error(e); toast(t('That didn’t work. Nothing was changed.')); } }),
    btn(t('Print or save as PDF'), () => print(trip)), btn(t('Make a copy'), () => duplicate(trip))),
  h('p.muted', null, t('A backup includes everything, including booking codes. A copy you send won’t sync with yours.')));
