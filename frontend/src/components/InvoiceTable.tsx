import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronsUpDown, ChevronRight, FileText, Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { request, useAction, useResource, useWorkspace } from '../api';
import { date, daysLate, money, state, timestamp, title } from '../format';
import type { Invoice, Message, Payment } from '../types';
import { Avatar, Badge, Button, Confirm, Details, Empty, Loading, Modal } from './ui';

function InvoiceDrawer({ invoice, close }: { invoice: Invoice; close: () => void }) {
  const { org, live, customer } = useWorkspace();
  const who = customer(invoice.customer_id)!;
  const detail = useResource<Invoice & { payments: Payment[] }>('invoices/' + invoice._id);
  const i = detail.data || invoice;
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<Message>();
  const send = useAction(
    () => request<Message>('invoices/' + i._id + '/reminders', {}),
    (m) => {
      setConfirm(false);
      setResult(m);
      toast.success(live ? 'Reminder sent' : 'Reminder saved in Collections');
    },
  );
  const amount = (v: number) => money(v, i.currency);
  return (
    <Modal drawer title={i._id} subtitle="Invoice details" close={close} locked={send.isPending}>
      <div className="dialog-content flow">
        <div className="flex items-center gap-3">
          <Avatar name={i.customer_name} id={i.customer_id} />
          <div className="grow min-w-0">
            <Link className="text-link" to={'/customers?id=' + who._id}>
              {i.customer_name}
            </Link>
            <p className="muted text-xs break-all">{who.contact_email}</p>
          </div>
          <Badge kind={state(i)} />
        </div>
        <div className="bill-total">
          <span>{i.status === 'draft' ? 'Draft total' : 'Balance due'}</span>
          <strong>{amount(i.status === 'draft' ? i.total : i.balance_due)}</strong>
          <p>
            {i.status === 'draft'
              ? 'Excluded from receivables'
              : i.is_overdue
                ? daysLate(i, org.settings.today) + ' days overdue'
                : 'Due ' + date(i.due_date)}
          </p>
        </div>
        <Details
          rows={[
            ['Issued', date(i.invoice_date)],
            ['Due date', date(i.due_date)],
            ['Invoice status', title(i.status)],
            ['Terms', i.payment_terms],
            ['Purchase order', i.po_number || '—'],
            ['Currency', i.currency],
          ]}
        />
        <section>
          <h3 className="section-title">Line items</h3>
          {i.line_items.map((line, n) => (
            <div key={n} className="pair">
              <div>
                {line.description}
                <p className="muted text-xs mt-1">
                  {line.quantity} × {amount(line.unit_price)}
                </p>
              </div>
              <b>{amount(line.amount)}</b>
            </div>
          ))}
        </section>
        <Details
          rows={[
            ['Subtotal', amount(i.subtotal)],
            ['Discount', amount(i.discount)],
            [i.tax_name, amount(i.tax)],
            ['Invoice total', <strong>{amount(i.total)}</strong>],
            ['Cash received', amount(i.amount_paid)],
            ['TDS withheld', amount(i.tds)],
          ]}
        />
        {detail.error && <Loading error={detail.error} retry={() => detail.refetch()} />}
        {!!detail.data?.payments.length && (
          <section>
            <h3 className="section-title">Approved payments</h3>
            {detail.data.payments.map((p) => (
              <div className="pair" key={p._id}>
                {timestamp(p.created)}
                <b>{amount(p.allocations.find((a) => a.invoice_number === i._id)!.amount)}</b>
              </div>
            ))}
          </section>
        )}
        {i.tds > 0 && <p className="notice">Request a TDS certificate from this customer.</p>}
        {live && !who.consent && i.is_overdue && (
          <p className="notice">
            Confirm test email consent in{' '}
            <Link className="text-link" to={'/customers?id=' + who._id}>
              Customers
            </Link>{' '}
            before sending.
          </p>
        )}
        {send.error && (
          <p className="error" role="alert">
            {send.error.message}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        {result ? (
          <Button asChild>
            <Link to={'/collections?thread=' + result.thread}>
              View conversation <ChevronRight />
            </Link>
          </Button>
        ) : i.is_overdue ? (
          <Button disabled={live && !who.consent} onClick={() => setConfirm(true)}>
            <Mail />
            {live ? 'Send reminder' : 'Preview reminder'}
          </Button>
        ) : (
          <Button variant="outline" onClick={close}>
            Close
          </Button>
        )}
      </div>
      {confirm && (
        <Confirm
          close={() => setConfirm(false)}
          title={live ? 'Send this reminder?' : 'Create a reminder preview?'}
          busy={send.isPending}
          label={live ? 'Send email' : 'Save preview'}
          action={() => send.mutate()}
        >
          <p>
            For <b>{who.contact_email}</b>
          </p>
          <p className="notice">
            {i._id} · {amount(i.balance_due)} due {date(i.due_date)}
          </p>
          <p>
            {live
              ? 'This sends a real email to this test inbox.'
              : 'You can read the full reminder in Collections. No email will be sent.'}
          </p>
          {send.error && <p className="error">{send.error.message}</p>}
        </Confirm>
      )}
    </Modal>
  );
}

type SortField = 'invoice_number' | 'customer_name' | 'due_date' | 'balance_due';
export function InvoiceTable({ items, compact = false }: { items: Invoice[]; compact?: boolean }) {
  const { org } = useWorkspace();
  const [selected, select] = useState<string>();
  const [sort, setSort] = useState<{ key: SortField; order: number }>();
  const selectedInvoice = items.find((i) => i._id === selected);
  function heading(label: string, key: SortField) {
    if (compact) return label;
    const Icon = sort?.key !== key ? ChevronsUpDown : sort.order === 1 ? ArrowUp : ArrowDown;
    return (
      <button
        className="sort"
        onClick={() => setSort({ key, order: sort?.key === key ? -sort.order : 1 })}
      >
        {label}
        <Icon />
      </button>
    );
  }
  const rows = sort
    ? [...items].sort((a, b) => {
        const col = sort.key;
        if (col === 'balance_due')
          return (a.currency.localeCompare(b.currency) || a.balance_due - b.balance_due) * sort.order;
        return String(a[col]).localeCompare(String(b[col])) * sort.order;
      })
    : items;
  if (!items.length)
    return (
      <Empty icon={FileText} title="No invoices found">
        Try another currency, customer or status.
      </Empty>
    );
  return (
    <>
      <div className="table-wrap">
        <table className="list invoice-table">
          <thead>
            <tr>
              <th>{heading('Invoice', 'invoice_number')}</th>
              <th>{heading('Customer', 'customer_name')}</th>
              {!compact && <th className="extra">Issue date</th>}
              <th>{heading('Due date', 'due_date')}</th>
              <th>{compact ? 'Overdue by' : 'Status'}</th>
              <th className="amount">{heading('Balance due', 'balance_due')}</th>
              <th aria-label="Details" />
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i._id} onClick={() => select(i._id)}>
                <td>
                  <button className="id-link" aria-label={'Open ' + i._id}>
                    {i._id}
                  </button>
                </td>
                <td>
                  <div className="company">
                    <Avatar id={i.customer_id} name={i.customer_name} />
                    <span title={i.customer_name}>{i.customer_name}</span>
                  </div>
                </td>
                {!compact && <td className="extra muted">{date(i.invoice_date)}</td>}
                <td>{date(i.due_date)}</td>
                <td>
                  {compact ? (
                    <Badge kind="overdue">{daysLate(i, org.settings.today)} days</Badge>
                  ) : (
                    <Badge kind={state(i)} />
                  )}
                </td>
                <td className="amount">
                  {i.status === 'draft' ? '—' : money(i.balance_due, i.currency)}
                </td>
                <td>
                  <ChevronRight />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedInvoice && <InvoiceDrawer invoice={selectedInvoice} close={() => select(undefined)} />}
    </>
  );
}
export function RunReminders() {
  const { live, customers, invoices } = useWorkspace();
  const [confirm, setConfirm] = useState(false);
  const eligible = invoices.filter(
    (i) => i.is_overdue && (!live || customers.some((c) => c._id === i.customer_id && c.consent)),
  );
  const run = useAction(
    () => request<{ state: string; invoice: string; reason?: string }[]>('collections/run', {}),
    (data) => {
      const skipped = data.filter((d) => d.state === 'skipped');
      setConfirm(false);
      toast.success(
        data.length -
          skipped.length +
          (live ? ' sent' : ' previews saved') +
          ' · ' +
          skipped.length +
          ' skipped',
        { description: skipped[0]?.reason },
      );
    },
  );
  return (
    <>
      <Button onClick={() => setConfirm(true)}>
        <Send />
        {live ? 'Send reminders' : 'Preview reminders'}
      </Button>
      {confirm && (
        <Confirm
          close={() => setConfirm(false)}
          title={live ? 'Send overdue reminders?' : 'Preview overdue reminders?'}
          busy={run.isPending}
          label={live ? 'Send reminders' : 'Create previews'}
          action={() => run.mutate()}
        >
          <p>
            {live
              ? 'Real email will be sent only to confirmed test contacts.'
              : 'Reminders will be saved in Collections without sending any email.'}{' '}
            This action covers all currencies.
          </p>
          <p>{eligible.length} overdue invoices eligible before the 24-hour cooldown.</p>
          {live && (
            <p className="notice break-all">
              {customers
                .filter((c) => eligible.some((i) => i.customer_id === c._id))
                .map((c) => c.contact_email)
                .join(', ') || 'No consenting contacts'}
            </p>
          )}
        </Confirm>
      )}
    </>
  );
}
