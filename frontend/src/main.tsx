import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, toast } from 'sonner';
import { QueryClientProvider, useIsFetching, useMutation } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, NavLink, useLocation, Link } from 'react-router-dom';
import * as Menu from '@radix-ui/react-dropdown-menu';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowLeftRight,
  Building2,
  CalendarDays,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  FileText,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu as MenuIcon,
  PanelLeft,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { Button, Loading, Modal } from './components/ui';
import { Brand, SignIn } from './components/SignIn';
import { ApiError, client, request, useResource, useWorkspace, WorkspaceContext } from './api';
import type { Org, Customer, Invoice, Conversation } from './types';
import { date } from './format';
import './styles.css';
import './workspace.css';

const Overview = lazy(() => import('./pages/Overview').then((m) => ({ default: m.Overview })));
const Invoices = lazy(() => import('./pages/Invoices').then((m) => ({ default: m.Invoices })));
const Customers = lazy(() => import('./pages/Customers').then((m) => ({ default: m.Customers })));
const Organization = lazy(() =>
  import('./pages/Organization').then((m) => ({ default: m.Organization })),
);
const Collections = lazy(() => import('./pages/Collections').then((m) => ({ default: m.Collections })));
const Reconciliation = lazy(() =>
  import('./pages/Reconciliation').then((m) => ({ default: m.Reconciliation })),
);

const links = [
  { label: 'Overview', to: '/', icon: LayoutDashboard },
  { label: 'Invoices', to: '/invoices', icon: FileText },
  { label: 'Customers', to: '/customers', icon: Users },
  { label: 'Collections', to: '/collections', icon: Mail },
  { label: 'Reconciliation', to: '/reconciliation', icon: ArrowLeftRight },
  { label: 'Organization', to: '/organization', icon: Building2 },
];
function Workspace({ logout }: { logout: () => void }) {
  const { org, conversations, live } = useWorkspace();
  const count = conversations.filter((t) => t.state === 'review').length;
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [help, setHelp] = useState(false);
  const { pathname } = useLocation();
  const current = links.find((l) => l.to === pathname)?.label || 'Overview';
  const refreshing = useIsFetching();
  const signout = useMutation({
    mutationFn: () => request<void>('session', undefined, 'DELETE'),
    onSuccess: logout,
    onError: (e) => toast.error(e.message),
  });
  useEffect(() => {
    setMobile(false);
    window.scrollTo(0, 0);
    document.title = current + ' · ' + org.name;
  }, [pathname, current, org.name]);
  const nav = (
    <>
      <Link
        to="/"
        className="brand-link"
        aria-label="AcmeCorp overview"
        onClick={() => setMobile(false)}
      >
        <Brand />
      </Link>
      <nav aria-label="Main navigation">
        <p className="nav-label">Workspace</p>
        {links.map(({ label, to, icon: Icon }) => (
          <div key={to}>
            {label === 'Organization' && <p className="nav-label second">Settings</p>}
            <NavLink to={to} end title={label} aria-label={label} onClick={() => setMobile(false)}>
              <Icon />
              <span>{label}</span>
              {label === 'Collections' && count > 0 && <b>{count}</b>}
            </NavLink>
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <button
          className="nav-help"
          aria-label="Workspace guide"
          title="Workspace guide"
          onClick={() => {
            setMobile(false);
            setHelp(true);
          }}
        >
          <CircleHelp />
          <span>Workspace guide</span>
        </button>
        <Menu.Root>
          <Menu.Trigger className="account" aria-label="Account menu">
            <span className="profile">AT</span>
            <span className="account-name">
              <strong>{org.accounts_contact_name}</strong>
              <small>Operator</small>
            </span>
            <ChevronsUpDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" side="top" align="start" sideOffset={6}>
              <Menu.Item onSelect={() => signout.mutate()}>
                <LogOut />
                Sign out
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </>
  );
  return (
    <div className={'shell ' + (collapsed ? 'collapsed' : '')}>
      <aside className="sidebar desktop-nav">{nav}</aside>
      <Dialog.Root open={mobile} onOpenChange={setMobile}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="sidebar mobile-nav" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <Dialog.Close className="mobile-close" aria-label="Close menu">
              <X />
            </Dialog.Close>
            {nav}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="body">
        <header className="topbar">
          <Button
            variant="ghost"
            size="icon"
            className="desktop-toggle"
            aria-label="Toggle sidebar"
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="mobile-toggle"
            aria-label="Open menu"
            onClick={() => setMobile(true)}
          >
            <MenuIcon />
          </Button>
          <span className="rule" />
          <span className="crumb">Workspace</span>
          <ChevronRight className="crumb" />
          <strong>{current}</strong>
          <div className="top-actions">
            <span className="today">
              <CalendarDays />
              {date(org.settings.today)}
            </span>
            <Link
              to="/organization"
              className={'mode ' + (live ? 'live' : '')}
              title="View mail settings"
            >
              <i />
              {live ? 'Live mail' : 'Preview mode'}
            </Link>
            <span className="rule" />
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh workspace"
              title="Refresh workspace"
              onClick={() => client.invalidateQueries()}
            >
              <RefreshCw className={refreshing ? 'animate-spin' : ''} />
            </Button>
          </div>
        </header>
        <main className="content">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Overview />} />
              <Route path="/customers" element={<Customers />} />
              <Route path="/invoices" element={<Invoices />} />
              <Route path="/collections" element={<Collections />} />
              <Route path="/reconciliation" element={<Reconciliation />} />
              <Route path="/organization" element={<Organization />} />
              <Route path="*" element={<Navigate replace to="/" />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      {help && (
        <Modal title="Workspace guide" close={() => setHelp(false)}>
          <div className="dialog-content flow guide">
            <p className="notice">
              {live
                ? 'Live mail is enabled. Reminders can reach consenting test inboxes.'
                : 'Preview mode saves reminders in Collections without sending email.'}
            </p>
            <h3>Follow up on invoices</h3>
            <p>
              Choose a customer in{' '}
              <Link to="/customers" onClick={() => setHelp(false)}>
                Customers
              </Link>{' '}
              to edit their test email. Open an overdue invoice and choose a reminder. Review customer
              replies in Collections.
            </p>
            <h3>Record a payment</h3>
            <p>
              Upload a statement in{' '}
              <Link to="/reconciliation" onClick={() => setHelp(false)}>
                Reconciliation
              </Link>
              . Review a receipt, check its proposed invoices and approve the allocation. Only approval
              changes a balance.
            </p>
            <h3>Start over</h3>
            <p>
              Restore the original data from Organization. This clears payment history, uploaded
              statements, email edits and conversations.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Data({ logout, org }: { logout: () => void; org: Org }) {
  const customers = useResource<Customer[]>('customers');
  const invoices = useResource<Invoice[]>('invoices');
  const conversations = useResource<Conversation[]>(
    'conversations',
    true,
    org.settings.mail_mode === 'live' ? 15000 : false,
  );
  const error = customers.error || invoices.error || conversations.error;
  if (!customers.data || !invoices.data || !conversations.data)
    return <Loading error={error} retry={() => client.invalidateQueries()} />;
  return (
    <WorkspaceContext.Provider
      value={{
        org,
        customers: customers.data,
        invoices: invoices.data,
        conversations: conversations.data,
      }}
    >
      {error && (
        <div className="error" role="alert">
          Could not refresh data. Check the backend connection.
        </div>
      )}
      <Workspace logout={logout} />
    </WorkspaceContext.Provider>
  );
}
function App() {
  const [signedOut, setSignedOut] = useState(false);
  const [expired, setExpired] = useState(false);
  const org = useResource<Org>('organization', !signedOut, 60000);
  function end(expired: boolean) {
    setSignedOut(true);
    setExpired(expired);
    client.clear();
    toast.dismiss();
  }
  useEffect(() => {
    const expire = () => end(!!client.getQueryData(['organization']));
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, []);
  if (signedOut || (org.error instanceof ApiError && org.error.status === 401))
    return (
      <SignIn
        expired={expired}
        login={() => {
          setSignedOut(false);
          setExpired(false);
          void org.refetch();
        }}
      />
    );
  if (!org.data) return <Loading error={org.error} retry={() => org.refetch()} />;
  return <Data org={org.data} logout={() => end(false)} />;
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <App />
        <Toaster position="top-center" duration={2700} closeButton />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
