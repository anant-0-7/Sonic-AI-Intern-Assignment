import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Button } from './ui';
import { request } from '../api';

export function Brand() {
  return (
    <div className="brand">
      <img src="/acme.svg" width="34" height="34" alt="" />
      AcmeCorp
    </div>
  );
}
export function Waves() {
  return (
    <svg
      className="waves"
      aria-hidden="true"
      viewBox="0 0 720 500"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
    >
      {Array.from({ length: 66 }, (_, i) => (
        <path
          key={i}
          stroke="currentColor"
          opacity={0.2 + 0.52 * Math.sin(i * 0.046)}
          strokeWidth="1.1"
          d={
            'M-80 ' +
            (42 + i * 6.8) +
            ' C 235 ' +
            (12 + i * 9.8) +
            ' 328 ' +
            (630 - i * 5.2) +
            ' 803 ' +
            (100 - i * 2.02)
          }
        />
      ))}
      {Array.from({ length: 42 }, (_, i) => (
        <path
          key={i}
          stroke="currentColor"
          opacity={0.18 + i * 0.006}
          d={
            'M-80 ' +
            (326 + i * 5) +
            ' C 210 ' +
            (75 + i * 7) +
            ' 310 ' +
            (495 + i * 6) +
            ' 830 ' +
            (413 - i * 6)
          }
        />
      ))}
    </svg>
  );
}
export function SignIn({ login, expired }: { login: () => void; expired: boolean }) {
  const [visible, setVisible] = useState(false);
  const auth = useMutation({
    mutationFn: (password: string) => request<void>('session', { password }),
    onSuccess: login,
  });
  return (
    <main className="sign-in">
      <section className="cover">
        <Brand />
        <div className="cover-title">
          <div className="cover-tag">Accounts receivable</div>
          <h1>
            Stay on top of
            <br />
            every payment.
          </h1>
          <p>Track invoices, follow up with customers and reconcile payments in one place.</p>
        </div>
        <Waves />
      </section>
      <section className="sign-panel">
        <div>
          <Brand />
          <span className="symbol">
            <LockKeyhole />
          </span>
          <h2>Sign in to your workspace</h2>
          <p className="muted">
            {expired
              ? 'Your session expired. Sign in again to continue.'
              : 'Enter the operator password for AcmeCorp.'}
          </p>
          <form
            className="flow"
            onSubmit={(e) => {
              e.preventDefault();
              auth.mutate(String(new FormData(e.currentTarget).get('password')));
            }}
          >
            <label>
              Operator password
              <div className="password">
                <input
                  required
                  autoFocus
                  placeholder="Enter password"
                  name="password"
                  autoComplete="current-password"
                  type={visible ? 'text' : 'password'}
                />
                <button
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </label>
            {auth.error && (
              <p role="alert" className="error">
                {auth.error.message}
              </p>
            )}
            <Button type="submit" busy={auth.isPending}>
              Sign in <ArrowRight />
            </Button>
          </form>
          <details className="help">
            <summary>Where do I find my password?</summary>
            <p>
              Use the temporary operator password printed in the backend terminal when the API starts. If
              you configured OPERATOR_PASSWORD, use that value.
            </p>
          </details>
          <div className="session-note">
            <ShieldCheck /> Operator access only
          </div>
        </div>
      </section>
    </main>
  );
}
