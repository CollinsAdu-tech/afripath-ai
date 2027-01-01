import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { account, type Area } from '../api/client';
import { listProgress, mergeProgress, clearProgress } from '../lib/progressStore';
import { readJson, removeKey, writeJson } from '../lib/storage';
import { useAnswers } from '../survey/AnswersContext';
import { buildProfile, hasAnswers, type AnswerKey, type AnswerValue } from '../survey/model';
import * as auth from './auth';

export type AccountStatus = 'loading' | 'signedOut' | 'signedIn';

interface Ctx {
  status: AccountStatus;
  user: auth.User | null;
  problem: string | null;
  isAdmin: boolean;
  /** What an admin may do. The server checks again on every request. */
  access: Access;
  /** A fresh login token for calls made outside this file. */
  token: () => Promise<string>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteData: () => Promise<void>;
  saveSurvey: () => Promise<void>;
  saveProgress: (careerId: string, done: string[]) => Promise<void>;
}

export interface Access { isOwner: boolean; areas: Area[]; canDelete: boolean }
const NO_ACCESS: Access = { isOwner: false, areas: [], canDelete: false };

const NOT_SAVING = async () => {};
// Without a provider (and for visitors without an account) nothing is saved online.
const AccountCtx = createContext<Ctx>({ status: 'signedOut', user: null, problem: null, isAdmin: false, access: NO_ACCESS, token: async () => '', signIn: NOT_SAVING, signOut: NOT_SAVING, deleteData: NOT_SAVING, saveSurvey: NOT_SAVING, saveProgress: NOT_SAVING });

// Whose data is in this browser, so one student's ticks never end up in another's account on a shared device.
const OWNER = 'afripath.owner';
const SAVE_PROBLEM = 'We could not save to your account just now. Your answers are still in this tab.';

export function AccountProvider({ children }: { children: ReactNode }) {
  const { answers, setAnswer, reset } = useAnswers();
  const [status, setStatus] = useState<AccountStatus>('loading');
  const [user, setUser] = useState<auth.User | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isAdmin, setAdmin] = useState(false);
  const [access, setAccess] = useState<Access>(NO_ACCESS);
  const latest = useRef(answers);
  latest.current = answers;

  const forgetDevice = useCallback(() => {
    reset();
    clearProgress();
    removeKey('local', OWNER);
  }, [reset]);

  const token = useCallback(async () => {
    const s = await auth.getSession();
    if (!s) throw new Error('signed out');
    return s.token;
  }, []);

  // On page load: find out who is signed in, then bring their saved answers and ticks into this browser.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      let session: auth.Session | null = null;
      try { session = await auth.getSession(); } catch { /* treated as signed out */ }
      if (!session) { setStatus('signedOut'); return; }
      setUser(session.user);
      const owner = readJson<string | null>('local', OWNER, null);
      if (owner && owner !== session.user.id) forgetDevice();
      writeJson('local', OWNER, session.user.id);
      try {
        const saved = await account.load(session.token);
        setAdmin(saved.isAdmin === true);
        setAccess({ isOwner: saved.isOwner === true, areas: saved.areas ?? [], canDelete: saved.canDelete === true });
        // Answers typed in this tab are newer than the saved ones, so they win.
        if (!hasAnswers(buildProfile(latest.current)) && saved.survey) {
          for (const [k, v] of Object.entries(saved.survey.profile)) setAnswer(k as AnswerKey, v as AnswerValue);
        }
        mergeProgress(saved.progress);
        for (const [careerId, done] of Object.entries(listProgress())) {
          if (done.length > (saved.progress[careerId]?.length ?? 0)) await account.saveProgress(session.token, careerId, done);
        }
      } catch {
        setProblem('We could not load your saved data. Refresh the page to try again.');
      }
      setStatus('signedIn');
    })();
  }, [forgetDevice, setAnswer]);

  const signIn = useCallback(async () => {
    setProblem(null);
    try { await auth.signInWithGoogle(); } catch { setProblem('Sign-in did not start. Please try again.'); }
  }, []);

  const signOut = useCallback(async () => {
    try { await auth.signOut(); } catch { setProblem('Sign-out failed. Please try again.'); return; }
    forgetDevice();
    setUser(null);
    setAdmin(false);
    setAccess(NO_ACCESS);
    setProblem(null);
    setStatus('signedOut');
  }, [forgetDevice]);

  const deleteData = useCallback(async () => {
    try {
      await account.remove(await token());
    } catch {
      setProblem('We could not delete your data just now. Please try again.');
      return;
    }
    await signOut();
  }, [signOut, token]);

  const saveSurvey = useCallback(async () => {
    const profile = buildProfile(latest.current);
    if (!hasAnswers(profile)) return;
    try { await account.saveSurvey(await token(), profile); setProblem(null); } catch { setProblem(SAVE_PROBLEM); }
  }, [token]);

  // Saves run one after another so an older set of ticks can never overwrite a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const saveProgress = useCallback((careerId: string, done: string[]) => {
    queue.current = queue.current.then(async () => {
      try { await account.saveProgress(await token(), careerId, done); setProblem(null); } catch { setProblem(SAVE_PROBLEM); }
    });
    return queue.current;
  }, [token]);

  const value = useMemo(() => ({ status, user, problem, isAdmin, access, token, signIn, signOut, deleteData, saveSurvey, saveProgress }),
    [status, user, problem, isAdmin, access, token, signIn, signOut, deleteData, saveSurvey, saveProgress]);
  return <AccountCtx.Provider value={value}>{children}</AccountCtx.Provider>;
}

export const useAccount = (): Ctx => useContext(AccountCtx);
