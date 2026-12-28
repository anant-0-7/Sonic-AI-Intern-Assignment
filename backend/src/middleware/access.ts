import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type ErrorRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { MulterError } from 'multer';
import { MongoServerError } from 'mongodb';
import type { Config } from '../config.js';
import type { Store } from '../repositories/store.js';
import { ApiError, requireThat } from '../domain.js';

const sessionId = (value?: string) => value?.match(/(?:^|;\s*)acme_sid=([a-f0-9]{64})(?:;|$)/)?.[1];
export function access(c: Config, s: Store) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (origin) {
      requireThat(
        [
          c.WEB_ORIGIN,
          c.WEB_ORIGIN.replace('://localhost:', '://127.0.0.1:'),
          'http://localhost:' + c.PORT,
          'http://127.0.0.1:' + c.PORT,
        ].includes(origin),
        'Origin blocked',
        403,
      );
      res.vary('Origin').set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'Content-Type, X-Acme-Action',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE',
      });
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method))
      requireThat(req.get('X-Acme-Action') === '1', 'Missing action header', 403);
    next();
  });
  router.post(
    '/session',
    rateLimit({ windowMs: 60000, limit: 10, skipSuccessfulRequests: true }),
    async (req, res) => {
      const password = z.strictObject({ password: z.string().max(256) }).parse(req.body).password;
      const a = Buffer.from(password),
        b = Buffer.from(c.OPERATOR_PASSWORD);
      requireThat(a.length === b.length && timingSafeEqual(a, b), 'Invalid password', 401);
      const _id = randomBytes(32).toString('hex'),
        maxAge = 8 * 3600000;
      await s.sessions.insertOne({ _id, expires: new Date(Date.now() + maxAge) });
      res
        .cookie('acme_sid', _id, { httpOnly: true, sameSite: 'strict', maxAge, path: '/api' })
        .sendStatus(204);
    },
  );
  router.use(async (req, _res, next) => {
    const _id = sessionId(req.get('cookie'));
    requireThat(
      _id && (await s.sessions.findOne({ _id, expires: { $gt: new Date() } })),
      'Sign in required',
      401,
    );
    next();
  });
  router.delete('/session', async (req, res) => {
    await s.sessions.deleteOne({ _id: sessionId(req.get('cookie'))! });
    res.clearCookie('acme_sid', { path: '/api' }).sendStatus(204);
  });
  router.use(rateLimit({ windowMs: 60000, limit: 40, skip: (req) => req.method === 'GET' }));
  return router;
}
export const errors: ErrorRequestHandler = (e, _req, res, _next) => {
  if (e instanceof z.ZodError) {
    res.status(422).json({ error: 'Invalid request', fields: e.issues.map((i) => i.path.join('.')) });
    return;
  }
  if (e instanceof ApiError) {
    res.status(e.status).json({ error: e.message });
    return;
  }
  if (e instanceof MongoServerError && e.code === 11000) {
    res.status(409).json({ error: 'Duplicate record' });
    return;
  }
  if (e instanceof MulterError || e?.status === 413) {
    res.status(413).json({ error: 'Invalid or oversized upload or request' });
    return;
  }
  if (e?.status === 400) {
    res.status(400).json({ error: 'Malformed request' });
    return;
  }
  console.error('API error', e?.name);
  res.status(500).json({ error: 'Unexpected server error' });
};
