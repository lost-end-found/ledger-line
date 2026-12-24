// Whole call against a local worker with a stand-in model server. Run: node test/e2e.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 8799, MODEL = 8798, TOKEN = 'test-auth-token', base = `http://127.0.0.1:${PORT}`;
const replies = [
  [{ type: 'tool_use', id: 'a', name: 'stage_entry', input: { book: 'property', date: '2026-12-20', description: 'boiler repair', category: 'Property repairs and maintenance', amount_pounds: 180 } }],
  [{ type: 'text', text: 'One hundred and eighty pounds for a boiler repair. Is that right?' }],
  [{ type: 'tool_use', id: 'b', name: 'confirm_staged', input: {} }], [{ type: 'text', text: 'Saved.' }]];
const model = createServer((req, res) => {
  req.resume(); const content = replies.shift(); const ev = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  ev({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'stand-in', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  content.forEach((b, index) => {
    ev({ type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } });
    ev({ type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    ev({ type: 'content_block_stop', index });
  });
  ev({ type: 'message_delta', delta: { stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }); ev({ type: 'message_stop' }); res.end();
}).listen(MODEL);
const vars = { ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: `http://127.0.0.1:${MODEL}`, TWILIO_AUTH_TOKEN: TOKEN, LINK_SECRET: 'local' };
const dev = spawn('node', ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', PORT, '--ip', '127.0.0.1', '--persist-to', `/tmp/ll-${Date.now()}`, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
let log = ''; dev.stdout.on('data', (d) => { log += d; }); dev.stderr.on('data', (d) => { log += d; });
try {
  for (let i = 0; i < 60 && !await fetch(base).then((r) => r.ok, () => false); i++) await new Promise((r) => setTimeout(r, 500));
  const form = { From: '+447700900123', CallSid: 'CA1' };
  const post = (sig) => fetch(`${base}/voice`, { method: 'POST', headers: { 'x-twilio-signature': sig }, body: new URLSearchParams(form) });
  const text = `https://127.0.0.1:${PORT}/voice` + Object.keys(form).sort().map((k) => k + form[k]).join('');
  assert.equal((await post('nope')).status, 403);
  const twiml = await (await post(createHmac('sha1', TOKEN).update(text).digest('base64'))).text();
  const path = /wss:\/\/[^/]+(\/relay\/[^"]+)"/.exec(twiml)[1];
  assert.equal((await fetch(`${base}/relay/a.1.b`)).status, 403);

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}${path}`); let line = ''; const said = []; let wake = () => {};
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'text') { line += m.token; if (m.last) { said.push(line); line = ''; wake(); } } });
  await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no); });
  const step = async (...msgs) => { const n = said.length; const got = new Promise((ok, no) => { wake = () => said.length > n && ok(); setTimeout(() => no(new Error('no answer')), 8000); }); msgs.forEach((m) => ws.send(JSON.stringify(m))); await got; return said.at(-1); };
  const pin = '4821'.split('').map((digit) => ({ type: 'dtmf', digit }));
  assert.match(await step({ type: 'setup' }), /choose a four digit PIN/);
  assert.match(await step(...pin), /once more/); assert.match(await step(...pin), /all set/);
  assert.match(await step({ type: 'prompt', voicePrompt: 'Boiler repair, a hundred and eighty', last: true }), /Is that right/);
  assert.equal(await step({ type: 'prompt', voicePrompt: 'Yes', last: true }), 'Saved.'); ws.close();

  const login = (p) => fetch(base, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ phone: '07700 900123', pin: p }) });
  assert.equal((await login('0000')).status, 401);
  const ok = await login('4821'); assert.equal(ok.status, 303); const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.match(await (await fetch(`${base}/book`, { headers: { cookie } })).text(), /boiler repair[\s\S]*£180\.00/);
  assert.match(await (await fetch(`${base}/book.csv`, { headers: { cookie } })).text(), /2026-12-20,property,"boiler repair","Property repairs and maintenance",expense,180\.00/);
  assert.equal((await fetch(`${base}/book`, { redirect: 'manual' })).status, 303);
  console.log('PASS\n' + said.map((s) => '  line: ' + s).join('\n'));
} catch (e) { console.error('FAIL', e, log.slice(-3000)); process.exitCode = 1; } finally { dev.kill(); model.close(); setTimeout(() => process.exit(), 500); }
