import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  Check,
  ChevronRight,
  CloudUpload,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useWorkspace, useAction, useResource, request } from '../api';
import { date, minor, money, plural, sum, timestamp } from '../format';
import {
  Badge,
  Button,
  Confirm,
  Details,
  Empty,
  Loading,
  Modal,
  PageHead,
  SearchBox,
  Select,
  Tabs,
} from '../components/ui';
import type { Allocation, Receipt, Statement, Invoice, PaymentEmail } from '../types';

function UploadModal({ close, open }: { close: () => void; open: (id: string) => void }) {
  const [file, setFile] = useState<File>();
  const [over, drag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = useAction(
    async () => {
      const body = new FormData();
      body.set('file', file!);
      return request<Statement<Receipt>>('statements', body);
    },
    (result) => {
      open(result._id);
      toast.success(
        'Statement loaded · ' + plural(result.rows.filter((r) => r.credit).length, 'receipt'),
      );
    },
  );
  return (
    <Modal title="Upload bank statement" close={close} locked={upload.isPending}>
      <div className="flow dialog-content">
        <p>Choose a bank CSV to generate invoice suggestions. Balances stay unchanged until approval.</p>
        <input
          type="file"
          aria-label="Statement file"
          ref={input}
          accept=".csv,text/csv"
          hidden
          onChange={(e) => setFile(e.target.files?.[0])}
        />
        <button
          type="button"
          className={'dropzone ' + (over ? 'over' : '')}
          onDragOver={(e) => {
            e.preventDefault();
            drag(true);
          }}
          onDragLeave={() => drag(false)}
          onDrop={(e) => {
            e.preventDefault();
            drag(false);
            setFile(e.dataTransfer.files[0]);
          }}
          onClick={() => input.current?.click()}
        >
          {file ? <FileSpreadsheet /> : <CloudUpload />}
          <b>{file ? file.name : 'Choose a file or drop it here'}</b>
          <span>{file ? 'Select a different file' : 'CSV up to 1 MB · 1,000 rows'}</span>
        </button>
        <small>Expected columns in order</small>
        <code className="csv-columns">txn_date, narration, reference, credit, debit, currency</code>
        {file && file.size > 1048576 && <p className="error">The file exceeds 1 MB.</p>}
        {upload.error && (
          <p role="alert" className="error">
            {upload.error.message}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <Button variant="outline" disabled={upload.isPending} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!file || file.size > 1048576}
          busy={upload.isPending}
          onClick={() => upload.mutate()}
        >
          Upload and review
        </Button>
      </div>
    </Modal>
  );
}

function EmailEvidence({ email }: { email: PaymentEmail }) {
  const { customer } = useWorkspace();
  return (
    <article className="match-note payment-email">
      <div className="pair">
        <b className="inline-flex items-center gap-2">
          <Mail size={16} /> Payment email
        </b>
        <Link
          className="text-link inline-flex items-center gap-1"
          to={'/collections?thread=' + encodeURIComponent(email.thread)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open conversation <ExternalLink size={13} />
        </Link>
      </div>
      <strong>{customer(email.customer_id)?.name}</strong>
      <p>
        {email.sender} · {timestamp(email.created)}
      </p>
      <blockquote>
        {email.subject && <b>{email.subject}</b>}
        <p>{email.body}</p>
      </blockquote>
    </article>
  );
}

type Split = { id: string; input: string; decision?: Allocation['decision']; version: number };
const formRow = (i?: Invoice, amount = 0): Split => ({
  id: i?._id ?? '',
  input: amount ? (amount / 100).toFixed(2) : '',
  version: i?.version ?? 0,
});
function Review({ row, close }: { row: Receipt; close: () => void }) {
  const { invoices, customer } = useWorkspace();
  const possible = invoices.filter(
    (i) =>
      i.status === 'sent' &&
      i.currency === row.currency &&
      i.invoice_date <= row.txn_date &&
      i.balance_due > 0,
  );
  const suggestions = row.suggestion?.allocations ?? [];
  const initial = suggestions.map((a) => ({
    id: a.invoice_number,
    version: a.version,
    input: (a.amount / 100).toFixed(2),
  }));
  const [splits, set] = useState<Split[]>(initial.length ? initial : [formRow(undefined, row.credit)]);
  const [confirmed, check] = useState(false);
  const [rejecting, reject] = useState(false);
  const [revision, showRevision] = useState(false);
  const format = (n: number) => money(n, row.currency);
  const pending = row.state === 'pending';
  const total = sum(splits, (s) => minor(s.input));
  const remaining = row.credit - total;
  const selected = splits.map((s) => possible.find((i) => i._id === s.id));
  const owner = selected.find(Boolean)?.customer_id;
  const names = new Set(splits.map((s) => s.id));
  const stale = selected.some((i, k) => splits[k].id && i?.version !== splits[k].version);
  const valid =
    !remaining &&
    !stale &&
    names.size === splits.length &&
    selected.every((i, k) => {
      const amt = minor(splits[k].input);
      return (
        i &&
        i.customer_id === owner &&
        amt &&
        amt <= i.balance_due &&
        (amt === i.balance_due || !!splits[k].decision)
      );
    }) &&
    (!row.duplicate_risk || confirmed);
  const edit = (k: number, patch: Partial<Split>) =>
    set((old) => old.map((s, j) => (j === k ? { ...s, ...patch } : s)));
  const decide = useAction(
    (type: 'approve' | 'reject') =>
      request(
        'receipts/' + row._id + '/' + type,
        type === 'approve'
          ? {
              allocations: splits.map((s) => ({
                invoice_number: s.id,
                amount: minor(s.input),
                version: s.version,
                decision: s.decision,
              })),
              confirm_duplicate: confirmed,
            }
          : {},
      ),
    () => {
      toast.success(
        rejecting ? 'Receipt rejected · No balances changed' : 'Payment approved · Balances updated',
      );
      close();
    },
  );
  const customerOptions = (k: number) =>
    possible.filter(
      (i) =>
        i._id === splits[k].id ||
        (!names.has(i._id) && (splits.length === 1 || !owner || i.customer_id === owner)),
    );
  return (
    <Modal
      drawer
      wide
      title={pending ? 'Review payment' : 'Transaction details'}
      subtitle={date(row.txn_date) + ' · ' + (row.reference || 'No bank reference')}
      close={close}
      locked={decide.isPending}
    >
      <div className="dialog-content flow">
        <div className="receipt-head">
          <span>{row.narration}</span>
          <strong>{format(row.credit || row.debit)}</strong>
        </div>
        {row.payment_emails?.map((email) => (
          <EmailEvidence key={email._id} email={email} />
        ))}
        {pending ? (
          <>
            <div className="match-note">
              <div className="pair">
                <b>{initial.length ? 'Suggested match' : 'No confident match'}</b>
                {initial.length > 0 && <Badge kind="paid">{row.suggestion?.score}/100</Badge>}
              </div>
              <p>{row.suggestion?.reason}</p>
              {initial.length > 0 && (
                <button className="text-link mt-2" onClick={() => set(initial)}>
                  Use {initial.map((s) => s.id).join(' + ')}
                </button>
              )}
            </div>
            <div className="pair">
              <h3>Allocate payment</h3>
              <Button
                size="sm"
                variant="outline"
                disabled={!owner || !possible.some((i) => i.customer_id === owner && !names.has(i._id))}
                onClick={() => set([...splits, formRow(undefined, Math.max(remaining, 0))])}
              >
                <Plus />
                Split payment
              </Button>
            </div>
            {!possible.length && (
              <p className="notice">No open invoices in this currency existed on the payment date.</p>
            )}
            {splits.map((s, k) => {
              const invoice = selected[k];
              const amount = minor(s.input);
              const gap = (invoice?.balance_due || 0) - amount;
              const tdsAllowed =
                invoice &&
                row.currency === 'INR' &&
                customer(invoice.customer_id)?.country === 'India' &&
                !invoice.tds &&
                gap === Math.round(invoice.subtotal / 10);
              return (
                <div className="split flow" key={k}>
                  <div className="flex gap-2 items-end">
                    <label className="grow min-w-0">
                      Invoice {splits.length > 1 ? k + 1 : ''}
                      <Select
                        label={'Invoice ' + (k + 1)}
                        value={s.id}
                        onChange={(e) => {
                          const next = possible.find((i) => i._id === e.target.value);
                          const available =
                            row.credit -
                            sum(
                              splits.filter((_, n) => n !== k),
                              (p) => minor(p.input),
                            );
                          edit(k, {
                            ...formRow(
                              next,
                              Math.min(next?.balance_due ?? row.credit, Math.max(available, 0)),
                            ),
                            decision: undefined,
                          });
                        }}
                      >
                        <option value="">Choose invoice</option>
                        {customerOptions(k).map((i) => (
                          <option key={i._id} value={i._id}>
                            {i._id} · {i.customer_name} · {format(i.balance_due)}
                          </option>
                        ))}
                      </Select>
                    </label>
                    {splits.length > 1 && (
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={'Remove allocation ' + (k + 1)}
                        onClick={() => set(splits.filter((_, j) => j !== k))}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  {invoice && (
                    <>
                      <label>
                        Amount applied ({row.currency})
                        <input
                          inputMode="decimal"
                          value={s.input}
                          onChange={(e) => edit(k, { input: e.target.value, decision: undefined })}
                        />
                      </label>
                      {amount === 0 || gap < 0 ? (
                        <p className="error">
                          Enter an amount above zero, up to {format(invoice.balance_due)}.
                        </p>
                      ) : (
                        <>
                          {gap > 0 && (
                            <fieldset className="shortfall">
                              <legend>Short payment of {format(gap)}</legend>
                              <label className="check">
                                <input
                                  type="radio"
                                  name={'decision' + k}
                                  checked={s.decision === 'leave_open'}
                                  onChange={() => edit(k, { decision: 'leave_open' })}
                                />
                                Leave balance open
                              </label>
                              <label className="check">
                                <input
                                  type="radio"
                                  name={'decision' + k}
                                  disabled={!tdsAllowed}
                                  checked={s.decision === 'tds'}
                                  onChange={() => edit(k, { decision: 'tds' })}
                                />
                                Close invoice (TDS deducted)
                              </label>
                              <small>
                                {tdsAllowed
                                  ? 'The difference equals 10% of the subtotal. Confirm withholding and request the certificate.'
                                  : 'TDS closure requires an eligible Indian invoice and a 10% subtotal deduction.'}
                              </small>
                            </fieldset>
                          )}
                          <div className="balance-preview">
                            <span>Balance after approval</span>
                            <strong>
                              {format(invoice.balance_due)} →{' '}
                              {gap && !s.decision
                                ? 'Choose above'
                                : format(s.decision === 'tds' ? 0 : gap)}
                            </strong>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {row.duplicate_risk && (
              <label className="check warning">
                <input type="checkbox" checked={confirmed} onChange={(e) => check(e.target.checked)} />I
                verified this is a separate receipt despite the duplicate reference.
              </label>
            )}
            {stale && (
              <p className="error">
                An invoice has changed. Reopen this receipt to see the latest balances.
              </p>
            )}
            {remaining !== 0 && (
              <p className="error">
                {format(Math.abs(remaining))} {remaining > 0 ? 'unallocated' : 'over the receipt amount'}
                . Adjust the allocation before approving.
              </p>
            )}
            {decide.error && (
              <p className="error" role="alert">
                {decide.error.message}
              </p>
            )}
          </>
        ) : (
          <>
            <Badge kind={row.state} />
            {row.payment ? (
              <>
                <h3>Approved allocations</h3>
                {row.payment.allocations.map((a) => (
                  <Details
                    key={a.invoice_number}
                    rows={[
                      [a.invoice_number, format(a.amount)],
                      ...(a.tds ? [['TDS withheld', format(a.tds)] as [string, string]] : []),
                    ]}
                  />
                ))}
                <small>{timestamp(row.payment.created)}</small>
              </>
            ) : (
              <p className="notice">
                {row.debit
                  ? 'Debits are excluded from incoming payments.'
                  : 'This receipt was rejected. No balance was changed.'}
              </p>
            )}
          </>
        )}
      </div>
      <div className="dialog-actions">
        {pending ? (
          <>
            <Button variant="outline" className="late mr-auto" onClick={() => reject(true)}>
              Reject
            </Button>
            <Button onClick={() => showRevision(true)} disabled={!valid}>
              <Check />
              Approve payment
            </Button>
          </>
        ) : (
          <Button onClick={close}>Done</Button>
        )}
      </div>
      {rejecting && (
        <Confirm
          danger
          label="Reject receipt"
          title="Reject this receipt?"
          close={() => reject(false)}
          action={() => decide.mutate('reject')}
          busy={decide.isPending}
        >
          The receipt will be marked as rejected. No invoice balances will change.
        </Confirm>
      )}
      {revision && (
        <Confirm
          title="Confirm payment"
          label="Confirm approval"
          close={() => showRevision(false)}
          action={() => decide.mutate('approve')}
          busy={decide.isPending}
        >
          <p>
            Apply <strong>{format(row.credit)}</strong> to {customer(owner || null)?.name}?
          </p>
          {splits.map((s) => (
            <div className="pair" key={s.id}>
              {s.id}
              {s.decision === 'tds' ? ' · Close with TDS' : ''}
              <strong>{format(minor(s.input))}</strong>
            </div>
          ))}
          <p className="muted">Settled invoices will be excluded from reminders.</p>
          {decide.error && (
            <p role="alert" className="error">
              {decide.error.message}
            </p>
          )}
        </Confirm>
      )}
    </Modal>
  );
}

function Ledger({ id }: { id: string }) {
  const { live } = useWorkspace();
  const [selected, select] = useState<string>();
  const { data, error, refetch } = useResource<Statement<Receipt>>(
    'statements/' + id + '/rows',
    true,
    live && !selected ? 15000 : false,
  );
  const [q, search] = useState('');
  const [filter, setFilter] = useState('pending');
  if (!data) return <Loading error={error} retry={() => refetch()} />;
  const active = data.rows.find((r) => r._id === selected);
  const matches = (r: Receipt, f: string) => f === 'all' || r.state === f;
  const rows = data.rows.filter(
    (r) =>
      matches(r, filter) &&
      [
        r.reference,
        r.narration,
        ...(r.payment_emails?.flatMap((e) => [e.sender, e.subject, ...e.invoice_numbers]) ?? []),
        ...((r.suggestion || r.payment)?.allocations.map((a) => a.invoice_number) ?? []),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <section className="card">
      <Tabs
        value={filter}
        select={setFilter}
        items={['pending', 'approved', 'rejected', 'debit', 'all'].map((s, k) => [
          s,
          ['To review', 'Approved', 'Rejected', 'Debits', 'All rows'][k],
          data.rows.filter((r) => matches(r, s)).length,
        ])}
      />
      <div className="toolbar">
        <SearchBox placeholder="Search payments or invoices" value={q} onChange={search} />
        <small>Imported {timestamp(data.created)}</small>
      </div>
      {rows.length ? (
        <div className="table-wrap">
          <table className="list ledger">
            <thead>
              <tr>
                <th>Date</th>
                <th>Bank narration</th>
                <th className="amount">Amount</th>
                <th>Invoice</th>
                <th>Score &amp; reason</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const match = r.suggestion || r.payment;
                return (
                  <tr key={r._id} onClick={() => select(r._id)}>
                    <td>{date(r.txn_date)}</td>
                    <td className="wrap-cell">
                      <b>{r.narration}</b>
                      <small>{r.reference || 'No reference'}</small>
                      {r.payment_emails?.length ? (
                        <div className="email-excerpt">
                          <span className="inline-flex items-center gap-1">
                            <Mail size={13} />
                            {r.payment_emails.length === 1
                              ? 'Payment email'
                              : plural(r.payment_emails.length, 'payment email')}
                          </span>
                          <p>{r.payment_emails[0].body}</p>
                        </div>
                      ) : null}
                      {r.duplicate_risk && <Badge kind="overdue">Possible duplicate</Badge>}
                    </td>
                    <td className="amount">
                      {r.debit ? '−' : ''}
                      {money(r.credit || r.debit, r.currency)}
                      <small>{r.currency}</small>
                    </td>
                    <td>
                      {match?.allocations.length
                        ? match.allocations.map((a) => (
                            <div className="id-link" key={a.invoice_number}>
                              {a.invoice_number}
                            </div>
                          ))
                        : r.state === 'pending'
                          ? 'No match'
                          : '—'}
                    </td>
                    <td className="wrap-cell">
                      {r.suggestion ? (
                        <>
                          {r.suggestion.score > 0 && (
                            <span className="score">{r.suggestion.score}/100</span>
                          )}
                          <small>{r.suggestion.reason}</small>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <button
                        className="inline-flex items-center gap-1 text-link"
                        aria-label={'Review ' + r.narration}
                      >
                        {r.state === 'pending' ? 'Review' : <Badge kind={r.state} />}
                        <ChevronRight size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          icon={ArrowLeftRight}
          title={filter === 'pending' && !q ? 'Review complete' : 'No transactions found'}
        >
          Choose a different filter to see more transactions.
        </Empty>
      )}
      <footer className="list-footer">{plural(rows.length, 'transaction')}</footer>
      {active && <Review row={active} close={() => select(undefined)} />}
    </section>
  );
}
export function Reconciliation() {
  const { data, error, refetch } = useResource<Statement[]>('statements');
  const [params, set] = useSearchParams();
  const id = data?.find((s) => s._id === params.get('id'))?._id ?? data?.[0]?._id;
  const [upload, show] = useState(params.has('upload'));
  function choose(id?: string) {
    show(false);
    set(id ? { id } : {}, { replace: true });
  }
  const button = (
    <Button onClick={() => show(true)}>
      <Upload />
      Upload statement
    </Button>
  );
  return (
    <>
      <PageHead
        title="Bank reconciliation"
        description="Match bank receipts to open invoices and review each payment."
      >
        {data && data.length > 0 && (
          <Select label="Statement" value={id} onChange={(e) => choose(e.target.value)}>
            {data.map((s, k) => (
              <option key={s._id} value={s._id}>
                Statement {data.length - k} · {plural(s.rows.length, 'row')}
              </option>
            ))}
          </Select>
        )}
        {id && button}
      </PageHead>
      {!data ? (
        <Loading error={error} retry={() => refetch()} />
      ) : id ? (
        <Ledger key={id} id={id} />
      ) : (
        <section className="card">
          <Empty icon={FileSpreadsheet} title="Upload your first statement" action={button}>
            Import a CSV to review suggested matches. A payment is recorded only after you approve it.
          </Empty>
        </section>
      )}
      {upload && <UploadModal close={() => choose(id)} open={choose} />}
    </>
  );
}
