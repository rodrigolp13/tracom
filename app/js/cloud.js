// Sharing client (design/server.md): talks to TRACOM's server one request at a time per device, encrypts
// everything before it leaves the phone, and syncs the shared trip with merge.js. No screen code.
//
// A device is a plain object: { api, id, token, counter, pair, pub, person, owner, keys: { version: { tag, trip } },
// keyVersion, recoveryPub, state, trip }. The app saves it (with its key pair) in IndexedDB; save(dev) is called
// before every request so the counter is never reused.
import * as S from './seal.js';
import * as M from './merge.js';

// Small requests keep the server's work per request well under the Free plan's 10 ms of CPU time.
const PART = 2.6e5;                         // characters per photo part: about 150 KB of photo
const BATCH = { items: 200, chars: 3e5 };    // per upload of changes (the server takes at most 200 items and 2 MB)
const ORDER = ['trip', ...M.LISTS, 'order'];

export const connect = (base, send = request => fetch(request)) => ({ base, send });
export const blank = id => ({ id, rev: 0, updated: 0, backedUp: 0, sample: false, ...Object.fromEntries(M.LISTS.map(l => [l, []])) });

async function call(api, path, body, dev, { method = 'POST', raw } = {}) {
  const run = async () => {
    const headers = {};
    if (dev) { dev.counter += 1; await dev.save?.(dev); headers.authorization = `TRACOM ${dev.id}.${dev.token}.${dev.counter}`; }
    const payload = raw ?? (method === 'GET' ? undefined : JSON.stringify(body ?? {}));
    if (payload !== undefined) headers['content-type'] = raw !== undefined ? 'text/plain' : 'application/json';
    const res = await api.send(new Request(api.base + '/api/' + path, { method, headers, body: payload }));
    const out = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw Object.assign(new Error(out?.error ?? 'http-' + res.status), { status: res.status });
    return out;
  };
  if (!dev) return run();
  const job = (dev.queue ?? Promise.resolve()).then(run, run);   // one request at a time, so counters arrive in order
  dev.queue = job.catch(() => {});
  return job;
}

// ---------- keys ----------
const concat = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
const bundle = k => concat(S.unb64(k.tag), S.unb64(k.trip));
const unbundle = raw => ({ tag: S.b64(raw.slice(0, 32)), trip: S.b64(raw.slice(32, 64)) });
const sealKeys = async (pub, version, raw) => S.pack(await S.sealFor(S.unb64(pub), 'keys ' + version, raw));
const tripKey = (dev, v = dev.keyVersion) => S.unb64(dev.keys[v].trip);

async function newDevice(api, name) {
  const pair = await S.makeDevice(), token = S.b64(S.random(32));
  return { api, id: S.randomCode(20), token, tokenHash: await S.sha256(token), counter: 0, pair, pub: S.b64(await S.publicBytes(pair.publicKey)), name,
    keys: {}, keyVersion: 0, state: { gen: 0, lastSeq: 0, base: {}, forced: {} }, trip: null };
}
const deviceBody = (dev, name) => ({ id: dev.id, tokenHash: dev.tokenHash, pub: dev.pub, name });

// Opens any trip key versions this device doesn't have yet. -> the device's status
export async function refresh(dev) {
  const s = await call(dev.api, 'status', {}, dev);
  dev.status = s.status; dev.person = s.person; dev.owner = s.owner;
  if (s.recoveryPub) dev.recoveryPub = s.recoveryPub;
  for (const k of s.keys) if (!dev.keys[k.version]) dev.keys[k.version] = unbundle(await S.openSealed(dev.pair, 'keys ' + k.version, S.unpack(k.box)));
  dev.keyVersion = Math.max(0, ...Object.keys(dev.keys).map(Number));
  return s.status;
}

// ---------- names (encrypted with the trip key, or with the join code until approved) ----------
const NAME = 'tracom name';
const encName = async (dev, text) => S.pack({ v: dev.keyVersion, ...await S.lock(tripKey(dev), NAME, S.bytes(text)) });
const byCode = async (code, text) => S.pack({ c: 1, ...await S.lock(S.bytes(code), NAME, S.bytes(text)) });
async function readName(dev, s, code) {
  const b = S.unpack(s);
  try { return new TextDecoder().decode(await S.unlock(b.c ? S.bytes(code ?? '') : tripKey(dev, b.v), NAME, b)); } catch { return null; }
}
const readCode = async (dev, s) => { const b = S.unpack(s); return new TextDecoder().decode(await S.unlock(tripKey(dev, b.v), 'tracom invite', b)); };

// ---------- items ----------
async function tagOf(dev, key) {
  dev.tags ??= new Map();
  if (!dev.tags.has(key)) dev.tags.set(key, await S.tagOf(S.unb64(dev.keys[dev.keyVersion].tag), key));
  return dev.tags.get(key);
}
const sealEntry = async (dev, tag, payload) => S.pack({ v: dev.keyVersion, ...await S.lock(tripKey(dev), 'tracom item ' + tag, S.bytes(JSON.stringify(payload))) });
async function openEntry(dev, e) {
  if (e.f > M.FORMAT) return { key: '', seq: e.seq, by: e.by, f: e.f };   // merge.receive pauses on it
  const b = S.unpack(e.data);
  if (!dev.keys[b.v]) await refresh(dev);
  const payload = JSON.parse(new TextDecoder().decode(await S.unlock(tripKey(dev, b.v), 'tracom item ' + e.tag, b)));
  return { ...payload, seq: e.seq, by: e.by, f: e.f };
}
// Changes go in list order (people before the expenses that use them), in requests the server accepts.
function batches(changes) {
  const sorted = [...changes].sort((a, b) => ORDER.indexOf(a.key.split('/')[0]) - ORDER.indexOf(b.key.split('/')[0]));
  const out = [[]];
  let chars = 0;
  for (const c of sorted) {
    const size = JSON.stringify(c).length * 1.8 + 200;
    if (out.at(-1).length && (out.at(-1).length >= BATCH.items || chars + size > BATCH.chars)) { out.push([]); chars = 0; }
    out.at(-1).push(c); chars += size;
  }
  return out.filter(x => x.length);
}
async function encode(dev, list, at) {
  const out = [];
  for (const { key, baseSeq, ...rest } of list) { const tag = await tagOf(dev, key); out.push({ tag, base: baseSeq, f: M.FORMAT, data: await sealEntry(dev, tag, { key, at, ...rest }) }); }
  return out;
}

// The two network steps of a sync (sync-rules part 3). The app merges between them, inside its own save queue.
// pull -> { gen, entries } with the entries opened, ready for merge.receive
export async function pull(dev) {
  const p = await call(dev.api, 'pull', { gen: dev.state.gen, since: dev.state.lastSeq }, dev);
  if (p.keyVersion > dev.keyVersion) await refresh(dev);
  const entries = [];
  for (const e of p.entries) entries.push(await openEntry(dev, e));
  return { gen: p.gen, entries, waiting: p.waiting ?? 0 };
}
// push sends merge.pending's changes in batches. It doesn't change dev.state. -> { acked (for merge.acknowledge), all }
export async function push(dev, changes, now = Date.now()) {
  const acked = [];
  for (const list of batches(changes)) {
    try {
      const res = await call(dev.api, 'push', { gen: dev.state.gen, changes: await encode(dev, list, now) }, dev);
      acked.push(...res.entries.map((e, j) => { const { key, baseSeq, ...rest } = list[j]; return { key, seq: e.seq, by: dev.id, at: now, f: M.FORMAT, ...rest }; }));
    } catch (e) { if (e.status === 409 && ['rejected', 'generation'].includes(e.message)) return { acked, all: false }; throw e; }
  }
  return { acked, all: true };
}

// Pull, merge, push in one go, for tests and simple callers. -> 'synced' | 'sent' | 'busy' | 'bad' | 'update'
export async function sync(dev, now = Date.now()) {
  for (let i = 0; i < 8; i++) {
    const r = M.receive(dev.state, dev.trip ?? blank(dev.tripId ?? 'shared'), await pull(dev), dev.id, now);
    if (r.status === 'bad' || r.status === 'update') { dev.problem = r.failed ?? r.status; return r.status; }
    dev.state = r.state; dev.trip = r.trip;
    if (r.status) dev.notice = r.status;
    const out = M.pending(dev.state, dev.trip);
    if (!out.length) return 'synced';
    const sent = await push(dev, out, now);
    dev.state = M.acknowledge(dev.state, sent.acked);
    if (sent.all) return 'sent';
  }
  return 'busy';
}

// ---------- photos (part 5) ----------
export async function uploadPhotos(dev, getPhoto) {
  const have = new Map((await call(dev.api, 'photos', {}, dev)).photos.map(p => [p.id, p.have === p.parts]));
  let n = 0;
  for (const id of M.photosInUse(dev.trip, dev.state)) {
    if (have.get(id)) continue;
    const data = await getPhoto(id);
    if (!data) continue;
    const s = S.pack({ v: dev.keyVersion, ...await S.lock(tripKey(dev), 'tracom photo ' + id, data) }), parts = Math.ceil(s.length / PART);
    for (let i = 0; i < parts; i++) await call(dev.api, `photo?id=${id}&part=${i}&parts=${parts}`, null, dev, { method: 'PUT', raw: s.slice(i * PART, (i + 1) * PART) });
    n++;
  }
  return n;
}
export async function downloadPhoto(dev, id) {
  const p = (await call(dev.api, 'photos', {}, dev)).photos.find(x => x.id === id);
  if (!p || p.have !== p.parts) return null;
  let s = '';
  for (let i = 0; i < p.parts; i++) s += await call(dev.api, `photo?id=${id}&part=${i}&parts=${p.parts}`, null, dev, { method: 'GET' });
  const b = S.unpack(s);
  if (!dev.keys[b.v]) await refresh(dev);
  return S.unlock(tripKey(dev, b.v), 'tracom photo ' + id, b);
}
// The owner removes photos no item uses any more, once nothing is waiting to be sent or chosen.
export async function cleanPhotos(dev) {
  if (M.pending(dev.state, dev.trip).length || Object.keys(M.conflicts(dev.state)).length) return 0;
  const used = M.photosInUse(dev.trip, dev.state), ids = (await call(dev.api, 'photos', {}, dev)).photos.map(p => p.id).filter(id => !used.has(id));
  if (ids.length) await call(dev.api, 'photo-delete', { ids }, dev);
  return ids.length;
}

// ---------- setting up, joining and approving ----------
// Uploads a whole trip as a new generation, then switches to it (first upload, or replacing from a backup).
async function upload(dev, trip, getPhoto) {
  const changes = M.pending({ base: {}, forced: {} }, trip);
  let gen = null;
  for (const list of batches(changes.length ? changes : [])) {
    const res = await call(dev.api, 'stage', { ...(gen == null ? { start: true } : { gen }), changes: await encode(dev, list, Date.now()) }, dev);
    gen = res.gen;
  }
  dev.trip = trip;
  if (getPhoto) await uploadPhotos(dev, getPhoto);
  await call(dev.api, 'switch', { gen }, dev);
  dev.state = { gen: 0, lastSeq: 0, base: {}, forced: {} };
  return sync(dev);
}

export async function setup(api, { setupCode, personName, deviceName, trip, getPhoto }) {
  const dev = await newDevice(api, deviceName), raw = concat(S.random(32), S.random(32)), rec = await S.makeRecovery();
  Object.assign(dev, { person: S.randomCode(20), owner: true, tripId: trip.id, keys: { 1: unbundle(raw) }, keyVersion: 1, recoveryPub: S.b64(rec.pub), status: 'active' });
  await call(api, 'setup', {
    setup: setupCode, device: deviceBody(dev, await encName(dev, deviceName)), person: { id: dev.person, name: await encName(dev, personName) },
    recovery: { hash: await S.sha256(await S.recoveryProof(rec.code)), box: S.pack(rec.box), pub: dev.recoveryPub },
    keys: [{ version: 1, holder: dev.id, box: await sealKeys(dev.pub, 1, raw) }, { version: 1, holder: 'recovery', box: await sealKeys(dev.recoveryPub, 1, raw) }],
  });
  await upload(dev, trip, getPhoto);
  return { dev, recoveryCode: rec.code };
}
export const replace = (dev, trip, getPhoto) => upload(dev, trip, getPhoto);

// kind 'person' (owner only) or 'device' (for `person`). -> the join code for the link
export async function invite(dev, kind, person = dev.person) {
  const code = await S.makeJoinCode();
  await call(dev.api, 'invite', { hash: await S.sha256(code), kind, person: kind === 'device' ? person : undefined, box: S.pack({ v: dev.keyVersion, ...await S.lock(tripKey(dev), 'tracom invite', S.bytes(code)) }) }, dev);
  return code;
}
// -> 'person' (a new person joins) or 'device' (another device for the person who invited); throws invite-gone
export async function inviteKind(api, text) {
  const code = S.cleanCode(text);
  if (!await S.joinCodeOk(code)) throw new Error('bad-code');
  return (await call(api, 'invite-kind', { invite: await S.sha256(code) })).kind;
}
export async function join(api, text, { deviceName, personName, tripId = 'shared' }) {
  const code = S.cleanCode(text);
  if (!await S.joinCodeOk(code)) throw new Error('bad-code');
  const dev = await newDevice(api, deviceName);
  const r = await call(api, 'join', { invite: await S.sha256(code), device: deviceBody(dev, await byCode(code, deviceName)), personId: S.randomCode(20), personName: personName == null ? undefined : await byCode(code, personName) });
  Object.assign(dev, { person: r.person, status: 'waiting', tripId, compare: await S.compareCode(code, S.unb64(dev.pub)) });
  return dev;
}

// -> people and devices with their names opened, and the 6 digits for waiting devices (owner only)
export async function members(dev) {
  const m = await call(dev.api, 'members', {}, dev);
  if (m.keyVersion > dev.keyVersion) await refresh(dev);
  const codes = new Map();
  for (const inv of m.invites) try { codes.set(inv.hash, await readCode(dev, inv.box)); } catch { /* an older key this device never had */ }
  const people = [];
  for (const p of m.people) people.push({ ...p, name: await readName(dev, p.name, codes.get(m.devices.find(d => d.person === p.id)?.invite)) });
  const devices = [];
  for (const d of m.devices) {
    const code = codes.get(d.invite);
    devices.push({ ...d, name: await readName(dev, d.name, code), compare: d.status === 'waiting' && code ? await S.compareCode(code, S.unb64(d.pub)) : null });
  }
  return { people, devices, invites: m.invites, keyVersion: m.keyVersion };
}
export async function approve(dev, id, allow) {
  if (!allow) return call(dev.api, 'approve', { device: id, allow: false }, dev);
  const m = await members(dev), d = m.devices.find(x => x.id === id && x.status === 'waiting');
  if (!d) throw new Error('no-device');
  const p = m.people.find(x => x.id === d.person), raw = await call(dev.api, 'members', {}, dev), personBox = raw.people.find(x => x.id === d.person).name;
  const keys = [];
  for (let v = 1; v <= dev.keyVersion; v++) keys.push({ version: v, holder: id, box: await sealKeys(d.pub, v, bundle(dev.keys[v])) });
  return call(dev.api, 'approve', { device: id, allow: true, keys, name: await encName(dev, d.name ?? ''), ...(S.unpack(personBox).c ? { personName: await encName(dev, p.name ?? '') } : {}) }, dev);
}

// Owner: removes devices, or all of a person's devices, and changes the trip key (part 6).
export async function remove(dev, { devices = [], person } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await refresh(dev);
    if (!dev.owner) throw new Error('owner-only');   // only the owner's devices hold the recovery key's public half
    const m = await call(dev.api, 'members', {}, dev);
    const targets = person ? m.devices.filter(d => d.person === person).map(d => d.id) : devices;
    const v = m.keyVersion + 1, raw = concat(S.unb64(dev.keys[dev.keyVersion].tag), S.random(32));
    const keys = [{ version: v, holder: 'recovery', box: await sealKeys(dev.recoveryPub, v, raw) }];
    for (const d of m.devices) if (d.status === 'active' && !targets.includes(d.id)) keys.push({ version: v, holder: d.id, box: await sealKeys(d.pub, v, raw) });
    try {
      await call(dev.api, 'remove', person ? { person, keys } : { devices, keys }, dev);
      dev.keys[v] = unbundle(raw); dev.keyVersion = v;
      return v;
    } catch (e) { if (e.status !== 409) throw e; }
  }
  throw new Error('members-changed');
}
export const leave = dev => call(dev.api, 'leave', {}, dev);
// Owner: a new recovery code; the old one stops working. -> the new code
export async function changeRecovery(dev) {
  await refresh(dev);
  if (!dev.owner) throw new Error('owner-only');
  const rec = await S.makeRecovery(), pub = S.b64(rec.pub), keys = [];
  for (let v = 1; v <= dev.keyVersion; v++) keys.push({ version: v, holder: 'recovery', box: await sealKeys(pub, v, bundle(dev.keys[v])) });
  await call(dev.api, 'recovery-change', { recovery: { hash: await S.sha256(await S.recoveryProof(rec.code)), box: S.pack(rec.box), pub }, keys }, dev);
  dev.recoveryPub = pub;
  return rec.code;
}
export const deleteTrip = dev => call(dev.api, 'delete-trip', {}, dev);
export const cancelInvite = (dev, code) => S.sha256(S.cleanCode(code)).then(hash => call(dev.api, 'invite-cancel', { hash }, dev));

// Recovering access with the recovery code (part 6). -> { dev, recoveryCode } with a new code
export async function recover(api, text, deviceName, tripId = 'shared') {
  const proof = await S.recoveryProof(text), start = await call(api, 'recover/start', { proof });
  const pair = await S.openRecovery(text, S.unb64(start.pub), S.unpack(start.box));
  const dev = await newDevice(api, deviceName);
  for (const k of start.keys) dev.keys[k.version] = unbundle(await S.openSealed(pair, 'keys ' + k.version, S.unpack(k.box)));
  const v = start.keyVersion + 1, raw = concat(S.unb64(dev.keys[start.keyVersion].tag), S.random(32)), rec = await S.makeRecovery();
  Object.assign(dev, { keys: { ...dev.keys, [v]: unbundle(raw) }, keyVersion: v, owner: true, tripId, recoveryPub: S.b64(rec.pub), status: 'active' });
  const keys = [];
  for (let x = 1; x <= v; x++) for (const [holder, pub] of [[dev.id, dev.pub], ['recovery', dev.recoveryPub]]) keys.push({ version: x, holder, box: await sealKeys(pub, x, bundle(dev.keys[x])) });
  for (const o of start.others) keys.push({ version: v, holder: o.id, box: await sealKeys(o.pub, v, raw) });
  await call(api, 'recover/finish', { proof, device: deviceBody(dev, await encName(dev, deviceName)), recovery: { hash: await S.sha256(await S.recoveryProof(rec.code)), box: S.pack(rec.box), pub: dev.recoveryPub }, keys });
  await refresh(dev);
  return { dev, recoveryCode: rec.code };
}
