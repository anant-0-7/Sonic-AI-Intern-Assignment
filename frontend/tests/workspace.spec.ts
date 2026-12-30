import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
const sample = resolve('../data/bank_statement_sample.csv');
const login = async (page: Page) => {
  await page.goto('/');
  await page.getByPlaceholder('Enter password').fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Receivables overview' })).toBeVisible();
};
const shot = async (page: Page, name: string) => {
  if (!process.env.CAPTURE_UI) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '.local/' + name + '.png', fullPage: true, animations: 'disabled' });
};
const openNav = async (page: Page, name: string) => {
  await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  await expect(page.locator('main h1')).toContainText(new RegExp(name, 'i'));
};
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const close = (page: Page) => btn(page, 'Close').first().click();
test('review queue allows edits for known contacts and blocks unknown senders', async ({ page }) => {
  await login(page);
  await openNav(page, 'Collections');
  await page.getByRole('button', { name: /Needs attention 2/ }).click();
  await page.locator('.thread-option').filter({ hasText: 'unknown@example.com' }).click();
  await expect(page.getByText(/Sending is blocked/)).toBeVisible();
  await expect(page.getByLabel('Review reply')).toHaveCount(0);
  await page.locator('.thread-option').filter({ hasText: 'Kestrel Foods' }).click();
  await expect(page.getByText(/Gemini draft/)).toBeVisible();
  const reply = page.getByLabel('Review reply');
  const bankDetails = btn(page, '+ Bank details');
  await expect(reply).toHaveValue(/request for extra time/);
  const draft = await reply.inputValue();
  const signature = 'Accounts Team · AcmeCorp';
  expect(draft.endsWith(signature)).toBe(true);
  await reply.clear();
  await bankDetails.click();
  await expect(reply).toHaveValue('{{payment}}');
  await expect(bankDetails).toBeDisabled();
  await reply.fill('Our team will review your request.');
  await btn(page, '+ Open invoices').click();
  await expect(reply).toHaveValue('Our team will review your request.\n\n{{balance}}');
  await reply.fill(draft + '\n');
  await btn(page, '+ Open invoices').click();
  await bankDetails.click();
  await expect(reply).toHaveValue(
    draft.replace(signature, '{{balance}}\n\n{{payment}}\n\n' + signature),
  );
  await shot(page, 'review');
  await btn(page, 'Save reply preview').click();
  await expect(page.getByText('Reply preview saved')).toBeVisible();
  await page.getByRole('button', { name: /All conversations/ }).click();
  await page.locator('.thread-option').filter({ hasText: 'Request from customer2@example.com' }).click();
  await expect(page.getByText(/Total outstanding: INR 1,18,000.00/)).toBeVisible();
  const preview = page.locator('.message.out p').filter({ hasText: 'request for extra time' });
  await expect(preview).toContainText('Payment methods:');
  await expect(preview).toContainText('Account 000111222333, IFSC EXMP0000142, SWIFT EXMPINBBXXX');
  await expect(preview).toHaveText(
    /INV-1004[\s\S]*INV-1005[\s\S]*SWIFT EXMPINBBXXX\s+Accounts Team · AcmeCorp$/,
  );
  await expect(preview).not.toContainText('{{');
});
test('a payment email appears beside the credit, explains its match and links to the original thread', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('link', { name: 'Upload statement' }).click();
  await page
    .getByLabel('Statement file')
    .setInputFiles(resolve('../backend/tests/fixtures/statement-payment-email.csv'));
  await btn(page, 'Upload and review').click();
  const row = page.getByRole('row').filter({ hasText: 'NEFT CR KESTREL FOODS' });
  const body = 'We paid INV-1004 yesterday, reference N123456789.';
  await expect(row.locator('.email-excerpt')).toContainText(body);
  await expect(row.locator('.id-link')).toHaveText('INV-1004');
  await expect(row).toContainText('Payment email matches reference and invoice');
  await shot(page, 'payment-email-row');
  await row.getByRole('button').click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.locator('.payment-email')).toContainText('customer2@example.com');
  await expect(drawer.getByText(body)).toBeVisible();
  await expect(drawer.getByLabel('Invoice 1')).toHaveValue('INV-1004');
  await shot(page, 'payment-email-review');
  const popup = page.waitForEvent('popup');
  await drawer.getByRole('link', { name: 'Open conversation' }).click();
  const conversation = await popup;
  await expect(conversation.locator('.message.in')).toContainText(body);
  await conversation.close();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(drawer.getByText(body)).toBeVisible();
  expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await close(page);
  await expect(row.locator('.email-excerpt')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, 'payment-email-mobile');
});
test('operator can browse currencies, contacts, invoice details and preview mail', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByPlaceholder('Enter password')).toBeVisible();
  await shot(page, 'login');
  await login(page);
  await shot(page, 'overview');
  await page.getByLabel('Reporting currency').selectOption('USD');
  await expect(page.locator('.metric.outstanding strong')).toHaveText('$21,300');
  await openNav(page, 'Customers');
  await shot(page, 'customers');
  await btn(page, 'Kestrel Foods Private Limited').click();
  await page.getByLabel('Contact email').fill('preview@example.com');
  await btn(page, 'Save contact').click();
  await expect(page.getByText('preview@example.com')).toBeVisible();
  await openNav(page, 'Invoices');
  await page.getByPlaceholder('Search invoice, customer or PO').fill('Kestrel');
  await shot(page, 'invoices');
  await btn(page, 'Open INV-1004').click();
  await expect(page.getByRole('dialog')).toContainText('preview@example.com');
  await shot(page, 'invoice');
  if (await btn(page, 'Preview reminder').isVisible()) {
    await btn(page, 'Preview reminder').click();
    await btn(page, 'Save preview').click();
    await page.getByRole('link', { name: 'View conversation' }).click();
    await expect(page.getByText(/A balance of INR 59,000.00/)).toBeVisible();
    await shot(page, 'collections');
  }
  await openNav(page, 'Organization');
  await shot(page, 'organization');
  await btn(page, 'Reset demo data').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset demo data' }).click();
  await expect(page.getByText('Demo data restored')).toBeVisible();
  await btn(page, 'Account menu').click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByPlaceholder('Enter password')).toBeVisible();
});
test('review, approve, split, change a match and reject bank receipts', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Upload statement' }).click();
  await page.getByLabel('Statement file').setInputFiles(sample);
  await btn(page, 'Upload and review').click();
  const review = (s: string) =>
    page
      .getByRole('button', { name: 'Review ' + s, exact: false })
      .first()
      .click();
  const approve = async () => {
    await btn(page, 'Approve payment').click();
    await btn(page, 'Confirm approval').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await expect(page.getByText('INV-1004', { exact: true })).toBeVisible();
  await shot(page, 'ledger');
  await review('IMPS/KESTREL');
  await approve();
  await review('RTGS CR-QUILLON');
  await expect(btn(page, 'Approve payment')).toBeDisabled();
  await page.getByLabel('Close invoice (TDS deducted)').check();
  await shot(page, 'tds');
  await approve();
  await review('UPI/ORBIS');
  await page.getByLabel('Leave balance open').check();
  await approve();
  await review('NEFT CR-SAFFRON');
  await expect(page.getByRole('combobox', { name: /Invoice / })).toHaveCount(3);
  await approve();
  await review('IMPS/R K');
  await page.getByLabel('Invoice 1').selectOption('INV-1017');
  await approve();
  await review('NEFT CR-MAPLE');
  await btn(page, 'Reject').click();
  await btn(page, 'Reject receipt').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openNav(page, 'Invoices');
  await btn(page, 'Open INV-1004').click();
  await expect(page.getByRole('dialog').locator('.badge')).toHaveText('Paid');
  await expect(btn(page, 'Preview reminder')).toHaveCount(0);
  await close(page);
  await btn(page, 'Open INV-1013').click();
  await expect(page.getByRole('dialog')).toContainText('₹2,72,000.00');
});
test('mobile navigation and invoice drawer stay within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page);
  await shot(page, 'mobile');
  for (const name of ['Customers', 'Invoices', 'Collections', 'Organization', 'Reconciliation']) {
    await btn(page, 'Open menu').click();
    await openNav(page, name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    if (name === 'Invoices') {
      await btn(page, 'Open INV-1002').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await close(page);
    }
  }
});
