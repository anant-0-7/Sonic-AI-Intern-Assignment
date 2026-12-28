import { config } from 'dotenv';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const blank = (value: unknown) => (value === '' ? undefined : value);
const optionalEmail = z.preprocess(blank, z.email().toLowerCase().optional());
const port = z.coerce.number().int().min(1).max(65535);
const schema = z.object({
  PORT: port.default(4000),
  WEB_ORIGIN: z
    .url()
    .default('http://localhost:5173')
    .transform((s) => new URL(s).origin),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//)
    .default('mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true'),
  OPERATOR_PASSWORD: z.preprocess(blank, z.string().min(12).max(256).optional()),
  MAIL_MODE: z.enum(['preview', 'live']).default('preview'),
  ORG_EMAIL: optionalEmail,
  TEST_CUSTOMER_EMAIL: optionalEmail,
  SMTP_HOST: z.string().min(1).default('smtp.gmail.com'),
  SMTP_PORT: port.default(465),
  IMAP_HOST: z.string().min(1).default('imap.gmail.com'),
  IMAP_PORT: port.default(993),
  MAIL_USERNAME: z.string().optional(),
  MAIL_PASSWORD: z.string().optional(),
  INBOX_POLL_SECONDS: z.coerce.number().int().min(15).max(3600).default(60),
  REMINDER_INTERVAL_HOURS: z.coerce.number().int().min(0).max(504).default(0),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.1-flash-lite'),
});
export const placeholder = (email: string) =>
  /@(?:example\.(?:org|com|net)|localhost)$|\.(?:invalid|test|example)$/i.test(email);
export function settings(env: NodeJS.ProcessEnv) {
  const parsed = schema.safeParse(env);
  if (!parsed.success)
    throw new Error(
      'Invalid configuration fields: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', '),
    );
  const c = parsed.data;
  if (c.MAIL_MODE === 'live' && (!c.ORG_EMAIL || placeholder(c.ORG_EMAIL) || !c.MAIL_PASSWORD))
    throw new Error('Live mail requires ORG_EMAIL and MAIL_PASSWORD');
  if (c.ORG_EMAIL && c.ORG_EMAIL === c.TEST_CUSTOMER_EMAIL)
    throw new Error('Use two distinct mailboxes');
  return {
    ...c,
    temporary: !c.OPERATOR_PASSWORD,
    OPERATOR_PASSWORD: c.OPERATOR_PASSWORD ?? randomBytes(18).toString('base64url'),
  };
}
export type Config = ReturnType<typeof settings>;
export function loadConfig() {
  config({ path: root + '.env', quiet: true });
  return settings(process.env);
}
