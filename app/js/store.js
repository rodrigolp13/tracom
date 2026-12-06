// IndexedDB: trips and their photos, and the sync record of a shared trip. Only on this device.
// Version 2 adds the sync store; trips and photos saved by version 1 stay as they are.
import { cleanTrip, photoIds } from './core.js';

let dbp;
const open = () => dbp ??= new Promise((ok, fail) => {
  const r = indexedDB.open('travelcompanion', 2);
  r.onupgradeneeded = e => {
    if (e.oldVersion < 1) {
      r.result.createObjectStore('trips', { keyPath: 'id' });
      r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('trip', 'tripId');
    }
    // one record per shared trip: this device's keys and token, and what it last got from the server (never in backups)
    if (e.oldVersion < 2) r.result.createObjectStore('sync', { keyPath: 'id' });
  };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); };
  r.onerror = () => { dbp = null; fail(r.error); };
});

// Runs fn inside one transaction; resolves only once the data is committed.
async function tx(mode, fn) {
  const db = await open();
  return new Promise((ok, fail) => {
    const t = db.transaction(['trips', 'photos', 'sync'], mode);
    let result, err;
    t.oncomplete = () => ok(result);
    t.onerror = t.onabort = () => fail(err ?? t.error ?? new Error('aborted'));
    fn(t.objectStore('trips'), t.objectStore('photos'), v => { result = v; }, e => { err = e; t.abort(); }, t.objectStore('sync'));
  });
}

export const allTrips = () => tx('readonly', (trips, _, done) => { trips.getAll().onsuccess = e => done(e.target.result.map(cleanTrip).filter(Boolean)); });
export const getPhoto = id => tx('readonly', (_, photos, done) => { photos.get(id).onsuccess = e => done(e.target.result?.blob ?? null); });

// Saves a trip and its new photos together and drops photos it no longer uses, except those in `keep`
// (photos in versions waiting for a choice). `sync` is saved in the same transaction (a shared trip's sync record).
// Refuses when another tab saved first, unless `force` (restoring a backup).
export const saveTrip = (trip, newPhotos = [], force = false, { keep = [], sync } = {}) => tx('readwrite', (trips, photos, done, fail, syncs) => {
  trips.get(trip.id).onsuccess = e => {
    const old = e.target.result;
    if (!force && (old?.rev ?? 0) !== trip.rev) return fail(new Error('conflict'));
    const next = { ...trip, rev: (old?.rev ?? 0) + 1 };
    trips.put(next);
    for (const p of newPhotos) photos.put({ id: p.id, tripId: trip.id, blob: p.blob });
    const used = new Set([...photoIds(trip), ...keep]);
    photos.index('trip').getAllKeys(trip.id).onsuccess = k => { for (const key of k.target.result) if (!used.has(key)) photos.delete(key); };
    if (sync) syncs.put(sync);
    done(next);
  };
});

export const deleteTrip = id => tx('readwrite', (trips, photos, done, fail, syncs) => {
  trips.delete(id);
  syncs.delete(id);
  photos.index('trip').getAllKeys(id).onsuccess = e => { for (const k of e.target.result) photos.delete(k); };
});

// ---------- shared trips ----------
export const allSync = () => tx('readonly', (_, __, done, fail, syncs) => { syncs.getAll().onsuccess = e => done(e.target.result); });
export const putSync = record => tx('readwrite', (_, __, done, fail, syncs) => { syncs.put(record); });
export const deleteSync = id => tx('readwrite', (_, __, done, fail, syncs) => { syncs.delete(id); });
// A photo that arrived from the other phone, kept with its trip
export const putPhoto = (tripId, id, blob) => tx('readwrite', (_, photos) => { photos.put({ id, tripId, blob }); });
