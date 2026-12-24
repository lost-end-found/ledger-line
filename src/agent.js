import { TOOLS, systemPrompt } from './tools.js';

const MODEL = 'claude-opus-5-6';
const MAX_STEPS = 8;
const SORRY = "Sorry, I had trouble with that. Could you say it again?";

/** One phone conversation. `say(text, last)` streams speech to the caller. */
export class Agent {
  constructor({ client, ledger, today, returning, say, maxTurns = 60, log = () => {} }) {
    Object.assign(this, { client, ledger, say, maxTurns, log });
    this.system = systemPrompt(today, returning);
    this.messages = []; this.turns = 0; this.current = null; this.cutOffAt = null; this.queue = Promise.resolve();
  }
  /** Caller talked over us: stop speaking, and remember how much they heard. */
  interrupted(heard) { this.cutOffAt = heard ?? ''; this.current?.abort(); }

  /** The caller finished a sentence. Turns run one at a time, in order. */
  heard(text) {
    this.current?.abort();
    this.queue = this.queue.then(() => this.#turn(text));
    return this.queue;
  }

  async #turn(text) {
    if (++this.turns > this.maxTurns) { this.say('We have been talking for a while, so I will stop here. Your saved entries are safe. Goodbye.', true); return 'end'; }
    this.ledger.callerSpoke();
    const note = this.cutOffAt === null ? '' : `[The caller talked over you. The last thing they heard was: "${this.cutOffAt}"]\n`;
    this.cutOffAt = null;
    this.messages.push({ role: 'user', content: note + text });
    const stop = this.current = new AbortController();
    let spoken = '';
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        spoken = '';
        const stream = this.client.beta.messages.stream({
          model: MODEL, max_tokens: 4000, system: this.system, tools: TOOLS, messages: this.messages,
          output_config: { effort: 'low' }, cache_control: { type: 'ephemeral' },
          betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        }, { signal: stop.signal });
        stream.on('text', (t) => { if (!stop.signal.aborted) { spoken += t; this.say(t, false); } });
        const reply = await stream.finalMessage();
        const calls = reply.content.filter((b) => b.type === 'tool_use');
        if (reply.stop_reason !== 'tool_use' && calls.length) throw new Error(`stopped early: ${reply.stop_reason}`);
        if (reply.stop_reason === 'refusal') { this.say('Sorry, I can only help with your bookkeeping records.', true); this.messages.push({ role: 'assistant', content: 'Sorry, I can only help with your bookkeeping records.' }); return; }
        if (reply.stop_reason !== 'tool_use' && reply.stop_reason !== 'end_turn') throw new Error(`stopped early: ${reply.stop_reason}`);
        // The reply and its tool results go into history together, so an interruption can't split them.
        const results = calls.map((c) => this.#run(c));
        this.messages.push({ role: 'assistant', content: reply.content });
        if (!calls.length) { this.say('', true); return; }
        this.messages.push({ role: 'user', content: results });
        if (stop.signal.aborted) return;
        if (spoken) this.say(' ', false);
      }
      throw new Error('too many steps');
    } catch (err) {
      if (stop.signal.aborted) { if (spoken.trim()) this.messages.push({ role: 'assistant', content: spoken.trim() }); return; }
      this.log('turn failed', err?.status ?? '', err?.message);
      this.messages.push({ role: 'assistant', content: SORRY });
      this.say(SORRY, true);
    }
  }

  #run({ id, name, input }) {
    try {
      if (!TOOLS.some((t) => t.name === name)) throw new Error('unknown tool');
      return { type: 'tool_result', tool_use_id: id, content: JSON.stringify(this.ledger[name](input)) };
    } catch (err) { return { type: 'tool_result', tool_use_id: id, is_error: true, content: err.message }; }
  }
}
