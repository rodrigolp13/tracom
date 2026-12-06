// My trips, new trip, and app settings.
import { h, btn, icon, form, toast } from './ui.js';
import { t, setLang, getLang } from './i18n.js';
import { S, today } from './state.js';
import { saveTrip } from './store.js';
import { cleanTrip, guessKind, uid } from './core.js';
import { tripFields, tripError, readTrip, readCover, tripWhen, tripDates } from './overview.js';
import { cover } from './photos.js';
import { backup, restore } from './transfer.js';
import { openSample, isSample, resetSample, PHOTO_CREDITS } from './sample.js';
import { HOSTED, privateStart, pendingCards } from './sharing.js';

export const appLang = () => { let l = null; try { l = localStorage.getItem('lang'); } catch { /* storage blocked */ } return l ?? (navigator.language.startsWith('pt') ? 'pt' : 'en'); };

async function addTrip(trip, photos = []) {
  const saved = await saveTrip(trip, photos);
  S.trips = [...S.trips, saved];
  // ask the browser not to clear our data when space runs low
  navigator.storage?.persist?.().catch(() => {});
  location.hash = `#/trip/${saved.id}/${S.afterNew ?? 'trip'}`;   // 'share' when started from Set up a private trip
  S.afterNew = null;
}

export function newTrip() {
  form(t('New trip'), [...tripFields(null), { name: 'people', label: t('Travellers, separated by commas'), required: true, hint: t('You can group couples and families later.') }], async v => {
    v.currency = v.currency.toUpperCase();
    const err = tripError(v), people = v.people.split(',').map(s => s.trim().slice(0, 80)).filter(Boolean);
    if (err) return err;
    if (!people.length) return t('Add at least one traveller.');
    const c = await readCover(v);
    if (c.error) return c.error;
    const before = getLang();
    setLang(v.lang);
    const trip = cleanTrip({
      id: uid(), ...readTrip(v), cover: c.cover, updated: Date.now(), travellers: people.map(name => ({ id: uid(), name })),
      categories: ['Food', 'Transport', 'Stay', 'Activities', 'Shopping', 'Tickets', 'Insurance', 'Phone and internet', 'Other'].map(x => ({ id: uid(), name: t(x), icon: guessKind(x) })),
      checklist: [['Documents', 'Check passport or ID expiry dates'], ['Documents', 'Check visa and entry rules'], ['Documents', 'Buy travel insurance'], ['Documents', 'Save reservations for offline use'], ['Bookings', 'Book accommodation'],
        ['Finances', 'Tell your bank and check card fees'], ['Phone and internet', 'Sort out mobile data or an eSIM'], ['Phone and internet', 'Make a TRACOM backup'], ['Packing', 'Pack a plug adapter and chargers'], ['Health', 'Check which medicines are allowed']].map(([g, x]) => ({ id: uid(), group: t(g), text: t(x) })),
    });
    setLang(before);
    await addTrip(trip, c.photos);
  });
}

const sample = () => openSample().catch(e => { console.error(e); toast(t('That didn’t work. Nothing was changed.')); });
function pickBackup() {
  const input = h('input', { type: 'file', accept: '.zip,application/zip', onchange: () => input.files[0] && restore(input.files[0]) });
  input.click();
}

export function homePage() {
  // the online copy, before this device has any trip: the private start page (part 1)
  if (HOSTED && !S.trips.length && !pendingCards().length) return privateStart();
  const now = today(), by = (a, b) => a.start.localeCompare(b.start);
  const current = S.trips.filter(x => x.start <= now && now <= x.end).sort(by), upcoming = S.trips.filter(x => x.start > now).sort(by), past = S.trips.filter(x => x.end < now).sort(by).reverse();
  const card = (x, big) => cover('a.trip-card' + (big ? '.big' : ''), { href: `#/trip/${x.id}/trip` }, x.cover,
    h('span.pills', null, h('span.pill', null, x.start <= now && now <= x.end ? t('Happening now') : tripWhen(x)), x.sample && h('span.pill', null, t('Sample'))),
    h('span', null, h('b', null, x.name), h('span.block-line', null, [tripDates(x), x.start <= now && now <= x.end && tripWhen(x)].filter(Boolean).join(' · '))));
  const first = current.length ? current : upcoming.slice(0, 1), rest = current.length ? upcoming : upcoming.slice(1);
  const unsaved = S.trips.filter(x => !x.sample && x.updated > x.backedUp);
  return [
    h('h1.page-title', null, t('Where next?')),
    pendingCards(),
    !S.trips.length && [h('section.card.empty', null, h('h2', null, t('No trips yet')), h('p.muted', null, HOSTED || !HAS_SAMPLE ? t('Create your first trip, or restore a backup.') : t('Create your first trip, or open the sample to look around.')),
      h('div.stack', null, !HOSTED && HAS_SAMPLE && btn(t('Open the sample trip'), sample), btn(t('Restore a backup'), pickBackup)))],
    first.map(x => card(x, true)),
    rest.length > 0 && [h('h2.section', null, t('Upcoming')), rest.map(x => card(x))],
    past.length > 0 && [h('h2.section', null, t('Past trips')), past.map(x => card(x))],
    unsaved.length > 0 && h('button.backup-bar', { type: 'button', onclick: () => backup(unsaved) }, icon('shield'), h('span.grow', null, h('b', null, unsaved.length === 1 ? t('Back up your trip') : t('Back up your trips')), h('small', null, t('Not backed up since the last change: {x}', { x: unsaved.map(x => x.name).join(', ') }))), icon('next')),
    h('div.fab', null, btn([icon('plus'), t('New trip')], newTrip, 'coral')),
  ];
}

// The public copy of the code (Transitous asks apps that use it to be open source and to give a contact). Set before publishing.
export const SOURCE = 'https://github.com/rodrigolp13/tracom';
const HAS_SAMPLE = PHOTO_CREDITS.length > 0;   // the public copy of the code has no sample trips
export function appSettingsPage() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const credit = (what, who, url) => h('li', null, what + ': ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, who));
  return [
    h('h2.section', null, t('Colours')),
    h('div.tabs', { role: 'group', 'aria-label': t('Colours') }, [['light', t('Light')], ['dark', t('Dark')], ['auto', t('Automatic')]].map(([v, label]) => h('button', { type: 'button', 'aria-pressed': String(window.appTheme.get() === v), onclick: () => { window.appTheme.set(v); S.render(); } }, label))),
    h('div.stack', null, btn(getLang() === 'pt' ? 'English' : 'Português', () => { try { localStorage.setItem('lang', getLang() === 'pt' ? 'en' : 'pt'); } catch { /* storage blocked */ } S.render(); }), S.trips.some(isSample) ? btn(t('Reset sample'), resetSample) : !HOSTED && btn(t('Open the sample trip'), sample),
      btn(t('Restore a backup'), pickBackup), S.trips.length > 0 && btn(t('Back up all trips'), () => backup(S.trips))),
    h('p.muted', null, t('Trips are saved on this device. Clearing browser data deletes them from it, so keep backup files somewhere safe. A shared trip also has an encrypted online copy that only its approved devices can open.')),
    !installed && h('details.card', { open: true }, h('summary', null, t('Install the app')), h('p', null, t('On Android: open the browser menu and tap Install app or Add to Home screen.')), h('p', null, t('On iPhone: open this page in Safari, tap Share, then Add to Home Screen.')), h('p.muted', null, t('On iPhone, the installed app keeps its trips separate from Safari. Install first, or move trips with a backup.'))),
    h('details.card', null, h('summary', null, t('About and credits')), h('img.full-logo', { src: 'icons/logo.svg', alt: 'TRACOM', width: 240, height: 240 }), h('p', null, t('TRACOM has no accounts. Trips you don’t share never leave this device. A shared trip is encrypted on each device before it goes to TRACOM’s server on Cloudflare, which stores it but can’t read it. The server does see when each device syncs, its internet address and how much data it sends.')), h('p', null, t('Online maps ask OpenFreeMap for the areas you view.') + ' ' + t('When you open a place in Google Maps, Google receives its location.')),
      h('ul', null, credit(t('Maps'), 'OpenFreeMap', 'https://openfreemap.org'), credit(t('Maps'), '© OpenMapTiles', 'https://openmaptiles.org'), HAS_SAMPLE && credit(t('Sample place coordinates'), '© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'),
        credit(t('Directions'), 'Transitous', 'https://transitous.org/sources/'), credit(t('Address search'), '出典：国土地理院 (GSI)', 'https://www.gsi.go.jp/'), credit(t('Address search'), 'Nominatim, © OpenStreetMap contributors', 'https://nominatim.org/'),
        SOURCE && credit(t('Source code and contact'), 'GitHub', SOURCE),
        credit(t('Map display'), 'MapLibre GL JS (BSD-3-Clause)', 'vendor/maplibre/LICENSE.txt'), credit(t('File packing'), 'fflate (MIT)', 'vendor/fflate/LICENSE')),
      HAS_SAMPLE && [h('p', null, t('Sample photos (all CC0)') + ':'), h('ul', null, PHOTO_CREDITS.map(p => credit(p.name, p.author, p.url)))]),
  ];
}
