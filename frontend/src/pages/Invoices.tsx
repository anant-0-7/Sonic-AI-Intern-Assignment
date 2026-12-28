import { useSearchParams } from 'react-router-dom';
import { useWorkspace } from '../api';
import { InvoiceTable, RunReminders } from '../components/InvoiceTable';
import { Button, PageHead, SearchBox, Select, Tabs } from '../components/ui';
import { state } from '../format';
export function Invoices() {
  const [params, set] = useSearchParams();
  const { invoices, org, customers } = useWorkspace();
  const currency = params.get('currency') || '',
    customer = params.get('customer') || '',
    q = params.get('q') || '',
    filter = params.get('status') || 'all';
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    set(next, { replace: true });
  };
  const matches = invoices.filter(
    (i) =>
      (!currency || i.currency === currency) &&
      (!customer || i.customer_id === customer) &&
      (i._id + ' ' + i.customer_name + ' ' + (i.po_number || ''))
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const items = matches.filter((i) => filter === 'all' || state(i) === filter);
  return (
    <>
      <PageHead title="Invoices" description="Review balances, due dates and payment history.">
        <RunReminders />
      </PageHead>
      <section className="card">
        <Tabs
          value={filter}
          select={(v) => change('status', v)}
          items={['all', 'overdue', 'upcoming', 'paid', 'draft'].map((s) => [
            s,
            s === 'all' ? 'All invoices' : s[0].toUpperCase() + s.slice(1),
            s === 'all' ? matches.length : matches.filter((i) => state(i) === s).length,
          ])}
        />
        <div className="toolbar">
          <SearchBox
            placeholder="Search invoice, customer or PO"
            value={q}
            onChange={(v) => change('q', v)}
          />
          <Select label="Customer" value={customer} onChange={(e) => change('customer', e.target.value)}>
            <option value="">All customers</option>
            {customers.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label="Currency" value={currency} onChange={(e) => change('currency', e.target.value)}>
            <option value="">All currencies</option>
            {org.accepted_currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          {(q || customer || currency || filter !== 'all') && (
            <Button variant="ghost" onClick={() => set({})}>
              Clear
            </Button>
          )}
        </div>
        <InvoiceTable items={items} />
        <footer className="list-footer">
          {items.length} of {invoices.length} invoices
        </footer>
      </section>
    </>
  );
}
