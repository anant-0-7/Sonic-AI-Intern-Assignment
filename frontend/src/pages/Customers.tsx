import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowUpRight, ChevronRight, Mail, Save, Users } from 'lucide-react';
import type { Customer } from '../types';
import { request, useAction, useWorkspace } from '../api';
import { money, plural } from '../format';
import { Avatar, Button, Details, Empty, Modal, PageHead, SearchBox, Select } from '../components/ui';
function CustomerDrawer({ c, close }: { c: Customer; close: () => void }) {
  const { invoices, conversations } = useWorkspace();
  const [email, change] = useState(c.contact_email);
  const [consent, accept] = useState(c.consent);
  const save = useAction(
    () => request('customers/' + c._id + '/email', { email: email.trim(), consent }, 'PATCH'),
    () => {
      toast.success('Customer contact updated');
      close();
    },
  );
  return (
    <Modal
      title={c.name}
      subtitle={c._id + ' · ' + c.city + ', ' + c.country}
      drawer
      close={close}
      locked={save.isPending}
    >
      <div className="dialog-content flow">
        <Details
          rows={[
            ['Contact', c.contact_name],
            ['Phone', c.phone],
            ['Currency', c.currency],
            ['Outstanding', money(c.outstanding, c.currency)],
            ['Overdue', money(c.overdue, c.currency)],
          ]}
        />
        <form
          className="flow divider-top"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label>
            Contact email
            <input
              type="email"
              value={email}
              required
              onChange={(e) => {
                change(e.target.value);
                accept(false);
              }}
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => accept(e.target.checked)} />
            <span>
              This test inbox belongs to a consenting participant. Allow live email to this address.
            </span>
          </label>
          {save.error && (
            <p role="alert" className="error">
              {save.error.message}
            </p>
          )}
          <Button
            busy={save.isPending}
            disabled={email === c.contact_email && consent === c.consent}
            type="submit"
          >
            <Save />
            Save contact
          </Button>
        </form>
        <div className="divider-top">
          <Link className="pair text-link" to={'/invoices?customer=' + c._id}>
            {plural(invoices.filter((i) => i.customer_id === c._id).length, 'invoice')} <ArrowUpRight />
          </Link>
          <Link className="pair text-link" to={'/collections?customer=' + c._id}>
            {plural(conversations.filter((t) => t.customer_id === c._id).length, 'conversation')}
            <ArrowUpRight />
          </Link>
        </div>
      </div>
    </Modal>
  );
}
export function Customers() {
  const { customers, org, customer } = useWorkspace();
  const [params, set] = useSearchParams();
  const selected = customer(params.get('id'));
  const [q, search] = useState('');
  const [currency, choose] = useState('');
  const filtered = customers.filter(
    (c) =>
      (!currency || c.currency === currency) &&
      [c._id, c.name, c.contact_name, c.contact_email, c.city]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <PageHead
        title="Customers"
        description={
          plural(customers.length, 'customer') +
          ' across ' +
          org.accepted_currencies.length +
          ' currencies'
        }
      />
      <section className="card">
        <div className="toolbar">
          <SearchBox value={q} onChange={search} placeholder="Search customers or contacts" />
          <Select label="Currency" value={currency} onChange={(e) => choose(e.target.value)}>
            <option value="">All currencies</option>
            {org.accepted_currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </div>
        {filtered.length ? (
          <div className="table-wrap">
            <table className="list customers">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Contact</th>
                  <th className="extra">Currency</th>
                  <th className="amount">Outstanding</th>
                  <th className="amount">Overdue</th>
                  <th aria-label="Details" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c._id} onClick={() => set({ id: c._id })}>
                    <td>
                      <div className="company">
                        <Avatar name={c.name} id={c._id} />
                        <div>
                          <button className="id-link text-left">{c.name}</button>
                          <small>
                            {c.city}, {c.country}
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>
                      {c.contact_name}
                      <small>
                        {c.contact_email}
                        {c.consent && <Mail size={12} />}
                      </small>
                    </td>
                    <td className="extra">{c.currency}</td>
                    <td className="amount">{money(c.outstanding, c.currency)}</td>
                    <td className={'amount ' + (c.overdue ? 'late' : '')}>
                      {money(c.overdue, c.currency)}
                    </td>
                    <td>
                      <ChevronRight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={Users} title="No matching customers">
            Try a different name, contact or currency.
          </Empty>
        )}
      </section>
      {selected && (
        <CustomerDrawer key={selected._id} c={selected} close={() => set({}, { replace: true })} />
      )}
    </>
  );
}
