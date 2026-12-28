import type { ComponentProps, ReactNode } from 'react';
import { Slot } from '@radix-ui/react-slot';
import * as Dialog from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { ChevronDown, LoaderCircle, Search, X, type LucideIcon } from 'lucide-react';

const variants = cva(
  'btn inline-flex items-center justify-center shrink-0 font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: { primary: 'primary', outline: 'outline-btn', ghost: 'ghost', danger: 'danger' },
      size: { normal: 'normal', sm: 'small', icon: 'icon' },
    },
    defaultVariants: { variant: 'primary', size: 'normal' },
  },
);
export function Button({
  variant,
  size,
  asChild,
  busy,
  children,
  className,
  ...rest
}: ComponentProps<'button'> & VariantProps<typeof variants> & { asChild?: boolean; busy?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      className={twMerge(clsx(variants({ variant, size }), className))}
      {...rest}
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
    >
      {busy ? (
        <>
          <LoaderCircle className="animate-spin" />
          {children}
        </>
      ) : (
        children
      )}
    </Comp>
  );
}
export function Modal({
  title,
  children,
  close,
  drawer = false,
  subtitle,
  wide = false,
  locked = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  drawer?: boolean;
  wide?: boolean;
  subtitle?: string;
  locked?: boolean;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className={clsx('dialog', drawer && 'drawer', wide && 'wide')}
        >
          <div className="dialog-head">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close" disabled={locked}>
                <X />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Confirm({
  title,
  children,
  close,
  action,
  busy,
  label,
  danger = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  action: () => void;
  busy: boolean;
  label: string;
  danger?: boolean;
}) {
  return (
    <Modal title={title} close={close} locked={busy}>
      <div className="dialog-content flow">{children}</div>
      <div className="dialog-actions">
        <Button variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={action} busy={busy}>
          {label}
        </Button>
      </div>
    </Modal>
  );
}
export function PageHead({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p className="muted mt-1">{description}</p>}
      </div>
      {children && <div className="flex gap-2 flex-wrap items-center">{children}</div>}
    </div>
  );
}
export function Select({
  children,
  label,
  className,
  ...props
}: ComponentProps<'select'> & { label: string }) {
  return (
    <div className={clsx('select', className)}>
      <select aria-label={label} {...props}>
        {children}
      </select>
      <ChevronDown />
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
}) {
  return (
    <div className="search">
      <Search />
      <input
        type="search"
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
export function Avatar({ name, id }: { name: string; id?: string | null }) {
  return (
    <span aria-hidden="true" className={'avatar theme-' + Number(id?.slice(-1) || 0)}>
      {name
        .split(' ')
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase()}
    </span>
  );
}
export function Badge({ kind, children }: { kind: string; children?: ReactNode }) {
  return (
    <span className={'badge ' + kind}>{children || kind.replace(/^./, (c) => c.toUpperCase())}</span>
  );
}
export function Empty({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="symbol">
        <Icon />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
export function Loading({ error, retry }: { error?: Error | null; retry?: () => void }) {
  return (
    <div className="loading" role="status">
      {error ? (
        <>
          <p>{error.message}</p>
          {retry && (
            <Button onClick={retry} variant="outline">
              Try again
            </Button>
          )}
        </>
      ) : (
        <>
          <LoaderCircle className="animate-spin" />
          Loading…
        </>
      )}
    </div>
  );
}
export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="details">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Tabs({
  items,
  value,
  select,
}: {
  items: [string, string, number?][];
  value: string;
  select: (v: string) => void;
}) {
  return (
    <div className="tabs">
      {items.map(([k, label, count]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => select(k)}>
          {label}
          {count != null && <span>{count}</span>}
        </button>
      ))}
    </div>
  );
}
