import { useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { MemberMarker } from '../components/MemberMarker';
import { ApiRequestError, loginAccount, startGuestDemoSession } from '../net/apiClient';
import type { AuthResponse } from '@tandem/shared';

export interface SignInPageProps {
  onSuccess: (session: AuthResponse) => void;
  onDemoStarted: (session: AuthResponse, boardId: string) => void;
  onSwitchToRegister: () => void;
}

export function SignInPage({ onSuccess, onDemoStarted, onSwitchToRegister }: SignInPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [startingDemo, setStartingDemo] = useState(false);

  async function handleTryDemo() {
    setErrorMessage(null);
    setStartingDemo(true);
    try {
      const { session, board } = await startGuestDemoSession();
      onDemoStarted(session, board.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not start demo board.');
    } finally {
      setStartingDemo(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const session = await loginAccount({ email, password });
      onSuccess(session);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Could not sign in. Try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="tandem-auth-page">
      <div className="tandem-auth-frame">
        <div className="tandem-brand-lockup">
          <span className="tandem-brand-wordmark">Tandem</span>
          <div className="tandem-brand-markers" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <MemberMarker key={index} markerIndex={index} size={14} />
            ))}
          </div>
        </div>

        <section className="tandem-auth-card" aria-labelledby="signin-heading">
          <div>
            <h1 id="signin-heading" className="tandem-auth-title">
              Sign in
            </h1>
            <p className="tandem-auth-subtitle">Open your shared kanban boards.</p>
          </div>

          {errorMessage ? (
            <div className="tandem-alert" role="alert">
              {errorMessage}
            </div>
          ) : null}

          <form className="tandem-auth-form" onSubmit={handleSubmit}>
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <Button type="submit" disabled={submitting || startingDemo}>
              {submitting ? 'Signing in...' : 'Sign in'}
            </Button>
            <Button
              variant="secondary"
              disabled={submitting || startingDemo}
              onClick={handleTryDemo}
            >
              {startingDemo ? 'Starting demo...' : 'Try the demo'}
            </Button>
          </form>

          <p className="tandem-auth-footer">
            <span>New to Tandem?</span>
            <button type="button" className="tandem-link-btn" onClick={onSwitchToRegister}>
              Create an account
            </button>
          </p>
        </section>
      </div>
    </main>
  );
}
