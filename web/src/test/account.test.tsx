import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../account/auth';
import { AccountProvider } from '../account/AccountContext';
import { LoginPage } from '../pages/LoginPage';
import { AnswersProvider, useAnswers } from '../survey/AnswersContext';

vi.mock('../account/auth', () => ({ getSession: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }));

const session = { token: 'a.b.c', user: { id: 'u1', name: 'Ama', email: 'ama@example.com' } };
let calls: { method: string; path: string; body?: unknown; auth?: string }[] = [];

function Answers() {
  return <output data-testid="answers">{JSON.stringify(useAnswers().answers)}</output>;
}
const open = () => render(
  <MemoryRouter><AnswersProvider><AccountProvider><LoginPage /><Answers /></AccountProvider></AnswersProvider></MemoryRouter>,
);

beforeEach(() => {
  calls = [];
  vi.mocked(auth.getSession).mockResolvedValue(session);
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as Record<string, string>).Authorization });
    const saved = { survey: { profile: { interests: ['security_investigation'] }, updatedAt: '' }, progress: { career_x: ['r1'] } };
    return new Response(JSON.stringify(init.method === 'GET' ? saved : { saved: true }), { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('accounts', () => {
  it('restores saved answers and ticks after signing in, and clears them on sign-out', async () => {
    open();
    expect(await screen.findByText('Ama')).toBeInTheDocument();
    expect(screen.getByTestId('answers')).toHaveTextContent('security_investigation');
    expect(localStorage.getItem('afripath.progress.career_x')).toBe('["r1"]');
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/v1/me', auth: 'Bearer a.b.c' });

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.getByTestId('answers')).toHaveTextContent('{}'));
    expect(localStorage.getItem('afripath.progress.career_x')).toBeNull();
  });

  it("does not copy another student's ticks into this account", async () => {
    localStorage.setItem('afripath.owner', '"someone-else"');
    localStorage.setItem('afripath.progress.career_y', '["r9"]');
    open();
    await screen.findByText('Ama');
    expect(localStorage.getItem('afripath.progress.career_y')).toBeNull();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('asks before deleting saved data', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my saved data' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });
});
