import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { admin, api, type Content, type Draft, type Kind, type Mentorship, type Opportunity, type Review } from '../api/client';
import { useAccount } from '../account/AccountContext';
import { LinkButton, Spinner } from '../components/ui';
import { useTitle } from '../lib/useTitle';
import { FeedbackInbox } from './FeedbackInbox';
import { ActivityLog, AREA_NAMES, Team } from './TeamAdmin';
import '../admin.css';

type Item = Opportunity | Mentorship | Review;
type Field = { name: string; label: string; type?: 'textarea' | 'url' | 'date' | 'type' | 'career'; hint?: string; required?: boolean };

const TYPES = ['Scholarship', 'Internship', 'Summer programme', 'Certification', 'Grant', 'Competition', 'Other'];
const KINDS: Record<Kind, { list: keyof Content; tab: string; one: string; fields: Field[] }> = {
  opportunity: {
    list: 'opportunities', tab: 'Opportunities', one: 'opportunity',
    fields: [
      { name: 'title', label: 'Title', required: true },
      { name: 'type', label: 'Type', type: 'type' },
      { name: 'careerId', label: 'Career path', type: 'career' },
      { name: 'url', label: 'Official link', type: 'url', hint: 'Starts with https://' },
      { name: 'deadline', label: 'Deadline', type: 'date', hint: 'Leave empty if there is none or you are not sure' },
      { name: 'eligibility', label: 'Who can apply', type: 'textarea' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
  },
  mentorship: {
    list: 'mentorship', tab: 'Mentorship', one: 'programme',
    fields: [
      { name: 'title', label: 'Programme or mentor name', required: true },
      { name: 'organisation', label: 'Organisation' },
      { name: 'helpsWith', label: 'What they help with' },
      { name: 'url', label: 'Link to join or contact', type: 'url', hint: 'Starts with https://' },
      { name: 'description', label: 'Short description', type: 'textarea' },
    ],
  },
  review: {
    list: 'reviews', tab: 'Reviews', one: 'review',
    fields: [
      { name: 'title', label: 'Student name', required: true, hint: 'A first name is enough' },
      { name: 'detail', label: 'School or level', hint: 'Optional, for example "SHS graduate, Kumasi"' },
      { name: 'quote', label: 'What they said', type: 'textarea', required: true, hint: 'Use their own words (up to 600 characters)' },
    ],
  },
};

const toDraft = (kind: Kind, item?: Item): Draft => {
  const source = (item ?? {}) as unknown as Record<string, unknown>;
  const draft: Draft = { visible: item ? item.visible : true };
  for (const f of KINDS[kind].fields) draft[f.name] = String(source[f.name] ?? '');
  if (kind === 'opportunity') draft.verified = source.verified === true;
  if (kind === 'review') draft.consent = source.consent === true;
  return draft;
};
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

function Editor({ kind, item, careers, onClose, onSave }: { kind: Kind; item?: Item; careers: [string, string][]; onClose: () => void; onSave: (d: Draft) => Promise<void> }) {
  const [draft, setDraft] = useState(() => toDraft(kind, item));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const set = (name: string, value: string | boolean) => setDraft((d) => ({ ...d, [name]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await onSave(draft); } catch (err) { setError(message(err)); setBusy(false); }
  };

  const type = String(draft.type ?? '');
  return (
    <div className="adm-shade" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <form className="adm-drawer" role="dialog" aria-modal="true" aria-label={`${item ? 'Edit' : 'Add'} ${KINDS[kind].one}`} onSubmit={(e) => void submit(e)}>
        <header><h2>{item ? 'Edit' : 'Add'} {KINDS[kind].one}</h2><button type="button" className="adm-x" onClick={onClose} aria-label="Close">×</button></header>
        <div className="adm-fields">
          {KINDS[kind].fields.map((f, i) => {
            const common = { id: `f-${f.name}`, value: String(draft[f.name] ?? ''), required: f.required, onChange: (e: { target: { value: string } }) => set(f.name, e.target.value) };
            return (
              <div key={f.name}>
                <label htmlFor={common.id}>{f.label}{f.required && ' *'}</label>
                {f.type === 'textarea' ? <textarea rows={3} {...common} />
                  : f.type === 'type' ? <select {...common}><option value="">Not set</option>{[...TYPES, ...(type && !TYPES.includes(type) ? [type] : [])].map((t) => <option key={t}>{t}</option>)}</select>
                    : f.type === 'career' ? <select {...common}><option value="">All paths</option>{careers.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select>
                      : <input ref={i === 0 ? first : undefined} type={f.type ?? 'text'} {...common} />}
                {f.hint && <small>{f.hint}</small>}
              </div>
            );
          })}
          {kind === 'opportunity' && <label className="adm-check"><input type="checkbox" checked={draft.verified === true} onChange={(e) => set('verified', e.target.checked)} />I have checked this on the official page</label>}
          {kind === 'review' && <label className="adm-check"><input type="checkbox" checked={draft.consent === true} onChange={(e) => set('consent', e.target.checked)} />The student agreed to have this published</label>}
          <label className="adm-check"><input type="checkbox" checked={draft.visible === true} onChange={(e) => set('visible', e.target.checked)} />Show on the website</label>
        </div>
        {error && <p className="notice" role="alert">{error}</p>}
        <footer><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn btn--ink" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></footer>
      </form>
    </div>
  );
}

function Dashboard({ kinds }: { kinds: Kind[] }) {
  const { token, access } = useAccount();
  const [content, setContent] = useState<Content | null>(null);
  const [careers, setCareers] = useState<[string, string][]>([]);
  const [kind, setKind] = useState<Kind>(kinds[0] ?? 'opportunity');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ item?: Item } | null>(null);
  const [deleting, setDeleting] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try { setContent(await admin.list(await token())); setError(''); } catch (e) { setError(message(e)); }
  }, [token]);
  useEffect(() => {
    void refresh();
    api.careers().then((r) => setCareers(r.careers.map((c) => [c.careerId, c.title]))).catch(() => {});
  }, [refresh]);

  const run = async (action: (t: string) => Promise<unknown>) => {
    setError('');
    try { await action(await token()); await refresh(); } catch (e) { setError(message(e)); }
  };
  const save = async (draft: Draft) => {
    const t = await token();
    if (editing?.item) await admin.change(t, kind, editing.item.id, draft);
    else await admin.add(t, kind, draft);
    setEditing(null);
    await refresh();
  };

  if (!content) {
    return error
      ? <div className="notice" role="alert">{error} <button type="button" className="btn" onClick={() => void refresh()}>Try again</button></div>
      : <Spinner label="Loading your content. The first time can take a minute." />;
  }

  const meta = KINDS[kind];
  const items: Item[] = content[meta.list];
  const careerName = new Map(careers);
  const shown = items.filter((i) => Object.values(i).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const subtitle = (i: Item) => ('type' in i
    ? [i.type, careerName.get(i.careerId), i.deadline && `Deadline ${i.deadline}`]
    : 'quote' in i ? [i.detail, i.quote]
    : [i.organisation, i.helpsWith]).filter(Boolean).join(' · ');

  return (
    <>
      <div className="adm-stats">
        <div><b>{items.length}</b><span>Total</span></div>
        <div><b>{items.filter((i) => i.visible).length}</b><span>On the website</span></div>
        <div><b>{items.filter((i) => !i.visible).length}</b><span>Hidden</span></div>
      </div>
      <div className="adm-bar">
        <div className="adm-tabs" role="group" aria-label="Content type">
          {kinds.map((k) => <button key={k} type="button" aria-pressed={k === kind} onClick={() => { setKind(k); setQuery(''); setDeleting(''); }}>{KINDS[k].tab}</button>)}
        </div>
        <input type="search" aria-label="Search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="btn btn--primary" onClick={() => setEditing({})}>+ Add {meta.one}</button>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      {shown.length === 0 && <p className="notice">{items.length ? 'Nothing matches your search.' : `No ${meta.tab.toLowerCase()} yet. Add your first one.`}</p>}
      <ul className="adm-list">
        {shown.map((i) => (
          <li key={i.id} className={i.visible ? undefined : 'is-hidden'}>
            <div className="adm-info">
              <h3>{i.title}</h3>
              <p>{subtitle(i)}</p>
              <span className={`adm-tag ${i.visible ? 'on' : ''}`}>{i.visible ? 'Visible' : 'Hidden'}</span>
              {'verified' in i && <span className={`adm-tag ${i.verified ? 'on' : 'warn'}`}>{i.verified ? 'Checked' : 'Unverified'}</span>}
            </div>
            <div className="adm-actions">
              {deleting === i.id ? (
                <>
                  <span>Delete for good?</span>
                  <button type="button" className="danger" onClick={() => { setDeleting(''); void run((t) => admin.remove(t, kind, i.id)); }}>Yes, delete</button>
                  <button type="button" onClick={() => setDeleting('')}>Keep</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => setEditing({ item: i })}>Edit</button>
                  <button type="button" onClick={() => void run((t) => admin.change(t, kind, i.id, { ...toDraft(kind, i), visible: !i.visible }))}>{i.visible ? 'Hide' : 'Show'}</button>
                  {access.canDelete && <button type="button" className="danger" onClick={() => setDeleting(i.id)}>Delete</button>}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {editing && <Editor kind={kind} item={editing.item} careers={careers} onClose={() => setEditing(null)} onSave={save} />}
    </>
  );
}

type View = 'content' | 'feedback' | 'team' | 'activity';

function Workspace() {
  const { access } = useAccount();
  const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => access.areas.includes(k));
  const views: [View, string, boolean][] = [
    ['content', 'Website content', kinds.length > 0],
    ['feedback', 'Feedback inbox', access.areas.includes('feedback')],
    ['team', 'Team', access.isOwner],
    ['activity', 'Activity', access.isOwner],
  ];
  const allowed = views.filter((v) => v[2]);
  const [chosen, setView] = useState<View>('content');
  const view = allowed.some((v) => v[0] === chosen) ? chosen : allowed[0]?.[0];
  return (
    <>
      <p className="adm-role">{access.isOwner ? 'You are the owner.' : `Co-admin. You can manage: ${access.areas.map((a) => AREA_NAMES[a]).join(', ')}.`}</p>
      {allowed.length > 1 && (
        <div className="adm-tabs adm-views" role="group" aria-label="Admin section">
          {allowed.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </div>
      )}
      {view === 'content' && <Dashboard kinds={kinds} />}
      {view === 'feedback' && <FeedbackInbox />}
      {view === 'team' && <Team />}
      {view === 'activity' && <ActivityLog />}
    </>
  );
}

export function AdminPage() {
  const { status, isAdmin } = useAccount();
  useTitle('Admin');
  return (
    <section className="wrap adm">
      <h1 className="display h-lg">Admin</h1>
      <p className="adm-lead">Manage what students see. Changes appear on the website straight away.</p>
      {status === 'loading' && <Spinner label="Checking your sign-in" />}
      {status !== 'loading' && !isAdmin && (
        <div className="notice">
          <p>{status === 'signedOut' ? 'Sign in with the admin account to continue.' : 'This account does not have admin access.'}</p>
          <p><LinkButton to="/login">{status === 'signedOut' ? 'Sign in' : 'Your profile'}</LinkButton></p>
        </div>
      )}
      {status === 'signedIn' && isAdmin && <Workspace />}
    </section>
  );
}
