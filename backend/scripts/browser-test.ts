import { settings } from '../src/config.js';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { connect } from '../src/repositories/store.js';
import { temporaryMongo } from './mongo.js';

// Never load the operator's .env or permit live integrations in browser tests.
export async function startApi(password: string) {
  const mongo = await temporaryMongo();
  try {
    const config = settings({
      MONGODB_URI: mongo.getUri(),
      OPERATOR_PASSWORD: password,
      WEB_ORIGIN: 'http://127.0.0.1:5193',
      PORT: '4193',
    });
    const store = await connect(config);
    const { app, queue, collections } = createApp(store, config, undefined, async ({ body }) =>
      body.startsWith('We paid')
        ? { intents: ['paid_claim'], confidence: 1, review_draft: '' }
        : {
            intents: ['extension'],
            confidence: 1,
            review_draft:
              'Thank you for explaining your request for extra time. Our team will review the proposed change.',
          },
    );
    await collections.receive({
      id: '<paid@customer.invalid>',
      sender: 'customer2@example.com',
      subject: 'Payment for INV-1004',
      body: 'We paid INV-1004 yesterday, reference N123456789.',
      references: [],
      automatic: false,
    });
    // Drive the same review path as a real inbound message without connecting to IMAP.
    for (const sender of ['customer2@example.com', 'unknown@example.com']) {
      await collections.receive({
        id: '<review-' + sender + '>',
        sender,
        subject: 'Request from ' + sender,
        references: [],
        automatic: false,
        body: 'Could we have an extension on our payment?',
      });
    }
    const server = app.listen(config.PORT, '127.0.0.1');
    await once(server, 'listening');
    return async () => {
      server.close();
      await queue.drain();
      await store.db.client.close();
      await mongo.stop();
    };
  } catch (e) {
    await mongo.stop();
    throw e;
  }
}
