// Encryption for shared trips (design/server.md part 2). No screen code; only the browser's built-in crypto:
// ECDH P-256, HKDF-SHA-256, AES-256-GCM, HMAC-SHA-256 and SHA-256. The first three passed on both phones (phone-test).
const EC = { name: 'ECDH', namedCurve: 'P-256' };
export const bytes = text => new TextEncoder().encode(text);
const text = data => new TextDecoder().decode(data);
const subtle = () => { if (!globalThis.crypto?.subtle) throw new Error('crypto.subtle is missing'); return crypto.subtle; };
export const random = n => crypto.getRandomValues(new Uint8Array(n));

// base64url, without padding
export const b64 = data => { const d = new Uint8Array(data); let s = ''; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
// A box of byte arrays <-> one base64url string, for sending and storing
export const pack = box => b64(bytes(JSON.stringify(Object.fromEntries(Object.entries(box).map(([k, v]) => [k, v instanceof Uint8Array ? b64(v) : v])))));
export const unpack = (s, binary = ['salt', 'iv', 'data', 'from']) => Object.fromEntries(Object.entries(JSON.parse(text(unb64(s)))).map(([k, v]) => [k, binary.includes(k) ? unb64(v) : v]));

// 32 characters with no I, L, O or U, so codes are easier to read and copy by hand.
export const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const randomCode = n => [...random(n)].map(b => LETTERS[b & 31]).join('');
export const cleanCode = s => s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
export const sha256 = async s => [...new Uint8Array(await subtle().digest('SHA-256', typeof s === 'string' ? bytes(s) : s))].map(b => b.toString(16).padStart(2, '0')).join('');

async function aesKey(secret, salt, purpose, use) {
  const base = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: bytes(purpose) }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}
// Encrypts data with a secret. The purpose is bound in, so a box can't be reused for something else.
export async function lock(secret, purpose, data) {
  const salt = random(16), iv = random(12);
  return { salt, iv, data: new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: bytes(purpose) }, await aesKey(secret, salt, purpose, 'encrypt'), data)) };
}
export const unlock = async (secret, purpose, box) =>
  new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: box.iv, additionalData: bytes(purpose) }, await aesKey(secret, box.salt, purpose, 'decrypt'), box.data));

// A device's key pair. The private key can be used and saved, but the browser won't export it.
export const makeDevice = () => subtle().generateKey(EC, false, ['deriveBits']);
export const publicBytes = async key => new Uint8Array(await subtle().exportKey('raw', key));
const importPublic = raw => subtle().importKey('raw', raw, EC, true, []);
const join = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
const shared = async (privateKey, publicKey) => new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));

// Encrypts a secret so that only the holder of the matching private key can open it.
export async function sealFor(publicRaw, purpose, secret) {
  const once = await subtle().generateKey(EC, false, ['deriveBits']), from = await publicBytes(once.publicKey);
  const box = await lock(join(await shared(once.privateKey, await importPublic(publicRaw)), join(from, publicRaw)), 'tracom seal ' + purpose, secret);
  return { from, ...box };
}
export const openSealed = async (pair, purpose, box) =>
  unlock(join(await shared(pair.privateKey, await importPublic(box.from)), join(box.from, await publicBytes(pair.publicKey))), 'tracom seal ' + purpose, box);

// Item labels: the server sees a tag, not the item's list or id. The tag key never changes, so labels stay the same.
export async function tagOf(tagKey, key) {
  const k = await subtle().importKey('raw', tagKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(new Uint8Array(await subtle().sign('HMAC', k, bytes(key))).slice(0, 24));
}

// Recovery: the code (36 characters, 180 random bits) unlocks a private key. New trip keys are sealed with
// the public key, so the code isn't needed when the trip key changes. A hash made from the code lets the server check it.
const RECOVERY = 'tracom recovery';
export async function makeRecovery() {
  const code = randomCode(36), pair = await subtle().generateKey(EC, true, ['deriveBits']);
  const privateRaw = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  return { code, pub: await publicBytes(pair.publicKey), box: await lock(bytes(code), RECOVERY, privateRaw) };
}
export async function openRecovery(code, publicRaw, box) {
  const privateRaw = await unlock(bytes(cleanCode(code)), RECOVERY, box);
  return { privateKey: await subtle().importKey('pkcs8', privateRaw, EC, false, ['deriveBits']), publicKey: await importPublic(publicRaw) };
}
export async function recoveryProof(code) {
  const base = await subtle().importKey('raw', bytes(cleanCode(code)), 'HKDF', false, ['deriveBits']);
  return b64(new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: bytes('tracom'), info: bytes('tracom recovery proof') }, base, 256)));
}

// Join codes: 60 random characters, then 4 that show whether it was copied correctly.
async function checkLetters(body) {
  const hash = new Uint8Array(await subtle().digest('SHA-256', bytes('tracom join ' + body)));
  return [...hash.slice(0, 4)].map(b => LETTERS[b & 31]).join('');
}
export async function makeJoinCode() { const body = randomCode(60); return body + await checkLetters(body); }
export async function joinCodeOk(s) {
  const code = cleanCode(s);
  return code.length === 64 && code.slice(60) === await checkLetters(code.slice(0, 60));
}
// The 6 digits both screens show while a device waits for approval
export async function compareCode(code, publicRaw) {
  const h = new Uint8Array(await subtle().digest('SHA-256', join(bytes('tracom compare ' + cleanCode(code)), publicRaw)));
  const n = ((h[0] << 16) | (h[1] << 8) | h[2]) % 1e6;
  return String(n).padStart(6, '0').replace(/^(\d{3})/, '$1 ');
}
