export type Currency = 'INR' | 'USD' | 'EUR' | 'GBP';
export type Org = {
  name: string;
  address: string;
  phone: string;
  accounts_contact_name: string;
  accounts_email: string;
  default_currency: Currency;
  accepted_currencies: Currency[];
  payment_terms: string;
  payment_methods: string[];
  bank_details: {
    account_name: string;
    account_number: string;
    bank: string;
    ifsc: string;
    swift_code: string;
  };
  policies: Record<string, string>;
  settings: { mail_mode: 'live' | 'preview'; ai_configured: boolean; timezone: string; today: string };
};
export interface Customer {
  _id: string;
  name: string;
  contact_name: string;
  contact_email: string;
  phone: string;
  city: string;
  country: string;
  currency: Currency;
  consent: boolean;
  outstanding: number;
  overdue: number;
}
export interface Invoice {
  _id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  po_number: string | null;
  invoice_date: string;
  due_date: string;
  payment_terms: string;
  currency: Currency;
  line_items: { description: string; quantity: number; unit_price: number; amount: number }[];
  subtotal: number;
  discount: number;
  tax_name: string;
  tax: number;
  total: number;
  amount_paid: number;
  tds: number;
  balance_due: number;
  status: 'sent' | 'paid' | 'draft';
  is_overdue: boolean;
  version: number;
}
export interface Message {
  _id: string;
  thread: string;
  created: string;
  direction: 'in' | 'out';
  subject: string;
  body: string;
  state: 'received' | 'sent' | 'preview' | 'sending' | 'uncertain';
  claim?: string;
  intent?: string[];
}
export interface Conversation {
  _id: string;
  customer_id: string | null;
  email: string;
  subject: string;
  updated: string;
  state: 'active' | 'review' | 'ignored';
  reason?: string;
  draft?: string;
  draft_source?: 'gemini' | 'template';
  last_id: string;
}
export interface Allocation {
  invoice_number: string;
  version: number;
  amount: number;
  decision?: 'leave_open' | 'tds';
}
export interface Payment {
  _id: string;
  created: string;
  allocations: (Allocation & { tds: number })[];
}
export type PaymentEmail = Pick<Message, '_id' | 'thread' | 'created' | 'subject' | 'body'> & {
  sender: string;
  customer_id: string;
  invoice_numbers: string[];
};
export interface Receipt {
  _id: string;
  txn_date: string;
  narration: string;
  reference: string;
  currency: Currency;
  credit: number;
  debit: number;
  state: 'pending' | 'rejected' | 'approved' | 'debit';
  duplicate_risk: boolean;
  payment_emails?: PaymentEmail[];
  suggestion?: { score: number; reason: string; allocations: Allocation[] };
  payment?: Payment;
}
export type Statement<T = string> = { _id: string; created: string; rows: T[] };
