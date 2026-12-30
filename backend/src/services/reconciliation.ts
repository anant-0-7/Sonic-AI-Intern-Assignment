import { z } from 'zod';
import { referenceCollation, type Store } from '../repositories/store.js';
import {
  type Customer,
  type PaymentEmail,
  type Receipt,
  type Payment,
  type Invoice,
  total,
  requireThat,
} from '../domain.js';
import { digest, parseCsv } from '../matching/parse.js';
import { eligibleTds, invoiceRefs, matcher } from '../matching/rank.js';

export const approvalSchema = z.strictObject({
  allocations: z
    .array(
      z.strictObject({
        invoice_number: z.string().min(1),
        amount: z.int().positive(),
        version: z.int().positive(),
        decision: z.enum(['leave_open', 'tds']).optional(),
      }),
    )
    .min(1)
    .max(20),
  confirm_duplicate: z.boolean().optional(),
});
type Approval = z.infer<typeof approvalSchema>;
export class Reconciliation {
  constructor(private store: Store) {}
  async upload(input: Buffer) {
    const rows = parseCsv(input),
      id = digest(rows);
    const seen = new Map<string, number>();
    const receipts: Receipt[] = rows.map((r) => {
      const key = digest({
        ...r,
        narration: r.narration.toUpperCase(),
        reference: r.reference.toUpperCase(),
      });
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      return {
        ...r,
        _id: key + '-' + occurrence,
        state: r.credit ? 'pending' : 'debit',
        duplicate_risk: occurrence > 0,
      };
    });
    const { statements, receipts: collection } = this.store;
    await this.store.transaction(async (session) => {
      if (await statements.findOne({ _id: id }, { session })) return;
      // One indexed lookup and a bulk upsert keep statement size from driving round trips.
      const keys = [...new Set(receipts.map((r) => r.reference).filter(Boolean))];
      const known = await collection
        .find(
          { reference: { $in: keys } },
          { session, projection: { _id: 1, reference: 1 }, collation: referenceCollation },
        )
        .toArray();
      const byReference = new Map(known.map((r) => [r.reference.toUpperCase(), r._id]));
      const changes = receipts.map((r) => {
        if (r.reference) {
          const reference = r.reference.toUpperCase();
          const prior = byReference.get(reference);
          if (prior && prior !== r._id) r.duplicate_risk = true;
          byReference.set(reference, r._id);
        }
        return { updateOne: { filter: { _id: r._id }, update: { $setOnInsert: r }, upsert: true } };
      });
      await collection.bulkWrite(changes, { session });
      await statements.insertOne(
        { _id: id, created: new Date(), rows: receipts.map((r) => r._id) },
        { session },
      );
    });
    return this.details(id);
  }
  // Join at read time so either the email or the statement can arrive first.
  private async paymentEmails(rows: Receipt[], customers: Customer[]) {
    const s = this.store;
    const linked = new Map<string, PaymentEmail[]>();
    const refs = rows.filter((r) => r.credit && r.reference).map((r) => r.reference.toUpperCase());
    if (!refs.length) return linked;
    const messages = await s.messages
      .find({
        direction: 'in',
        state: 'received',
        intent: 'paid_claim',
        payment_reference: { $in: refs },
      })
      .sort({ created: -1 })
      .toArray();
    if (!messages.length) return linked;
    const threads = await s.conversations
      .find({ _id: { $in: messages.map((m) => m.thread) }, state: { $ne: 'ignored' } })
      .toArray();
    const byThread = new Map(threads.map((t) => [t._id, t]));
    const contacts = new Map(customers.map((c) => [c._id, c.contact_email]));
    // Even the first credit becomes ambiguous when another import reuses its reference.
    const credits = await s.receipts
      .find(
        { reference: { $in: messages.map((m) => m.payment_reference!) }, credit: { $gt: 0 } },
        { projection: { reference: 1 }, collation: referenceCollation },
      )
      .toArray();
    const counts = new Map<string, number>();
    for (const row of credits) {
      const ref = row.reference.toUpperCase();
      counts.set(ref, (counts.get(ref) ?? 0) + 1);
    }
    for (const { _id, thread, created, subject, body, payment_reference: ref } of messages) {
      const contact = byThread.get(thread);
      if (
        !ref ||
        counts.get(ref) !== 1 ||
        !contact?.customer_id ||
        contacts.get(contact.customer_id) !== contact.email
      )
        continue;
      const group = linked.get(ref) ?? [];
      group.push({
        _id,
        thread,
        created,
        subject,
        body,
        customer_id: contact.customer_id,
        sender: contact.email,
        invoice_numbers: invoiceRefs(subject + ' ' + body).sort(),
      });
      linked.set(ref, group);
    }
    return linked;
  }
  async details(id: string) {
    const s = this.store;
    const statement = await s.statements.findOne({ _id: id });
    requireThat(statement, 'Statement not found', 404);
    const customers = await s.customers.find().toArray();
    const match = matcher(customers, await s.openInvoices());
    const rows = await s.receipts.find({ _id: { $in: statement.rows } }).toArray();
    const emails = await this.paymentEmails(rows, customers);
    const payments = await s.payments.find({ _id: { $in: statement.rows } }).toArray();
    const byId = new Map(rows.map((r) => [r._id, r]));
    const paymentsById = new Map(payments.map((p) => [p._id, p]));
    return {
      ...statement,
      rows: statement.rows.map((id) => {
        const r = byId.get(id);
        requireThat(r, 'Statement changed during review. Refresh the list.', 409);
        const payment_emails = r.credit ? emails.get(r.reference.toUpperCase()) : undefined;
        return {
          ...r,
          payment_emails,
          suggestion: r.state === 'pending' ? match(r, payment_emails) : undefined,
          payment: paymentsById.get(id),
        };
      }),
    };
  }
  async reject(id: string) {
    const receipt = await this.store.receipts.findOneAndUpdate(
      { _id: id, state: 'pending' },
      { $set: { state: 'rejected' } },
      { returnDocument: 'after' },
    );
    requireThat(receipt, 'Receipt is missing or already reviewed', 409);
    return receipt;
  }
  async approve(id: string, { allocations, confirm_duplicate }: Approval) {
    const s = this.store;
    return s.transaction(async (session) => {
      const row = await s.receipts.findOne({ _id: id }, { session });
      requireThat(
        row?.state === 'pending' && row.credit > 0,
        'Receipt is missing or already reviewed',
        409,
      );
      requireThat(
        !row.duplicate_risk || confirm_duplicate,
        'Confirm possible duplicate before applying',
        409,
      );
      requireThat(
        total(allocations.map((a) => a.amount)) === row.credit,
        'Allocations must equal the bank credit',
      );
      requireThat(
        new Set(allocations.map((a) => a.invoice_number)).size === allocations.length,
        'Repeated invoice',
      );
      const payment: Payment = { _id: id, created: new Date(), currency: row.currency, allocations: [] };
      const invoices: Invoice[] = [];
      for (const a of allocations) {
        const i = await s.invoices.findOne(
          { _id: a.invoice_number, status: 'sent', version: a.version },
          { session },
        );
        requireThat(i, 'Invoice has changed or is unavailable', 409);
        requireThat(
          i.currency === row.currency && i.invoice_date <= row.txn_date && a.amount <= i.balance_due,
          'Invalid currency, date or amount',
        );
        requireThat(
          !invoices.length || i.customer_id === invoices[0].customer_id,
          'Split requires one customer',
        );
        const gap = i.balance_due - a.amount;
        requireThat(!gap || a.decision, 'Choose leave_open or tds for a short payment');
        const tds = a.decision === 'tds' ? gap : 0;
        if (a.decision === 'tds') {
          const customer = await s.customers.findOne({ _id: i.customer_id }, { session });
          requireThat(
            gap > 0 && customer && eligibleTds(i, a.amount, customer.country),
            'TDS is inconsistent with organization policy',
          );
        }
        const balance = gap - tds;
        const next = await s.invoices.findOneAndUpdate(
          { _id: i._id, version: a.version },
          {
            $inc: { amount_paid: a.amount, tds, version: 1 },
            $set: { balance_due: balance, status: balance ? 'sent' : 'paid' },
          },
          { session, returnDocument: 'after' },
        );
        requireThat(next, 'Stale allocation', 409);
        invoices.push(next);
        payment.allocations.push({ ...a, tds });
      }
      await s.payments.insertOne(payment, { session });
      await s.receipts.updateOne({ _id: id }, { $set: { state: 'approved' } }, { session });
      return { payment, invoices };
    });
  }
}
