import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { requestPublicDeletion, tokenFromFragment, verifyPublicDeletion } from './api';
import { PolicyPage } from './policies';

export function DeletionPage(): ReactNode {
  const [token] = useState(() => tokenFromFragment(window.location.hash));
  const [email, setEmail] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [state, setState] = useState<'idle' | 'submitting' | 'requested' | 'deleted' | 'error'>(
    'idle',
  );
  const [requestedAt, setRequestedAt] = useState<string | null>(null);

  useEffect(() => {
    if (token !== null) window.history.replaceState(null, '', window.location.pathname);
  }, [token]);

  async function requestDeletion(event: FormEvent): Promise<void> {
    event.preventDefault();
    setState('submitting');
    try {
      await requestPublicDeletion(email);
      setState('requested');
    } catch {
      setState('error');
    }
  }

  async function completeDeletion(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (token === null || confirmation !== 'DELETE') return;
    setState('submitting');
    try {
      const completion = await verifyPublicDeletion(token);
      setRequestedAt(completion.requestedAt);
      setState('deleted');
    } catch {
      setState('error');
    }
  }

  return (
    <PolicyPage title="Delete your ZombIO account">
      {token === null ? (
        <>
          <p>
            Enter the email address used for your account. If it matches an eligible account, we
            will send a single-use verification link that expires after 30 minutes. This page gives
            the same response whether or not an account exists.
          </p>
          <form onSubmit={(event) => void requestDeletion(event)}>
            <label htmlFor="deletion-email">Account email</label>
            <input
              autoComplete="email"
              id="deletion-email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
            <button disabled={state === 'submitting'} type="submit">
              Request deletion
            </button>
          </form>
          {state === 'requested' ? (
            <p role="status">
              If an eligible account matches that address, a verification email is on its way.
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p>Confirming deletion immediately:</p>
          <ul>
            <li>stops tracking and clears transient coordinates;</li>
            <li>revokes sessions and registered devices;</li>
            <li>blocks new round joins and location ingress; and</li>
            <li>queues account-linked identity data for deletion or de-identification.</li>
          </ul>
          <form onSubmit={(event) => void completeDeletion(event)}>
            <label htmlFor="deletion-confirmation">Type DELETE to confirm</label>
            <input
              autoComplete="off"
              id="deletion-confirmation"
              onChange={(event) => setConfirmation(event.target.value)}
              required
              value={confirmation}
            />
            <button disabled={confirmation !== 'DELETE' || state === 'submitting'} type="submit">
              Delete account
            </button>
          </form>
        </>
      )}
      {state === 'deleted' ? (
        <p role="status">
          Your deletion request was accepted
          {requestedAt === null ? '.' : ` at ${new Date(requestedAt).toLocaleString()}.`}
        </p>
      ) : null}
      {state === 'error' ? (
        <p className="error" role="alert">
          The request could not be completed. A verification link may be invalid or expired.
        </p>
      ) : null}
      <p>
        Need help? Email <a href="mailto:support@zombio.app">support@zombio.app</a>. Never send a
        password, location, government ID, or verification link.
      </p>
    </PolicyPage>
  );
}
