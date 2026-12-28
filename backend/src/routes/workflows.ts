import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { type Store } from '../repositories/store.js';
import { type Serial } from '../jobs/runner.js';
import type { Collections } from '../services/collections.js';
import { approvalSchema, Reconciliation } from '../services/reconciliation.js';
import { requireThat } from '../domain.js';
export function workflows(s: Store, mail: Collections, queue: Serial) {
  const routes = Router();
  const bank = new Reconciliation(s);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 1024 * 1024, fields: 0 },
  });
  routes.post('/demo/reset', async (req, res) => {
    z.strictObject({ confirm: z.literal(true) }).parse(req.body);
    await queue.run(() => mail.reset());
    res.sendStatus(204);
  });
  routes.post('/invoices/:number/reminders', async (req, res) => {
    res.json(await queue.run(() => mail.reminder(req.params.number)));
  });
  routes.post('/collections/run', async (_req, res) => {
    res.json(await queue.run(() => mail.run()));
  });
  routes.post('/inbox/check', async (_req, res) => {
    const { messages } = await queue.run(() => mail.readInbox());
    res.json({ processed: messages.length });
  });
  routes.get('/conversations', async (req, res) => {
    const query = z
      .strictObject({
        state: z.enum(['review', 'active', 'ignored']).optional(),
        customer_id: z.string().optional(),
      })
      .parse(req.query);
    res.json(await s.conversations.find(query).sort({ updated: -1 }).toArray());
  });
  routes.get('/conversations/:id', async (req, res) => {
    const thread = await s.conversations.findOne({ _id: req.params.id });
    requireThat(thread, 'Conversation not found', 404);
    const messages = await s.messages.find({ thread: thread._id }).sort({ created: 1 }).toArray();
    res.json({ ...thread, messages });
  });
  routes.post('/conversations/:id/reply', async (req, res) => {
    const { body, last_id } = z
      .strictObject({ body: z.string().trim().min(1).max(5000), last_id: z.string() })
      .parse(req.body);
    res.json(await queue.run(() => mail.reply(req.params.id, body, last_id)));
  });
  routes.post('/statements', upload.single('file'), async (req, res) => {
    const input = req.file?.buffer;
    requireThat(input, 'Upload a CSV in field file');
    res.json(await queue.run(() => bank.upload(input)));
  });
  routes.get('/statements', async (_req, res) => {
    res.json(await s.statements.find().sort({ created: -1 }).toArray());
  });
  routes.get('/statements/:id/rows', async (req, res) => {
    res.json(await bank.details(req.params.id));
  });
  routes.post('/receipts/:id/reject', async (req, res) => {
    res.json(await queue.run(() => bank.reject(req.params.id)));
  });
  routes.post('/receipts/:id/approve', async (req, res) => {
    const a = approvalSchema.parse(req.body);
    res.json(await queue.run(() => bank.approve(req.params.id, a)));
  });
  return routes;
}
