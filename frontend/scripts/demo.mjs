import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

// The two applications still communicate over /api. Run this only for a disposable preview.
const apiPort = Number(process.env.API_PORT || 4000);
const webPort = Number(process.env.WEB_PORT || 5173);
if (
  [apiPort, webPort].some((port) => !Number.isInteger(port) || port < 1 || port > 65535) ||
  apiPort === webPort
)
  throw new Error('Choose two distinct ports between 1 and 65535.');
const api = spawn(process.execPath, ['--import', 'tsx', 'scripts/local.ts'], {
  cwd: new URL('../../backend/', import.meta.url),
  env: {
    ...process.env,
    PORT: String(apiPort),
    WEB_ORIGIN: 'http://127.0.0.1:' + webPort,
    MAIL_MODE: 'preview',
  },
  stdio: 'inherit',
});
let server;
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  await server?.close();
  if (api.exitCode === null && !api.killed) api.kill('SIGTERM');
}
api.once('exit', (code) => {
  if (!closing) process.exitCode = code ?? 1;
  void stop();
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  // Wait until the seed and replica set are ready before presenting a login link.
  while (!closing) {
    await delay(400);
    const ok = await fetch('http://127.0.0.1:' + apiPort + '/api/health', {
      signal: AbortSignal.timeout(1000),
    })
      .then((res) => res.ok)
      .catch(() => false);
    if (ok) break;
  }
  if (!closing) {
    server = await createServer({ server: { port: webPort } });
    await server.listen();
    server.printUrls();
  }
} catch (error) {
  await stop();
  throw error;
}
