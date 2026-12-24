import { hashPin, same } from './security.js';

const TRIES = 5, LOCK_MS = 15 * 60 * 1000;

/** PIN for one account. `store` has get(key) and set(key, value). */
export class Pin {
  constructor(store) { this.store = store; }
  exists() { return Boolean(this.store.get('pin')); }
  async create(pin) {
    if (this.exists()) throw new Error('a PIN is already set');
    const salt = crypto.randomUUID();
    const hash = await hashPin(pin, salt);
    if (this.exists()) throw new Error('a PIN is already set');
    this.store.set('pin', { salt, hash });
  }
  /** 'ok' | 'wrong' | 'locked'. The try is counted before the slow hash, so parallel guesses can't dodge the limit. */
  async check(pin, now = Date.now()) {
    const saved = this.store.get('pin');
    if (!saved) return 'wrong';
    const t = this.store.get('tries') ?? { count: 0, since: now };
    if (t.count >= TRIES) { if (now - t.since < LOCK_MS) return 'locked'; t.count = 0; }
    this.store.set('tries', { count: t.count + 1, since: now });
    if (!same(await hashPin(pin, saved.salt), saved.hash)) return 'wrong';
    this.store.set('tries', { count: 0, since: now });
    return 'ok';
  }
}
