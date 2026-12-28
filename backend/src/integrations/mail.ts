import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import type { Cursor } from '../domain.js';

export interface Incoming {
  id: string;
  sender: string;
  subject: string;
  body: string;
  references: string[];
  automatic: boolean;
  unsafe?: string;
}
export interface Outgoing {
  id: string;
  to: string;
  subject: string;
  body: string;
  parent?: string;
}
export interface Mail {
  read: (cursor?: Cursor) => Promise<{ cursor: Cursor; messages: Incoming[] }>;
  send: (message: Outgoing) => Promise<void>;
}
export function mailId() {
  return '<' + randomUUID() + '@acme.invalid>';
}
export async function decode(raw: Buffer, fallback: string): Promise<Incoming> {
  const parsed = await simpleParser(raw, {
    skipHtmlToText: false,
    skipImageLinks: true,
    skipTextToHtml: true,
    maxHtmlLengthToParse: 200000,
  });
  const sender = parsed.from?.value[0]?.address?.toLowerCase() ?? '';
  const reply = parsed.replyTo?.value;
  const subject = parsed.subject ?? '';
  const auto = String(parsed.headers.get('auto-submitted') ?? 'no');
  const references = [parsed.inReplyTo, ...[parsed.references ?? []].flat().reverse()].filter(
    (s): s is string => Boolean(s),
  );
  const authentication = String(parsed.headers.get('authentication-results') ?? '');
  const unsafe =
    parsed.from?.value.length !== 1 ||
    !sender ||
    reply?.some((r) => r.address?.toLowerCase() !== sender) ||
    /dmarc=fail/i.test(authentication);
  const body = (parsed.text ?? '')
    .split(/(?:^|\n)(?:On .{1,300} wrote:|>+|--+ ?Original Message ?--+|--\s*$)/im)[0]
    .trim();
  return {
    id: parsed.messageId || fallback,
    sender,
    subject: subject.slice(0, 240),
    body: body.slice(0, 8000),
    references,
    automatic:
      auto.toLowerCase() !== 'no' ||
      /^(mailer-daemon|postmaster)@/i.test(sender) ||
      /out of office|automatic reply|undeliver(?:able|ed)|delivery status notification/i.test(subject),
    unsafe: unsafe
      ? 'Ambiguous or untrusted sender'
      : !body || body.length > 8000
        ? 'Unsupported message body'
        : undefined,
  };
}
export function mailClient(c: Config): Mail & { verify: () => Promise<boolean> } {
  const auth = { user: c.MAIL_USERNAME || c.ORG_EMAIL!, pass: c.MAIL_PASSWORD! };
  const transport = nodemailer.createTransport({
    host: c.SMTP_HOST,
    port: c.SMTP_PORT,
    secure: c.SMTP_PORT === 465,
    requireTLS: true,
    auth,
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    verify: () => transport.verify(),
    async send(m) {
      if (c.MAIL_MODE !== 'live') throw new Error('Preview prohibits SMTP');
      await transport.sendMail({
        from: c.ORG_EMAIL,
        to: m.to,
        messageId: m.id,
        subject: m.subject,
        text: m.body,
        inReplyTo: m.parent,
        references: m.parent ? [m.parent] : undefined,
        headers: { 'Auto-Submitted': 'auto-generated' },
      });
    },
    async read(cursor) {
      if (c.MAIL_MODE !== 'live') throw new Error('Preview prohibits IMAP');
      const client = new ImapFlow({
        host: c.IMAP_HOST,
        port: c.IMAP_PORT,
        secure: true,
        auth,
        logger: false,
        disableAutoIdle: true,
        connectionTimeout: 12000,
        socketTimeout: 30000,
      });
      client.on('error', () => {
        /* read failures are surfaced by the inbox job */
      });
      try {
        await client.connect();
        const box = await client.mailboxOpen('INBOX', { readOnly: true });
        const validity = String(box.uidValidity);
        const _id = c.ORG_EMAIL!;
        const last = box.uidNext - 1;
        const messages: Incoming[] = [];
        // First connection establishes a baseline so old mail is never answered.
        let uid = !cursor || cursor.validity !== validity || cursor._id !== _id ? last : cursor.uid;
        if (uid < last) {
          const ids = await client.search({ uid: String(uid + 1) + ':' + last }, { uid: true });
          for (const id of (ids || []).sort((a, b) => a - b).slice(0, 20)) {
            const fallback = validity + '-' + id;
            const metadata = await client.fetchOne(String(id), { size: true }, { uid: true });
            if (metadata) {
              const item =
                (metadata.size ?? 0) <= 2_000_000
                  ? await client.fetchOne(String(id), { source: true }, { uid: true })
                  : false;
              const failed: Incoming = {
                id: fallback,
                sender: '',
                subject: 'Message needs manual inspection',
                body: '',
                automatic: false,
                unsafe: 'Oversized or unreadable email',
                references: [],
              };
              messages.push(
                item && item.source ? await decode(item.source, fallback).catch(() => failed) : failed,
              );
            }
            uid = id;
          }
        }
        return { cursor: { _id, validity, uid }, messages };
      } finally {
        client.close();
      }
    },
  };
}
