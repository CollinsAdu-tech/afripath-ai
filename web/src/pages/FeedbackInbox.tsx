import { useCallback, useEffect, useState } from 'react';
import { adminFeedback, type Feedback } from '../api/client';
import { useAccount } from '../account/AccountContext';
import { Spinner } from '../components/ui';

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

export function FeedbackInbox() {
  const { token, access } = useAccount();
  const [items, setItems] = useState<Feedback[] | null>(null);
  const [deleting, setDeleting] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try { setItems((await adminFeedback.list(await token())).feedback); setError(''); } catch (e) { setError(message(e)); }
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);

  const remove = async (id: string) => {
    setDeleting('');
    try { await adminFeedback.remove(await token(), id); await refresh(); } catch (e) { setError(message(e)); }
  };

  return (
    <>
      {error && <p className="notice" role="alert">{error} <button type="button" className="btn" onClick={() => void refresh()}>Try again</button></p>}
      {!items && !error && <Spinner label="Loading feedback" />}
      {items?.length === 0 && <p className="notice">No feedback yet.</p>}
      <ul className="adm-list">
        {items?.map((f) => (
          <li key={f.id}>
            <div className="adm-info">
              <h3>{f.name || 'No name given'}</h3>
              <p>{new Date(f.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
              <div className="adm-message">{f.message}</div>
            </div>
            <div className="adm-actions">
              {deleting === f.id ? (
                <>
                  <span>Delete for good?</span>
                  <button type="button" className="danger" onClick={() => void remove(f.id)}>Yes, delete</button>
                  <button type="button" onClick={() => setDeleting('')}>Keep</button>
                </>
              ) : access.canDelete && <button type="button" className="danger" onClick={() => setDeleting(f.id)}>Delete</button>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
