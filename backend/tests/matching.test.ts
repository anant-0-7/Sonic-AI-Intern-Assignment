import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { root } from '../src/config.js';
import { minor, businessDay, customerSchema, invoiceSchema, overdue, open } from '../src/domain.js';
import { matcher } from '../src/matching/rank.js';
import { paymentReference } from '../src/matching/reference.js';
import { parseCsv } from '../src/matching/parse.js';
const data = (file: string) => readFileSync(join(root, 'data', file));
const rows = parseCsv(data('bank_statement_sample.csv'));
const customers = customerSchema
  .array()
  .parse(JSON.parse(data('customers.json').toString()))
  .map((c) => ({ ...c, _id: c.customer_id, consent: false }));
const invoices = invoiceSchema
  .array()
  .parse(JSON.parse(data('invoices.json').toString()))
  .map((i) => ({ ...i, _id: i.invoice_number, version: 1, tds: 0 }));
const match = matcher(customers, invoices);
// Labels are in file order. A dash requires abstaining and D denotes a debit.
// Score against the same opening ledger for every row, before any human approvals.
const trials = [
  {
    name: 'challenge',
    labels: [
      '1004 1013 1007 - 1024 1002 1023 -',
      '- - - - - - 1017 1011,1012',
      '1026 - 1022 D 1005 - 1008 1018',
      '- 1025 1021 - 1014 - 1027 1010',
    ],
  },
  {
    name: 'validation',
    labels: [
      '1004 1013 1024 - - 1007 1016 -',
      '1002 1026 1010,1011 1005 - - 1021,1023 1017',
      '- - 1012 - 1003 1022 - D 1008',
    ],
  },
  {
    name: 'holdout',
    labels: [
      '1004 1016 1008 1023 1024,1025 1013 - 1026,1027',
      '- 1007 1010,1012 - 1005 1018 1002 1021',
      '- 1022 - 1003',
    ],
  },
];
it.each(trials)('compares the $name statement with an exact-amount baseline', ({ name, labels }) => {
  const entries = parseCsv(
    readFileSync(join(root, 'backend', 'tests', 'fixtures', 'statement-' + name + '.csv')),
  );
  const expected = labels.join(' ').split(' ');
  expect(entries.length).toBe(expected.length);
  const suggestions = entries.map((row) => match(row));
  const actual = suggestions.map(({ allocations, score, reason }, index) => {
    expect(reason.length).toBeGreaterThan(0);
    if (allocations.length) {
      expect(score).toBeGreaterThanOrEqual(60);
      expect(allocations.reduce((sum, a) => sum + a.amount, 0)).toBe(entries[index].credit);
      return allocations.map((a) => a.invoice_number.slice(4)).join(',');
    }
    return entries[index].credit ? '-' : 'D';
  });
  const baseline = entries.map((row) => {
    if (!row.credit) return 'D';
    const candidates = invoices.filter(
      (i) =>
        open(i) &&
        i.currency === row.currency &&
        i.invoice_date <= row.txn_date &&
        i.balance_due === row.credit,
    );
    return candidates.length === 1 ? candidates[0]._id.slice(4) : '-';
  });
  function results(answers: string[]) {
    const result = { correct: 0, wrong: 0, missed: 0, correctlySkipped: 0 };
    answers.forEach((answer, i) => {
      if (expected[i] === 'D') return;
      if (answer === '-') result[expected[i] === '-' ? 'correctlySkipped' : 'missed']++;
      else result[answer === expected[i] ? 'correct' : 'wrong']++;
    });
    return result;
  }
  console.log(name, { amountOnly: results(baseline), matcher: results(actual) });
  if (name === 'holdout') {
    // Preserve abstentions on genuinely difficult inputs. A wrong suggestion is more costly.
    expect(results(actual).wrong).toBe(0);
    expect(results(actual).correct).toBeGreaterThanOrEqual(12);
  } else expect(actual).toEqual(expected);
});
describe('invoice rules', () => {
  it('distinguishes open from overdue and respects midnight in India', () => {
    expect(open(invoices[2])).toBe(true);
    expect(overdue(invoices[2], '2027-03-02')).toBe(false);
    expect(overdue(invoices[2], '2027-03-03')).toBe(true);
    expect(invoices.filter((i) => overdue(i, '2026-12-28'))).toHaveLength(17);
    expect(invoices.filter(open)).toHaveLength(21);
    expect(businessDay(new Date('2026-12-28T18:30:00Z'))).toBe('2026-12-29');
    expect(invoices[22].balance_due).toBe(400000);
    expect(minor('7350.50')).toBe(735050);
    expect(() => minor('2.456')).toThrow();
  });
});
describe('bank evidence', () => {
  it('extracts a single complete bank reference without losing zeroes or separators', () => {
    expect(paymentReference('We paid INV-1004 yesterday, reference\nN123456789.')).toBe('N123456789');
    expect(paymentReference('UTR no: 00123456789')).toBe('00123456789');
    expect(paymentReference('Txn ID # ab-21/004, ref. AB-21/004')).toBe('AB-21/004');
    expect(paymentReference('We paid INV-1004, reference INV-1004')).toBeUndefined();
    expect(paymentReference('Payment of 59000 on INV-1004')).toBeUndefined();
    expect(paymentReference('Ref: N123456789.11')).toBeUndefined();
    expect(paymentReference('Ref: N123456789 or UTR N123456780')).toBeUndefined();
  });
  it('processes 12 credits and excludes both debits, weak names and interest', () => {
    expect(
      rows.map((r) =>
        match(r)
          .allocations.map((a) => a.invoice_number.replace('INV-', ''))
          .join(','),
      ),
    ).toEqual([
      '1004',
      '1013',
      '1007',
      '1024',
      '1021',
      '1002',
      '1016',
      '',
      '1026',
      '1010,1011,1012',
      '',
      '',
      '',
      '',
    ]);
  });
  it('abstains on ambiguity, conflicting references and wrong currency', () => {
    const row = { ...rows[6], narration: 'KESTREL FOODS' };
    expect(match(row).allocations).toHaveLength(0);
    expect(match({ ...row, narration: 'REDWOOD INV1004' }).allocations).toHaveLength(0);
    expect(match({ ...row, currency: 'USD' }).allocations).toHaveLength(0);
    expect(
      match({ ...row, narration: 'FOODS KESTREL REF INV1005' }).allocations[0]?.invoice_number,
    ).toBe('INV-1005');
    expect(match({ ...row, narration: 'REDWOD CLINICS' }).allocations[0]?.invoice_number).toBe(
      'INV-1016',
    );
  });
  it('rejects malformed headers, impossible dates and ambiguous amounts', () => {
    expect(() => parseCsv(Buffer.from('a,b,c\nx,y,z'))).toThrow();
    const header = 'txn_date,narration,reference,credit,debit,currency\n';
    for (const r of ['2026-02-30,ok,,1,,USD', '2026-01-01,ok,,1,1,USD', '2026-01-01,ok,,0.002,,INR'])
      expect(() => parseCsv(Buffer.from(header + r))).toThrow();
  });
});
