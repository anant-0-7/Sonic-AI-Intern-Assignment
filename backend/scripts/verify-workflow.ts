import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig, root, settings } from '../src/config.js';
import { temporaryMongo } from './mongo.js';
import { connect } from '../src/repositories/store.js';
import { createApp } from '../src/app.js';
import { decode, mailId } from '../src/integrations/mail.js';
import { gemini } from '../src/integrations/agent.js';
import { Reconciliation } from '../src/services/reconciliation.js';

async function verify() {
  const { GEMINI_API_KEY, GEMINI_MODEL } = loadConfig();
  if (!GEMINI_API_KEY) throw new Error('Missing key');
  const mongo = await temporaryMongo();
  try {
    const c = settings({
      GEMINI_API_KEY,
      GEMINI_MODEL,
      MONGODB_URI: mongo.getUri(),
      ORG_EMAIL: 'accounts@example.com',
      TEST_CUSTOMER_EMAIL: 'tester@example.com',
      MAIL_MODE: 'preview',
    });
    const s = await connect(c);
    try {
      const agent = gemini(c);
      let calls = 0;
      const { collections } = createApp(s, c, undefined, async (ctx) => {
        calls++;
        const plan = await agent(ctx);
        console.log('Gemini selected', plan.intents.join(', '), 'with confidence', plan.confidence);
        return plan;
      });
      let parent = '';
      async function receive(body: string) {
        const id = mailId();
        const raw = [
          'From: tester@example.com',
          'Subject: Accounts question',
          'Message-ID: ' + id,
          ...(parent ? ['In-Reply-To: ' + parent] : []),
          '',
          body,
        ].join('\r\n');
        const message = await decode(Buffer.from(raw), id);
        await collections.receive(message);
        const inbound = await s.messages.findOne({ _id: id });
        const answer = await s.messages.findOne({ in_reply_to: id, direction: 'out' });
        parent = answer?._id ?? id;
        const thread = await s.conversations.findOne({ _id: inbound!.thread });
        if (thread?.state === 'review') console.log('Review reason', thread.reason);
        return { inbound, answer, thread };
      }
      const first = await receive('What is our outstanding balance and how can we pay?');
      const body = first.answer?.body ?? '';
      assert.equal(first.answer?.state, 'preview');
      assert.deepEqual(body.match(/INV-\d+/g), ['INV-1004', 'INV-1005']);
      assert.ok(body.includes('INR 1,18,000.00') && body.includes('EXMP0000142'));
      console.log('Verified both open invoices, total and payment instructions.');

      const claim = await receive('We paid INV-1004 yesterday.');
      assert.equal(claim.inbound?.claim, 'We paid INV-1004 yesterday.');
      assert.ok(claim.inbound?.intent?.includes('paid_claim'));
      assert.equal(claim.answer?.state, 'preview');
      assert.ok(claim.answer.body.includes('check it against our bank statement'));
      assert.doesNotMatch(claim.answer.body, /INR|INV-/);
      assert.equal((await s.invoice('INV-1004')).balance_due, 5900000);
      assert.equal(await s.payments.countDocuments(), 0);
      console.log('Payment claim acknowledged. No payment posted.');

      const bank = new Reconciliation(s);
      const statement = await bank.upload(
        await readFile(join(root, 'data', 'bank_statement_sample.csv')),
      );
      const row = statement.rows[0];
      const allocations = row.suggestion!.allocations;
      assert.equal(allocations[0]?.invoice_number, 'INV-1004');
      assert.equal(allocations.length, 1);
      await bank.approve(row._id, { allocations });
      assert.equal((await s.invoice('INV-1004')).balance_due, 0);
      await assert.rejects(collections.reminder('INV-1004'), /Only overdue sent invoices/);
      const next = await receive('What is my outstanding balance now?');
      assert.equal(next.thread?._id, first.thread?._id);
      assert.deepEqual(next.answer?.body.match(/INV-\d+/g), ['INV-1005']);
      assert.ok(next.answer?.body.includes('Total outstanding: INR 59,000.00'));
      console.log('Sample approval settled INV-1004. Only INV-1005 remains at INR 59,000.00.');

      const extension = await receive('Can you give us a ten day extension?');
      assert.equal(extension.thread?.state, 'review');
      assert.equal(extension.answer, null);
      assert.equal(calls, 4);
      assert.equal(extension.thread.draft_source, 'gemini');
      assert.ok(extension.thread.draft && extension.thread.draft.includes('Dear '));
      assert.doesNotMatch(extension.thread.draft, /[0-9]|approved|agreed|granted/i);
      console.log('Gemini drafted an extension acknowledgment for human review. No email sent.');
    } finally {
      await s.db.client.close();
    }
  } finally {
    await mongo.stop();
  }
}
verify().catch((e: unknown) => {
  console.error(
    'Workflow check failed.',
    e instanceof assert.AssertionError
      ? e.message.slice(0, 180)
      : 'Check Gemini and local MongoDB availability.',
  );
  process.exitCode = 1;
});
