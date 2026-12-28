import { randomUUID } from 'node:crypto';
import { createServer } from 'vite';
import { startApi } from '../../backend/scripts/browser-test.ts';

export default async function setup() {
  const password = randomUUID();
  process.env.E2E_PASSWORD = password;
  process.env.API_PORT = '4193';
  const stop = await startApi(password);
  try {
    const server = await createServer({ server: { port: 5193, strictPort: true }, logLevel: 'error' });
    await server.listen();
    return async () => {
      await server.close();
      await stop();
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
