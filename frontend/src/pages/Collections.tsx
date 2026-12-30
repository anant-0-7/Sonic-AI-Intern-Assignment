import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Inbox, MailCheck, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { request, useResource, useAction, useWorkspace } from '../api';
import { timestamp, title, plural } from '../format';
import { Avatar, Badge, Button, Empty, Loading, PageHead, SearchBox, Tabs } from '../components/ui';
import { RunReminders } from '../components/InvoiceTable';
import type { Conversation, Message } from '../types';

const replyBlocks = [
  { token: '{{balance}}', label: 'Open invoices' },
  { token: '{{payment}}', label: 'Bank details' },
];

function insertReplyBlock(draft: string, token: string, signature: string) {
  const text = draft.trimEnd();
  const lastLine = text.lastIndexOf('\n') + 1;
  if (text.slice(lastLine).trim() === signature) {
    return [text.slice(0, lastLine).trimEnd(), token, signature].filter(Boolean).join('\n\n');
  }
  return [text, token].filter(Boolean).join('\n\n');
}

function Review({ thread }: { thread: Conversation }) {
  const { live, customer, org } = useWorkspace();
  const signature = org.accounts_contact_name + ' · ' + org.name;
  const [body, change] = useState(thread.draft || '');
  const contact = customer(thread.customer_id);
  const send = useAction(
    () => request('conversations/' + thread._id + '/reply', { body, last_id: thread.last_id }),
    () => toast.success(live ? 'Reply sent' : 'Reply preview saved'),
  );
  if (!contact || contact.contact_email !== thread.email || (live && !contact.consent))
    return (
      <p className="notice">
        Sending is blocked. Verify the sender and the current contact address before replying.
      </p>
    );
  return (
    <form
      className="flow reply"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      {thread.draft_source && (
        <p className="muted text-xs">
          {thread.draft_source === 'gemini'
            ? 'Gemini draft · Check the wording before sending.'
            : 'Standard acknowledgment · Personalize this reply before sending.'}
        </p>
      )}
      <label>
        Review reply
        <textarea
          rows={7}
          value={body}
          maxLength={5000}
          onChange={(e) => change(e.target.value)}
          placeholder="Write a reply for this customer…"
        />
      </label>
      <div className="flex gap-2 flex-wrap">
        {replyBlocks.map(({ token, label }) => (
          <Button
            key={token}
            type="button"
            variant="outline"
            size="sm"
            disabled={body.includes(token)}
            onClick={() => change((text) => insertReplyBlock(text, token, signature))}
          >
            + {label}
          </Button>
        ))}
      </div>
      <p className="muted text-xs">
        When you {live ? 'send the reply' : 'save the preview'}, <code>{'{{payment}}'}</code> adds bank
        details and payment methods. <code>{'{{balance}}'}</code> adds open invoices, amounts and due
        dates.
      </p>
      <Button type="submit" busy={send.isPending} disabled={!body.trim()}>
        <Send />
        {live ? 'Send reply' : 'Save reply preview'}
      </Button>
    </form>
  );
}
function Thread({ id, back }: { id: string; back: () => void }) {
  const { customer, live } = useWorkspace();
  const { data, error, refetch } = useResource<Conversation & { messages: Message[] }>(
    'conversations/' + id,
    true,
    live ? 15000 : false,
  );
  if (!data) return <Loading error={error} retry={() => refetch()} />;
  const c = customer(data.customer_id);
  return (
    <div className="thread">
      <div className="thread-head">
        <Button
          className="thread-back"
          variant="ghost"
          size="icon"
          onClick={back}
          aria-label="Back to conversations"
        >
          <ArrowLeft />
        </Button>
        <div>
          <h2>{data.subject || 'No subject'}</h2>
          <p>
            {c?.name || 'Unverified contact'} · {data.email}
          </p>
        </div>
      </div>
      {data.state === 'review' && (
        <p className="notice warning">
          <ShieldAlert /> {data.reason || 'Needs attention'}
        </p>
      )}
      {data.messages.map((m) => (
        <article key={m._id} className={'message ' + m.direction}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <b>{m.direction === 'out' ? 'Accounts Team' : c?.contact_name || data.email}</b>
            <small>{timestamp(m.created)}</small>
          </div>
          <p>{m.body || 'No readable message text.'}</p>
          <div className="flex gap-1 mt-3 flex-wrap">
            <Badge kind={m.state} />
            {m.intent?.map((v) => (
              <Badge kind="draft" key={v}>
                {title(v)}
              </Badge>
            ))}
          </div>
        </article>
      ))}
      {data.state === 'review' && data.reason !== 'Awaiting classification' && (
        <Review key={data.last_id} thread={data} />
      )}
    </div>
  );
}
export function Collections() {
  const { live, conversations, customer } = useWorkspace();
  const [params, set] = useSearchParams();
  const filter = params.get('state') || 'all';
  const customerId = params.get('customer');
  const [query, search] = useState('');
  const change = (id?: string, state = filter) => {
    const p = new URLSearchParams(params);
    if (id) p.set('thread', id);
    else p.delete('thread');
    p.set('state', state);
    set(p, { replace: true });
  };
  const sync = useAction(
    () => request<{ processed: number }>('inbox/check', {}),
    (data) => toast.success('Checked inbox · ' + plural(data.processed, 'new message')),
  );
  const list = conversations.filter(
    (t) =>
      (!customerId || t.customer_id === customerId) &&
      [t.email, t.subject, customer(t.customer_id)?.name]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const filtered = list.filter((t) => filter === 'all' || t.state === filter);
  const selected = filtered.find((t) => t._id === params.get('thread'));
  const selectedId = selected?._id ?? filtered[0]?._id;
  return (
    <>
      <PageHead
        title="Collections"
        description="Manage reminders, customer replies and requests for review."
      >
        <Button
          variant="outline"
          title={live ? 'Sync inbox' : 'Inbox checks require live mail'}
          disabled={!live}
          busy={sync.isPending}
          onClick={() => sync.mutate()}
        >
          <RefreshCw />
          Check inbox now
        </Button>
        <RunReminders />
      </PageHead>
      {!live && (
        <p className="notice">
          <MailCheck /> Preview mode keeps messages here. Inbox checks and email delivery are off.
        </p>
      )}
      {customerId && (
        <p className="notice">
          {customer(customerId)?.name}{' '}
          <Link className="text-link" to="/collections">
            Show all customers
          </Link>
        </p>
      )}
      <section className="card inbox">
        <Tabs
          value={filter}
          select={(s) => change(undefined, s)}
          items={[
            ['all', 'All conversations', list.length],
            ['review', 'Needs attention', list.filter((t) => t.state === 'review').length],
            ['ignored', 'Automated', list.filter((t) => t.state === 'ignored').length],
          ]}
        />
        {!list.length && !query ? (
          <Empty
            icon={Inbox}
            title="No conversations yet"
            action={
              <Button variant="outline" asChild>
                <Link to="/invoices?status=overdue">View overdue invoices</Link>
              </Button>
            }
          >
            Open an overdue invoice to {live ? 'send' : 'preview'} your first reminder.
          </Empty>
        ) : (
          <div className={'mailbox ' + (selected ? 'reading' : '')}>
            <div className="thread-list">
              <div className="p-4">
                <SearchBox
                  placeholder="Search conversations"
                  value={query}
                  onChange={(v) => {
                    search(v);
                    change();
                  }}
                />
              </div>
              {filtered.map((t) => (
                <button
                  key={t._id}
                  onClick={() => change(t._id)}
                  className={'thread-option ' + (t._id === selectedId ? 'chosen' : '')}
                >
                  <Avatar name={customer(t.customer_id)?.name || t.email || '?'} id={t.customer_id} />
                  <div>
                    <strong>{customer(t.customer_id)?.name || t.email || 'Unknown sender'}</strong>
                    <p>{t.subject || 'No subject'}</p>
                    <small>{timestamp(t.updated)}</small>
                    {t.state === 'review' && <Badge kind="overdue">Needs attention</Badge>}
                  </div>
                </button>
              ))}
              {!filtered.length && <p className="p-5 muted">No conversations in this view.</p>}
            </div>
            {selectedId ? (
              <Thread key={selectedId} id={selectedId} back={() => change()} />
            ) : (
              <Empty icon={Inbox} title="Nothing here">
                Try another inbox filter.
              </Empty>
            )}
          </div>
        )}
      </section>
    </>
  );
}
