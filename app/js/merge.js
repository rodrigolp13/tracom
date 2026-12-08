// Sync rules for the shared trip, as approved in design/sync-rules.md (parts 1–6).
// Pure logic: no DOM, storage, network or encryption, so it runs in the gjs tests.
//
// A trip is split into items. Each item has a key: 'trip' (the details), 'order' (the guide's block order),
// 'currencies/CODE', or 'LIST/ID' for every other list. The server keeps one entry per key:
//   { key, seq, by, at, f, value }            value = the item, or null once deleted (then `old` is its last value)
//   { key, seq, by, at, f, versions, kind }   two or more versions waiting for someone to choose
// The phone keeps `state` = { gen, lastSeq, base: { key: entry }, forced: { key: change } }.
// base is the server's last known entry for each key; forced holds what must be sent even though base already has
// versions: { chosen } after this phone chose one (it then sends its current version of the item, including later
// edits), or { versions } this phone found. Everything else to send is the difference between base and the trip.
import { cleanTrip, photoIds, travellerInUse, SHARED } from './core.js';

// 2 (TRACOM 1.5): places have an address, bookings a place, activities a saved route. Older phones pause and ask to update.
export const FORMAT = 3;
export const LISTS = ['currencies', 'units', 'travellers', 'categories', 'stages', 'places', 'lines', 'expenses', 'repayments', 'plans', 'bookings', 'checklist', 'guide'];
const DETAILS = ['name', 'destination', 'start', 'end', 'lang', 'currency', 'budget', 'cover'];
// Fields that change together (4.1). Any other field is on its own.
const LINKED = {
  trip: [['start', 'end']],
  expenses: [['amount', 'planned', 'currency', 'rate', 'status', 'payerId', 'split']],
  repayments: [['date', 'from', 'to', 'amount']],
  stages: [['start', 'end']], bookings: [['start', 'end']], places: [['lat', 'lng']], plans: [['date', 'time']], currencies: [['code', 'rate']],
};

// Fields added in 1.5 count as equal to their empty value when missing, so items saved by 1.4 don't all look edited.
const ADDED = { address: '', placeId: '', route: null, icon: '' };
const canon = v => JSON.stringify(v ?? null, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).filter(y => !(y in ADDED && x[y] === ADDED[y])).sort().map(y => [y, x[y]])) : x);
export const same = (a, b) => canon(a) === canon(b);
const listOf = key => key.split('/')[0];
const setItem = (items, key, value) => { if (value == null) items.delete(key); else items.set(key, value); };

// ---------- trip <-> items ----------
export function split(trip) {
  const items = new Map([['trip', Object.fromEntries(DETAILS.map(f => [f, trip[f]]))], ['order', trip.guide.map(b => b.id)]]);
  for (const list of LISTS) for (const r of trip[list]) items.set(list === 'currencies' ? 'currencies/' + r.code : `${list}/${r.id}`, list === 'currencies' ? { code: r.code, rate: r.rate } : r);
  return items;
}

// Rebuilds a trip from items. Device-only fields (id, rev, updated, backedUp, sample) come from `local`.
// Lists keep this phone's order; new items go at the end (4.4). The guide follows the 'order' item.
export function join(items, local) {
  const t = { ...local, ...items.get('trip') };
  for (const list of LISTS) {
    const here = new Map(local[list].map(r => [list === 'currencies' ? r.code : r.id, r]));
    const ids = [...here.keys()];
    for (const k of items.keys()) if (listOf(k) === list && !here.has(k.slice(list.length + 1))) ids.push(k.slice(list.length + 1));
    t[list] = ids.filter(id => items.has(`${list}/${id}`))
      .map(id => list === 'currencies' ? { id: here.get(id)?.id ?? id, ...items.get('currencies/' + id) } : items.get(`${list}/${id}`));
  }
  t.currencies = t.currencies.filter(c => c.code !== t.currency);   // as cleanTrip does
  const order = items.get('order') ?? [];
  t.guide = [...order.map(id => t.guide.find(b => b.id === id)).filter(Boolean), ...t.guide.filter(b => !order.includes(b.id))];
  return t;
}

// -> Map(group name -> value), e.g. for an expense 'amount+planned+…' -> [12000, null, …]. Used for merging and for highlighting differences.
export function groups(key, value) {
  const linked = LINKED[listOf(key)] ?? [], out = new Map(), seen = new Set();
  for (const f of Object.keys(value ?? {})) {
    if (seen.has(f) || f === 'id') continue;
    const g = linked.find(x => x.includes(f)) ?? [f];
    g.forEach(x => seen.add(x));
    out.set(g.join('+'), g.map(x => value[x] ?? null));
  }
  return out;
}

// Three-way merge of one item (4.1, 4.2). -> { value } or null when someone has to choose.
function mergeItem(key, b, l, r) {
  if (same(l, r) || same(r, b)) return { value: l };
  if (same(l, b)) return { value: r };
  if (key === 'order') return { value: l, other: r };   // both reordered: this phone's order reaches the server last
  if (!b || !l || !r) return null;                       // deleted on one side and changed on the other
  const out = { ...l }, gl = groups(key, l), gr = groups(key, r), gb = groups(key, b);
  for (const g of new Set([...gl.keys(), ...gr.keys()])) {
    if (same(gl.get(g), gr.get(g)) || same(gr.get(g), gb.get(g))) continue;
    if (!same(gl.get(g), gb.get(g))) return null;
    g.split('+').forEach(f => { out[f] = r[f]; });
  }
  return { value: out };
}

// Guide order: drop deleted blocks; put a block missing from the order after the block before it in the other order.
function fixOrder(order, other, present) {
  const out = order.filter(id => present.has(id));
  for (const id of [...other, ...present]) {
    if (!present.has(id) || out.includes(id)) continue;
    const before = other.slice(0, Math.max(0, other.indexOf(id))).reverse().find(x => out.includes(x));
    out.splice(before ? out.indexOf(before) + 1 : out.length, 0, id);
  }
  return out;
}

// What this phone shows while versions wait for a choice (4.5): its own version, but a traveller always stays.
const shown = (key, c, me) => listOf(key) === 'travellers' ? c.versions.find(v => v.value)?.value : (c.versions.find(v => v.by === me) ?? c.versions[0]).value;

// ---------- receiving ----------
// pull = { gen, entries } from the server, entries in sequence order. me = this device. now = this phone's clock (shown only).
// -> { state, trip, status } with status '' | 'replaced' | 'update' (newer format: nothing applied) | 'bad' (failed the checks: nothing applied; `failed` lists the items)
export function receive(state, trip, pull, me, now = Date.now()) {
  if (pull.entries.some(e => (e.f ?? 1) > FORMAT)) return { state, trip, status: 'update' };
  let prev = state.base, forced = { ...state.forced }, local = split(trip), status = '', start = trip;
  if (pull.gen !== state.gen) {   // the owner replaced the trip from a backup: unsent changes are dropped (part 6)
    if (state.gen) status = 'replaced';
    prev = {}; forced = {}; local = new Map();
    start = { ...trip, ...Object.fromEntries(LISTS.map(l => [l, []])) };
  }
  const base = { ...prev }, merged = new Map(local);
  let otherOrder = null;
  for (const e of pull.entries) {
    const b = prev[e.key];
    if (b && b.seq >= e.seq) continue;   // already known, e.g. this phone's own upload
    base[e.key] = e;
    const mine = local.get(e.key) ?? null;
    const f = forced[e.key];
    delete forced[e.key];   // versions this phone found earlier are found again against the newer entry
    if (b?.versions) {      // someone chose first (4.6). Edits this phone made after its own choice are merged into theirs.
      const edited = f && 'chosen' in f && !same(mine, f.chosen);
      if (!edited) { setItem(merged, e.key, e.versions ? shown(e.key, e, me) : e.value); continue; }
      if (e.versions) {   // another version was added meanwhile: this phone's edited one joins them
        if (!e.versions.some(v => same(v.value, mine))) forced[e.key] = { versions: [...e.versions, { by: me, at: now, value: mine }], kind: e.kind };
        setItem(merged, e.key, shown(e.key, forced[e.key] ?? e, me));
        continue;
      }
      const m = mergeItem(e.key, f.chosen, mine, e.value);
      if (m) { setItem(merged, e.key, m.value); continue; }
      forced[e.key] = { versions: [{ by: e.by, at: e.at, value: e.value }, { by: me, at: now, value: mine }] };
      setItem(merged, e.key, shown(e.key, forced[e.key], me));
      continue;
    }
    const changed = !same(mine, b?.value);
    if (e.versions) {
      if (changed && !e.versions.some(v => same(v.value, mine))) forced[e.key] = { versions: [...e.versions, { by: me, at: now, value: mine }], kind: e.kind };
      setItem(merged, e.key, shown(e.key, forced[e.key] ?? e, me));
      continue;
    }
    if (!changed) { setItem(merged, e.key, e.value); continue; }
    const m = mergeItem(e.key, b?.value ?? null, mine, e.value);
    if (m) { setItem(merged, e.key, m.value); if (m.other) otherOrder = m.other; continue; }
    forced[e.key] = { versions: [{ by: e.by, at: e.at, value: e.value }, { by: me, at: now, value: mine }] };
    setItem(merged, e.key, shown(e.key, forced[e.key], me));
  }
  const present = new Set([...merged.keys()].filter(k => listOf(k) === 'guide').map(k => k.slice(6)));
  merged.set('order', fixOrder(merged.get('order') ?? [], otherOrder ?? base.order?.value ?? [], present));

  // Links between items (4.3)
  let t = join(merged, start);
  const people = new Set(t.travellers.map(p => p.id));
  const used = new Set([...t.expenses.flatMap(e => [e.payerId, ...e.split.people]), ...t.repayments.flatMap(r => [r.from, r.to])]);
  const gone = Object.keys(prev).filter(k => listOf(k) === 'travellers' && prev[k].value && !merged.has(k) && !(k in forced) && !base[k].versions).map(k => k.slice(11));
  for (const id of new Set([...used].filter(x => x && x !== SHARED && !people.has(x)).concat(t.travellers.length ? [] : gone))) {
    const k = 'travellers/' + id, e = base[k], kept = e?.versions?.find(v => v.value);
    const value = e?.value ?? e?.old ?? kept?.value ?? prev[k]?.value;
    if (!value) continue;
    const mineDeleted = !(e && !e.versions && !e.value);   // unless the server's entry is a deletion, this phone deleted it (or chose to)
    const other = { by: kept?.by ?? e?.by ?? me, at: kept?.at ?? e?.at ?? now };
    forced[k] = { kind: 'traveller', versions: mineDeleted ? [{ by: me, at: now, value: null }, { ...other, value }] : [{ by: e.by, at: e.at, value: null }, { by: me, at: now, value }] };
    merged.set(k, value);
  }
  t = join(merged, start);
  const units = new Set(t.units.map(u => u.id)), places = new Set(t.places.map(p => p.id));
  for (const p of t.travellers) if (p.unitId && !units.has(p.unitId)) merged.set('travellers/' + p.id, { ...p, unitId: '' });
  for (const p of t.plans) if (p.placeId && !places.has(p.placeId)) merged.set('plans/' + p.id, { ...p, placeId: '' });
  for (const b of t.bookings) if (b.placeId && !places.has(b.placeId)) merged.set('bookings/' + b.id, { ...b, placeId: '' });
  t = join(merged, start);

  const clean = cleanTrip(t);
  if (!clean || !same(clean, t)) {   // say which items failed, for the sync details
    const c = clean ? split(clean) : new Map(), all = split(t);
    return { state, trip, status: 'bad', failed: clean ? [...new Set([...all.keys(), ...c.keys()])].filter(k => !same(all.get(k), c.get(k))) : ['trip'] };
  }
  t = clean;   // fills fields an older version left out
  const lastSeq = Math.max(pull.gen !== state.gen ? 0 : state.lastSeq, ...pull.entries.map(e => e.seq));
  return { state: { gen: pull.gen, lastSeq, base, forced }, trip: t, status };
}

// ---------- sending ----------
// -> [{ key, baseSeq, value, old? } | { key, baseSeq, versions, kind? }]. The server accepts all of them or none.
export function pending(state, trip) {
  const now = split(trip), out = [];
  for (const k of new Set([...Object.keys(state.base), ...now.keys(), ...Object.keys(state.forced)])) {
    const b = state.base[k], baseSeq = b?.seq ?? 0;
    const f = state.forced[k], v = now.get(k) ?? null;
    if (f?.versions) { out.push({ key: k, baseSeq, versions: f.versions, ...(f.kind ? { kind: f.kind } : {}) }); continue; }
    if (b?.versions && !f) continue;   // waiting for a choice: edits to it aren't sent
    const old = b?.versions ? b.versions.find(x => x.value)?.value ?? null : b?.value ?? null;
    if (f || !same(v, old)) out.push(v ? { key: k, baseSeq, value: v } : { key: k, baseSeq, value: null, old });
  }
  return out;
}

// After the server accepted a batch: its entries become the new base.
export function acknowledge(state, entries) {
  const base = { ...state.base }, forced = { ...state.forced };
  for (const e of entries) { base[e.key] = e; delete forced[e.key]; }
  return { ...state, base, forced };
}

// ---------- choosing (4.5, 4.6) ----------
export function conflicts(state) {
  const out = {};
  for (const [k, e] of Object.entries(state.base)) if (e.versions && !(k in state.forced)) out[k] = e;
  for (const [k, f] of Object.entries(state.forced)) if (f.versions) out[k] = { ...f, key: k };
  return out;
}

// A traveller can only be deleted once nothing uses them and someone else is left (as overview.js already requires),
// and an expense or repayment version can only be chosen while every traveller it uses is still in the trip.
export function canChoose(trip, key, c, i) {
  const v = c.versions[i].value, list = listOf(key), people = new Set(trip.travellers.map(p => p.id));
  if (list === 'travellers' && !v) return !travellerInUse(trip, key.slice(11)) && trip.travellers.length > 1;
  if (list === 'expenses' && v) return [v.payerId, ...v.split.people].every(x => !x || x === SHARED || people.has(x));
  if (list === 'repayments' && v) return people.has(v.from) && people.has(v.to);
  return true;
}

// -> { state, trip } with version i chosen, or null when that choice isn't allowed yet.
export function choose(state, trip, key, i) {
  const c = conflicts(state)[key];
  if (!c || !canChoose(trip, key, c, i)) return null;
  const value = c.versions[i].value ?? null, items = split(trip);
  setItem(items, key, value);
  return { state: { ...state, forced: { ...state.forced, [key]: { chosen: value } } }, trip: join(items, trip) };
}

// Balances leave out expenses and repayments with versions to choose, and those using a disputed traveller (4.5).
export function forBalances(trip, state) {
  const open = conflicts(state), people = new Set(Object.keys(open).filter(k => listOf(k) === 'travellers' && open[k].versions.some(v => !v.value)).map(k => k.slice(11)));
  return {
    ...trip,
    expenses: trip.expenses.filter(e => !open['expenses/' + e.id] && !people.has(e.payerId) && !e.split.people.some(p => people.has(p))),
    repayments: trip.repayments.filter(r => !open['repayments/' + r.id] && !people.has(r.from) && !people.has(r.to)),
  };
}

// Photos to keep on the phone and the server: the trip's, plus those in versions waiting for a choice (part 5).
export function photosInUse(trip, state) {
  const out = new Set(photoIds(trip));
  for (const c of Object.values(conflicts(state))) for (const v of c.versions) {
    if (v.value?.cover) out.add(v.value.cover);
    if (v.value?.type === 'photo' && v.value.photoId) out.add(v.value.photoId);
  }
  return out;
}
