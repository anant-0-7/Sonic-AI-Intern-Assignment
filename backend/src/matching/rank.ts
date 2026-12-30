import {
  open,
  type Allocation,
  type BankRow,
  type Customer,
  type Invoice,
  type PaymentEmail,
  type Suggestion,
} from '../domain.js';
import { payerIndex } from './payer.js';
export const tdsAmount = (invoice: Invoice) => Math.round(invoice.subtotal / 10);
export const eligibleTds = (invoice: Invoice, amount: number, country: string) =>
  country === 'India' &&
  invoice.currency === 'INR' &&
  !invoice.tds &&
  invoice.balance_due - amount === tdsAmount(invoice);
export function invoiceRefs(text: string) {
  return [
    ...new Set(
      Array.from(text.matchAll(/\b(?:inv(?:oice)?|re)\s*[-/#:]?\s*(\d{3,})\b/gi), (m) => 'INV-' + m[1]),
    ),
  ];
}
const none = (reason: string): Suggestion => ({ score: 0, reason, allocations: [] });
const allocation = (i: Invoice, amount = i.balance_due): Allocation => ({
  invoice_number: i.invoice_number,
  version: i.version,
  amount,
});
function combinations(invoices: Invoice[], target: number) {
  const result: Invoice[][] = [];
  function visit(start: number, chosen: Invoice[], remaining: number) {
    if (!remaining && chosen.length > 1) result.push(chosen);
    if (chosen.length >= 4 || remaining <= 0 || result.length >= 2) return;
    for (let k = start; k < invoices.length; k++) {
      const i = invoices[k];
      if (i.balance_due <= remaining) visit(k + 1, [...chosen, i], remaining - i.balance_due);
    }
  }
  if (invoices.length <= 18) visit(0, [], target);
  return result;
}
export function matcher(customers: Customer[], invoices: Invoice[]) {
  const compare = payerIndex(customers);
  return (row: BankRow, emails: PaymentEmail[] = []): Suggestion => {
    if (!row.credit) return none('Outgoing payment');
    if (/\b(?:int[.]pd|interest|cashback)\b/i.test(row.narration))
      return none('Non-customer bank credit');
    const bankRefs = invoiceRefs(row.narration + ' ' + row.reference).sort();
    const sender = emails[0]?.customer_id;
    const emailRefs = emails.find((e) => e.invoice_numbers.length)?.invoice_numbers ?? [];
    if (
      emails.some(
        (e) =>
          e.customer_id !== sender ||
          (e.invoice_numbers.length && e.invoice_numbers.join() !== emailRefs.join()),
      )
    )
      return none('Payment emails disagree on the customer or invoices');
    if (bankRefs.length && emailRefs.length && bankRefs.join() !== emailRefs.join())
      return none('Payment email and bank invoice references conflict');
    const refs = bankRefs.length ? bankRefs : emailRefs;
    const pool = invoices.filter(
      (i) => open(i) && i.currency === row.currency && i.invoice_date <= row.txn_date,
    );
    const named = pool.filter((i) => refs.includes(i.invoice_number));
    if (named.length !== refs.length) return none('Invoice reference is ineligible or unknown');
    const [payer, second] = compare(row.narration);
    if (
      sender &&
      (named.some((i) => i.customer_id !== sender) || (payer?.credible && payer.id !== sender))
    )
      return none('Payment email sender conflicts with the payer or invoice');
    if (!named.length && (!payer?.credible || (second?.credible && payer.score - second.score < 0.12)))
      return none('Insufficient or ambiguous payer evidence');
    const id = named[0]?.customer_id ?? payer.id;
    if (named.some((i) => i.customer_id !== id) || (payer?.credible && payer.id !== id))
      return none('Payer and invoice details conflict');
    const customer = customers.find((c) => c._id === id)!;
    const candidates = named.length ? named : pool.filter((i) => i.customer_id === id);
    const payerPts = payer?.credible && payer.id === id ? Math.round(40 * payer.score) : 0;
    // Count a matching bank reference once, even if the customer repeats the claim.
    const emailPts = !sender ? 0 : emailRefs.length ? 25 : 10;
    const evidence = payerPts + (bankRefs.length ? 20 : 0) + emailPts;
    const reasons: string[] = [];
    if (bankRefs.length) reasons.push('Invoice reference');
    if (payerPts) reasons.push('Payer name');
    if (sender)
      reasons.push(
        emailRefs.length
          ? 'Payment email matches reference and invoice'
          : 'Payment email matches reference',
      );
    const ranked: Suggestion[] = [];
    for (const i of candidates) {
      if (refs.length > 1 || row.credit > i.balance_due) continue;
      const exact = row.credit === i.balance_due;
      const tds = eligibleTds(i, row.credit, customer.country);
      const partial = /\b(?:part|partial|instalment|installment|advance)\b/i.test(row.narration);
      const timing = row.txn_date <= i.due_date ? 10 : 8;
      const amount = exact ? 30 : tds ? 27 : partial || refs.length ? 15 : 10;
      const score = Math.min(100, evidence + amount + timing);
      const reason = [
        ...reasons,
        exact ? 'Exact balance' : tds ? 'Possible 10% TDS on subtotal' : 'Possible partial payment',
      ];
      ranked.push({ score, reason: reason.join(' · '), allocations: [allocation(i, row.credit)] });
    }
    if (refs.length !== 1) {
      for (const group of combinations(candidates, row.credit)) {
        if (refs.length && refs.length !== group.length) continue;
        ranked.push({
          score: Math.min(100, evidence + 40),
          reason: sender
            ? [...reasons, 'Exact combined balances'].join(' · ')
            : 'Same payer · Exact combined balances',
          allocations: group.map((i) => allocation(i)),
        });
      }
    }
    ranked.sort((a, b) => b.score - a.score);
    if (!ranked.length) return none('No eligible balance for this payer, date and currency');
    if (ranked[0].score < 60) return none('Insufficient corroborating evidence');
    if (ranked.length > 1 && ranked[0].score - ranked[1].score < 10)
      return none('Multiple plausible allocations');
    return ranked[0];
  };
}
