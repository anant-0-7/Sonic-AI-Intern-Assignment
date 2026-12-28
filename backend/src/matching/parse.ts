import { parse } from 'csv-parse/sync';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ApiError, currency, minor, requireThat, type BankRow } from '../domain.js';
const columns = ['txn_date', 'narration', 'reference', 'credit', 'debit', 'currency'];
const value = z
  .string()
  .regex(/^(?:\d{1,14}(?:\.\d{1,2})?)?$/)
  .transform((v) => (v ? minor(v) : 0));
const rowSchema = z.object({
  txn_date: z.iso.date(),
  narration: z.string().min(1).max(500),
  reference: z.string().max(120),
  credit: value,
  debit: value,
  currency,
});
export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function parseCsv(input: Buffer): BankRow[] {
  let records: string[][];
  try {
    records = parse(input, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 2048,
      to: 1002,
    });
  } catch {
    throw new ApiError(422, 'Malformed CSV or inconsistent columns');
  }
  requireThat(records.length > 1 && records.length <= 1001, 'Expected 1 to 1000 transactions');
  requireThat(
    JSON.stringify(records.shift()) === JSON.stringify(columns),
    'Expected CSV headers ' + columns.join(','),
  );
  return records.map((cells, index) => {
    const parsed = rowSchema.safeParse(Object.fromEntries(columns.map((k, j) => [k, cells[j]])));
    requireThat(parsed.success, 'Invalid date, narration, amount or currency on row ' + (index + 2));
    const row = parsed.data;
    requireThat(row.credit > 0 !== row.debit > 0, 'Expected one credit or debit on row ' + (index + 2));
    return row;
  });
}
