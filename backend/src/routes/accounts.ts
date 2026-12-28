import { Router } from 'express';
import { z } from 'zod';
import { type Store } from '../repositories/store.js';
import { type Serial } from '../jobs/runner.js';
import { placeholder, type Config } from '../config.js';
import { businessDay, currency, overdue, requireThat, total, type Invoice } from '../domain.js';
export function accounts(s: Store, c: Config, queue: Serial) {
  const routes = Router();
  const view = (i: Invoice) => ({ ...i, is_overdue: overdue(i) });
  routes.get('/organization', async (_req, res) => {
    const org = await s.org.findOne({ _id: 'acme' });
    res.json({
      ...org,
      settings: {
        mail_mode: c.MAIL_MODE,
        ai_configured: !!c.GEMINI_API_KEY,
        timezone: 'Asia/Kolkata',
        today: businessDay(),
        money_unit: 'minor',
      },
    });
  });
  routes.get('/customers', async (_req, res) => {
    const customers = await s.customers.find().sort({ _id: 1 }).toArray();
    const pending = await s.openInvoices();
    res.json(
      customers.map((customer) => {
        const mine = pending.filter((i) => i.customer_id === customer._id);
        return {
          ...customer,
          outstanding: total(mine.map((i) => i.balance_due)),
          overdue: total(mine.filter((i) => overdue(i)).map((i) => i.balance_due)),
        };
      }),
    );
  });
  routes.get('/customers/:id', async (req, res) => {
    const customer = await s.customer(req.params.id);
    const invoices = await s.invoices.find({ customer_id: customer._id }).sort({ _id: 1 }).toArray();
    res.json({ ...customer, invoices: invoices.map(view) });
  });
  routes.patch('/customers/:id/email', async (req, res) => {
    const { email, consent } = z
      .strictObject({ email: z.email().toLowerCase(), consent: z.boolean().default(false) })
      .parse(req.body);
    requireThat(
      email !== c.ORG_EMAIL && (!consent || !placeholder(email)),
      'Use a separate consenting customer mailbox',
    );
    const customer = await queue.run(() =>
      s.customers.findOneAndUpdate(
        { _id: req.params.id },
        { $set: { contact_email: email, consent } },
        { returnDocument: 'after' },
      ),
    );
    requireThat(customer, 'Customer not found', 404);
    res.json(customer);
  });
  routes.get('/invoices', async (req, res) => {
    const { overdue: filter, ...query } = z
      .strictObject({
        customer_id: z.string().max(40).optional(),
        currency: currency.optional(),
        status: z.enum(['draft', 'sent', 'paid']).optional(),
        overdue: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    const all = await s.invoices.find(query).sort({ _id: 1 }).toArray();
    res.json(all.map(view).filter((i) => !filter || String(i.is_overdue) === filter));
  });
  routes.get('/invoices/:number', async (req, res) => {
    const i = await s.invoice(req.params.number);
    const payments = await s.payments.find({ 'allocations.invoice_number': i._id }).toArray();
    res.json({ ...view(i), payments });
  });
  return routes;
}
