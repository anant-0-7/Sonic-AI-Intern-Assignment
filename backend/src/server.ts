import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { createApp } from './app.js';
import { type Config, loadConfig } from './config.js';
import { connect } from './repositories/store.js';
import { startJobs } from './jobs/runner.js';

export async function serve(c: Config) {
  const store = await connect(c);
  try {
    const { app, queue, collections } = createApp(store, c);
    const server = app.listen(c.PORT, '127.0.0.1');
    await once(server, 'listening');
    const stopJobs = startJobs(c, queue, collections);
    console.log('Accounts API http://127.0.0.1:' + c.PORT + '/api | mail: ' + c.MAIL_MODE);
    if (c.temporary) console.log('Temporary local operator password:', c.OPERATOR_PASSWORD);
    const closed = once(server, 'close');
    const close = () => {
      stopJobs();
      server.close();
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    await closed;
    await queue.drain();
  } finally {
    await store.db.client.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve(loadConfig()).catch((e) => {
    console.error('Could not start API. Check .env, MongoDB replica set and port.', e.name);
    process.exitCode = 1;
  });
}
