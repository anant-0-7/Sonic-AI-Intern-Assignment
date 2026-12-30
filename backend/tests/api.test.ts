import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import request from 'supertest';
import { temporaryMongo } from '../scripts/mongo.js';
import { settings, root } from '../src/config.js';
import { connect, type Store } from '../src/repositories/store.js';
import { createApp } from '../src/app.js';
import { type Incoming, type Mail, decode } from '../src/integrations/mail.js';
import { classification, type Agent } from '../src/integrations/agent.js';
import type { Receipt, Suggestion } from '../src/domain.js';
import * as domain from '../src/domain.js';
import { Reconciliation } from '../src/services/reconciliation.js';

let mongo: Awaited<ReturnType<typeof temporaryMongo>>;
let s: Store;
let api: ReturnType<typeof request.agent>;
let server: ReturnType<typeof createApp>;
const c = settings({
  ORG_EMAIL: 'ar@organization.invalid',
  TEST_CUSTOMER_EMAIL: 'test@customer.invalid',
  OPERATOR_PASSWORD: randomUUID(),
});
const action = { 'X-Acme-Action': '1' };
const sample = join(root, 'data', 'bank_statement_sample.csv');
const send = vi.fn<Mail['send']>(async () => undefined);
const read = vi.fn<Mail['read']>(async () => ({
  messages: [],
  cursor: { _id: c.ORG_EMAIL!, uid: 1, validity: '1' },
}));
const agent = vi.fn<Agent>(async () => ({
  intents: ['balance', 'how_to_pay'],
  confidence: 0.95,
  review_draft: '',
}));
function email(body: string, other: Partial<Incoming> = {}): Incoming {
  return {
    id: '<' + randomUUID() + '@customer.invalid>',
    sender: c.TEST_CUSTOMER_EMAIL!,
    body,
    subject: 'Question',
    references: [],
    automatic: false,
    ...other,
  };
}
async function upload() {
  const response = await api.post('/api/statements').set(action).attach('file', sample).expect(200);
  return response.body.rows as (Receipt & { suggestion: Suggestion })[];
}
async function paidClaim(body: string, other: Partial<Incoming> = {}) {
  const inbound = email(body, other);
  agent.mockResolvedValueOnce({ confidence: 0.98, intents: ['paid_claim'], review_draft: '' });
  await server.collections.receive(inbound);
  return inbound;
}
beforeAll(async () => {
  const overdue = domain.overdue;
  vi.spyOn(domain, 'overdue').mockImplementation((i) => overdue(i, '2026-12-28'));
  mongo = await temporaryMongo();
  s = await connect({ ...c, MONGODB_URI: mongo.getUri() });
  server = createApp(s, c, { read, send }, agent);
  api = request.agent(server.app);
  await api.post('/api/session').set(action).send({ password: c.OPERATOR_PASSWORD }).expect(204);
}, 180000);
beforeEach(async () => {
  vi.clearAllMocks();
  await s.reset(c);
});
afterAll(async () => {
  vi.restoreAllMocks();
  await s?.db.client.close();
  await mongo?.stop();
});
it('protects data and mutations, filters invoices and returns per-customer balances', async () => {
  await request(server.app).get('/api/health').expect(200);
  await request(server.app).get('/api/customers').expect(401);
  await api.post('/api/demo/reset').send({ confirm: true }).expect(403);
  await api.get('/api/customers').set('Origin', 'https://unknown.invalid').expect(403);
  expect((await api.get('/api/invoices?overdue=true').expect(200)).body).toHaveLength(17);
  const customers = (await api.get('/api/customers').expect(200)).body;
  expect(customers).toHaveLength(9);
  expect(customers[1].outstanding).toBe(11800000);
  await api.get('/api/invoices?status[$ne]=paid').expect(422);
  await api
    .patch('/api/customers/C001/email')
    .set(action)
    .send({ email: c.TEST_CUSTOMER_EMAIL })
    .expect(409);
  await api.patch('/api/customers/C001/email').set(action).send({ email: 'bad' }).expect(422);
  await api
    .patch('/api/customers/C001/email')
    .set(action)
    .send({ email: 'changed@example.com' })
    .expect(200);
  await api.post('/api/demo/reset').set(action).send({ confirm: true }).expect(204);
  expect((await s.customer('C001')).contact_email).toBe('customer1@example.com');
});
it('threads messages, records claims, settles only once and stops reminders after approval', async () => {
  const reminder = (await api.post('/api/invoices/INV-1004/reminders').set(action).expect(200)).body;
  expect(reminder.state).toBe('preview');
  expect(reminder.body).toContain('59,000.00');
  await api.post('/api/invoices/INV-1003/reminders').set(action).expect(409);
  const inbound = email('How much is outstanding? And your bank details?', {
    references: [reminder._id],
  });
  await server.collections.receive(inbound);
  await server.collections.receive(inbound);
  expect(agent).toHaveBeenCalledTimes(1);
  expect(agent.mock.calls[0][0].invoices.map((i) => i._id)).toEqual(['INV-1004', 'INV-1005']);
  const thread = (await api.get('/api/conversations/' + reminder.thread).expect(200)).body;
  expect(thread.messages).toHaveLength(3);
  expect(thread.messages[2].body).toContain('1,18,000.00');
  expect(thread.messages[2].body).not.toContain('INV-1006');
  expect(thread.messages[2].body).toContain('EXMP0000142');
  agent.mockResolvedValueOnce({ confidence: 0.98, intents: ['paid_claim'], review_draft: '' });
  const claim = email('We paid INV-1004 yesterday', { references: [reminder._id] });
  await server.collections.receive(claim);
  expect((await s.messages.findOne({ _id: claim.id }))?.claim).toBe(claim.body);
  const acknowledgment = await s.messages.findOne({ in_reply_to: claim.id });
  expect(acknowledgment?.body).toContain('check it against our bank statement');
  expect(acknowledgment?.body).not.toContain('INR');
  const [r] = await upload();
  expect((await s.invoice('INV-1004')).balance_due).toBe(5900000);
  const approve = () =>
    api
      .post('/api/receipts/' + r._id + '/approve')
      .set(action)
      .send({ allocations: r.suggestion.allocations });
  const results = await Promise.all([approve(), approve()]);
  expect(results.map((v) => v.status).sort()).toEqual([200, 409]);
  expect((await upload())[0].state).toBe('approved');
  expect(await s.payments.countDocuments()).toBe(1);
  expect((await s.invoice('INV-1004')).status).toBe('paid');
  await api.post('/api/invoices/INV-1004/reminders').set(action).expect(409);
  await server.collections.receive(email('Current balance?', { references: [reminder._id] }));
  const next = (await api.get('/api/conversations/' + reminder.thread)).body.messages.at(-1).body;
  expect(next).toContain('INV-1005');
  expect(next).not.toContain('INV-1004');
  expect(send).not.toHaveBeenCalled();
  await api.post('/api/demo/reset').set(action).send({ confirm: true }).expect(204);
  expect(await s.messages.countDocuments()).toBe(0);
  expect(await s.receipts.countDocuments()).toBe(0);
  expect((await s.invoice('INV-1004')).balance_due).toBe(5900000);
});
it('links a later payment email, resolves two equal balances and preserves the email after approval', async () => {
  const fixture = join(root, 'backend/tests/fixtures/statement-payment-email.csv');
  const { body: statement } = await api
    .post('/api/statements')
    .set(action)
    .attach('file', fixture)
    .expect(200);
  expect(statement.rows[0].suggestion.allocations).toEqual([]);
  const row = async () =>
    (await api.get('/api/statements/' + statement._id + '/rows').expect(200)).body.rows[0];
  const claim = await paidClaim('We paid INV-1004 yesterday, reference\nn123456789.');
  const linked = await row();
  expect(linked.payment_emails).toMatchObject([
    {
      _id: claim.id,
      sender: claim.sender,
      body: claim.body,
      invoice_numbers: ['INV-1004'],
      customer_id: 'C002',
    },
  ]);
  expect(linked.suggestion.reason).toContain('Payment email');
  expect(linked.suggestion.score).toBeLessThanOrEqual(100);
  expect(linked.suggestion.allocations).toEqual([
    { invoice_number: 'INV-1004', version: 1, amount: 5900000 },
  ]);
  expect((await s.invoice('INV-1004')).balance_due).toBe(5900000);
  expect(await s.payments.countDocuments()).toBe(0);
  const thread = (await api.get('/api/conversations/' + linked.payment_emails[0].thread).expect(200))
    .body;
  expect(thread.messages[0]._id).toBe(claim.id);
  await api
    .post('/api/receipts/' + linked._id + '/approve')
    .set(action)
    .send({ allocations: linked.suggestion.allocations })
    .expect(200);
  expect(await row()).toMatchObject({ state: 'approved', payment_emails: linked.payment_emails });
  expect((await s.invoice('INV-1005')).balance_due).toBe(5900000);
  expect(send).not.toHaveBeenCalled();
});
it('uses one exact reference per credit, counts repeats once and abstains on conflicting claims', async () => {
  const bank = new Reconciliation(s);
  const csv = (rows: string[]) =>
    Buffer.from(['txn_date,narration,reference,credit,debit,currency', ...rows].join('\n'));
  await paidClaim('Paid INV-1004. UTR: N123456789');
  const statement = await bank.upload(
    csv([
      '2026-10-02,NEFT CR,N123456789,59000,,INR',
      '2026-10-02,NEFT CR,N12345678,59000,,INR',
      '2026-10-02,NEFT CR,N1234567890,59000,,INR',
      '2026-10-02,NEFT CR,,59000,,INR',
      '2026-10-02,NEFT DR,N123456789,,59000,INR',
    ]),
  );
  const first = statement.rows[0];
  expect(first.suggestion?.allocations[0]?.invoice_number).toBe('INV-1004');
  expect(statement.rows.slice(1).every((r) => !r.payment_emails)).toBe(true);
  const current = async () => (await bank.details(statement._id)).rows[0];
  await paidClaim('Paid INV-1004. Ref N123456789');
  expect((await current()).suggestion).toEqual(first.suggestion);
  await paidClaim('Paid INV-1005. Ref N123456789');
  expect((await current()).suggestion).toMatchObject({
    allocations: [],
    reason: expect.stringContaining('disagree'),
  });
  const duplicate = await bank.upload(csv(['2026-10-04,NEFT CR,n123456789,59000,,INR']));
  expect(duplicate.rows[0].duplicate_risk).toBe(true);
  expect(duplicate.rows[0].payment_emails).toBeUndefined();
  expect((await current()).payment_emails).toBeUndefined();
});
it('ignores untrusted senders, promises, held claims, wrong owners and changed contacts', async () => {
  const body = 'We paid INV-1004. Ref 624811204417';
  await server.collections.receive(email(body, { sender: 'unknown@example.com' }));
  await server.collections.receive(email(body, { sender: 'customer1@example.com' }));
  await server.collections.receive(email(body, { automatic: true }));
  expect(agent).not.toHaveBeenCalled();
  agent.mockResolvedValueOnce({ confidence: 1, intents: ['promise'], review_draft: '' });
  await server.collections.receive(email('We will pay INV-1004, ref 624811204417'));
  agent.mockResolvedValueOnce({ confidence: 0.4, intents: ['paid_claim'], review_draft: '' });
  await server.collections.receive(email(body));
  await paidClaim(body + ' We dispute this invoice.');
  expect(await s.messages.countDocuments({ payment_reference: { $exists: true } })).toBe(0);
  await paidClaim(body);
  const [match] = await upload();
  expect(match.suggestion.reason).toContain('Payment email');
  await api
    .patch('/api/customers/C002/email')
    .set(action)
    .send({ email: 'new@example.com' })
    .expect(200);
  expect((await upload())[0].suggestion.reason).not.toContain('Payment email');
});
it('never lets an email override a conflicting payer, invoice, date, amount or currency', async () => {
  const conflicts = [
    '2026-10-02,REDWOOD CLINICS,N00001,59000,,INR',
    '2026-10-02,KESTREL FOODS INV-1005,N00002,59000,,INR',
    '2026-08-01,KESTREL FOODS,N00003,59000,,INR',
    '2026-10-02,KESTREL FOODS,N00004,59001,,INR',
    '2026-10-02,KESTREL FOODS,N00005,59000,,USD',
  ];
  for (const row of conflicts) await paidClaim('We paid INV-1004. Reference ' + row.split(',')[2]);
  const input = ['txn_date,narration,reference,credit,debit,currency', ...conflicts].join('\n');
  const { rows } = await new Reconciliation(s).upload(Buffer.from(input));
  for (const row of rows) {
    expect(row.payment_emails).toHaveLength(1);
    expect(row.suggestion?.allocations).toEqual([]);
  }
});
it('rejects or manually overrides a match, handles partial payments, enforces TDS policy and commits a split', async () => {
  const rows = await upload();
  const approved = (n: number, decision?: string) =>
    api
      .post('/api/receipts/' + rows[n]._id + '/approve')
      .set(action)
      .send({ allocations: rows[n].suggestion.allocations.map((a) => ({ ...a, decision })) });
  await approved(1).expect(422);
  await approved(1, 'tds').expect(422);
  await approved(1, 'leave_open').expect(200);
  expect((await s.invoice('INV-1013')).balance_due).toBe(27200000);
  await approved(2, 'tds').expect(200);
  expect(await s.invoice('INV-1007')).toMatchObject({
    status: 'paid',
    amount_paid: 32400000,
    tds: 3000000,
    balance_due: 0,
  });
  await approved(9).expect(200);
  for (const n of [1010, 1011, 1012]) expect((await s.invoice('INV-' + n)).balance_due).toBe(0);
  await api
    .post('/api/receipts/' + rows[0]._id + '/reject')
    .set(action)
    .expect(200);
  await approved(0).expect(409);
  expect((await s.invoice('INV-1004')).status).toBe('sent');
  await api
    .post('/api/receipts/' + rows[11]._id + '/approve')
    .set(action)
    .send({ allocations: [{ version: 1, invoice_number: 'INV-1017', amount: 8850000 }] })
    .expect(200);
  expect((await s.invoice('INV-1017')).status).toBe('paid');
});
it('rolls back a split with a stale last invoice and keeps the statement pending', async () => {
  const r = (await upload())[9];
  const allocations = r.suggestion.allocations;
  allocations[2].version = 77;
  await expect(new Reconciliation(s).approve(r._id, { allocations })).rejects.toThrow();
  expect((await s.invoice('INV-1010')).balance_due).toBe(8260000);
  expect(await s.payments.countDocuments()).toBe(0);
  expect((await s.receipts.findOne({ _id: r._id }))?.state).toBe('pending');
});
it('flags reused bank references and rejects an unconfirmed duplicate', async () => {
  const first = (await upload())[0];
  const input = Buffer.from(
    'txn_date,narration,reference,credit,debit,currency\n2026-09-05,KESTREL FOODS INV1004,' +
      first.reference +
      ',59000,,INR',
  );
  const bank = new Reconciliation(s);
  const duplicate = (await bank.upload(input)).rows[0];
  expect(duplicate.duplicate_risk).toBe(true);
  await expect(
    bank.approve(duplicate._id, { allocations: first.suggestion.allocations }),
  ).rejects.toThrow('duplicate');
  expect(await s.payments.countDocuments()).toBe(0);
});
it('refuses cross-thread replies and stale destinations after an email edit', async () => {
  const reminder = await server.collections.reminder('INV-1004');
  const impostor = email('Balance?', { sender: 'customer1@example.com', references: [reminder._id] });
  await server.collections.receive(impostor);
  const blocked = await s.conversations.findOne({ last_id: impostor.id });
  expect(blocked?.customer_id).toBeNull();
  expect(agent).not.toHaveBeenCalled();
  await server.collections.receive(email('I dispute this invoice', { references: [reminder._id] }));
  const review = await s.conversations.findOne({ _id: reminder.thread });
  await api
    .patch('/api/customers/C002/email')
    .set(action)
    .send({ email: 'new@example.com' })
    .expect(200);
  await expect(
    server.collections.reply(reminder.thread, 'Let us review this.', review!.last_id),
  ).rejects.toThrow('Contact changed');
  expect(agent).toHaveBeenCalledOnce();
  expect(agent.mock.calls[0][0].reviewRequired).toBe(true);
});
it('keeps payment promises open, handles ordinary payment questions and reviews provider outages', async () => {
  agent.mockResolvedValueOnce({ intents: ['promise'], confidence: 0.99, review_draft: '' });
  await server.collections.receive(email('We will pay Friday'));
  const msg = await s.messages.findOne({ claim: 'We will pay Friday' });
  expect(msg?.intent).toContain('promise');
  expect((await s.invoice('INV-1004')).status).toBe('sent');
  await server.collections.receive(email('How can we pay?'));
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(2);
  agent.mockRejectedValueOnce(new Error('timeout'));
  await server.collections.receive(email('Any other invoices?'));
  expect(await s.conversations.countDocuments({ state: 'review' })).toBe(1);
  expect((await s.conversations.findOne({ state: 'review' }))?.draft_source).toBe('template');
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(2);
});
it('escalates unsafe emails and invalid generated facts without sending them', async () => {
  await server.collections.receive(email('Balance?', { sender: 'unknown@example.com' }));
  await server.collections.receive(email('How about INV-1010?'));
  await server.collections.receive(email('On leave', { automatic: true }));
  expect(agent).not.toHaveBeenCalled();
  await server.collections.receive(email('Extension please, I dispute this invoice.'));
  agent.mockImplementationOnce(async () =>
    classification.parse({ intents: ['balance'], confidence: 0.99, draft: 'You owe 200 USD' }),
  );
  await server.collections.receive(email('Balance?'));
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(0);
  expect((await api.get('/api/conversations?state=review')).body).toHaveLength(4);
  const review = await s.conversations.findOne({ reason: 'Sensitive request or existing review' });
  const reply = (body: string) =>
    api
      .post('/api/conversations/' + review!._id + '/reply')
      .set(action)
      .send({ body, last_id: review!.last_id });
  await reply('You owe USD 1234').expect(422);
  await reply('We will review your request. {{balance}}').expect(200);
  await reply('Again').expect(409);
});
it('renders each requested section once and holds mixed sensitive or uncertain plans', async () => {
  agent.mockResolvedValueOnce({
    intents: ['invoice', 'balance', 'how_to_pay'],
    confidence: 1,
    review_draft: 'This must never be auto-sent.',
  });
  await server.collections.receive(email('Can you list my invoices, balance and bank details?'));
  const reply = await s.messages.findOne({ direction: 'out' });
  expect(reply?.body.match(/Total outstanding/g)).toHaveLength(1);
  expect(reply?.body.match(/Payment methods/g)).toHaveLength(1);
  expect(reply?.body).not.toContain('auto-sent');
  agent.mockResolvedValueOnce({ intents: ['balance', 'dispute'], confidence: 1, review_draft: '' });
  await server.collections.receive(email('This bill seems off. How much do I owe?'));
  agent.mockResolvedValueOnce({
    intents: ['balance'],
    confidence: 0.5,
    review_draft: 'Could you clarify which billing period you meant?',
  });
  await server.collections.receive(email('Balance?'));
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(1);
  expect(await s.conversations.countDocuments({ state: 'review' })).toBe(2);
  expect(await s.conversations.countDocuments({ draft_source: 'gemini' })).toBe(1);
});
it('requires a human to edit or send a scoped AI draft even if the model missed the hold', async () => {
  const text = 'Thank you for raising this billing concern. Which line item looks unfamiliar?';
  agent.mockResolvedValueOnce({ intents: ['invoice'], confidence: 1, review_draft: text });
  const inbound = email('I dispute the last invoice. Can you explain the charges?');
  await server.collections.receive(inbound);
  expect(agent.mock.calls[0][0].reviewRequired).toBe(true);
  const thread = await s.conversations.findOne({ last_id: inbound.id });
  expect(thread).toMatchObject({ state: 'review', draft_source: 'gemini' });
  expect(thread?.draft).toContain(text);
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(0);
  const edited = 'We will check the disputed charge. {{balance}}';
  const sent = await server.collections.reply(thread!._id, edited, inbound.id);
  expect(sent.body).toContain('We will check the disputed charge.');
  expect(sent.body).toContain('INV-1004');
  expect(sent.body).not.toContain(text);
  expect((await s.conversations.findOne({ _id: thread!._id }))?.draft_source).toBeFalsy();
});
it('sends the same full reviewed reply it stores, including both blocks before the signature', async () => {
  const config = { ...c, MAIL_MODE: 'live' as const, TEST_CUSTOMER_EMAIL: 'arjun@consenting-demo.org' };
  await s.reset(config);
  const { collections } = createApp(s, config, { read, send }, agent);
  const note = 'Thank you for your request. Our team will review the proposed change.';
  agent.mockResolvedValueOnce({ intents: ['extension'], confidence: 1, review_draft: note });
  const inbound = email('Could we have more time to pay?', { sender: config.TEST_CUSTOMER_EMAIL });
  await collections.receive(inbound);
  const thread = await s.conversations.findOne({ last_id: inbound.id });
  expect(thread?.draft).toContain(note);
  // Reproduce a client that appended both blocks to an already signed draft.
  const draft = thread!.draft + '\n\n{{balance}}\n\n{{payment}}';
  const result = await collections.reply(thread!._id, draft, inbound.id);
  expect(send).toHaveBeenCalledOnce();
  const outgoing = send.mock.calls[0][0];
  expect(outgoing.body).toBe(result.body);
  expect((await s.messages.findOne({ _id: outgoing.id }))?.body).toBe(outgoing.body);
  expect(outgoing.body).toContain(note + '\n\nYour outstanding invoices are');
  expect(outgoing.body).toContain('INV-1005 — INR 59,000.00, due 2026-10-20');
  expect(outgoing.body).toContain('Total outstanding: INR 1,18,000.00\n\nPayment methods:');
  expect(outgoing.body).toMatch(
    /Account 000111222333, IFSC EXMP0000142, SWIFT EXMPINBBXXX\n\nAccounts Team · AcmeCorp$/,
  );
  expect(outgoing.body).not.toContain('{{');
});
it('rejects unsafe model drafts while retaining the hold', async () => {
  for (const bad of [
    'We approved the change you requested.',
    'Please pay USD 500 to us immediately.',
    'Please contact Redwood about the invoice.',
    'Please review the update at www.example.com',
    'We can accept your terms. {{balance}}',
  ]) {
    agent.mockResolvedValueOnce({ intents: ['extension'], confidence: 1, review_draft: bad });
    const m = email('Please give us more time.');
    await server.collections.receive(m);
    const held = await s.conversations.findOne({ last_id: m.id });
    expect(held?.state).toBe('review');
    expect(held?.draft_source).toBe('template');
    expect(held?.draft).not.toContain(bad);
  }
  expect(await s.messages.countDocuments({ direction: 'out' })).toBe(0);
});
it('parses raw email, strips quoted content, and detects unsafe reply routing', async () => {
  const decoded = await decode(
    Buffer.from(
      'From: User <one@example.org>\r\nReply-To: two@example.org\r\nIn-Reply-To: <one@host>\r\nSubject: Re: Question\r\n\r\nPlease advise.\r\nOn Monday someone wrote:\r\n> old text',
    ),
    'fallback',
  );
  expect(decoded.body).toBe('Please advise.');
  expect(decoded.references).toContain('<one@host>');
  expect(decoded.unsafe).toBeTruthy();
});
it('uses injected mail transport for live inbox polls, prevents duplicate sends and flags SMTP failure', async () => {
  const config = { ...c, MAIL_MODE: 'live' as const, TEST_CUSTOMER_EMAIL: 'arjun@consenting-demo.org' };
  await s.reset(config);
  const { collections } = createApp(s, config, { read, send }, agent);
  const message = email('Balance?', { sender: config.TEST_CUSTOMER_EMAIL });
  read.mockResolvedValueOnce({
    messages: [message],
    cursor: { _id: c.ORG_EMAIL!, validity: '1', uid: 1 },
  });
  await collections.readInbox();
  await collections.receive(message);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].to).toBe(config.TEST_CUSTOMER_EMAIL);
  send.mockRejectedValueOnce(new Error('transport unavailable'));
  await expect(collections.reminder('INV-1004')).rejects.toThrow('SMTP delivery uncertain');
  expect(await s.messages.countDocuments({ state: 'uncertain' })).toBe(1);
  await expect(collections.reminder('INV-1004')).rejects.toThrow('Reminder already');
});
