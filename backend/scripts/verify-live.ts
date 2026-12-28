import { loadConfig, placeholder, root } from '../src/config.js';
import { mailClient } from '../src/integrations/mail.js';
import { compose, gemini } from '../src/integrations/agent.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError, customerSchema, orgSchema, invoiceSchema, open } from '../src/domain.js';

const c = loadConfig();
const missing = ['ORG_EMAIL', 'MAIL_PASSWORD', 'GEMINI_API_KEY'].filter((k) => !c[k as keyof typeof c]);
if (missing.length || placeholder(c.ORG_EMAIL ?? '')) {
  console.error(
    'Set a real test ORG_EMAIL, MAIL_PASSWORD and GEMINI_API_KEY in the root .env before verifying.',
  );
  process.exitCode = 1;
} else {
  const mail = mailClient({ ...c, MAIL_MODE: 'live' });
  async function check(name: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      console.log(name + ' passed');
    } catch (error) {
      // Provider errors can include request data. Report only the status or a local validation error.
      const status = error instanceof Error && 'status' in error ? error.status : undefined;
      const reason =
        error instanceof ApiError
          ? error.message
          : typeof status === 'number'
            ? 'Provider returned HTTP ' + status + '.'
            : 'Check credentials, provider settings and network access.';
      console.error(name + ' failed. ' + reason);
      process.exitCode = 1;
    }
  }
  await check('SMTP authentication', () => mail.verify());
  await check('IMAP read-only connection', () => mail.read());
  await check('Gemini structured reply using fictional data', async () => {
    const read = async (name: string) =>
      JSON.parse(await readFile(join(root, 'data', name + '.json'), 'utf8'));
    const customer = customerSchema
      .array()
      .parse(await read('customers'))
      .find((c) => c.customer_id === 'C002')!;
    const invoices = invoiceSchema
      .array()
      .parse(await read('invoices'))
      .filter((i) => i.customer_id === customer.customer_id)
      .map((i) => ({ ...i, _id: i.invoice_number, version: 1, tds: 0 }))
      .filter(open);
    const ctx = {
      org: { _id: 'acme', ...orgSchema.parse(await read('organization')) },
      customer: { _id: customer.customer_id, ...customer, consent: false },
      invoices,
      subject: 'Balance',
      body: 'What is our total outstanding balance?',
    };
    const reply = compose(ctx, await gemini(c)(ctx));
    if (
      reply.match(/INV-\d+/g)?.join(',') !== 'INV-1004,INV-1005' ||
      !reply.includes('Total outstanding: INR 1,18,000.00')
    )
      throw new ApiError(422, 'Unexpected open invoices or total for the sample customer.');
  });
}
