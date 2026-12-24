const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');

export function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function hmac(secret, text, hash = 'SHA-256') {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(text));
}
/** Twilio signs webhook posts: URL, then each form field name and value in name order. */
export async function fromTwilio(token, url, params, signature) {
  const text = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  return same(b64(await hmac(token, text, 'SHA-1')), signature ?? '');
}
/** A caller's storage key. The phone number itself is never stored. */
export const accountId = async (secret, phone) => hex(await hmac(secret, `account:${phone}`));

/** Short-lived signed value for the relay address and for web sign-in. */
export async function sign(secret, purpose, id, ttl, now = Date.now()) {
  const body = `${id}.${Math.floor(now / 1000) + ttl}`;
  return `${body}.${hex(await hmac(secret, `${purpose}:${body}`))}`;
}
export async function verify(secret, purpose, token, now = Date.now()) {
  const [id, exp, mac] = String(token ?? '').split('.');
  if (!mac || Number(exp) * 1000 < now) return null;
  return same(hex(await hmac(secret, `${purpose}:${id}.${exp}`)), mac) ? id : null;
}
export async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256));
}
