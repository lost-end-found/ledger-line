import test from 'node:test';
import assert from 'node:assert/strict';
import { startYear, updates, taxYearOf, nextUpdate, totals, kindOf } from '../src/mtd.js';

test('thresholds are "over", not "at"', () => {
  assert.equal(startYear({ 2025: 30000 }), null);
  assert.equal(startYear({ 2025: 30000.01 }), 2027);
  assert.equal(startYear({ 2024: 50001, 2025: 10 }), 2026);
  assert.equal(startYear({ 2026: 20001 }), 2028);
});
test('periods are cumulative and deadlines are the same for both types', () => {
  const s = updates(2027), c = updates(2027, true);
  assert.deepEqual(s.map((u) => u.to), ['2027-07-05', '2027-10-05', '2028-01-05', '2028-04-05']);
  assert.ok(s.every((u) => u.from === '2027-04-06') && c.every((u) => u.from === '2027-04-01'));
  assert.deepEqual(s.map((u) => u.due), c.map((u) => u.due));
});
test('tax year boundary', () => {
  assert.equal(taxYearOf('2027-04-05'), 2026); assert.equal(taxYearOf('2027-04-06'), 2027);
  assert.equal(taxYearOf('2027-04-05', true), 2027);
});
test('next update looks back to last year in April and May', () => {
  assert.equal(nextUpdate('2027-04-20').due, '2027-05-07');
  assert.equal(nextUpdate('2027-05-08').due, '2027-08-07');
  assert.equal(nextUpdate('2027-08-07').due, '2027-08-07');
});
test('totals include both end dates and keep finance costs apart', () => {
  const e = (date, category, pence) => ({ book: 'property', date, category, pence });
  const t = totals([e('2027-04-06', 'Total rent', 100), e('2027-07-05', 'Total rent', 10), e('2027-07-06', 'Total rent', 1),
    e('2027-05-01', 'Residential property finance costs', 7)], 'property', '2027-04-06', '2027-07-05');
  assert.deepEqual([t.income, t.expense, t.finance], [110, 0, 7]);
  assert.equal(kindOf('trade', 'Total rent'), null);
});
