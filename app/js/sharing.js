// Sharing screens (design/mockups/sharing). Codes and names always go in as text nodes.
import { h, btn, icon, badge, toast, field } from './ui.js';
import { t, locale } from './i18n.js';
import { S, go } from './state.js';
import * as SH from './share.js';

// The online copy is private: no samples, and a start page that asks for an invite. The computer version works as before.
export const HOSTED = location.hostname.endsWith('.workers.dev') || new URLSearchParams(location.search).has('hosted');
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const IOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ADDRESS = () => location.origin + location.pathname.replace(/[^/]*$/, '');
const FACES = ['#00798a', '#8b3fa8'];
const face = (name, i) => h('span.avatar', { 'aria-hidden': 'true', style: { background: FACES[i % 2] } }, [...(name || '?')][0].toUpperCase());
const row = (left, title, sub, right) => h('div.row', null, left, h('span.grow', null, h('b', null, title), sub && h('small', null, sub)), right);
const page = (title, ...kids) => [title && h('h1.page-title', null, title), ...kids];
// "Synced today at 15:40", "Synced yesterday", "Synced 28 Nov"
function syncedText(ms) {
  const d = new Date(ms), now = new Date(), yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return t('Synced today at {x}', { x: d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) });
  return d.toDateString() === yesterday.toDateString() ? t('Synced yesterday') : t('Synced {x}', { x: d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) });
}
async function copy(text, done) { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast(t('Couldn’t copy. Select the text and copy it yourself.')); } }
function dialog(title, kids) {
  const d = h('dialog', { 'aria-label': title }, h('h2', null, title), kids);
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal();
  // start on the safe choice, so Enter never removes or deletes by accident
  [...d.querySelectorAll('button')].find(b => [t('Cancel'), t('Close')].includes(b.textContent))?.focus();
  return d;
}
const deviceGuess = () => IOS ? 'iPhone' : /Android/.test(navigator.userAgent) ? t('Android phone') : t('Computer');
// Android offers to install through this event; iPhone never does.
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

// ---------- part 1: the private start page ----------
export function privateStart() {
  const code = h('input', { autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', value: S.view.joinCode ?? '' }), err = h('p.error', { role: 'alert', hidden: true });
  const go_on = () => { S.view.joinCode = code.value; location.hash = '#/join'; };
  return [
    h('div.private', null, h('img', { src: 'icons/icon-192.png', alt: '' }), h('h1', null, t('This app is private')), h('p', null, t('You need an invite to open a trip.'))),
    h('section.card', null, field('code', t('Join code'), code, t('Paste the code you copied from your invite.')), err, btn(t('Continue'), go_on, 'primary.wide')),
    !installed() && installCard(),
    h('div.stack', null, btn(t('Set up a private trip'), () => { S.afterNew = 'share'; import('./home.js').then(m => m.newTrip()); }, 'text-btn'),
      btn(t('Recover my access'), () => { location.hash = '#/recover'; }, 'text-btn')),
  ];
}
const installCard = () => h('details.card', { open: true }, h('summary', null, t('Install TRACOM first')),
  h('p.muted', null, IOS ? t('In Safari, tap Share, then Add to Home Screen. Open TRACOM from its new icon.') : t('In Chrome, tap Install app. If you don’t see it, open the menu and look for the install option.')),
  !IOS && installPrompt && btn(t('Install app'), () => installPrompt.prompt(), 'wide'));

// ---------- part 3: the link, joining and waiting ----------
// The page a #join= link opens. Opening it uses nothing (the invite is used only by Join).
export function landing() {
  const code = S.view.joinCode ?? '';
  return [
    h('div.private', null, h('img', { src: 'icons/icon-192.png', alt: '' }), h('h1', null, t('You’re invited to a private trip')), h('p', null, t('You’ll see the trip after its owner approves your device.'))),
    h('section.card', null, h('ol.steps', null,
      h('li', null, h('span', null, h('b', null, t('Copy your join code')), h('small', null, t('This doesn’t use the invite.')), btn([icon('copy'), t('Copy code')], () => copy(code, t('Code copied. Now open the TRACOM app.')), 'primary'))),
      h('li', null, h('span', null, h('b', null, IOS ? t('Add TRACOM to your Home Screen') : t('Install TRACOM')), h('small', null, IOS ? t('In Safari, tap Share, then Add to Home Screen.') : t('In Chrome, open the menu and tap the install option.')))),
      h('li', null, h('span', null, h('b', null, t('Open the new TRACOM icon')), h('small', null, t('Paste your code there, then tap Join.')))))),
    h('div.stack', null, btn(t('Continue in the browser'), () => { location.hash = '#/join'; }, 'text-btn')),
    IOS && h('p.muted', null, t('If you continue here, Safari and the installed app will count as two devices.')),
  ];
}

const GONE = () => t('This invite has expired or was already used. Ask the person who invited you for a new link.');
const JOIN_ERRORS = () => ({ 'bad-code': t('This isn’t a complete join code. Copy it again from the invite and paste it here.'), 'invite-gone': GONE(), deleted: GONE(), 'no-trip': GONE(), 'device-limit': t('This person already uses 3 devices. Remove the trip from one first.'), full: t('This trip already has two people.') });
export function joinPage() {
  const v = S.view, code = h('input', { autocomplete: 'off', spellcheck: 'false', value: v.joinCode ?? '' });
  const err = h('p.error', { role: 'alert', hidden: !v.joinError }, v.joinError ?? '');
  const check = async () => {
    v.joinCode = code.value;
    try { v.joinKind = await SH.inviteKind(code.value); v.joinError = ''; } catch (e) { v.joinKind = null; v.joinError = JOIN_ERRORS()[e.message] ?? t('Can’t reach TRACOM right now. Check your connection and try again.'); }
    S.render();
  };
  if (v.joinCode && v.joinKind === undefined) { check(); return page(t('Join the trip'), h('p.muted', null, t('Checking the code…'))); }
  const person = h('input', { maxlength: 80, value: v.joinName ?? '' }), device = h('input', { maxlength: 80, value: v.joinDevice ?? deviceGuess() });
  const join = async () => {
    if (v.joinKind === 'person' && !person.value.trim()) { err.textContent = t('Fill in “{x}”.', { x: t('Your name') }); err.hidden = false; return; }
    try {
      const dev = await SH.join(code.value, { deviceName: device.value.trim() || deviceGuess(), personName: v.joinKind === 'person' ? person.value.trim() : undefined });
      S.view = {}; location.hash = `#/wait/${dev.tripId}`;
    } catch (e) { err.textContent = JOIN_ERRORS()[e.message] ?? t('Can’t reach TRACOM right now. Check your connection and try again.'); err.hidden = false; }
  };
  return page(t(v.joinKind === 'device' ? 'Add this device' : 'Join the trip'),
    v.joinKind === 'device' && h('section.card.list', null, row(badge('people', 'move'), t('Joining as yourself'), t('You’ll keep the same name and expenses'))),
    h('section.card', null, field('code', t('Join code'), code, v.joinKind ? t('Code recognised') : ''), !v.joinKind && btn(t('Continue'), check, 'primary.wide'),
      v.joinKind === 'person' && field('name', t('Your name'), person), v.joinKind && field('device', t('Name of this device'), device)), err,
    v.joinKind && [btn(t('Join'), join, 'primary.wide'), h('p.muted', null, t('Joining uses the invite. The trip’s owner still needs to approve this device.'))]);
}

// A device waiting for approval, refused, or downloading the trip for the first time
export function waitPage(tripId) {
  const dev = SH.shareOf(tripId), st = SH.SH.status.get(tripId)?.kind;
  if (!dev) { location.hash = '#/'; return []; }
  if (S.trips.some(x => x.id === tripId)) { location.hash = `#/trip/${tripId}/trip`; return []; }
  if (st === 'denied') return page(t('Device not allowed'), h('section.card', null, h('p', null, t('The trip’s owner didn’t allow this device. If that was a mistake, ask for a new link.'))),
    btn(t('Close'), async () => { await SH.forget(tripId); location.hash = '#/'; }, 'primary.wide'));
  if (dev.status === 'active') return page(t('Getting your trip'),
    h('section.card', null, h('p', null, t('Your device is approved. Keep TRACOM open until the download finishes.')), h('div.load', null, h('i'))),
    h('section.card', null, h('div.saved', null, badge('cloud', 'nature'), h('span.grow', null, h('b', null, t('Wait for “Synced”')), h('small', null, t('Then you can open the trip without internet. The detailed map still needs a connection.'))))));
  return page(t('Waiting for approval'),
    h('section.card', null, h('p', null, t('Read this code to the trip’s owner. It must match the code on their screen:')), h('div.match', null, dev.compare),
      h('p.muted', null, t('You can close TRACOM and come back. Nothing is downloaded until your device is approved.'))),
    h('div.stack', null, btn([icon('cloud'), t('Check again')], () => SH.checkApproval(tripId)),
      btn(t('Cancel request'), async () => { await SH.leave(tripId).catch(() => SH.forget(tripId)); location.hash = '#/'; }, 'danger')));
}
// Devices waiting for approval, shown on the home page until they're in
export const pendingCards = () => [...SH.SH.shares.values()].filter(d => d.status !== 'active' || !S.trips.some(x => x.id === d.tripId)).map(d =>
  h('a.card.row', { href: `#/wait/${d.tripId}` }, badge('cloud', 'move'), h('span.grow', null, h('b', null, t('Shared trip')), h('small', null, d.status === 'active' ? t('Downloading…') : t('Waiting for approval'))), icon('next')));

// ---------- part 1: setting up sharing, and the recovery code ----------
export function setupPage() {
  const trip = S.trip, code = h('input', { type: 'password', autocomplete: 'off' }), me = h('input', { maxlength: 80, value: trip.travellers[0]?.name ?? '' }), device = h('input', { maxlength: 80, value: deviceGuess() });
  const err = h('p.error', { role: 'alert', hidden: true });
  const fail = m => { err.textContent = m; err.hidden = false; };
  const start = async ev => {
    if (!code.value || !me.value.trim()) return fail(t('Fill in the setup code and your name.'));
    ev.target.disabled = true;
    try {
      S.view.recoveryCode = await SH.shareTrip(trip.id, { setupCode: code.value, personName: me.value.trim(), deviceName: device.value.trim() || deviceGuess() });
      go('recovery');
    } catch (e) {
      ev.target.disabled = false;
      fail({ 'setup-code': t('That setup code isn’t right.'), 'setup-closed': t('A shared trip already exists on this server.') }[e.message] ?? t('Can’t reach TRACOM right now. Check your connection and try again.'));
    }
  };
  return [
    h('p.muted', null, t('Only the owner does this, once. You’ll then invite one other person.')),
    h('section.card', null, field('setup', t('Setup code'), code, t('The private code from when the service was set up.')), field('name', t('Your name'), me), field('device', t('Name of this device'), device)),
    err, btn(t('Create shared trip'), start, 'primary.wide'), h('p.muted', null, t('The trip is encrypted on your phone before it is uploaded. Its main currency can’t be changed after this.')),
  ];
}
export function recoveryPage() {
  const code = S.view.recoveryCode;
  if (!code) { go('sharing'); return []; }
  const shown = code.match(/.{4}/g).map((g, i) => (i % 3 ? '-' : i ? '\n' : '') + g).join(''), last = h('input', { maxlength: 4, autocomplete: 'off', autocapitalize: 'characters' }), err = h('p.error', { role: 'alert', hidden: true });
  return [
    h('section.card', null, h('div.code-box.pre', null, shown), h('div.stack', null, btn([icon('copy'), t('Copy code')], () => copy(code, t('Code copied. Paste it somewhere safe, then clear your clipboard.'))))),
    h('div.card.alert', null, h('h2', null, icon('warn'), t('This is your only way back')), h('p', null, t('If you lose all your approved devices, you’ll need this code and the online copy. Nobody can reset it.'))),
    h('p', null, t('Write it on paper and keep it away from your phone. Anyone who has it can open the trip. You should also keep backup files.')),
    h('section.card', null, field('last', t('Type the last 4 characters'), last, t('This checks that you wrote it down.'))), err,
    btn(t('I’ve saved it'), () => { if (last.value.toUpperCase() !== code.slice(-4)) { err.textContent = t('Those aren’t the last 4 characters. Check what you wrote down.'); err.hidden = false; return; } delete S.view.recoveryCode; go('sharing'); }, 'primary.wide'),
  ];
}

// ---------- part 2 and 4: people, inviting and allowing ----------
async function loadMembers(tripId) {
  try { S.view.members = await SH.members(tripId); } catch { S.view.members = null; S.view.membersError = true; }
  S.render();
}
export function peoplePage() {
  const trip = S.trip, dev = SH.shareOf(trip.id), m = S.view.members;
  if (!dev) { go('settings'); return []; }
  if (m === undefined) { loadMembers(trip.id); return [h('p.muted', null, S.view.membersError ? t('Can’t reach TRACOM right now. Check your connection and try again.') : t('Loading…'))]; }
  if (!m) return [h('p.muted', null, t('Can’t reach TRACOM right now. Check your connection and try again.')), btn(t('Try again'), () => { delete S.view.members; S.render(); })];
  const owner = m.people.find(p => p.role === 'owner'), others = m.people.filter(p => p !== owner && p.status === 'active');
  const devices = p => m.devices.filter(d => d.person === p.id).map(d => row(badge(/computer/i.test(d.name ?? '') ? 'computer' : 'phone', 'phone'), d.name ?? '…',
    d.status === 'waiting' ? t('Waiting for approval') : d.id === dev.id ? t('This device · Synced') : d.seen ? syncedText(d.seen) : '',
    d.status === 'waiting' && dev.owner ? btn(t('Review'), () => allowSheet(trip.id, d), 'small') : dev.owner && d.id !== dev.id && h('button.icon-btn.round', { type: 'button', 'aria-label': t('Options for {x}', { x: d.name ?? '' }), onclick: () => removeDeviceSheet(trip.id, d, p) }, icon('more'))));
  const mine = p => p.id === dev.person && h('span.you', null, t('You'));
  return [
    h('section.card.list', null, row(face(owner?.name, 0), owner?.name ?? '…', t('Owner'), mine(owner)), devices(owner)),
    others.map(p => h('section.card.list', null, row(face(p.name, 1), p.name ?? '…', t('Can edit'), mine(p) || (dev.owner && h('button.icon-btn.round', { type: 'button', 'aria-label': t('Options for {x}', { x: p.name ?? '' }), onclick: () => personMenu(trip.id, p, m) }, icon('more')))), devices(p))),
    dev.owner && !others.length && h('section.card.empty', null, h('h2', null, t('Plan this trip together')), h('p.muted', null, t('You can invite one person. You’ll both be able to edit everything in the trip.')), btn([icon('share'), t('Invite someone')], () => inviteSheet(trip.id, 'person'), 'primary')),
    h('div.stack', null, btn([icon('plus'), t('Add my other device')], () => inviteSheet(trip.id, 'device'), 'primary'),
      dev.owner ? [btn([icon('key'), t('Change recovery code')], () => newCodeSheet(trip.id)), btn(t('Replace shared trip from a backup'), () => pickReplacement(trip.id)), btn(t('Delete shared trip'), () => deleteAllSheet(trip.id), 'danger')]
        : btn(t('Remove trip from this device'), () => leaveSheet(trip.id, m), 'danger')),
    h('p.muted', null, dev.owner ? (others.length ? t('Each person can use up to 3 devices. You need to approve each new one.') : t('Only you can invite people, approve or remove devices, and delete the shared trip.')) : t('Each person can use up to 3 devices. {x} needs to approve each new one.', { x: owner?.name ?? '…' })),
  ];
}
// The invite link, sent from this phone (part 2, and "Add my other device" in part 7)
async function inviteSheet(tripId, kind, person) {
  let code;
  try { code = await SH.invite(tripId, kind, person?.id); } catch (e) { return toast({ 'device-limit': t('You’re using 3 of 3 devices. To add another, remove the trip from one you no longer use.') }[e.message] ?? t('Can’t reach TRACOM right now. Check your connection and try again.')); }
  const link = `${ADDRESS()}#join=${code}`;
  const d = dialog(kind === 'person' ? t('Your invite is ready') : person ? t('Add a device for {x}', { x: person.name }) : t('Add my other device'), [
    h('p', null, kind === 'person' ? t('Send it only to the person you’re inviting. It works once and expires in 24 hours.') : person ? t('Use this if {x}’s other devices are lost, broken or not available. Send this link only to {x}. It works once and expires in 24 hours.', { x: person.name }) : t('Send it only to yourself. It works once and expires in 24 hours. The trip’s owner still needs to approve the device.')),
    h('div.code-box', null, link),
    h('div.stack', null, navigator.share && btn([icon('share'), kind === 'person' ? t('Send invite') : t('Send link')], () => navigator.share({ url: link }).catch(() => {}), 'primary'),
      btn([icon('copy'), t('Copy link')], () => copy(link, t('Link copied.'))), kind === 'device' && btn([icon('copy'), t('Copy code')], () => copy(code, t('Code copied. Now open the TRACOM app.')))),
    h('p.muted', null, t('Opening the link doesn’t use the invite. When someone taps Join, you’ll be asked to approve their device. Keep TRACOM open or check it later.')),
    h('div.stack', null, btn(t('Cancel this invite'), async () => { await SH.cancelInvite(tripId, code).catch(() => {}); d.close(); toast(t('Invite cancelled.')); }, 'danger'), btn(t('Close'), () => d.close())),
  ]);
}
// The owner compares the 6 digits and allows or refuses a waiting device (part 4)
export function allowSheet(tripId, d) {
  const m = S.view.members, person = m?.people.find(p => p.id === d.person);
  const decide = async allow => { box.close(); try { await SH.approve(tripId, d.id, allow); toast(allow ? t('Device allowed.') : t('Device not allowed.')); } catch { toast(t('Can’t reach TRACOM right now. Check your connection and try again.')); } delete S.view.members; S.render(); };
  const box = dialog(t('Allow this device?'), [
    h('div.saved', null, badge('phone', 'phone'), h('span.grow', null, h('b', null, `${person?.name ?? '…'} · ${d.name ?? '…'}`), h('small', null, t('Names typed on that device')))),
    h('p', null, t('Talk to {x} and compare codes. Allow the device only if the code on that screen is exactly the same:', { x: person?.name ?? '…' })), h('div.match', null, d.compare ?? '…'),
    h('p.muted', null, t('An approved device can open and edit the whole trip, including booking codes.')),
    h('div.stack', null, btn(t('The codes match: allow'), () => decide(true), 'primary'), btn(t('Don’t allow'), () => decide(false), 'danger')),
  ]);
}
// When the server says a device is waiting, the owner is asked once per device.
const asked = new Set();
export async function offerApprovals(tripId) {
  const dev = SH.shareOf(tripId);
  if (!dev?.owner || !SH.SH.status.get(tripId)?.approvals || document.querySelector('dialog')) return;
  try {
    const m = await SH.members(tripId), d = m.devices.find(x => x.status === 'waiting' && !asked.has(x.id));
    if (!d) return;
    asked.add(d.id);
    S.view.members = m;
    allowSheet(tripId, d);
  } catch { /* tried again next time */ }
}

// ---------- part 7: recovering access ----------
export function recoverPage() {
  const code = h('input', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' }), device = h('input', { maxlength: 80, value: deviceGuess() }), err = h('p.error', { role: 'alert', hidden: true });
  const recover = async ev => {
    ev.target.disabled = true;
    try { const r = await SH.recover(code.value, device.value.trim() || deviceGuess()); S.view = { recoveryCode: r.recoveryCode }; location.hash = `#/trip/${r.tripId}/recovery`; }
    catch (e) { ev.target.disabled = false; err.textContent = e.message === 'recovery-code' ? t('That recovery code isn’t right.') : t('Can’t reach TRACOM right now. Check your connection and try again.'); err.hidden = false; }
  };
  return page(t('Recover my access'),
    h('p', null, t('Use this only if you’ve lost all your approved devices. You need your recovery code, and the online copy must still exist.')),
    h('section.card', null, field('code', t('Recovery code'), code, t('36 letters and numbers. You don’t need to type the dashes.')), field('device', t('Name of this device'), device)),
    h('div.card.alert', null, h('h2', null, icon('warn'), t('Your old devices will be removed')), h('p', null, t('The other person’s devices will stay. TRACOM will change the trip’s key and give you a new recovery code.'))),
    err, btn(t('Recover access'), recover, 'primary.wide'), h('p.muted', null, t('No online copy? Restore a backup file instead.')));
}

// Trip settings: the way in (shown only in the online copy, which has a server)
export const settingsCard = trip => HOSTED && h('section.card', null, h('button.row', { type: 'button', onclick: () => go(SH.isShared(trip.id) ? 'sharing' : 'share') },
  badge('people', 'move'), h('span.grow', null, h('b', null, SH.isShared(trip.id) ? t('People and devices') : t('Share this trip')),
    h('small', null, SH.isShared(trip.id) ? t('Who can open and edit this trip') : t('Plan it together on two phones'))), icon('next')));

// ---------- part 5: sync status ----------
const STRIPS = {
  waiting: s => ['cloud', t('Waiting to send'), s.waiting === 1 ? t('1 change is saved on this phone') : t('{n} changes are saved on this phone', { n: s.waiting }), ''],
  offline: s => ['off', t('Offline'), [s.at && t('Last synced at {x}', { x: new Date(s.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }), s.waiting && (s.waiting === 1 ? t('1 change to send') : t('{n} changes to send', { n: s.waiting }))].filter(Boolean).join(' · '), ''],
  choice: s => ['warn', t('Needs your choice'), s.choices === 1 ? t('1 item has two versions') : t('{n} items have two versions', { n: s.choices }), 'attention'],
  cantsync: () => ['warn', t('Can’t sync right now'), t('Your changes are saved on this phone. TRACOM will try again.'), ''],
  update: () => ['warn', t('Update TRACOM to keep syncing'), t('Another device uses a newer version. Your changes are saved here.'), 'attention'],
  bad: () => ['warn', t('Can’t sync right now'), t('Something received didn’t pass TRACOM’s checks, so it wasn’t applied.'), 'attention'],
  removed: () => ['warn', t('This device was removed'), t('This trip no longer syncs.'), 'attention'],
  gone: () => ['warn', t('The shared trip was deleted'), t('This trip no longer syncs.'), 'attention'],
  copied: () => ['warn', t('Join again on this device'), t('This copy can’t sync.'), 'attention'],
};
// The bar under the top bar on every page of a shared trip, only while something needs saying
export function statusStrip(trip) {
  const s = SH.SH.status.get(trip?.id);
  const make = s && STRIPS[s.kind];
  if (!make) return null;
  const [ic, title, sub, cls] = make(s);
  return h('button' + (cls ? '.' + cls : ''), { type: 'button', onclick: () => s.kind === 'choice' ? go('choose') : s.kind === 'update' ? location.reload() : ['removed', 'gone', 'copied'].includes(s.kind) ? (S.view.keepEnded = false, go('trip'), S.render()) : detailsSheet(trip) },
    icon(ic), h('span.grow', null, h('b', null, title), sub && h('small', null, sub)), icon('next'));
}
// The small "Synced" label on the trip photo
export const syncedPill = trip => SH.SH.status.get(trip.id)?.kind === 'synced' && h('button.pill-btn', { type: 'button', onclick: () => detailsSheet(trip) }, h('span.pill', null, icon('check'), t('Synced')));
export function detailsSheet(trip) {
  const s = SH.SH.status.get(trip.id) ?? {}, make = STRIPS[s.kind];
  const [ic, title, sub] = make ? make(s) : ['check', t('Synced'), ''];
  const d = dialog(t('Sync'), [
    row(badge(ic, 'move'), title, sub),
    row(badge('check', 'nature'), t('Last synced'), s.at ? new Date(s.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : t('Not yet')),
    row(badge('shield', 'shield'), t('Last backup on this phone'), trip.backedUp ? new Date(trip.backedUp).toLocaleDateString(locale(), { dateStyle: 'medium' }) : t('Never')),
    h('p.muted', null, t('TRACOM syncs while it’s open and online. “Synced” means your changes were received and this phone has the latest version.')),
    h('div.stack', null, btn(t('Try now'), () => { d.close(); SH.syncTrip(trip.id); }, 'primary'), btn(t('Make a backup'), () => { d.close(); import('./transfer.js').then(m => m.backup([trip])); }), btn(t('Close'), () => d.close())),
  ]);
}

// ---------- part 6: choosing a version ----------
const LIST_NAME = () => ({ expenses: t('expense'), repayments: t('repayment'), bookings: t('booking'), plans: t('activity'), checklist: t('checklist item'), guide: t('guide block'), places: t('place'), stages: t('stage'), travellers: t('traveller'), units: t('couple or group'), categories: t('category'), currencies: t('currency'), lines: t('line'), trip: t('trip details') });
const FIELD = () => ({ amount: t('Amount'), planned: t('Planned amount'), payerId: t('Paid by'), split: t('Split'), status: t('Status'), text: t('Description'), title: t('Title'), name: t('Name'), date: t('Date'), time: t('Time'),
  start: t('Start'), end: t('End'), due: t('Due'), code: t('Booking code'), notes: t('Notes'), categoryId: t('Category'), stageId: t('Stage'), placeId: t('Place'), method: t('Payment method'), rate: t('Rate'), currency: t('Currency'),
  done: t('Done'), group: t('Group'), unitId: t('Couple or group'), from: t('From'), to: t('To'), budget: t('Total budget'), destination: t('Destination'), cover: t('Cover photo'), lang: t('Language'), icon: t('Type'), kind: t('Type'), coords: t('Route'), rows: t('Table'), photoId: t('Photo'), credit: t('Credit'), lat: t('Location'), lng: t('Location'), weights: t('Shares'), people: t('Split') });
const label = v => v?.name ?? v?.title ?? v?.text ?? v?.code ?? '';
function show(trip, f, v, item) {
  if (v == null || v === '') return '—';
  const names = (list, id) => trip[list].find(x => x.id === id)?.name ?? '—';
  if (['amount', 'planned', 'budget'].includes(f)) return fmtMoneyOf(v, item?.currency ?? trip.currency);
  if (['payerId', 'from', 'to'].includes(f)) return v === 'shared' ? t('Shared fund') : names('travellers', v);
  if (f === 'categoryId') return names('categories', v);
  if (f === 'stageId') return names('stages', v);
  if (f === 'placeId') return names('places', v);
  if (f === 'unitId') return names('units', v);
  if (f === 'split') return v.people.map(p => names('travellers', p)).join(', ');
  if (typeof v === 'boolean') return v ? '✓' : '✗';
  if (typeof v === 'object') return '…';
  return String(v).length > 60 ? String(v).slice(0, 60) + '…' : String(v);
}
const fmtMoneyOf = (minor, code) => { try { return new Intl.NumberFormat(locale(), { style: 'currency', currency: code }).format(minor / 10 ** (new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits)); } catch { return String(minor); } };

export function choosePage() {
  const trip = S.trip, open = SH.choicesOf(trip.id), keys = Object.keys(open);
  if (!keys.length) return [h('section.card.empty', null, h('h2', null, t('Nothing to choose')), h('p.muted', null, t('Every item has one version.'))), btn(t('Back to the trip'), () => go('trip'), 'primary.wide')];
  const key = open[S.view.chooseKey] ? S.view.chooseKey : keys.length === 1 ? keys[0] : null;
  if (!key) return [h('p', null, t('These items were changed on two devices before they synced. Choose which version to keep.')),
    h('section.card.list', null, keys.map(k => { const v = open[k].versions.find(x => x.value)?.value; return h('button.row', { type: 'button', onclick: () => { S.view.chooseKey = k; S.render(); } }, badge('warn', 'food'), h('span.grow', null, h('b', null, label(v) || LIST_NAME()[k.split('/')[0]]), h('small', null, LIST_NAME()[k.split('/')[0]] ?? '')), icon('next')); }))];
  if (S.view.chooseNames === undefined) { SH.peopleOf(trip.id).then(m => { S.view.chooseNames = m; S.render(); }, () => { S.view.chooseNames = new Map(); S.render(); }); return [h('p.muted', null, t('Loading…'))]; }
  const c = open[key], list = key.split('/')[0], who = by => S.view.chooseNames.get(by) ?? { name: '…', mine: by === SH.shareOf(trip.id).id, owner: SH.shareOf(trip.id).owner };
  const values = c.versions.map(v => v.value), any = values.find(Boolean), name = label(any) || LIST_NAME()[list];
  // only the fields that differ, so the choice is clear
  let fields = [...new Set(values.filter(Boolean).flatMap(v => Object.keys(v)))].filter(f => f !== 'id' && values.filter(Boolean).some(v => JSON.stringify(v[f]) !== JSON.stringify(values.find(Boolean)[f])));
  // when the other version is a deletion, show what the kept item is: up to 3 of its main fields
  if (!fields.length) fields = ['date', 'start', 'end', 'time', 'amount', 'status', 'code', 'due'].filter(f => any[f] != null && any[f] !== '').slice(0, 3);
  const isTraveller = list === 'travellers', money = list === 'expenses' || list === 'repayments';
  const choose = async i => { if (await SH.choose(trip.id, key, i)) { delete S.view.chooseKey; toast(t('Version chosen.')); keys.length > 1 ? S.render() : go('trip'); } else toast(t('This version can’t be chosen yet.')); };
  const when = at => {
    if (!at) return '';
    const d = new Date(at), hm = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), y = new Date(); y.setDate(y.getDate() - 1);
    return d.toDateString() === new Date().toDateString() ? t('Today, {x}', { x: hm }) : d.toDateString() === y.toDateString() ? t('Yesterday, {x}', { x: hm }) : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const card = (v, i) => {
    const p = who(v.by), mineV = p.mine, allowed = SH.canChoose(trip.id, key, i);
    const head = v.value ? (mineV ? t('Your version') : t('{x}’s version', { x: p.name })) : (mineV ? t('You deleted it') : t('{x} deleted it', { x: p.name }));
    return h('section.ver', null, h('header', null, face(p.name, p.owner ? 0 : 1), h('b', null, head), h('small', null, when(v.at))),
      v.value && fields.length > 0 && h('dl', null, fields.flatMap(f => [h('dt', null, FIELD()[f] ?? f), h('dd.diff', null, show(trip, f, v.value[f], v.value))])),
      !allowed && h('p.muted', null, isTraveller ? t('To delete {x}, first change or delete the expenses and repayments that use them.', { x: name }) : t('This version uses a traveller who is no longer in the trip.')),
      Object.assign(btn(v.value ? (mineV ? t('Use my version') : t('Use {x}’s version', { x: p.name })) : t('Delete it'), () => choose(i), v.value ? 'primary' : 'danger'), { disabled: !allowed }));
  };
  const deletion = values.some(v => !v);
  return [
    h('p', null, deletion ? t('One of you deleted “{x}” while the other was changing it.', { x: name }) : t('You both changed “{x}” before your phones synced.', { x: name })),
    money && h('div.card.alert', null, h('h2', null, icon('warn'), t('Not in your balances yet'))),
    c.versions.map(card),
    h('div.stack', null, btn(t('Decide later'), () => { delete S.view.chooseKey; go('trip'); }, 'text-btn')),
    h('p.muted', null, t('Both versions stay saved until one of you chooses. The times come from each phone and may be wrong.')),
  ];
}

// ---------- part 7 and 10: owner's options, confirmations ----------
const fail = () => toast(t('Can’t reach TRACOM right now. Check your connection and try again.'));
const reload = () => { delete S.view.members; S.render(); };
function personMenu(tripId, p, m) {
  const d = dialog(p.name ?? '…', [
    h('button.row.menu', { type: 'button', onclick: () => { d.close(); inviteSheet(tripId, 'device', p); } }, badge('phone', 'move'), h('span.grow', null, t('Add a device for {x}', { x: p.name }))),
    h('button.row.menu', { type: 'button', onclick: () => { d.close(); removePersonSheet(tripId, p, m); } }, badge('trash', 'food'), h('span.grow', null, t('Remove {x}', { x: p.name }))),
    h('div.actions', null, btn(t('Cancel'), () => d.close())),
  ]);
}
function removeDeviceSheet(tripId, dv, p) {
  const d = dialog(t('Remove {x}’s {y}?', { x: p.name, y: dv.name }), [
    h('p', null, t('It will no longer be able to get or send changes. TRACOM will also change the trip’s key, and the remaining devices will get the new one when they sync.')),
    h('div.card.alert', null, h('h2', null, icon('warn'), t('This can’t erase its copy')), h('p', null, t('Anything already on that phone stays there. Changes it hasn’t sent won’t reach you.'))),
    h('p.muted', null, t('If the phone is lost or stolen, remove its Safari entry too. Your recovery code stays the same.')),
    h('div.stack', null, btn(t('Remove and change key'), async () => { d.close(); try { await SH.remove(tripId, { devices: [dv.id] }); toast(t('Device removed.')); } catch { fail(); } reload(); }, 'danger'), btn(t('Cancel'), () => d.close())),
  ]);
}
function removePersonSheet(tripId, p, m) {
  const n = m.devices.filter(x => x.person === p.id).length;
  const d = dialog(t('Remove {x} from the shared trip?', { x: p.name }), [
    h('p', null, n === 1 ? t('{x}’s device will no longer get or send changes. TRACOM will also change the trip’s key.', { x: p.name }) : t('{x}’s {n} devices will no longer get or send changes. TRACOM will also change the trip’s key.', { x: p.name, n })),
    h('p', null, t('{x} stays on the list of travellers, and every expense stays as it is.', { x: p.name })),
    h('div.card.alert', null, h('h2', null, icon('warn'), t('This can’t erase {x}’s copies', { x: p.name })), h('p', null, t('Anything already on those devices stays there. Changes they haven’t sent won’t reach you.'))),
    h('p.muted', null, t('You can send a new invite later. You need internet.')),
    h('div.stack', null, btn(t('Remove {x}', { x: p.name }), async () => { d.close(); try { await SH.remove(tripId, { person: p.id }); toast(t('{x} was removed.', { x: p.name })); } catch { fail(); } reload(); }, 'danger'), btn(t('Cancel'), () => d.close())),
  ]);
}
function newCodeSheet(tripId) {
  const d = dialog(t('Change your recovery code?'), [
    h('p', null, t('Do this if you’ve lost your code or someone else may have seen it. You’ll get a new code to write down, and the old one will stop working.')),
    h('p.muted', null, t('You need internet. You don’t have to change the code when you add or remove a device.')),
    h('div.stack', null, btn([icon('key'), t('Get a new code')], async () => { d.close(); try { S.view.recoveryCode = await SH.changeRecovery(tripId); go('recovery'); } catch { fail(); } }, 'primary'), btn(t('Cancel'), () => d.close())),
  ]);
}
const backupFirst = trip => btn(t('Back up the current trip first'), () => import('./transfer.js').then(x => x.backup([trip])));
function deleteAllSheet(tripId) {
  const trip = S.trips.find(x => x.id === tripId);
  const d = dialog(t('Delete the shared trip for everyone?'), [
    h('p', null, t('This deletes the online copy and the copy on this device, and ends access for every device, including the other person’s. This can’t be undone.')),
    h('p.muted', null, t('Other devices stop syncing and ask to remove their copy. TRACOM can’t erase backup files or copies on devices that are never opened again. You need internet.')),
    h('div.stack', null, backupFirst(trip), btn(t('Delete for everyone'), async () => { d.close(); try { await SH.deleteForEveryone(tripId); location.hash = '#/'; toast(t('The shared trip was deleted.')); } catch { fail(); } }, 'danger'), btn(t('Cancel'), () => d.close())),
  ]);
}
// Replace from a backup: pick a file with this trip, confirm, then every device gets it
function pickReplacement(tripId) {
  const input = h('input', { type: 'file', accept: '.zip,application/zip', onchange: () => input.files[0] && import('./transfer.js').then(x => x.restore(input.files[0], tripId)) });
  input.click();
}
export const replaceSheet = (trip, file) => new Promise(ok => {
  let settled = false;
  const answer = yes => { if (!settled) { settled = true; ok(yes); } d.close(); };   // each button answers itself, so the answer never depends on the close event
  const d = dialog(t('Replace the shared trip?'), [
    h('div.saved', null, badge('shield', 'shield'), h('span.grow', null, h('b', null, t('{x} · backup file', { x: file.name })), h('small', null, file.saved ? t('Saved on {x}', { x: new Date(file.saved).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) }) : ''))),
    h('p', null, t('Every device will get the version in this file. Changes made after this backup, including the other person’s, will be lost. This can’t be undone.')),
    h('div.card.alert', null, h('h2', null, icon('warn'), t('Ask the other person to wait for “Synced”')), h('p', null, t('Changes that haven’t been sent from their devices will be lost.'))),
    h('p.muted', null, t('You need internet.')),
    h('div.stack', null, backupFirst(trip), btn(t('Replace for everyone'), () => answer(true), 'danger'), btn(t('Cancel'), () => answer(false))),
  ]);
  d.addEventListener('close', () => { if (!settled) { settled = true; ok(false); } });
});
// Removing the trip from this device (anyone's own device)
function leaveSheet(tripId, m) {
  const dev = SH.shareOf(tripId), mine = m.devices.filter(x => x.person === dev.person && x.status === 'active'), only = mine.length < 2;
  const waiting = SH.SH.status.get(tripId)?.waiting ?? 0;
  const d = dialog(only ? t('Remove the trip from this device?') : t('Remove the trip from this {x}?', { x: m.devices.find(x => x.id === dev.id)?.name ?? t('device') }), [
    waiting ? h('div.saved', null, badge('cloud', 'food'), h('span.grow', null, h('b', null, waiting === 1 ? t('1 change hasn’t been sent') : t('{n} changes haven’t been sent', { n: waiting })), h('small', null, t('If you remove the trip now, they’ll be lost.'))))
      : h('div.saved', null, badge('check', 'nature'), h('span.grow', null, h('b', null, t('This device is synced')), h('small', null, t('It has no changes waiting to be sent.')))),
    h('p', null, only ? t('This is your only device with the trip. To get it back, you’ll need a new link from {x}.', { x: m.people.find(p => p.role === 'owner')?.name ?? '…' }) : t('Before you continue, make sure your new device shows Synced. This deletes the trip from this device and ends its access. You need internet to do this.')),
    !only && IOS && h('div.card.alert', null, h('h2', null, icon('warn'), t('Also remove it from Safari')), h('p', null, t('Safari on this phone has its own copy. Open TRACOM there and remove the trip too.'))),
    h('div.stack', null, waiting > 0 && btn([icon('cloud'), t('Try to sync first')], () => { d.close(); SH.syncTrip(tripId); }, 'primary'),
      btn(waiting ? t('Remove anyway') : t('Remove trip'), async () => { d.close(); try { await SH.leave(tripId); location.hash = '#/'; toast(t('The trip was removed from this device.')); } catch { fail(); } }, 'danger'), btn(t('Cancel'), () => d.close())),
  ]);
}
// Delete trip in Trip settings, for a shared trip: the owner deletes it for everyone, others remove it from their device
export async function deleteShared(trip) {
  const dev = SH.shareOf(trip.id);
  if (dev.owner) return deleteAllSheet(trip.id);
  try { leaveSheet(trip.id, await SH.members(trip.id)); } catch { fail(); }
}

// ---------- part 11: when a device can no longer sync ----------
export function endedPage(trip) {
  const kind = SH.SH.status.get(trip.id)?.kind;
  const owner = () => S.view.members?.people.find(p => p.role === 'owner')?.name ?? t('the trip’s owner');
  const [title, text] = kind === 'gone' ? [t('The shared trip was deleted'), t('The trip’s owner deleted the shared trip for everyone.')]
    : kind === 'copied' ? [t('Join again on this device'), t('This device’s data seems to have been copied from another device, for example when setting up a new phone. To keep the trip safe, this copy can’t sync.')]
      : [t('This device was removed'), t('The trip’s owner removed this device from the shared trip. To use the trip here again, ask for a new link.')];
  return [h('h1.page-title', null, title), h('section.card', null, h('p', null, text),
    kind === 'copied' && h('p', null, t('Send yourself a link with Add my other device on your other device, or ask for one. Then paste the code here.')),
    h('p.muted', null, kind === 'copied' ? t('Changes you make here before joining again won’t be sent.') : t('The trip stays on this device until you remove it, but it won’t sync.'))),
    h('div.stack', null, kind === 'copied' && btn(t('Paste a join code'), () => { location.hash = '#/join'; }, 'primary'),
      btn([icon('shield'), t('Save a backup file')], () => import('./transfer.js').then(x => x.backup([trip])), kind === 'copied' ? '' : 'primary'),
      kind !== 'copied' && btn(t('Remove from this device'), async () => { await SH.forget(trip.id); location.hash = '#/'; }, 'danger'),
      btn(t('Keep for now'), () => { S.view.keepEnded = true; S.render(); }))];
}
export const ended = trip => ['removed', 'gone', 'copied'].includes(SH.SH.status.get(trip?.id)?.kind) && !S.view.keepEnded;
