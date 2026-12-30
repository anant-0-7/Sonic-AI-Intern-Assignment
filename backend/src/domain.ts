import { Decimal } from 'decimal.js';
import { z } from 'zod';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(test: unknown, message: string, status = 422): asserts test {
  if (!test) throw new ApiError(status, message);
}
export function minor(input: number | string) {
  const value = new Decimal(input).times(100);
  requireThat(
    value.isInteger() && value.gte(0) && value.lte(Number.MAX_SAFE_INTEGER),
    'Invalid amount or precision',
  );
  return value.toNumber();
}
export function total(values: number[]) {
  const amount = values.reduce((a, b) => a + b, 0);
  requireThat(Number.isSafeInteger(amount), 'Amount outside supported range');
  return amount;
}
export const businessDay = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
export const currency = z.enum(['INR', 'USD', 'EUR', 'GBP']);
export type Currency = z.infer<typeof currency>;
export const formatMoney = (n: number, code: Currency) =>
  code +
  ' ' +
  (n / 100).toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const amount = z.number().nonnegative().transform(minor);
export const orgSchema = z.object({
  name: z.string(),
  address: z.string(),
  phone: z.string(),
  accounts_contact_name: z.string(),
  accounts_email: z.email(),
  default_currency: currency,
  accepted_currencies: z.array(currency),
  payment_terms: z.string(),
  payment_methods: z.array(z.string()),
  bank_details: z.object({
    account_name: z.string(),
    account_number: z.string(),
    bank: z.string(),
    ifsc: z.string(),
    swift_code: z.string(),
  }),
  policies: z.object({
    tds: z.string(),
    bank_charges: z.string(),
    extensions: z.string(),
    disputes: z.string(),
    working_hours: z.string(),
  }),
});
export const customerSchema = z.object({
  customer_id: z.string(),
  name: z.string(),
  contact_name: z.string(),
  contact_email: z.email().toLowerCase(),
  phone: z.string(),
  city: z.string(),
  country: z.string(),
  currency,
});
export const invoiceSchema = z.object({
  invoice_number: z.string(),
  customer_id: z.string(),
  customer_name: z.string(),
  po_number: z.string().nullable(),
  invoice_date: z.iso.date(),
  due_date: z.iso.date(),
  payment_terms: z.string(),
  currency,
  line_items: z.array(
    z.object({ description: z.string(), quantity: z.number().positive(), unit_price: amount, amount }),
  ),
  subtotal: amount,
  discount: amount,
  tax_name: z.string(),
  tax: amount,
  total: amount,
  amount_paid: amount,
  balance_due: amount,
  status: z.enum(['sent', 'draft', 'paid']),
});
export type Organization = z.output<typeof orgSchema> & { _id: string };
export type Customer = z.output<typeof customerSchema> & { _id: string; consent: boolean };
export type Invoice = z.output<typeof invoiceSchema> & { _id: string; tds: number; version: number };
export const open = (i: Invoice) => i.status === 'sent' && i.balance_due > 0;
export const overdue = (i: Invoice, day = businessDay()) => open(i) && i.due_date < day;
export type BankRow = {
  txn_date: string;
  narration: string;
  reference: string;
  currency: Currency;
  credit: number;
  debit: number;
};
export type Allocation = {
  invoice_number: string;
  amount: number;
  version: number;
  decision?: 'leave_open' | 'tds';
};
export type Suggestion = { allocations: Allocation[]; score: number; reason: string };
export type Receipt = BankRow & {
  _id: string;
  state: 'pending' | 'rejected' | 'approved' | 'debit';
  duplicate_risk: boolean;
};
export type Statement = { _id: string; created: Date; rows: string[] };
export type Payment = {
  _id: string;
  created: Date;
  allocations: (Allocation & { tds: number })[];
  currency: Currency;
};
export type Conversation = {
  _id: string;
  customer_id: string | null;
  email: string;
  subject: string;
  updated: Date;
  state: 'active' | 'review' | 'ignored';
  draft?: string;
  draft_source?: 'gemini' | 'template';
  reason?: string;
  last_id: string;
};
export type Message = {
  _id: string;
  thread: string;
  created: Date;
  direction: 'in' | 'out';
  body: string;
  subject: string;
  state: 'received' | 'sent' | 'preview' | 'sending' | 'uncertain';
  in_reply_to?: string;
  intent?: string[];
  claim?: string;
  payment_reference?: string;
  reminder?: string;
};
export type PaymentEmail = Pick<Message, '_id' | 'thread' | 'created' | 'subject' | 'body'> & {
  sender: string;
  customer_id: string;
  invoice_numbers: string[];
};
export type Cursor = { _id: string; validity: string; uid: number };
