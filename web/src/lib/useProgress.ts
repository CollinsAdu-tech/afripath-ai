import { useCallback, useState } from 'react';
import { useAccount } from '../account/AccountContext';
import { PREFIX } from './progressStore';
import { readJson, writeJson } from './storage';

/** Which resources a student has ticked off on one roadmap. Kept in this browser, and in the account when signed in. */
export function useProgress(careerId: string): { done: Set<string>; toggle: (resourceId: string, checked: boolean) => void } {
  const { status, saveProgress } = useAccount();
  const key = `${PREFIX}${careerId}`;
  const [state, setState] = useState<{ key: string; status: string; done: Set<string> }>(() => ({ key, status, done: new Set(readJson<string[]>('local', key, [])) }));
  // Switching to another career loads that career's ticks.
  const stale = state.key !== key || state.status !== status;
  const current = stale ? new Set(readJson<string[]>('local', key, [])) : state.done;
  if (stale) setState({ key, status, done: current });

  const toggle = useCallback((resourceId: string, checked: boolean) => {
    const next = new Set(readJson<string[]>('local', key, []));
    if (checked) next.add(resourceId); else next.delete(resourceId);
    writeJson('local', key, [...next]);
    setState({ key, status, done: next });
    if (status === 'signedIn') void saveProgress(careerId, [...next]);
  }, [careerId, key, status, saveProgress]);
  return { done: current, toggle };
}
