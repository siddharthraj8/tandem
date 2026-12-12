import type { AuthResponse } from '@tandem/shared';
import { useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { MemberMarker } from '../components/MemberMarker';
import { ApiRequestError, registerAccount, startGuestDemoSession } from '../net/apiClient';

export interface RegisterPageProps {
  onSuccess: (session: AuthResponse) => void;
  onDemoStarted: (session: AuthResponse, boardId: string) => void;
  onSwitchToLogin: () => void;
}

export function RegisterPage({ onSuccess, onDemoStarted, onSwitchToLogin }: RegisterPageProps) {
  const [displayName, setDisplayName] = useState('');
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

    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await registerAccount({ displayName, email, password });
      onSuccess(session);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Could not create account. Try again.');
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

        <section className="tandem-auth-card" aria-labelledby="register-heading">
          <div>
            <h1 id="register-heading" className="tandem-auth-title">
              Create account
            </h1>
            <p className="tandem-auth-subtitle">Collaborate live with up to 6 teammates.</p>
          </div>

          {errorMessage ? (
            <div className="tandem-alert" role="alert">
              {errorMessage}
            </div>
          ) : null}

          <form className="tandem-auth-form" onSubmit={handleSubmit}>
            <Input
              label="Display name"
              type="text"
              autoComplete="name"
              maxLength={40}
              required
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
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
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <Button type="submit" disabled={submitting || startingDemo}>
              {submitting ? 'Creating account...' : 'Create account'}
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
            <span>Already have an account?</span>
            <button type="button" className="tandem-link-btn" onClick={onSwitchToLogin}>
              Sign in
            </button>
          </p>
        </section>
      </div>
    </main>
  );
}
