import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminTeam, type Activity, type Area, type Member } from '../api/client';
import { useAccount } from '../account/AccountContext';
import { Spinner } from '../components/ui';

export const AREA_NAMES: Record<Area, string> = { opportunity: 'Opportunities', mentorship: 'Mentorship', review: 'Reviews', feedback: 'Feedback' };
const AREAS = Object.keys(AREA_NAMES) as Area[];
const EMPTY: Omit<Member, 'id'> = { email: '', name: '', areas: [], canDelete: false };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (at: string) => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function Team() {
  const { token } = useAccount();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try { setMembers((await adminTeam.list(await token())).members); setError(''); } catch (e) { setError(message(e)); }
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);

  const close = () => { setForm(EMPTY); setEditing(false); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await adminTeam.save(await token(), form); close(); await refresh(); } catch (err) { setError(message(err)); }
    setBusy(false);
  };
  const remove = async (id: string) => {
    setRemoving('');
    try { await adminTeam.remove(await token(), id); close(); await refresh(); } catch (e) { setError(message(e)); }
  };

  return (
    <>
      <form className="adm-team adm-fields" onSubmit={(e) => void save(e)}>
        <h2>{editing ? `Change ${form.name}'s access` : 'Add a co-admin'}</h2>
        <div><label htmlFor="t-name">Name</label><input id="t-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div><label htmlFor="t-email">Google email</label><input id="t-email" type="email" required readOnly={editing} maxLength={200} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /><small>They must sign in with this exact account.</small></div>
        <fieldset>
          <legend>What they can manage</legend>
          {AREAS.map((a) => <label key={a} className="adm-check"><input type="checkbox" checked={form.areas.includes(a)} onChange={(e) => setForm({ ...form, areas: e.target.checked ? [...form.areas, a] : form.areas.filter((x) => x !== a) })} />{AREA_NAMES[a]}</label>)}
        </fieldset>
        <label className="adm-check"><input type="checkbox" checked={form.canDelete} onChange={(e) => setForm({ ...form, canDelete: e.target.checked })} />Can also delete (otherwise they can only add, edit and hide)</label>
        <div className="adm-actions">
          <button type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add co-admin'}</button>
          {editing && <button type="button" onClick={close}>Cancel</button>}
        </div>
      </form>
      {error && <p className="notice" role="alert">{error}</p>}
      {!members && !error && <Spinner label="Loading your team" />}
      {members?.length === 0 && <p className="notice">No co-admins yet.</p>}
      <ul className="adm-list">
        {members?.map((m) => (
          <li key={m.id}>
            <div className="adm-info">
              <h3>{m.name}</h3>
              <p>{m.email}</p>
              {m.areas.map((a) => <span key={a} className="adm-tag on">{AREA_NAMES[a]}</span>)}
              <span className={`adm-tag ${m.canDelete ? 'warn' : ''}`}>{m.canDelete ? 'Can delete' : 'Cannot delete'}</span>
            </div>
            <div className="adm-actions">
              {removing === m.id ? (
                <>
                  <span>Remove this co-admin?</span>
                  <button type="button" className="danger" onClick={() => void remove(m.id)}>Yes, remove</button>
                  <button type="button" onClick={() => setRemoving('')}>Keep</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => { setForm({ email: m.email, name: m.name, areas: m.areas, canDelete: m.canDelete }); setEditing(true); window.scrollTo(0, 0); }}>Change access</button>
                  <button type="button" className="danger" onClick={() => setRemoving(m.id)}>Remove</button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ActivityLog() {
  const { token } = useAccount();
  const [items, setItems] = useState<Activity[] | null>(null);
  const [person, setPerson] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try { setItems((await adminTeam.activity(await token())).activity); setError(''); } catch (e) { setError(message(e)); }
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);

  const people = new Map((items ?? []).map((a) => [a.email, a.name]));
  const shown = (items ?? []).filter((a) => !person || a.email === person);
  return (
    <>
      <div className="adm-bar">
        <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {[...people].map(([email, name]) => <option key={email} value={email}>{name} ({email})</option>)}
        </select>
        <button type="button" className="btn" onClick={() => void refresh()}>Refresh</button>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      {!items && !error && <Spinner label="Loading activity" />}
      {items && shown.length === 0 && <p className="notice">No changes recorded yet.</p>}
      <ul className="adm-list">
        {shown.map((a) => (
          <li key={a.id}>
            <div className="adm-info">
              <h3>{a.name} {a.action} {a.title}</h3>
              <p>{AREA_NAMES[a.area as Area] ?? 'Team'} · {when(a.at)} · {a.email}</p>
              {a.changes.length > 0 && (
                <details>
                  <summary>See what changed</summary>
                  {a.changes.map((c) => <p key={c.field} className="adm-message"><b>{c.field}:</b> {c.from || '(empty)'} → {c.to || '(empty)'}</p>)}
                </details>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
