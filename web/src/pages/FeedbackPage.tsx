import { useState, type FormEvent } from 'react';
import { api, sendFeedback } from '../api/client';
import { PageHero } from '../components/PageHero';
import { useAsync } from '../lib/useAsync';
import { useTitle } from '../lib/useTitle';

export function FeedbackPage() {
  useTitle('Feedback');
  useAsync((s) => api.health(s), 'health'); // wakes a sleeping server while the visitor is typing
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!message.trim()) { setError('Write your feedback first.'); return; }
    setState('sending');
    setError('');
    try {
      await sendFeedback({ name, message, website });
      setMessage('');
      setState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setState('idle');
    }
  };

  return (
    <>
      <PageHero pill="Feedback" title={['Tell us what you ', { accent: 'think' }]} lead="What helped, what was confusing, and what should we add? Your message goes only to the AfriPath AI team." />
      <section className="wrap" style={{ paddingBottom: 'clamp(60px,8vw,130px)' }}>
        {state === 'sent' ? (
          <div className="panel feedback-box" role="status">
            <h2>Thank you</h2>
            <p>Your feedback has been sent.</p>
            <button type="button" className="btn" onClick={() => setState('idle')}>Send another</button>
          </div>
        ) : (
          <form className="panel feedback-box" onSubmit={(e) => void submit(e)}>
            <label htmlFor="fb-message">Your feedback</label>
            <textarea id="fb-message" rows={6} maxLength={1500} required value={message} onChange={(e) => setMessage(e.target.value)} />
            <label htmlFor="fb-name">Your name (optional)</label>
            <input id="fb-name" maxLength={100} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="feedback-trap" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} />
            <small>Please do not include phone numbers, passwords or other private details.</small>
            {error && <p className="notice" role="alert">{error}</p>}
            <button type="submit" className="btn btn--primary" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send feedback'}</button>
          </form>
        )}
      </section>
    </>
  );
}
