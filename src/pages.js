import { kindOf, taxYearOf, totals, updates } from './mtd.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (pence) => (pence / 100).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const CSS = `*{box-sizing:border-box}body{margin:0;background:#fff;color:#1f1b16;font:17px/1.5 Arial,sans-serif}header{background:#e2b873;padding:28px max(5vw,16px)}main{padding:28px max(5vw,16px);max-width:1100px}
h1{margin:0;font-size:34px;line-height:1.1}h2{margin:32px 0 10px;font-size:23px}label{display:block;font-weight:700;margin:14px 0 4px}input{font:inherit;min-height:48px;padding:8px 12px;border:2px solid #1f1b16;width:100%;max-width:320px}
button,.b{display:inline-block;margin-top:18px;background:#1f1b16;color:#fff;font:inherit;font-weight:700;border:0;padding:13px 22px;text-decoration:none;cursor:pointer}:focus-visible{outline:3px solid #a3161f;outline-offset:3px}
.err{color:#a3161f;font-weight:700}.s{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:9px 12px 9px 0;border-bottom:1px solid #cdbb9f}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}`;
const page = (title, body) => `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Ledger Line</title><style>${CSS}</style></head><body><header><h1>${title}</h1></header><main>${body}</main></body></html>`;

export const loginPage = (error = '') => page('See your records', `<p>Use the phone number you call from and the PIN you chose on the phone.</p>${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/"><label for="phone">Phone number</label><input id="phone" name="phone" type="tel" autocomplete="tel" required><label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" required><br><button>Show my records</button></form>`);

export function bookPage(entries, today) {
  const list = updates(taxYearOf(today));
  const block = (book, title) => {
    const t = list.map((u) => totals(entries, book, u.from, u.to));
    const row = (name, f) => `<tr><th scope="row">${name}</th>${t.map((x) => `<td class="n">${money(f(x))}</td>`).join('')}</tr>`;
    return entries.some((e) => e.book === book) ? `<h2>${title}</h2><div class="s"><table><thead><tr><th>Year to date, up to</th>${list.map((u) => `<th class="n">${day(u.to)}</th>`).join('')}</tr></thead><tbody>${row('Income', (x) => x.income)}${row('Expenses', (x) => x.expense)}${book === 'property' ? row('Residential finance costs', (x) => x.finance) : ''}<tr><th scope="row">Send by</th>${list.map((u) => `<td class="n">${day(u.due)}</td>`).join('')}</tr></tbody></table></div>` : '';
  };
  const rows = [...entries].reverse().map((e) => `<tr><td>${day(e.date)}</td><td>${esc(e.description)}</td><td>${esc(e.category)}</td><td class="n">${money(e.pence)}</td></tr>`).join('');
  return page('Your records', entries.length ? `${block('trade', 'Self-employment')}${block('property', 'UK property')}<h2>Every entry</h2><div class="s"><table><thead><tr><th>Date</th><th>What</th><th>Category</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table></div><a class="b" href="/book.csv">Download as a spreadsheet</a><p>These records have not been sent to HMRC. Use HMRC-recognised software to send your updates.</p>` : '<p>Nothing recorded yet. Call the line and tell it about a sale or a cost.</p>');
}

/** Text cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function toCsv(entries) {
  const cell = (v) => { const s = String(v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
  return ['Date,Book,Description,Category,Type,Amount', ...entries.map((e) => [e.date, e.book, cell(e.description), cell(e.category), kindOf(e.book, e.category), (e.pence / 100).toFixed(2)].join(','))].join('\r\n') + '\r\n';
}
