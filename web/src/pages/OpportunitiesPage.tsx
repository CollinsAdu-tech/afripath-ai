import { useMemo, useState } from 'react';
import { api, loadContent } from '../api/client';
import type { OpportunityLead } from '../api/types';
import { LeadsGrid } from '../components/Roadmap';
import { PageHero } from '../components/PageHero';
import { Accent, ProblemPanel, Reveal, Spinner } from '../components/ui';
import { useAsync } from '../lib/useAsync';
import { useTitle } from '../lib/useTitle';

interface Lead { lead: OpportunityLead; careerId: string; careerTitle: string; verified?: boolean; description?: string; deadline?: string; id: string }

/** The list the admin manages. If it cannot be reached, fall back to the leads in the engine's source list. */
async function loadLeads(signal: AbortSignal): Promise<Lead[]> {
  try {
    const [{ opportunities }, { careers }] = await Promise.all([loadContent(signal), api.careers(signal)]);
    const names = new Map(careers.map((c) => [c.careerId, c.title]));
    return opportunities.map((o) => ({
      id: o.id, careerId: o.careerId, careerTitle: names.get(o.careerId) ?? 'All paths', verified: o.verified, description: o.description, deadline: o.deadline,
      lead: { opportunityId: o.id, title: o.title, type: o.type, url: o.url, eligibility: o.eligibility } as OpportunityLead,
    }));
  } catch (e) {
    if (signal.aborted) throw e;
    return loadSourceLeads(signal);
  }
}

/** Leads gathered from each career's roadmap and de-duplicated. */
async function loadSourceLeads(signal: AbortSignal): Promise<Lead[]> {
  const { careers } = await api.careers(signal);
  const plans = await Promise.all(careers.map((c) => api.roadmap(c.careerId, {}, signal).then((p) => ({ c, p })).catch(() => null)));
  const seen = new Set<string>();
  const out: Lead[] = [];
  for (const r of plans) {
    if (!r) continue;
    for (const o of r.p.opportunityLeads) {
      if (seen.has(o.opportunityId)) continue;
      seen.add(o.opportunityId);
      out.push({ id: o.opportunityId, lead: o, careerId: r.c.careerId, careerTitle: r.c.title });
    }
  }
  return out;
}

const COMING: [string, string, string][] = [['Scholarships', 'lime', ''], ['Internships', 'blue', '0.06'], ['Summer programmes', 'pink', '0.12'], ['Certifications & grants', 'peach', '0.18']];

export function OpportunitiesPage() {
  useTitle('Opportunities');
  const state = useAsync(loadLeads, 'leads');
  const [active, setActive] = useState('all');
  const leads = state.status === 'ready' ? state.data : [];
  const titles = useMemo(() => [...new Map(leads.filter((l) => l.careerId).map((l) => [l.careerId, l.careerTitle])).entries()], [leads]);
  // Items with no career path suit everyone, so they show under every filter.
  const shown = leads.filter((l) => active === 'all' || !l.careerId || l.careerId === active);

  return (
    <>
      <PageHero pill="Scholarships & Activities" title={['Opportunities worth ', { accent: 'exploring' }]} lead="Scholarships, internships, summer programmes and more. We are building a checked, curated list for each career path." />
      <section className="wrap" style={{ paddingBottom: 'clamp(40px,5vw,80px)' }}>
        <div className="coming-grid">
          {COMING.map(([name, tone, d]) => (
            <Reveal key={name} delay={Number(d) || 0} className={`panel panel--${tone}`}><span className="status-pill status-pill--soon">Coming</span><h3>{name}</h3></Reveal>
          ))}
        </div>
      </section>
      <section className="section band-lime"><div className="wrap">
        <div className="sec-head"><h2 className="display h-lg">Leads we have <Accent>found so far</Accent></h2>
          <p className="lead">Leads marked <b>unverified</b> have not been checked: we do not know whether they are open, what they cost or who can apply. Always confirm on the official page.</p></div>
        {titles.length > 0 && (
          <div className="filters" role="group" aria-label="Filter leads by career path">
            {[['all', 'All paths'] as const, ...titles].map(([id, t]) => (
              <button key={id} type="button" aria-pressed={id === active} onClick={() => setActive(id)}>{t}</button>
            ))}
          </div>
        )}
        <div aria-live="polite">
          {state.status === 'loading' && <Spinner label="Loading leads" />}
          {state.status === 'error' && <ProblemPanel title="We could not load the leads"><p>{state.error.message}</p><p><button className="btn btn--primary" type="button" onClick={state.reload}>Try again</button></p></ProblemPanel>}
          {state.status === 'ready' && <LeadsGrid leads={shown} />}
        </div>
      </div></section>
    </>
  );
}
