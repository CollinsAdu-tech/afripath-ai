import { markAwake, markSlow } from './wake';
import type { CareersResponse, ErrorBody, HealthResponse, OptionsResponse, RecommendationResponse, RoadmapResponse, StudentProfile } from './types';

/** Set VITE_API_BASE to call a separately hosted engine (then set CORS_ALLOWED_ORIGINS on the engine). Empty = same origin. */
const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

/**
 * A free host may be asleep, so the first request after a quiet spell can take a minute. Requests that fail
 * in a way that looks like "still starting up" (no answer, timeout, 502/503/504) are retried until `maxWaitMs`
 * has passed. Every call here is safe to repeat: they either compute answers or set saved data to the same value again.
 */
export const retryPolicy = { attemptTimeoutMs: 20_000, maxWaitMs: 75_000, retryDelayMs: 2_500, slowAfterMs: 4_000 };

export type ProblemKind = 'timeout' | 'network' | 'unavailable' | 'invalid' | 'not_found' | 'server' | 'aborted';
export interface FieldProblem { field: string; message: string; code?: string }

/** Every failure becomes an ApiProblem whose message is safe to show to a student as-is. */
export class ApiProblem extends Error {
  readonly kind: ProblemKind;
  readonly status: number | null;
  readonly code: string | null;
  readonly details: FieldProblem[];
  constructor(kind: ProblemKind, message: string, opts: { status?: number; code?: string; details?: FieldProblem[] } = {}) {
    super(message);
    this.name = 'ApiProblem';
    this.kind = kind;
    this.status = opts.status ?? null;
    this.code = opts.code ?? null;
    this.details = opts.details ?? [];
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function once<T>(method: Method, path: string, body?: unknown, outer?: AbortSignal, token?: string): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), retryPolicy.attemptTimeoutMs);
  const onOuter = () => ctl.abort('aborted');
  outer?.addEventListener('abort', onOuter);
  let res: Response;
  try {
    res = await fetch(API_BASE + path, {
      method,
      signal: ctl.signal,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    if (outer?.aborted) throw new ApiProblem('aborted', 'The request was cancelled.');
    if (ctl.signal.aborted) throw new ApiProblem('timeout', 'The engine took too long to answer. Please try again.');
    throw new ApiProblem('network', 'We could not reach the AfriPath AI engine. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  }

  let data: unknown = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (res.ok) { markAwake(); return data as T; }

  const err = (data as Partial<ErrorBody> | null)?.error;
  const details = (err?.details ?? []).map((d) => ({ field: d.field, message: d.message, code: d.code }));
  switch (res.status) {
    case 503: throw new ApiProblem('unavailable', 'AfriPath AI is temporarily unavailable. Please try again shortly.', { status: 503 });
    case 400:
    case 422: throw new ApiProblem('invalid', err?.message ?? 'Some answers could not be used.', { status: res.status, code: err?.code, details });
    case 429: throw new ApiProblem('server', err?.message ?? 'Please try again later.', { status: 429, code: err?.code });
    case 403: throw new ApiProblem('server', err?.message ?? 'You do not have permission to do this.', { status: 403, code: err?.code });
    case 404: throw new ApiProblem('not_found', err?.message ?? 'That item was not found.', { status: 404, code: err?.code });
    default: throw new ApiProblem('server', 'Something went wrong on our side. Please try again.', { status: res.status, code: err?.code });
  }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done);
});

const retryable = (e: unknown): boolean =>
  e instanceof ApiProblem && (e.kind === 'network' || e.kind === 'timeout' || e.status === 502 || e.status === 503 || e.status === 504);

async function call<T>(method: Method, path: string, body?: unknown, outer?: AbortSignal, token?: string): Promise<T> {
  const started = Date.now();
  let clearSlow: (() => void) | null = null;
  const slowTimer = setTimeout(() => { clearSlow = markSlow(); }, retryPolicy.slowAfterMs);
  try {
    for (;;) {
      try {
        return await once<T>(method, path, body, outer, token);
      } catch (e) {
        const budgetLeft = retryPolicy.maxWaitMs - (Date.now() - started) > retryPolicy.retryDelayMs;
        if (!retryable(e) || outer?.aborted || !budgetLeft) throw e;
        await sleep(retryPolicy.retryDelayMs, outer);
        if (outer?.aborted) throw new ApiProblem('aborted', 'The request was cancelled.');
      }
    }
  } finally {
    clearTimeout(slowTimer);
    (clearSlow as (() => void) | null)?.();
  }
}

export interface SavedData {
  survey: { profile: StudentProfile; updatedAt: string } | null;
  progress: Record<string, string[]>;
  isAdmin?: boolean;
  isOwner?: boolean;
  areas?: Area[];
  canDelete?: boolean;
}

export type Area = 'opportunity' | 'mentorship' | 'review' | 'feedback';

export type Kind = 'opportunity' | 'mentorship' | 'review';
export interface Opportunity { id: string; visible: boolean; title: string; type: string; url: string; description: string; eligibility: string; deadline: string; careerId: string; verified: boolean }
export interface Mentorship { id: string; visible: boolean; title: string; organisation: string; helpsWith: string; url: string; description: string }
export interface Review { id: string; visible: boolean; title: string; detail: string; quote: string; consent: boolean }
export interface Content { opportunities: Opportunity[]; mentorship: Mentorship[]; reviews: Review[] }
export type Draft = Record<string, string | boolean>;

/** What visitors see. */
export const loadContent = (signal?: AbortSignal) => call<Content>('GET', '/v1/content', undefined, signal);

/** Admin only: the server checks the account on every call. */
export const admin = {
  list: (token: string) => call<Content>('GET', '/v1/admin/content', undefined, undefined, token),
  // Not retried: a repeat could add the same item twice.
  add: (token: string, kind: Kind, item: Draft) => once<{ id: string }>('POST', `/v1/admin/content/${kind}`, item, undefined, token),
  change: (token: string, kind: Kind, id: string, item: Draft) => call<{ saved: boolean }>('PUT', `/v1/admin/content/${kind}/${id}`, item, undefined, token),
  remove: (token: string, kind: Kind, id: string) => once<{ deleted: boolean }>('DELETE', `/v1/admin/content/${kind}/${id}`, undefined, undefined, token),
};

/** The signed-in student's own data. `token` is the short-lived login token. */
export const account = {
  load: (token: string) => call<SavedData>('GET', '/v1/me', undefined, undefined, token),
  saveSurvey: (token: string, profile: StudentProfile) => call<{ saved: boolean }>('PUT', '/v1/me/survey', { profile }, undefined, token),
  saveProgress: (token: string, careerId: string, done: string[]) => call<{ saved: boolean }>('PUT', '/v1/me/progress', { careerId, done }, undefined, token),
  remove: (token: string) => call<{ deleted: boolean }>('DELETE', '/v1/me', undefined, undefined, token),
};

export const api = {
  health: (signal?: AbortSignal) => call<HealthResponse>('GET', '/health', undefined, signal),
  options: (signal?: AbortSignal) => call<OptionsResponse>('GET', '/v1/options', undefined, signal),
  careers: (signal?: AbortSignal) => call<CareersResponse>('GET', '/v1/careers', undefined, signal),
  recommend: (profile: StudentProfile, signal?: AbortSignal) =>
    call<RecommendationResponse>('POST', '/v1/recommendations', { profile, options: { maxResults: 3 } }, signal),
  roadmap: (careerId: string, profile: StudentProfile, signal?: AbortSignal) =>
    call<RoadmapResponse>('POST', '/v1/roadmaps', { careerId, profile }, signal),
};

export interface Feedback { id: string; name: string; message: string; createdAt: string }
// Not retried: a repeat could send the same message twice.
export const sendFeedback = (entry: { name: string; message: string; website: string }) => once<{ sent: boolean }>('POST', '/v1/feedback', entry);
export const adminFeedback = {
  list: (token: string) => call<{ feedback: Feedback[] }>('GET', '/v1/admin/feedback', undefined, undefined, token),
  remove: (token: string, id: string) => once<{ deleted: boolean }>('DELETE', `/v1/admin/feedback/${id}`, undefined, undefined, token),
};

export interface Member { id: string; email: string; name: string; areas: Area[]; canDelete: boolean }
export interface Activity { id: number; at: string; email: string; name: string; action: string; area: string; title: string; changes: { field: string; from: string; to: string }[] }
/** Owner only. */
export const adminTeam = {
  list: (token: string) => call<{ members: Member[] }>('GET', '/v1/admin/team', undefined, undefined, token),
  save: (token: string, member: Omit<Member, 'id'>) => once<{ saved: boolean }>('POST', '/v1/admin/team', member, undefined, token),
  remove: (token: string, id: string) => once<{ removed: boolean }>('DELETE', `/v1/admin/team/${id}`, undefined, undefined, token),
  activity: (token: string) => call<{ activity: Activity[] }>('GET', '/v1/admin/activity', undefined, undefined, token),
};
