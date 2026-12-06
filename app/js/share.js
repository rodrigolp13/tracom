// Sharing on this device (design/server.md and design/sync-rules.md): the shared trip's device record, the sync loop
// and its status. The screens read SH and call these functions; there is no screen code here.
import * as K from './cloud.js';
import * as M from './merge.js';
import { S, exclusive } from './state.js';
import { saveTrip, deleteTrip, allSync, putSync, getPhoto, putPhoto } from './store.js';
import { uid } from './core.js';

// shares: tripId -> device. status: tripId -> { kind, at, waiting, choices, notice }.
// base and send: the server's address and how requests go out; tests replace them.
export const SH = { shares: new Map(), status: new Map(), base: undefined, send: undefined, onChange: () => {} };
const EVERY = 15e3, AFTER_SAVE = 2e3;
const KEPT = ['id', 'token', 'tokenHash', 'counter', 'pair', 'pub', 'person', 'owner', 'keys', 'keyVersion', 'recoveryPub', 'status', 'tripId', 'compare', 'state', 'photosChecked'];
const record = dev => ({ id: dev.tripId, dev: Object.fromEntries(KEPT.filter(k => k in dev).map(k => [k, dev[k]])) });
const tripOf = id => S.trips.find(x => x.id === id);

function attach(dev) {
  dev.api = K.connect(SH.base ?? location.origin, SH.send);
  dev.save = d => putSync(record(d));   // before every request, so a counter is never used twice
  SH.shares.set(dev.tripId, dev);
  return dev;
}
export const shareOf = tripId => SH.shares.get(tripId);
// Open choices of a shared trip (sync-rules 4.5) -> { key: versions }
export const choicesOf = tripId => SH.shares.has(tripId) ? M.conflicts(SH.shares.get(tripId).state) : {};
export const canChoose = (tripId, key, i) => { const c = choicesOf(tripId)[key]; return !!c && M.canChoose(tripOf(tripId), key, c, i); };
// The trip as balances and totals see it: without expenses and repayments waiting for a choice (4.5)
export const counted = trip => SH.shares.has(trip.id) ? M.forBalances(trip, SH.shares.get(trip.id).state) : trip;
// An edit that changes an item waiting for a choice is refused; the app opens the choice instead (4.7.1). -> the item's key, or ''
export function disputedEdit(id, before, after) {
  const open = choicesOf(id);
  if (!Object.keys(open).length) return '';
  const a = M.split(before), b = M.split(after);
  return Object.keys(open).find(k => !M.same(a.get(k), b.get(k))) ?? '';
}
// Names behind the device ids in versions: device id -> { name (the person's), mine }. Cached; refreshed when asked.
const names = new Map();
export async function peopleOf(tripId, fresh = false) {
  if (!fresh && names.has(tripId)) return names.get(tripId);
  const dev = SH.shares.get(tripId), m = await K.members(dev), map = new Map();
  for (const d of m.devices) { const p = m.people.find(x => x.id === d.person); map.set(d.id, { name: p?.name ?? '…', mine: d.person === dev.person, owner: p?.role === 'owner' }); }
  names.set(tripId, map);
  return map;
}
export const isShared = tripId => SH.shares.has(tripId);

// ---------- status (part 3: Synced, Waiting to send, Offline, Needs your choice, ...) ----------
function setStatus(tripId, kind, extra = {}) {
  const dev = SH.shares.get(tripId), trip = tripOf(tripId);
  const waiting = dev && trip ? M.pending(dev.state, trip).length : 0, choices = dev ? Object.keys(M.conflicts(dev.state)).length : 0;
  const old = SH.status.get(tripId) ?? {};
  const now = kind === 'synced' && (waiting || choices) ? (choices ? 'choice' : 'waiting') : kind;
  const next = { ...old, kind: now, waiting, choices, ...(kind === 'synced' ? { at: Date.now() } : {}), ...extra };
  SH.status.set(tripId, next);
  // screens are redrawn only when something they show changed, so typing in a page isn't interrupted every 15 s
  if (['kind', 'waiting', 'choices', 'approvals', 'notice'].some(k => old[k] !== next[k])) SH.onChange(tripId);
}
// Turns a failed request into what the screens show (part 11 of the mock-ups)
function problem(tripId, e) {
  const m = e?.message;
  if (m === 'copied') return setStatus(tripId, 'copied');
  if (m === 'deleted') return setStatus(tripId, 'gone');
  if (m === 'unknown-device') return setStatus(tripId, 'removed');
  if (m === 'not-allowed') return SH.shares.get(tripId) && K.refresh(SH.shares.get(tripId)).then(s => setStatus(tripId, s === 'active' ? 'cantsync' : s), () => setStatus(tripId, 'cantsync'));
  // a request that couldn't reach the server at all (a mistake in the code also throws TypeError, so check the message)
  if (!navigator.onLine || (e instanceof TypeError && /fetch|network|load failed/i.test(e.message))) return setStatus(tripId, 'offline');
  setStatus(tripId, 'cantsync', { error: m ?? String(e) });
}

// ---------- syncing ----------
const running = new Set();
// One sync of a shared trip. The network steps run outside the save queue; merging and saving run inside it.
export async function syncTrip(tripId) {
  const dev = SH.shares.get(tripId);
  if (!dev || running.has(tripId)) return;
  if (dev.status !== 'active') return checkApproval(tripId);
  if (!navigator.onLine) return setStatus(tripId, 'offline');
  running.add(tripId);
  try {
    let changed = false, approvals = 0, notice;
    for (let round = 0; round < 8; round++) {
      const pulled = await K.pull(dev);
      approvals = pulled.waiting;
      let r;
      await exclusive(async () => {
        const trip = tripOf(tripId) ?? K.blank(tripId);
        r = M.receive(dev.state, trip, pulled, dev.id);
        if (r.status === 'bad' || r.status === 'update') return;
        // The new sync state is kept only together with the trip it belongs to, so the two can't drift apart.
        const after = record({ ...dev, state: r.state });
        if (!tripOf(tripId) || !M.same(Object.fromEntries(M.split(r.trip)), Object.fromEntries(M.split(trip)))) {
          const next = { ...r.trip, rev: trip.rev, updated: Date.now() };   // a change from the other phone counts for the backup reminder
          const saved = await saveTrip(next, [], false, { keep: [...M.photosInUse(next, r.state)], sync: after });
          S.trips = tripOf(tripId) ? S.trips.map(x => x.id === tripId ? saved : x) : [...S.trips, saved];
          if (S.trip?.id === tripId) S.trip = saved;
          changed = true;
        } else await putSync(after);
        dev.state = r.state;
      });
      if (r.status === 'bad' || r.status === 'update') return setStatus(tripId, r.status, { failed: r.failed });
      if (r.status === 'replaced') notice = 'replaced';
      await downloadPhotos(dev);
      const out = M.pending(dev.state, tripOf(tripId));
      if (!out.length) break;
      // a photo goes up before the item that uses it, so the other phone never gets a link to a missing photo (part 5)
      if (out.some(c => c.key === 'trip' || c.key.startsWith('guide/'))) await uploadPhotos(dev);
      const sent = await K.push(dev, out);
      await exclusive(async () => { dev.state = M.acknowledge(dev.state, sent.acked); await putSync(record(dev)); });
      if (sent.all) break;
    }
    if (!dev.photosChecked) { await uploadPhotos(dev); dev.photosChecked = true; await putSync(record(dev)); }
    if (changed && dev.owner) { dev.trip = tripOf(tripId); await K.cleanPhotos(dev); }
    if (changed) S.render();
    setStatus(tripId, 'synced', { approvals: dev.owner ? approvals : 0, ...(notice ? { notice } : {}) });
  } catch (e) { console.warn('sync', e); await problem(tripId, e); }
  finally { running.delete(tripId); }
}

// Photos (part 5): this device uploads those its trip uses that the server lacks, and downloads those it lacks,
// including photos in versions waiting for a choice. A photo that isn't on the server yet is tried again next time.
const bytesOf = async id => { const b = await getPhoto(id); return b ? new Uint8Array(await b.arrayBuffer()) : null; };
const uploadPhotos = dev => { dev.trip = tripOf(dev.tripId); return K.uploadPhotos(dev, bytesOf); };
async function downloadPhotos(dev) {
  const trip = tripOf(dev.tripId);
  if (!trip) return;
  for (const id of M.photosInUse(trip, dev.state)) {
    if (await getPhoto(id)) continue;
    const data = await K.downloadPhoto(dev, id);
    if (data) await putPhoto(trip.id, id, new Blob([data], { type: 'image/jpeg' }));
  }
}

let started = false;
const timers = new Map();
const all = () => { for (const id of SH.shares.keys()) syncTrip(id); };
// Loads this device's shared trips and starts syncing: now, about every 15 s while open, visible and online,
// when the connection comes back, and about 2 s after a save. Never in the background.
export async function startSharing() {
  for (const r of await allSync()) attach(r.dev);
  S.keep = id => { const dev = SH.shares.get(id), trip = tripOf(id); return dev && trip ? [...M.photosInUse(trip, dev.state)] : []; };
  S.guard = (id, before, after) => disputedEdit(id, before, after);
  S.saved = id => {
    if (!SH.shares.has(id)) return;
    setStatus(id, SH.status.get(id)?.kind ?? 'waiting');
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => syncTrip(id), AFTER_SAVE));
  };
  if (started) return;
  started = true;
  setInterval(() => { if (document.visibilityState === 'visible') all(); }, EVERY);
  addEventListener('online', all);
  addEventListener('offline', () => { for (const id of SH.shares.keys()) setStatus(id, 'offline'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') all(); });
  all();
}

// ---------- starting, joining and approving ----------

// Owner: shares a trip from this device. -> the recovery code to write down
export async function shareTrip(tripId, { setupCode, personName, deviceName }) {
  const trip = tripOf(tripId);
  const { dev, recoveryCode } = await K.setup(K.connect(SH.base ?? location.origin, SH.send), { setupCode, personName, deviceName, trip, getPhoto: bytesOf });
  dev.tripId = tripId;
  attach(dev);
  await putSync(record(dev));
  await syncTrip(tripId);
  return recoveryCode;
}
export const inviteKind = code => K.inviteKind(K.connect(SH.base ?? location.origin, SH.send), code);
export async function invite(tripId, kind, person) { const dev = SH.shares.get(tripId); return K.invite(dev, kind, person ?? dev.person); }
// A device joins with a code. It waits for approval before anything is downloaded.
export async function join(code, { deviceName, personName }) {
  const dev = await K.join(K.connect(SH.base ?? location.origin, SH.send), code, { deviceName, personName, tripId: uid() });
  attach(dev);
  await putSync(record(dev));
  setStatus(dev.tripId, 'approval');
  return dev;
}
// A waiting device asks whether it was allowed; once it is, it downloads the trip.
export async function checkApproval(tripId) {
  const dev = SH.shares.get(tripId);
  try {
    const s = await K.refresh(dev);
    await putSync(record(dev));
    if (s === 'active') { setStatus(tripId, 'synced'); return syncTrip(tripId); }
    setStatus(tripId, s === 'waiting' ? 'approval' : s);
  } catch (e) { problem(tripId, e); }
}
export const members = tripId => K.members(SH.shares.get(tripId));
export const cancelInvite = (tripId, code) => K.cancelInvite(SH.shares.get(tripId), code);
// Recovering access with the recovery code: this device becomes the owner's. -> { tripId, recoveryCode } (the new code)
export async function recover(code, deviceName) {
  const { dev, recoveryCode } = await K.recover(K.connect(SH.base ?? location.origin, SH.send), code, deviceName, uid());
  attach(dev);
  await putSync(record(dev));
  await syncTrip(dev.tripId);
  return { tripId: dev.tripId, recoveryCode };
}
export const approve = (tripId, deviceId, allow) => K.approve(SH.shares.get(tripId), deviceId, allow);
export async function remove(tripId, what) { const dev = SH.shares.get(tripId); await K.remove(dev, what); await putSync(record(dev)); }

// Choosing a version (4.5, 4.6). -> false when that version can't be chosen yet
export function choose(tripId, key, i) {
  const dev = SH.shares.get(tripId);
  return exclusive(async () => {
    const trip = tripOf(tripId), r = M.choose(dev.state, trip, key, i);
    if (!r) return false;
    const saved = await saveTrip({ ...r.trip, rev: trip.rev, updated: Date.now() }, [], false, { keep: [...M.photosInUse(r.trip, r.state)], sync: record({ ...dev, state: r.state }) });
    dev.state = r.state;
    S.trips = S.trips.map(x => x.id === tripId ? saved : x);
    if (S.trip?.id === tripId) S.trip = saved;
    S.render();
    S.saved(tripId);
    return true;
  });
}

// Leaves: this device stops syncing and the trip is removed from it (Remove trip from this device).
export async function leave(tripId) {
  const dev = SH.shares.get(tripId);
  try { await K.leave(dev); } catch (e) { if (!['deleted', 'unknown-device'].includes(e.message)) throw e; }
  await forget(tripId);
}
// Removes the trip and its sync record from this device only (after Remove, Delete for everyone, or when it was removed).
export async function forget(tripId) {
  await deleteTrip(tripId);
  SH.shares.delete(tripId); SH.status.delete(tripId);
  S.trips = S.trips.filter(x => x.id !== tripId);
}
export async function changeRecovery(tripId) { const dev = SH.shares.get(tripId), code = await K.changeRecovery(dev); await putSync(record(dev)); return code; }
// Owner: the shared trip becomes this backup's version on every device (sync-rules part 6). `trip` is already saved here.
export async function replaceWith(tripId) {
  const dev = SH.shares.get(tripId);
  await K.replace(dev, tripOf(tripId), bytesOf);
  await putSync(record(dev));
  await syncTrip(tripId);
}
export async function deleteForEveryone(tripId) { await K.deleteTrip(SH.shares.get(tripId)); await forget(tripId); }
