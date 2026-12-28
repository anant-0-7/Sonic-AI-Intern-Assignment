import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CheckCheck, Clock3, Upload, Wallet, WalletCards } from 'lucide-react';
import { useWorkspace } from '../api';
import { date, money, plural, state, sum } from '../format';
import { Button, Empty, PageHead, Select } from '../components/ui';
import { Waves } from '../components/SignIn';
import { InvoiceTable } from '../components/InvoiceTable';
import type { Currency, Invoice } from '../types';

function ByCustomer({ currency }: { currency: Currency }) {
  const { customers } = useWorkspace();
  const list = customers
    .filter((c) => c.currency === currency && c.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding);
  const max = Math.max(...list.map((c) => c.outstanding), 100);
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.ceil(max / (4 * magnitude)) * magnitude;
  const tick = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  return (
    <section className="card plot-card">
      <div className="card-head">
        <h2>Outstanding by customer</h2>
        <Link to="/customers" aria-label="View customers">
          <ArrowUpRight />
        </Link>
      </div>
      {list.length ? (
        <div className="bar-chart">
          {[4, 3, 2, 1, 0].map((v) => (
            <div key={v} className="gridline" style={{ bottom: v * 25 + '%' }}>
              <span>{tick.format((v * step) / 100)}</span>
            </div>
          ))}
          <div className="bars">
            {list.map((c) => (
              <Link
                key={c._id}
                className="bar-slot"
                to={'/customers?id=' + c._id}
                aria-label={c.name + ' ' + money(c.outstanding, currency)}
              >
                <span className="bar" style={{ height: (100 * c.outstanding) / (4 * step) + '%' }}>
                  <span className="bar-tip">{money(c.outstanding, currency)}</span>
                </span>
                <span className="bar-label">{c.name.split(' ')[0]}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <Empty icon={WalletCards} title="No open balances">
          All sent invoices have been paid.
        </Empty>
      )}
    </section>
  );
}
const slices = [
  ['overdue', 'Overdue', '#ea895f'],
  ['upcoming', 'Upcoming', '#e8c574'],
  ['paid', 'Paid', '#158469'],
  ['draft', 'Draft', '#c8d5d1'],
] as const;
function StatusChart({ invoices, currency }: { invoices: Invoice[]; currency: Currency }) {
  const [hover, setHover] = useState<string>();
  let offset = 0;
  const values = slices.map(([key, label, color]) => {
    const count = invoices.filter((i) => state(i) === key).length;
    const start = offset;
    const share = (count / Math.max(1, invoices.length)) * 100;
    offset += share;
    return { key, label, count, start, share, color };
  });
  const active = values.find((s) => s.key === hover);
  return (
    <section className="card plot-card">
      <div className="card-head">
        <h2>Invoice status</h2>
        <Link to={'/invoices?currency=' + currency} aria-label="View invoices">
          <ArrowUpRight />
        </Link>
      </div>
      <div className="donut-row">
        <div className="donut">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            {values
              .filter((s) => s.count)
              .map((s) => (
                <circle
                  key={s.key}
                  fill="none"
                  r="51"
                  cx="60"
                  cy="60"
                  pathLength="100"
                  strokeWidth={active?.key === s.key ? 15 : 12}
                  stroke={s.color}
                  opacity={active && active.key !== s.key ? 0.45 : 1}
                  strokeDasharray={Math.max(0.1, s.share - (s.share === 100 ? 0 : 0.75)) + ' 100'}
                  strokeDashoffset={-s.start}
                  transform="rotate(-90 60 60)"
                  onMouseEnter={() => setHover(s.key)}
                  onMouseLeave={() => setHover(undefined)}
                />
              ))}
          </svg>
          <div>
            <strong>{active?.count ?? invoices.length}</strong>
            <span>{active?.label || 'Invoices'}</span>
          </div>
        </div>
        <div className="legend">
          {values.map((s) => (
            <Link
              key={s.key}
              onMouseEnter={() => setHover(s.key)}
              onMouseLeave={() => setHover(undefined)}
              to={'/invoices?currency=' + currency + '&status=' + s.key}
            >
              <i style={{ background: s.color }} />
              {s.label}
              <strong>{s.count}</strong>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
export function Overview() {
  const { org, invoices, customers } = useWorkspace();
  const [currency, choose] = useState<Currency>(org.default_currency);
  const items = invoices.filter((i) => i.currency === currency);
  const pending = items.filter((i) => i.status === 'sent');
  const late = items.filter((i) => i.is_overdue).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const cash = items.filter((i) => i.amount_paid > 0);
  const metrics = [
    {
      label: 'Total outstanding',
      amount: sum(pending, (i) => i.balance_due),
      note: plural(pending.length, 'open invoice'),
      icon: Wallet,
      tone: 'outstanding',
    },
    {
      label: 'Overdue',
      amount: sum(late, (i) => i.balance_due),
      note: plural(late.length, 'overdue invoice'),
      icon: Clock3,
      tone: 'past-due',
    },
    {
      label: 'Payments received',
      amount: sum(cash, (i) => i.amount_paid),
      note: 'Across ' + plural(cash.length, 'invoice'),
      icon: CheckCheck,
      tone: 'received',
    },
  ];
  return (
    <>
      <PageHead title="Receivables overview">
        <Select
          label="Reporting currency"
          value={currency}
          className="reporting"
          onChange={(e) => choose(e.target.value as Currency)}
        >
          {org.accepted_currencies.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </Select>
        <Button asChild>
          <Link to="/reconciliation?upload=1">
            <Upload />
            Upload statement
          </Link>
        </Button>
      </PageHead>
      <div className="metrics">
        {metrics.map(({ icon: Icon, ...m }) => (
          <section key={m.label} className={'card metric ' + m.tone}>
            {m.tone === 'outstanding' && <Waves />}
            <div className="metric-label">
              <span>
                <Icon />
              </span>
              {m.label}
            </div>
            <strong>{money(m.amount, currency, true)}</strong>
            <p>{m.note}</p>
          </section>
        ))}
      </div>
      <div className="plots">
        <ByCustomer currency={currency} />
        <StatusChart currency={currency} invoices={items} />
      </div>
      <section className="card">
        <div className="card-head">
          <h2>Overdue invoices</h2>
          <Link className="text-link" to={'/invoices?status=overdue&currency=' + currency}>
            View all <ArrowRight />
          </Link>
        </div>
        {late.length ? (
          <InvoiceTable items={late.slice(0, 5)} compact />
        ) : (
          <Empty icon={CheckCheck} title="All caught up">
            No overdue invoices in {currency} as of {date(org.settings.today)}.
          </Empty>
        )}
      </section>
      <p className="caption">
        Showing {currency} balances for{' '}
        {plural(customers.filter((c) => c.currency === currency).length, 'customer')}. Drafts are
        excluded from balances.
      </p>
    </>
  );
}
