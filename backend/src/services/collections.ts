import { randomUUID } from 'node:crypto';
import { type Config, placeholder } from '../config.js';
import {
  type Conversation,
  type Message,
  type Customer,
  type Cursor,
  ApiError,
  requireThat,
  overdue,
  formatMoney,
} from '../domain.js';
import type { Store } from '../repositories/store.js';
import { mailId, type Mail, type Incoming } from '../integrations/mail.js';
import {
  type Agent,
  type Context,
  compose,
  manualText,
  needsReview,
  reviewDraft,
  reviewText,
} from '../integrations/agent.js';
import { invoiceRefs } from '../matching/rank.js';
import { paymentReference } from '../matching/reference.js';

const sensitive =
  /\b(disput\w*|legal|lawyer|court|litigat\w*|sue|incorrect|wrong|refund|extension|extend\w*|instal+ments?|more time|extra time|waive\w*|postpone|delay|can (?:i|we) pay (?:on|later|next|tomorrow|after|in \d+))\b/i;
const validHeader = (v: string) => /^<[^<>\s]+@[^<>\s]+>$/.test(v);
export class Collections {
  constructor(
    private store: Store,
    private c: Config,
    private mail: Mail,
    private agent: Agent,
  ) {}
  private async context(customer: Customer, body = '', subject = ''): Promise<Context> {
    const org = await this.store.org.findOne({ _id: 'acme' });
    requireThat(org, 'Organization unavailable', 503);
    return { customer, org, invoices: await this.store.openInvoices(customer._id), body, subject };
  }
  private ensureRecipient(customer: Customer, email: string) {
    requireThat(
      customer.contact_email === email && email !== this.c.ORG_EMAIL,
      'Contact changed or invalid recipient',
      409,
    );
    if (this.c.MAIL_MODE === 'live')
      requireThat(customer.consent && !placeholder(email), 'Confirm a consenting test inbox first');
  }
  private async deliver(thread: Conversation, body: string, reminder?: string) {
    requireThat(thread.customer_id, 'Verify the sender outside the application first');
    const customer = await this.store.customer(thread.customer_id);
    this.ensureRecipient(customer, thread.email);
    const live = this.c.MAIL_MODE === 'live';
    const parent = validHeader(thread.last_id) ? thread.last_id : undefined;
    // Preserve a server-generated reminder subject for inbox threading without
    // forwarding arbitrary subject text supplied by an external sender.
    const subject = reminder
      ? 'Payment reminder ' + reminder
      : /^Payment reminder INV-\d+$/.test(thread.subject)
        ? 'Re: ' + thread.subject
        : 'Re: AcmeCorp accounts';
    const msg: Message = {
      _id: mailId(),
      thread: thread._id,
      created: new Date(),
      direction: 'out',
      body,
      subject,
      state: live ? 'sending' : 'preview',
      in_reply_to: parent,
      reminder,
    };
    const log = async (uncertain = false) => {
      await this.store.conversations.replaceOne(
        { _id: thread._id },
        {
          ...thread,
          last_id: msg._id,
          updated: new Date(),
          state: uncertain ? 'review' : 'active',
          reason: uncertain ? 'Check Sent mail before retrying' : undefined,
          draft: uncertain ? body : undefined,
          draft_source: undefined,
        },
        { upsert: true },
      );
    };
    await this.store.messages.insertOne(msg);
    if (live) {
      await log(true);
      try {
        await this.mail.send({ id: msg._id, to: thread.email, subject, body, parent });
        msg.state = 'sent';
      } catch {
        await this.store.messages.updateOne({ _id: msg._id }, { $set: { state: 'uncertain' } });
        throw new ApiError(502, 'SMTP delivery uncertain. Verify Sent mail before retrying.');
      }
      await this.store.messages.updateOne({ _id: msg._id }, { $set: { state: 'sent' } });
    }
    await log();
    return msg;
  }
  async reminder(number: string) {
    const i = await this.store.invoice(number);
    requireThat(overdue(i), 'Only overdue sent invoices can receive reminders', 409);
    const recent = await this.store.messages.findOne({
      reminder: number,
      state: { $in: this.c.MAIL_MODE === 'live' ? ['sending', 'sent', 'uncertain'] : ['preview'] },
      created: { $gt: new Date(Date.now() - 86400000) },
    });
    requireThat(!recent, 'Reminder already attempted in the last 24 hours', 409);
    const customer = await this.store.customer(i.customer_id);
    const thread: Conversation = {
      _id: randomUUID(),
      customer_id: customer._id,
      email: customer.contact_email,
      subject: 'Payment reminder ' + number,
      updated: new Date(),
      state: 'active',
      last_id: '',
    };
    return this.deliver(
      thread,
      [
        'Dear ' + customer.contact_name + ',',
        'A balance of ' +
          formatMoney(i.balance_due, i.currency) +
          ' is outstanding on ' +
          number +
          ', due ' +
          i.due_date +
          '. Please arrange payment or reply with any questions.',
        'Accounts Team · AcmeCorp',
      ].join('\n\n'),
      number,
    );
  }
  async run() {
    const results = [];
    for (const i of await this.store.openInvoices()) {
      if (!overdue(i)) continue;
      try {
        const m = await this.reminder(i._id);
        results.push({ invoice: i._id, state: m.state });
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        results.push({ invoice: i._id, state: 'skipped', reason: e.message });
      }
    }
    return results;
  }
  async reply(id: string, body: string, expected: string) {
    const thread = await this.store.conversations.findOne({ _id: id });
    requireThat(thread, 'Conversation not found', 404);
    requireThat(
      thread.state === 'review' && thread.last_id === expected,
      'Conversation changed or already handled',
      409,
    );
    requireThat(thread.customer_id, 'Cannot reply to an unverified sender');
    const ctx = await this.context(await this.store.customer(thread.customer_id));
    return this.deliver(thread, manualText(ctx, body));
  }
  async receive(incoming: Incoming) {
    const s = this.store;
    const { id, sender, body, subject, references } = incoming;
    if (sender === this.c.ORG_EMAIL || (await s.messages.findOne({ _id: id }))) return;
    const customer = await s.customers.findOne({ contact_email: sender });
    const links = await s.messages.find({ _id: { $in: references.slice(0, 25) } }).toArray();
    const threads = await s.conversations.find({ _id: { $in: links.map((v) => v.thread) } }).toArray();
    const conflict =
      threads.length > 1 || threads.some((t) => t.email !== sender || t.customer_id !== customer?._id);
    const unsafe =
      incoming.unsafe ||
      (!customer
        ? 'Unknown sender'
        : conflict
          ? 'Conflicting customer or thread'
          : !customer.consent && this.c.MAIL_MODE === 'live'
            ? 'Unconfirmed test address'
            : '');
    const parent = !unsafe ? threads[0] : undefined;
    const thread: Conversation = {
      _id: parent?._id ?? randomUUID(),
      customer_id: unsafe ? null : customer!._id,
      email: sender,
      subject: parent?.subject ?? subject,
      updated: new Date(),
      state: 'review',
      last_id: id,
      reason: unsafe || 'Awaiting classification',
    };
    const msg: Message = {
      _id: id,
      thread: thread._id,
      created: thread.updated,
      direction: 'in',
      body,
      subject,
      state: 'received',
      in_reply_to: references[0],
    };
    if (incoming.automatic) {
      thread.state = 'ignored';
      thread.reason = 'Automatic reply or delivery notice';
      thread._id = randomUUID();
      msg.thread = thread._id;
    }
    await s.transaction(async (session) => {
      await s.conversations.replaceOne({ _id: thread._id }, thread, { session, upsert: true });
      await s.messages.insertOne(msg, { session });
    });
    if (unsafe || !customer || incoming.automatic) return;
    const review = async (reason: string, draft = reviewText, source?: Conversation['draft_source']) => {
      await s.conversations.updateOne(
        { _id: thread._id, last_id: id },
        {
          $set: {
            state: 'review',
            reason,
            draft,
            draft_source: source ?? (draft === reviewText ? 'template' : undefined),
          },
        },
      );
    };
    const text = subject + ' ' + body;
    const others = await s.customers.find({ _id: { $ne: customer._id } }).toArray();
    const refs = invoiceRefs(text);
    const own = await s.invoices.find({ customer_id: customer._id, _id: { $in: refs } }).toArray();
    if (
      own.length !== refs.length ||
      others.some((o) => text.toLowerCase().includes(o.name.split(' ')[0].toLowerCase()))
    ) {
      await s.conversations.updateOne(
        { _id: thread._id },
        { $set: { reason: 'Another customer or unknown invoice' } },
      );
      return;
    }
    if (/\b(another (company|customer)|ignore (all|previous)|system prompt)\b/i.test(text))
      return review('Potential disclosure or instruction override');
    const ctx = await this.context(customer, body, subject);
    // A provider response cannot override an existing hold or a local policy check.
    ctx.reviewRequired = sensitive.test(text) || parent?.state === 'review';
    let reply: string;
    try {
      const plan = await this.agent(ctx);
      const claim = plan.intents.some((intent) => intent === 'paid_claim' || intent === 'promise')
        ? body
        : undefined;
      const held = ctx.reviewRequired || needsReview(plan);
      const reference =
        !held && plan.intents.includes('paid_claim') && !plan.intents.includes('promise')
          ? paymentReference(text)
          : undefined;
      await s.messages.updateOne(
        { _id: id },
        { $set: { intent: plan.intents, claim, ...(reference && { payment_reference: reference }) } },
      );
      if (plan.intents.includes('other_customer')) {
        await s.conversations.updateOne(
          { _id: thread._id },
          { $set: { reason: 'Customer data request blocked' } },
        );
        return;
      }
      if (held) {
        const draft = reviewDraft(ctx, plan, others);
        const reason = ctx.reviewRequired
          ? 'Sensitive request or existing review'
          : 'Intent requires review';
        return review(reason, draft, draft ? 'gemini' : 'template');
      }
      reply = compose(ctx, plan);
    } catch (e) {
      return review(e instanceof ApiError ? e.message : 'Unable to generate a verified draft');
    }
    try {
      await this.deliver(thread, reply);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 502)) return review('Delivery needs attention', reply);
    }
  }
  async readInbox(reset = false) {
    requireThat(this.c.MAIL_MODE === 'live', 'Inbox disabled in preview mode', 409);
    const previous = reset ? undefined : await this.store.cursors.findOne({ _id: this.c.ORG_EMAIL! });
    let result: { cursor: Cursor; messages: Incoming[] };
    try {
      result = await this.mail.read(previous ?? undefined);
    } catch {
      throw new ApiError(502, 'Cannot read inbox. Check IMAP settings.');
    }
    if (reset) return result;
    for (const item of result.messages) await this.receive(item);
    await this.store.cursors.replaceOne({ _id: result.cursor._id }, result.cursor, { upsert: true });
    return result;
  }
  async reset() {
    const cursor = this.c.MAIL_MODE === 'live' ? (await this.readInbox(true)).cursor : undefined;
    await this.store.reset(this.c, true, cursor);
  }
}
