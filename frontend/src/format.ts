import type { Currency, Invoice } from './types';
export function money(amount: number, currency: Currency, compact = false) {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: compact && amount % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}
export function date(d: string) {
  return new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
export function timestamp(d: string) {
  return (
    new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(d)) + ' IST'
  );
}
export const daysLate = (i: Invoice, today: string) =>
  Math.max(0, Math.round((Date.parse(today) - Date.parse(i.due_date)) / 86400000));
export const state = (i: Invoice) =>
  i.is_overdue ? 'overdue' : i.status === 'sent' ? 'upcoming' : i.status;
export const sum = <T>(items: T[], fn: (item: T) => number) =>
  items.reduce((n, item) => n + fn(item), 0);
export const plural = (n: number, unit: string) => n + ' ' + unit + (n === 1 ? '' : 's');
export const title = (s: string) => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
export function minor(s: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(s.trim())) return 0;
  const [whole, fraction = ''] = s.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : 0;
}
