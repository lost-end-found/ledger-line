// Rules for Making Tax Digital for Income Tax, read on GOV.UK in December 2026.
// Pure functions, no dependencies: shared by the website and the phone line.

export const TRADE = {
  income: ['Turnover', 'Other business income'],
  expense: [
    'Cost of goods bought for resale or goods used', 'Construction industry: payments to subcontractors',
    'Wages, salaries and other staff costs', 'Car, van and travel expenses', 'Rent, rates, power and insurance costs',
    'Repairs and maintenance of property and equipment', 'Phone, fax, stationery and other office costs', 'Advertising',
    'Business entertainment costs', 'Interest on bank and other loans', 'Bank, credit card and other financial charges',
    'Accountancy, legal and other professional fees', 'Other business expenses'],
};
export const PROPERTY = {
  income: ['Total rent', 'Other income from property', 'Premiums for the grant of a lease', 'Reverse premiums and inducements'],
  expense: [
    'Rent, rates, insurance and ground rents', 'Property repairs and maintenance', 'Non-residential property finance costs',
    'Legal, management and other professional fees', 'Costs of services provided, including wages', 'Travel expenses',
    'Other allowable property expenses'],
  finance: ['Residential property finance costs', 'Residential finance costs brought forward'],
};
const BOOKS = { trade: TRADE, property: PROPERTY };

/** 'income' | 'expense' | 'finance', or null when the category does not belong to the book. */
export function kindOf(book, category) {
  for (const [kind, names] of Object.entries(BOOKS[book] ?? {})) if (names.includes(category)) return kind;
  return null;
}

const START_RULES = [
  { incomeYear: 2024, over: 50000, starts: 2026 },
  { incomeYear: 2025, over: 30000, starts: 2027 },
  { incomeYear: 2026, over: 20000, starts: 2028 },
];
/** incomeByYear: { 2025: 31000 } keyed by the April the tax year began, gross, before expenses. */
export function startYear(incomeByYear) {
  const hit = START_RULES.find((r) => (incomeByYear[r.incomeYear] ?? 0) > r.over);
  return hit ? hit.starts : null;
}

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** The four cumulative updates for the tax year that starts in April of `year`. */
export function updates(year, calendar = false) {
  const from = iso(year, 4, calendar ? 1 : 6);
  const to = calendar
    ? [iso(year, 6, 30), iso(year, 9, 30), iso(year, 12, 31), iso(year + 1, 3, 31)]
    : [iso(year, 7, 5), iso(year, 10, 5), iso(year + 1, 1, 5), iso(year + 1, 4, 5)];
  const due = [iso(year, 8, 7), iso(year, 11, 7), iso(year + 1, 2, 7), iso(year + 1, 5, 7)];
  return to.map((end, i) => ({ number: i + 1, from, to: end, due: due[i] }));
}
/** The April in which the tax year containing an ISO date began. */
export function taxYearOf(date, calendar = false) {
  const y = Number(date.slice(0, 4));
  return date >= iso(y, 4, calendar ? 1 : 6) ? y : y - 1;
}
/** Next update whose deadline has not passed. */
export function nextUpdate(today, calendar = false) {
  const y = taxYearOf(today, calendar);
  return [...updates(y - 1, calendar), ...updates(y, calendar)].find((u) => u.due >= today);
}
/** Totals in pence for entries dated from..to, both inclusive. */
export function totals(entries, book, from, to) {
  const out = { categories: {}, income: 0, expense: 0, finance: 0 };
  for (const e of entries) {
    if (e.book !== book || e.date < from || e.date > to) continue;
    out.categories[e.category] = (out.categories[e.category] ?? 0) + e.pence;
    out[kindOf(book, e.category)] += e.pence;
  }
  return out;
}
