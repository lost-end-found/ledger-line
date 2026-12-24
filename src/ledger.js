import { kindOf, nextUpdate, taxYearOf, totals, updates, startYear } from './mtd.js';

const pounds = (pence) => (pence / 100).toFixed(2);
const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

/**
 * One caller's records. `sql` is a Durable Object SqlStorage, or anything with the same exec().
 * Nothing is written or removed until the caller has spoken again after hearing the change read back:
 * a change is staged in one turn and can only be confirmed in a later one.
 */
export class Ledger {
  constructor(sql, today) {
    this.sql = sql; this.today = today; this.turn = 0; this.staged = null;
    sql.exec(`CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY AUTOINCREMENT, book TEXT NOT NULL, date TEXT NOT NULL,
      description TEXT NOT NULL, category TEXT NOT NULL, pence INTEGER NOT NULL)`);
  }
  /** Call once each time the caller finishes speaking. */
  callerSpoke() { this.turn += 1; }
  all() { return [...this.sql.exec('SELECT id, book, date, description, category, pence FROM entries ORDER BY date, id')]; }

  stage_entry({ book, date, description, category, amount_pounds }) {
    const kind = kindOf(book, category);
    if (!kind) throw new Error(`"${category}" is not a ${book} category`);
    if (!isDate(date)) throw new Error('date must be a real date, YYYY-MM-DD');
    if (date > this.today) throw new Error(`that date is in the future; today is ${this.today}`);
    if (!Number.isFinite(amount_pounds) || amount_pounds === 0 || Math.abs(amount_pounds) > 1e7) throw new Error('amount must be a non-zero number of pounds');
    const text = String(description ?? '').trim().slice(0, 120);
    if (!text) throw new Error('description is missing');
    const entry = { book, date, description: text, category, pence: Math.round(amount_pounds * 100) };
    this.staged = { action: 'add', entry, turn: this.turn };
    const twin = this.all().find((e) => e.book === book && e.date === date && e.category === category && e.pence === entry.pence);
    return { staged: { ...entry, pence: undefined, amount_pounds: pounds(entry.pence), kind }, possible_duplicate: twin ? twin.description : null, next: 'Read this back and ask if it is right. Not saved yet.' };
  }
  stage_removal({ id }) {
    const entry = this.all().find((e) => e.id === id);
    if (!entry) throw new Error(`there is no entry ${id}`);
    this.staged = { action: 'remove', entry, turn: this.turn };
    return { will_remove: { ...entry, pence: undefined, amount_pounds: pounds(entry.pence) }, next: 'Read this back and ask if it should go. Not removed yet.' };
  }
  confirm_staged() {
    const s = this.staged;
    if (!s) throw new Error('nothing is waiting to be confirmed');
    if (s.turn >= this.turn) throw new Error('the caller has not answered yet; read it back and wait for a yes');
    this.staged = null;
    const e = s.entry;
    if (s.action === 'add') this.sql.exec('INSERT INTO entries (book, date, description, category, pence) VALUES (?, ?, ?, ?, ?)', e.book, e.date, e.description, e.category, e.pence);
    else this.sql.exec('DELETE FROM entries WHERE id = ?', e.id);
    return { done: s.action === 'add' ? 'saved' : 'removed' };
  }
  recent_entries({ count }) {
    return this.all().sort((a, b) => b.id - a.id).slice(0, Math.min(Math.max(count, 1), 10)).map((e) => ({ ...e, pence: undefined, amount_pounds: pounds(e.pence) }));
  }
  update_totals({ book, update_number }) {
    const year = taxYearOf(this.today), list = updates(year);
    const u = update_number ? list[update_number - 1] : list.find((x) => x.to >= this.today) ?? list[3];
    if (!u) throw new Error('update_number must be 1 to 4');
    const t = totals(this.all(), book, u.from, u.to);
    return { covers: { from: u.from, to: u.to }, send_by: u.due, income: pounds(t.income), expenses: pounds(t.expense), residential_finance_costs: pounds(t.finance),
      categories: Object.fromEntries(Object.entries(t.categories).map(([k, v]) => [k, pounds(v)])) };
  }
  next_deadline() { const u = nextUpdate(this.today); return { send_by: u.due, covers: { from: u.from, to: u.to } }; }
  when_must_i_join({ income_year_start, gross_income_pounds }) {
    const start = startYear({ [income_year_start]: gross_income_pounds });
    return { must_start: start ? `${start}-04-06` : null, limits: 'over 50,000 in 2024-25 starts April 2026; over 30,000 in 2025-26 starts April 2027; over 20,000 in 2026-27 starts April 2028', note: 'Gross self-employment plus property income. Some people are exempt.' };
  }
}
