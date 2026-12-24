import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAccount } from '../account/AccountContext';
import { PageHero } from '../components/PageHero';
import { LinkButton, Reveal, Spinner } from '../components/ui';
import { useTitle } from '../lib/useTitle';

export function LoginPage() {
  const { status, user, problem, isAdmin, signIn, signOut, deleteData } = useAccount();
  const [confirming, setConfirming] = useState(false);
  const signedIn = status === 'signedIn';
  useTitle(signedIn ? 'Your profile' : 'Login');
  return (
    <>
      <PageHero pill={signedIn ? 'Profile' : 'Accounts'} title={signedIn ? ['Your ', { accent: 'profile' }] : [{ accent: 'Sign in' }, ' to save your path']} lead="An account keeps your matches and roadmap progress across devices. You do not need one to use AfriPath AI." />
      <section className="wrap" style={{ paddingBottom: 'clamp(60px,8vw,130px)' }}>
        <Reveal className="panel login-card">
          {problem && <p className="notice" role="alert">{problem}</p>}
          {status === 'loading' && <Spinner label="Checking your sign-in" />}
          {status === 'signedOut' && (
            <>
              <button className="btn btn--ink" type="button" onClick={() => void signIn()}>Sign in with Google</button>
              <p className="small" style={{ marginTop: 16 }}>If you are under 18, ask a parent or guardian first. See what we save on the <Link to="/privacy">privacy page</Link>.</p>
              <LinkButton to="/afripath-ai" variant="primary" arrow>Continue without an account</LinkButton>
            </>
          )}
          {signedIn && user && (
            <>
              <p>Signed in as <b>{user.name || user.email}</b><br /><span className="small">{user.email}</span></p>
              {isAdmin && <p><LinkButton to="/admin" arrow>Open the admin page</LinkButton></p>}
              <p><LinkButton to="/results" variant="primary" arrow>See my matches</LinkButton></p>
              <p><button className="btn" type="button" onClick={() => void signOut()}>Sign out</button></p>
              {!confirming
                ? <p><button className="btn btn--ghost" type="button" onClick={() => setConfirming(true)}>Delete my saved data</button></p>
                : (
                  <div role="group" aria-label="Confirm deletion">
                    <p>This permanently deletes your saved answers, matches and roadmap ticks.</p>
                    <button className="btn btn--ink" type="button" onClick={() => { setConfirming(false); void deleteData(); }}>Yes, delete</button>{' '}
                    <button className="btn" type="button" onClick={() => setConfirming(false)}>Cancel</button>
                  </div>
                )}
            </>
          )}
        </Reveal>
      </section>
    </>
  );
}
