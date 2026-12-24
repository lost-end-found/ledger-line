import { DurableObject } from 'cloudflare:workers';
import Anthropic from '@anthropic-ai/sdk';
import { Agent } from './agent.js';
import { Ledger } from './ledger.js';
import { Pin } from './pin.js';
import { accountId, fromTwilio, sign, verify } from './security.js';
import { bookPage, loginPage, toCsv } from './pages.js';

const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const xml = (body) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { 'content-type': 'text/xml' } });
const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'referrer-policy': 'no-referrer', ...headers } });
const account = (env, id) => env.ACCOUNT.get(env.ACCOUNT.idFromName(id));
const ukNumber = (text) => { const t = text.replace(/[^\d+]/g, ''); return t.startsWith('+') ? t : t.startsWith('00') ? '+' + t.slice(2) : t.startsWith('0') ? '+44' + t.slice(1) : '+' + t; };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const secret = env.LINK_SECRET;
    if (!secret) return new Response('LINK_SECRET is not set', { status: 500 });

    if (url.pathname === '/voice' && request.method === 'POST') {
      const params = Object.fromEntries(await request.formData());
      if (!await fromTwilio(env.TWILIO_AUTH_TOKEN, `https://${url.host}${url.pathname}`, params, request.headers.get('x-twilio-signature'))) return new Response('Forbidden', { status: 403 });
      if (!/^\+\d{7,15}$/.test(params.From ?? '')) return xml('<Say language="en-GB">Please call again with your number showing, so we can find your records. Goodbye.</Say>');
      if (!await env.METER.get(env.METER.idFromName('calls')).allow(londonToday(), Number(env.MAX_CALLS_PER_DAY))) return xml('<Say language="en-GB">The line is full for today. Please try again tomorrow.</Say>');
      const id = await accountId(secret, params.From);
      const token = await sign(secret, 'relay', id, 120);
      return xml(`<Connect><ConversationRelay url="wss://${url.host}/relay/${token}" language="en-GB" dtmfDetection="true" hints="Making Tax Digital, HMRC, letting agent, ground rent, invoice" /></Connect>`);
    }
    if (url.pathname.startsWith('/relay/')) {
      const id = await verify(secret, 'relay', url.pathname.slice(7));
      if (!id) return new Response('Forbidden', { status: 403 });
      if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      return account(env, id).fetch(request);
    }
    if (url.pathname === '/' && request.method === 'GET') return html(loginPage());
    if (url.pathname === '/' && request.method === 'POST') {
      if ((request.headers.get('origin') ?? url.origin) !== url.origin) return new Response('Forbidden', { status: 403 });
      const form = await request.formData();
      const id = await accountId(secret, ukNumber(String(form.get('phone') ?? '')));
      const result = await account(env, id).signIn(String(form.get('pin') ?? ''));
      if (result !== 'ok') return html(loginPage(result === 'locked' ? 'Too many tries. Wait 15 minutes, then try again.' : 'That number and PIN do not match.'), 401);
      return new Response(null, { status: 303, headers: { location: '/book', 'set-cookie': `book=${await sign(secret, 'web', id, 1800)}; Path=/; Max-Age=1800; HttpOnly; Secure; SameSite=Strict` } });
    }
    if (url.pathname === '/book' || url.pathname === '/book.csv') {
      const id = await verify(secret, 'web', /(?:^|;\s*)book=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1]);
      if (!id) return Response.redirect(`${url.origin}/`, 303);
      const entries = await account(env, id).entries();
      if (url.pathname === '/book') return html(bookPage(entries, londonToday()));
      return new Response(toCsv(entries), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="ledger-line.csv"', 'cache-control': 'no-store' } });
    }
    return new Response('Not found', { status: 404 });
  },
};

/** Counts calls so a public number can't run up an unlimited bill. */
export class Meter extends DurableObject {
  async allow(day, limit) {
    const m = (await this.ctx.storage.get('m')) ?? {};
    const count = m.day === day ? m.count : 0;
    if (count >= limit) return false;
    await this.ctx.storage.put('m', { day, count: count + 1 });
    return true;
  }
}

/** One caller: their PIN, their records and any call in progress. */
export class Account extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.pin = new Pin({
      get: (k) => { const r = [...this.sql.exec('SELECT value FROM settings WHERE key = ?', k)][0]; return r && JSON.parse(r.value); },
      set: (k, v) => { this.sql.exec('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', k, JSON.stringify(v)); },
    });
  }
  signIn(pin) { return this.pin.check(pin); }
  entries() { return new Ledger(this.sql, londonToday()).all(); }

  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const call = new Call(server, this);
    server.addEventListener('message', (e) => this.ctx.waitUntil(call.receive(e.data)));
    server.addEventListener('close', () => call.agent?.interrupted(''));
    return new Response(null, { status: 101, webSocket: client });
  }
}

class Call {
  constructor(socket, acct) { this.socket = socket; this.acct = acct; this.digits = ''; this.first = null; this.busy = false; this.agent = null; }
  send(message) { try { this.socket.send(JSON.stringify(message)); } catch { /* the caller has hung up */ } }
  say(text, last = true) { this.send({ type: 'text', token: text, last, lang: 'en-GB' }); }
  end() { this.send({ type: 'end' }); }

  async receive(data) {
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'setup') {
      this.returning = this.acct.pin.exists();
      return this.say(this.returning ? 'Welcome back to Ledger Line. Please key in your four digit PIN.' : 'Welcome to Ledger Line. I am an automated assistant that keeps your tax records by phone. First, choose a four digit PIN and key it in.');
    }
    if (!this.agent) {
      if (m.type === 'dtmf') return this.key(m.digit);
      if (m.type === 'prompt' && m.last !== false) return this.say('Please use the keypad for your PIN, so nobody nearby hears it.');
      return;
    }
    if (m.type === 'interrupt') return this.agent.interrupted(m.utteranceUntilInterrupt);
    if (m.type === 'prompt' && m.last !== false && m.voicePrompt?.trim()) { if (await this.agent.heard(m.voicePrompt.trim()) === 'end') this.end(); }
  }

  async key(digit) {
    if (this.busy || !/^\d$/.test(digit)) return;
    this.digits += digit;
    if (this.digits.length < 4) return;
    const pin = this.digits; this.digits = ''; this.busy = true;
    try {
      if (!this.returning) {
        if (!this.first) { this.first = pin; return this.say('Thank you. Key it in once more to check.'); }
        if (this.first !== pin) { this.first = null; return this.say('Those did not match. Please choose a four digit PIN again.'); }
        await this.acct.pin.create(pin);
        return this.start('You are all set. Tell me about a sale, some rent or a cost, and I will write it down. What would you like to record?');
      }
      const result = await this.acct.pin.check(pin);
      if (result === 'locked') { this.say('There have been too many wrong PINs. Please try again in fifteen minutes. Goodbye.'); return this.end(); }
      if (result === 'wrong') return this.say('That PIN is not right. Please try again.');
      return this.start('Thank you. What would you like to record or check?');
    } finally { this.busy = false; }
  }

  start(greeting) {
    const today = londonToday(), env = this.acct.env;
    this.agent = new Agent({
      client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL, timeout: 20000, maxRetries: 1 }),
      ledger: new Ledger(this.acct.sql, today), today, returning: this.returning, maxTurns: Number(env.MAX_TURNS_PER_CALL),
      say: (t, last) => this.say(t, last), log: (...a) => console.error(...a),
    });
    this.say(greeting);
  }
}
