// Small shared helpers. Everything here runs on Cloudflare Workers and on Node 22.
const enc = new TextEncoder();

export const now = () => Date.now();
export const HOUR = 3600000;
export const DAY = 24 * HOUR;
const BAGHDAD = 3 * HOUR; // Iraq is UTC+3 all year (no daylight saving)

export function monthKey(ts) { return new Date(ts + BAGHDAD).toISOString().slice(0, 7); }
export function localParts(ts) { const d = new Date(ts + BAGHDAD); return { day: d.getUTCDay(), hour: d.getUTCHours() }; }

export function b64url(bytes) {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
export function randomId(bytes = 16) { return b64url(crypto.getRandomValues(new Uint8Array(bytes))); }

const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function inviteCode(len = 8) {
  const r = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(r, x => CODE_CH[x % CODE_CH.length]).join('');
}
export function otpCode() { const r = crypto.getRandomValues(new Uint32Array(1))[0]; return String(r % 1000000).padStart(6, '0'); }

export async function sha256(text) { return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))); }
async function hmacKey(secret) { return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
export async function hmac(secret, text) { return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(text)))); }
export async function hmacVerify(secret, text, sig) {
  try { return await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(sig), enc.encode(text)); } catch { return false; }
}
// constant-time compare for strings we made ourselves
export function sameText(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }

// Iraqi mobile numbers only: 07xxxxxxxxx, 9647xxxxxxxxx, +9647xxxxxxxxx  ->  +9647xxxxxxxxx
export function normPhone(p) {
  const d = String(p || '').replace(/[\s-]/g, '');
  const m = d.match(/^(?:\+?964|0)(7\d{9})$/);
  return m ? '+964' + m[1] : null;
}

export function distM(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
export const fail = (status, code, message) => { throw new ApiError(status, code, message); };

export function text(v, { min = 1, max = 100, field = 'value' } = {}) {
  if (typeof v !== 'string') fail(400, 'bad_input', field + ' must be text');
  const t = v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim();
  if (t.length < min || t.length > max) fail(400, 'bad_input', field + ' length');
  return t;
}
export function int(v, { min = 0, max = Number.MAX_SAFE_INTEGER, field = 'value' } = {}) {
  if (!Number.isInteger(v) || v < min || v > max) fail(400, 'bad_input', field + ' must be a whole number');
  return v;
}
export function oneOf(v, list, field = 'value') { if (!list.includes(v)) fail(400, 'bad_input', field); return v; }
export function num(v, { min = -1e9, max = 1e9, field = 'value' } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(400, 'bad_input', field);
  return v;
}
