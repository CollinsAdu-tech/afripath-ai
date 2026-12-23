// Roadmap ticks as kept in this browser, one entry per career.
import { readJson, removeKey, writeJson } from './storage';

export const PREFIX = 'afripath.progress.';

function careerIds(): string[] {
  try {
    return Object.keys(window.localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
  } catch {
    return [];
  }
}

export function listProgress(): Record<string, string[]> {
  return Object.fromEntries(careerIds().map((id) => [id, readJson<string[]>('local', PREFIX + id, [])]));
}

export function mergeProgress(saved: Record<string, string[]>): void {
  for (const [id, done] of Object.entries(saved)) {
    writeJson('local', PREFIX + id, [...new Set([...readJson<string[]>('local', PREFIX + id, []), ...done])]);
  }
}

export function clearProgress(): void {
  for (const id of careerIds()) removeKey('local', PREFIX + id);
}
