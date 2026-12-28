import express from 'express';
import helmet from 'helmet';
import { type Config } from './config.js';
import type { Store } from './repositories/store.js';
import { access, errors } from './middleware/access.js';
import { accounts } from './routes/accounts.js';
import { workflows } from './routes/workflows.js';
import { Collections } from './services/collections.js';
import { mailClient, type Mail } from './integrations/mail.js';
import { gemini } from './integrations/agent.js';
import { Serial } from './jobs/runner.js';

export function createApp(store: Store, c: Config, mail: Mail = mailClient(c), agent = gemini(c)) {
  const app = express();
  const queue = new Serial();
  const collections = new Collections(store, c, mail, agent);
  app.use(helmet(), express.json({ limit: '32kb' }));
  app.get('/api/health', async (_req, res) => {
    await store.db.command({ ping: 1 });
    res.json({ status: 'ok' });
  });
  app.use('/api', access(c, store), accounts(store, c, queue), workflows(store, collections, queue));
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });
  app.use(errors);
  return { app, collections, queue };
}
