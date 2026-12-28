import { useState } from 'react';
import { Building2, Landmark, Workflow, ScrollText, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace, request, useAction } from '../api';
import { title } from '../format';
import { Badge, Button, Confirm, Details, PageHead } from '../components/ui';
export function Organization() {
  const { org, live } = useWorkspace();
  const [confirm, show] = useState(false);
  const reset = useAction(
    () => request<void>('demo/reset', { confirm: true }),
    () => {
      show(false);
      toast.success('Demo data restored');
    },
  );
  const bank = org.bank_details;
  return (
    <>
      <PageHead
        title="Organization"
        description="Company details, payment policies and workspace settings."
      />
      <div className="org-grid">
        <section className="card block">
          <h2>
            <Building2 />
            {org.name}
          </h2>
          <Details
            rows={[
              ['Contact', org.accounts_contact_name],
              [
                'Email',
                org.accounts_email.endsWith('@example.com')
                  ? 'Test inbox not configured'
                  : org.accounts_email,
              ],
              ['Phone', org.phone],
              ['Address', org.address],
              ['Reporting currency', org.default_currency],
              ['Accepted currencies', org.accepted_currencies.join(', ')],
            ]}
          />
        </section>
        <section className="card block">
          <h2>
            <Landmark />
            Payment details
          </h2>
          <Details
            rows={[
              ['Account name', bank.account_name],
              ['Account number', bank.account_number],
              ['Bank', bank.bank],
              ['IFSC', bank.ifsc],
              ['SWIFT', bank.swift_code],
              ['Methods', org.payment_methods.join(', ')],
            ]}
          />
        </section>
        <section className="card block">
          <h2>
            <ScrollText />
            Billing policies
          </h2>
          {Object.entries({ payment_terms: org.payment_terms, ...org.policies }).map(([k, v]) => (
            <div key={k} className="policy">
              <b>{k === 'tds' ? 'TDS' : title(k)}</b>
              <p>{v}</p>
            </div>
          ))}
        </section>
        <div className="flow">
          <section className="card block">
            <h2>
              <Workflow />
              Integrations
            </h2>
            <Details
              rows={[
                [
                  'Mail delivery',
                  <Badge kind={live ? 'paid' : 'upcoming'}>{live ? 'Live mail' : 'Preview mode'}</Badge>,
                ],
                ['Gemini API', org.settings.ai_configured ? 'Key configured' : 'Key not configured'],
                ['Time zone', org.settings.timezone],
              ]}
            />
            <p className="notice mt-4">
              {live
                ? 'Automatic inbox checks are enabled. Only confirmed test contacts can receive email.'
                : 'In preview mode, messages stay in Collections. SMTP and IMAP are off.'}
            </p>
          </section>
          <section className="card block">
            <h2>Reset demo data</h2>
            <p className="muted mb-5">
              Restore the original customers and invoices, and clear conversations, statements and
              payment history.
            </p>
            <Button variant="outline" className="late" onClick={() => show(true)}>
              <RotateCcw />
              Reset demo data
            </Button>
          </section>
        </div>
      </div>
      {confirm && (
        <Confirm
          title="Reset the entire workspace?"
          danger
          label="Reset demo data"
          busy={reset.isPending}
          action={() => reset.mutate()}
          close={() => show(false)}
        >
          <p>
            This permanently clears customer email edits, conversations, uploaded statements and approved
            payments. The original balances and configured test addresses will be restored.
          </p>
          <p>The external mailbox stays unchanged.</p>
        </Confirm>
      )}
    </>
  );
}
