import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { Pin } from '../src/pin.js';
import { Agent } from '../src/agent.js';
import { TOOLS } from '../src/tools.js';
import { fromTwilio, sign, verify } from '../src/security.js';
import { bookPage, toCsv } from '../src/pages.js';

const sqlite = () => { const db = new DatabaseSync(':memory:'); return { exec: (q, ...a) => { const s = db.prepare(q); return /^SELECT/.test(q) ? s.all(...a) : (s.run(...a), []); } }; };
const ledger = () => new Ledger(sqlite(), '2027-07-10');
const paint = { book: 'property', date: '2027-07-05', description: 'paint', category: 'Property repairs and maintenance', amount_pounds: 42.1 };

test('a change needs a caller turn between read-back and confirm', () => {
  const l = ledger(); l.callerSpoke(); l.stage_entry(paint);
  assert.throws(() => l.confirm_staged(), /not answered/); assert.equal(l.all().length, 0);
  l.callerSpoke(); assert.deepEqual(l.confirm_staged(), { done: 'saved' });
  assert.throws(() => l.confirm_staged(), /nothing/);
  assert.equal(l.all()[0].pence, 4210);
  l.stage_removal({ id: 1 }); assert.throws(() => l.confirm_staged()); l.callerSpoke(); l.confirm_staged(); assert.equal(l.all().length, 0);
});
test('bad entries are refused', () => {
  const l = ledger();
  for (const bad of [{ category: 'Total rentt' }, { book: 'trade' }, { date: '2027-02-30' }, { date: '2027-07-11' }, { amount_pounds: 0 }, { amount_pounds: NaN }, { description: ' ' }]) assert.throws(() => l.stage_entry({ ...paint, ...bad }), undefined, JSON.stringify(bad));
});
test('duplicates are flagged and totals pick the right update', () => {
  const l = ledger(); l.callerSpoke(); l.stage_entry(paint); l.callerSpoke(); l.confirm_staged();
  assert.equal(l.stage_entry(paint).possible_duplicate, 'paint');
  assert.equal(l.update_totals({ book: 'property', update_number: 1 }).expenses, '42.10');
  assert.equal(l.update_totals({ book: 'property', update_number: null }).covers.to, '2027-10-05');
  assert.throws(() => l.update_totals({ book: 'trade', update_number: 9 }));
});
test('every tool has a ledger method', () => { for (const t of TOOLS) assert.equal(typeof ledger()[t.name], 'function', t.name); });
test('PIN locks after five wrong tries, even in parallel', async () => {
  const m = new Map(), p = new Pin({ get: (k) => structuredClone(m.get(k)), set: (k, v) => m.set(k, v) });
  assert.equal(await p.check('1234'), 'wrong');
  await p.create('1234'); await assert.rejects(p.create('9999'));
  assert.equal(await p.check('1234', 0), 'ok');
  const r = await Promise.all(Array.from({ length: 8 }, () => p.check('0000', 1000)));
  assert.equal(r.filter((x) => x === 'wrong').length, 5); assert.equal(await p.check('1234', 2000), 'locked');
  assert.equal(await p.check('1234', 1000 + 15 * 60e3), 'ok');
});
test('signed tokens: purpose, expiry and tampering', async () => {
  const t = await sign('s', 'web', 'abc', 60, 0);
  assert.equal(await verify('s', 'web', t, 1000), 'abc');
  for (const v of [verify('s', 'relay', t, 1000), verify('s', 'web', t, 61000), verify('s', 'web', t.replace('abc', 'abd'), 1000), verify('s', 'web', undefined)]) assert.equal(await v, null);
});
test('Twilio signature matches the documented example', async () => {
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675310', Digits: '1234', From: '+14158675310', To: '+18005551212' };
  assert.ok(await fromTwilio('12345', 'https://example.com/myapp.php?foo=1&bar=2', params, 'L/OH5YylLD5NRKLltdqwSvS0BnU='));
  assert.ok(!await fromTwilio('12345', 'https://example.com/myapp.php?foo=1&bar=2', { ...params, From: '+1' }, 'L/OH5YylLD5NRKLltdqwSvS0BnU='));
});
test('pages escape text and CSV disarms formulas', () => {
  const e = [{ book: 'trade', date: '2027-05-01', description: '=HYPERLINK("x")<b>', category: 'Turnover', pence: 100 }];
  assert.ok(!bookPage(e, '2027-05-02').includes('<b>')); assert.match(toCsv(e), /"'=HYPERLINK\(""x""\)<b>"/);
});

const text = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const call = (name, input, id = 't1') => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] });
/** Stands in for the model: replays scripted replies and records each request. */
function scripted(replies) {
  const requests = [];
  return { requests, client: { beta: { messages: { stream(req, { signal }) {
    requests.push(structuredClone(req)); const r = replies.shift(); let on;
    return { on: (_, f) => { on = f; }, async finalMessage() {
      if (r instanceof Error) throw r;
      for (const b of r.content) if (b.type === 'text') for (const w of b.text.split(/(?<= )/)) { await new Promise((ok) => setTimeout(ok, 1)); if (signal.aborted) throw new Error('aborted'); on(w); }
      return r; } };
  } } } } };
}
const agent = (replies, said = []) => { const s = scripted(replies), l = ledger(); return { ...s, l, said, a: new Agent({ client: s.client, ledger: l, today: l.today, returning: false, say: (t, last) => said.push([t, last]), maxTurns: 5 }) }; };

test('conversation: stage, read back, yes, saved', async () => {
  const { a, l, requests, said } = agent([call('stage_entry', paint), text('Is that right?'), call('confirm_staged', {}), text('Saved.')]);
  await a.heard('forty two pounds ten of paint'); assert.equal(l.all().length, 0);
  await a.heard('yes'); assert.equal(l.all().length, 1);
  assert.equal(said.map((x) => x[0]).join(''), 'Is that right?Saved.'); assert.equal(said.filter((x) => x[1]).length, 2);
  for (let i = 1; i < requests.length; i++) assert.deepEqual(requests[i].messages.slice(0, requests[i - 1].messages.length), requests[i - 1].messages, 'history only grows');
});
test('model confirming in the same turn is refused by the ledger', async () => {
  const { a, l, requests } = agent([call('stage_entry', paint), call('confirm_staged', {}, 't2'), text('Is that right?')]);
  await a.heard('paint'); assert.equal(l.all().length, 0); assert.equal(requests[2].messages.at(-1).content[0].is_error, true);
});
test('interruption keeps what was heard and carries on', async () => {
  const { a, requests } = agent([text('one two three four five six seven eight nine ten eleven twelve'), text('Sure.')]);
  const first = a.heard('hello'); await new Promise((ok) => setTimeout(ok, 6)); a.interrupted('one two'); await first; await a.heard('stop');
  const m = requests[1].messages; assert.equal(m[1].role, 'assistant'); assert.match(m.at(-1).content, /last thing they heard was: "one two"\]\nstop/);
});
test('a failed request apologises, a truncated tool call never runs, long calls end', async () => {
  const { a, l, said } = agent([new Error('503'), { ...call('stage_entry', paint), stop_reason: 'max_tokens' }]);
  await a.heard('x'); await a.heard('y'); assert.equal(said.filter((s) => /trouble/.test(s[0])).length, 2); assert.equal(l.staged, null);
  a.turns = 5; assert.equal(await a.heard('z'), 'end');
});
