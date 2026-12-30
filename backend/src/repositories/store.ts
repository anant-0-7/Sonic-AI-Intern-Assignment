import { MongoClient, type ClientSession, type Db } from 'mongodb';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { root, type Config } from '../config.js';
import {
  orgSchema,
  customerSchema,
  invoiceSchema,
  requireThat,
  total,
  type Organization,
  type Customer,
  type Invoice,
  type Statement,
  type Receipt,
  type Payment,
  type Conversation,
  type Message,
  type Cursor,
} from '../domain.js';
import { z } from 'zod';

// Use the same case-insensitive lookup for duplicate receipts and email evidence.
export const referenceCollation = { locale: 'en', strength: 2 };

async function seeds(config: Config) {
  const read = async (name: string) =>
    JSON.parse(await readFile(join(root, 'data', name + '.json'), 'utf8'));
  const org = orgSchema.parse(await read('organization'));
  if (config.ORG_EMAIL) org.accounts_email = config.ORG_EMAIL;
  const customers = z
    .array(customerSchema)
    .parse(await read('customers'))
    .map((c) => {
      const inbox = c.customer_id === 'C002' ? config.TEST_CUSTOMER_EMAIL : undefined;
      return { ...c, _id: c.customer_id, contact_email: inbox || c.contact_email, consent: !!inbox };
    });
  const invoices = z
    .array(invoiceSchema)
    .parse(await read('invoices'))
    .map((i) => {
      const c = customers.find((c) => c.customer_id === i.customer_id);
      requireThat(
        c?.currency === i.currency &&
          i.total === i.subtotal - i.discount + i.tax &&
          i.balance_due === i.total - i.amount_paid &&
          total(i.line_items.map((l) => l.amount)) === i.subtotal,
        'Invalid invoice ' + i.invoice_number,
      );
      return { ...i, _id: i.invoice_number, tds: 0, version: 1 };
    });
  return { org: { ...org, _id: 'acme' }, customers, invoices };
}
export class Store {
  readonly org;
  readonly customers;
  readonly invoices;
  readonly statements;
  readonly receipts;
  readonly payments;
  readonly conversations;
  readonly messages;
  readonly cursors;
  readonly sessions;
  constructor(readonly db: Db) {
    this.org = db.collection<Organization>('organization');
    this.customers = db.collection<Customer>('customers');
    this.invoices = db.collection<Invoice>('invoices');
    this.statements = db.collection<Statement>('statements');
    this.receipts = db.collection<Receipt>('receipts');
    this.payments = db.collection<Payment>('payments');
    this.conversations = db.collection<Conversation>('conversations');
    this.messages = db.collection<Message>('messages');
    this.cursors = db.collection<Cursor>('job_state');
    this.sessions = db.collection<{ _id: string; expires: Date }>('sessions');
  }
  transaction<T>(fn: (session: ClientSession) => Promise<T>) {
    return this.db.client.withSession((s) => s.withTransaction(fn));
  }
  async init(c: Config) {
    const hello = await this.db.admin().command({ hello: 1 });
    requireThat(
      hello.setName || hello.msg === 'isdbgrid',
      'MongoDB needs a replica set for payment transactions',
    );
    await Promise.all([
      this.customers.createIndex({ contact_email: 1 }, { unique: true }),
      this.invoices.createIndex({ customer_id: 1, status: 1, due_date: 1 }),
      this.sessions.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
      this.messages.createIndex({ thread: 1, created: 1 }),
      this.messages.createIndex({ reminder: 1, created: -1 }),
      this.messages.createIndex({ payment_reference: 1 }, { sparse: true }),
      this.conversations.createIndex({ updated: -1 }),
      this.receipts.createIndex(
        { reference: 1 },
        { name: 'bank_reference_ci', collation: referenceCollation },
      ),
    ]);
    if (!(await this.org.findOne({ _id: 'acme' }))) await this.reset(c, false);
  }
  async reset(c: Config, clear = true, cursor?: Cursor) {
    const data = await seeds(c);
    await this.transaction(async (session) => {
      if (clear) {
        for (const collection of [
          this.org,
          this.customers,
          this.invoices,
          this.statements,
          this.receipts,
          this.payments,
          this.messages,
          this.conversations,
          this.cursors,
        ]) {
          await collection.deleteMany({}, { session });
        }
      }
      await this.org.insertOne(data.org, { session });
      await this.customers.insertMany(data.customers, { session });
      await this.invoices.insertMany(data.invoices, { session });
      if (cursor) await this.cursors.insertOne(cursor, { session });
    });
  }
  async customer(id: string) {
    const c = await this.customers.findOne({ _id: id });
    requireThat(c, 'Customer not found', 404);
    return c;
  }
  async invoice(id: string) {
    const i = await this.invoices.findOne({ _id: id });
    requireThat(i, 'Invoice not found', 404);
    return i;
  }
  openInvoices(customer_id?: string) {
    return this.invoices
      .find({ status: 'sent', balance_due: { $gt: 0 }, ...(customer_id ? { customer_id } : {}) })
      .sort({ _id: 1 })
      .toArray();
  }
}
export async function connect(c: Config) {
  const client = new MongoClient(c.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const store = new Store(client.db('sonic_acme_demo'));
    await store.init(c);
    return store;
  } catch (error) {
    await client.close();
    throw error;
  }
}
