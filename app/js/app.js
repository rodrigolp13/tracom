import { h, btn, icon, iconBtn, menu, toast } from './ui.js';
import { logo } from './logo.js';
import { t, setLang } from './i18n.js';
import { S, go } from './state.js';
import { allTrips } from './store.js';
import { tripPage, settingsPage, peoplePage } from './overview.js';
import { moneyPage, editExpense } from './money.js';
import { planPage, bookingsPage, checklistPage, currentDay, editPlan, editBooking } from './plan.js';
import { placesPage, findPlace, closeMap } from './map.js';
import { routePage, routeBack } from './nav.js';
import { guidePage, guideButtons } from './guide.js';
import { dropPhotoUrls } from './photos.js';
import { homePage, appSettingsPage, appLang } from './home.js';
import { HOSTED, installed, joinPage, waitPage, landing, recoverPage, setupPage, recoveryPage, peoplePage as sharingPage, offerApprovals, statusStrip, choosePage, ended, endedPage } from './sharing.js';
import { startSharing, SH } from './share.js';

// tab = the bottom tab that stays lit; bare = the page draws its own top; map = keeps the map open
const PAGES = {
  trip: { view: tripPage, tab: 'trip', bare: true }, plan: { view: planPage, tab: 'plan', bare: true, map: true },
  money: { view: moneyPage, tab: 'money', title: () => t('Expenses') }, guide: { view: guidePage, tab: 'guide', title: () => t('Guide') },
  bookings: { view: bookingsPage, title: () => t('Bookings') }, checklist: { view: checklistPage, title: () => t('Checklist') },
  places: { view: placesPage, title: () => t('Places'), map: true }, route: { view: routePage, title: () => t('Directions'), map: true }, people: { view: peoplePage, title: () => t('People') }, settings: { view: settingsPage, title: () => t('Trip settings') },
  share: { view: setupPage, title: () => t('Set up sharing') }, choose: { view: choosePage, title: () => t('Choose a version') }, recovery: { view: recoveryPage, title: () => t('Save your recovery code') }, sharing: { view: sharingPage, title: () => t('People and devices') },
};
// Pages outside a trip that draw their own heading: joining, waiting for approval, a #join= link, recovering access
const SPECIAL = { join: () => joinPage(), wait: id => waitPage(id), welcome: () => landing(), recover: () => recoverPage() };
const TABS = () => [['trip', t('Trip')], ['plan', t('Plan')], null, ['money', t('Expenses')], ['guide', t('Guide')]];
const $ = id => document.getElementById(id);

const addMenu = () => menu(t('Add'), [
  [t('Activity'), 'see', 'see', () => editPlan(null, currentDay())], [t('Expense'), 'money', 'move', () => editExpense(null)],
  [t('Booking'), 'stay', 'stay', () => editBooking(null)], [t('Place'), 'pin', 'buy', () => { S.view.newStage = ''; findPlace(); }]]);

let shown = '';
function render() {
  const [, kind, id, tab] = location.hash.split('/');
  S.trip = kind === 'trip' ? S.trips.find(x => x.id === id) ?? null : null;
  if (kind === 'trip' && !S.trip) { location.hash = '#/'; return; }
  setLang(S.trip?.lang ?? appLang());
  // links saved from version 1
  const name = S.trip ? (PAGES[tab] ? tab : { map: 'places' }[tab] ?? 'trip') : kind === 'settings' ? 'settings' : SPECIAL[kind] ? kind : 'home';
  const page = S.trip ? PAGES[name] : null, key = (S.trip?.id ?? '') + '/' + name;
  if (S.trip?.id !== S.view.trip) { S.view = { trip: S.trip?.id }; dropPhotoUrls(); }
  if (!page?.map || shown !== key) closeMap();
  document.title = S.trip ? `${S.trip.name} · TRACOM` : 'TRACOM';

  const gone = name === 'trip' && ended(S.trip);   // removed, deleted or copied: a normal page explains it (part 11)
  const bare = page ? !gone && (page.bare || (name === 'guide' && S.trip.guide.length > 0 && !S.view.guideEdit)) : name === 'home' || !!SPECIAL[name];
  const back = page && !page.tab ? iconBtn('back', t('Back'), () => go(name === 'route' ? routeBack() : ['recovery', 'sharing'].includes(name) ? 'settings' : 'trip'), 'round') : !page && name !== 'home' ? iconBtn('back', t('Back'), () => { location.hash = '#/'; }, 'round') : null;
  const first = name === 'trip' ? iconBtn('back', t('My trips'), () => { location.hash = '#/'; }, 'round') : back;
  const last = name === 'trip' ? iconBtn('more', t('Trip settings'), () => go('settings'), 'round') : name === 'home' ? iconBtn('tune', t('App settings'), () => { location.hash = '#/settings'; }, 'round') : name === 'money' ? iconBtn('tune', t('Trip settings'), () => go('settings'), 'round') : name === 'guide' && S.view.guideEdit ? btn(t('Done'), () => { S.view.guideEdit = false; S.render(); }, 'small') : null;
  const [left, right] = name === 'guide' && bare ? guideButtons() : [first, last];
  $('top').replaceChildren(h('span.side', null, left), h('a.logo-link', { href: '#/', title: t('My trips') }, logo()), h('span.side.end', null, right));
  $('strip').replaceChildren(...[S.trip && statusStrip(S.trip)].filter(Boolean));   // sync status (part 5)
  $('nav').hidden = !page;
  $('nav').replaceChildren(...(page ? TABS().map(x => x ? h('a', { href: `#/trip/${S.trip.id}/${x[0]}`, 'aria-current': x[0] === name ? 'page' : null, class: x[0] === (page.tab ?? 'trip') ? 'on' : null }, icon(x[0]), h('span', null, x[1])) : iconBtn('plus', t('Add'), addMenu, 'add')) : []));
  const y = scrollY, view = page ? (gone ? endedPage(S.trip) : page.view()) : name === 'home' ? homePage() : SPECIAL[name] ? SPECIAL[name](id) : appSettingsPage();
  $('view').className = bare && page ? 'bare' : name === 'home' ? 'home' : '';
  if (!bare && !gone) view.unshift(h('h1.page-title', null, page ? page.title() : t('App settings')));
  $('view').replaceChildren(...view.flat(Infinity).filter(x => x != null && x !== false));
  scrollTo(0, shown === key ? y : 0);
  shown = key;
}
S.render = render;
// A #join= link: the code stays in memory only and leaves the address at once (part 3).
function joinLink() {
  if (!location.hash.startsWith('#join=')) return;
  S.view.joinCode = decodeURIComponent(location.hash.slice(6));
  history.replaceState(null, '', location.pathname + location.search + (installed() ? '#/join' : '#/welcome'));
}
addEventListener('hashchange', () => { joinLink(); render(); });
joinLink();

try {
  S.trips = await allTrips();
  render();
  if (HOSTED) {
    // pages that show sharing status are drawn again when it changes; the owner is asked about waiting devices
    SH.onChange = id => { offerApprovals(id); const [, kind, tid] = location.hash.split('/'); if (['', 'wait'].includes(kind ?? '') || (kind === 'trip' && tid === id)) render(); };
    startSharing().then(render, e => console.warn('sharing', e));
    if (installed()) navigator.storage?.persist?.().catch(() => {});   // ask the phone not to clear the app's data
  }
} catch (e) {
  console.error(e);
  setLang(appLang());
  $('view').replaceChildren(h('section.card', null, h('p', null, t('Your browser is blocking storage, so trips can’t be saved. Private windows often do this.'))));
}

if ('serviceWorker' in navigator) {
  // Offer updates instead of reloading by surprise while someone is typing.
  let reload = false;
  const offer = w => toast(t('A new version is ready.'), { label: t('Update'), run: () => { reload = true; w.postMessage('update'); } });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reload) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(r => {
    if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
  }).catch(e => console.warn('service worker', e));
}
