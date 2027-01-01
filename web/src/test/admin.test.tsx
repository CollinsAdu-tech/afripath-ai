import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../account/auth';
import { AccountProvider } from '../account/AccountContext';
import { HomePage } from '../pages/HomePage';
import { FeedbackPage } from '../pages/FeedbackPage';
import { AdminPage } from '../pages/AdminPage';
import { MentorshipPage } from '../pages/MentorshipPage';
import { AnswersProvider } from '../survey/AnswersContext';

vi.mock('../account/auth', () => ({ getSession: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }));

const item = { id: 'i1', visible: true, title: 'Mentor A', organisation: 'Org', helpsWith: 'Careers', url: 'https://a.example', description: '' };
let reviews: object[] = [];
let calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];

const OWNER = { isOwner: true, areas: ['opportunity', 'mentorship', 'review', 'feedback'], canDelete: true };
let rights: object = OWNER;
function server(isAdmin: boolean) {
  calls = [];
  vi.mocked(auth.getSession).mockResolvedValue({ token: 'a.b.c', user: { id: 'u1', name: 'A', email: 'a@example.com' } });
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const data = path === '/v1/me' ? { survey: null, progress: {}, isAdmin, ...(isAdmin ? rights : {}) }
      : path.endsWith('/content') ? { opportunities: [], mentorship: [item], reviews }
        : path.endsWith('/careers') ? { careers: [] } : { saved: true, id: 'i2' };
    return new Response(JSON.stringify(data), { status: 200 });
  }));
}
const open = (page = <AdminPage />) => render(<MemoryRouter><AnswersProvider><AccountProvider>{page}</AccountProvider></AnswersProvider></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

describe('admin page', () => {
  it('shows nothing to manage to a non-admin', async () => {
    server(false);
    open();
    expect(await screen.findByText('This account does not have admin access.')).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('/admin/'))).toBe(false);
  });

  it('adds, hides and confirms before deleting', async () => {
    server(true);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Mentorship' }));
    await userEvent.click(screen.getByRole('button', { name: '+ Add programme' }));
    await userEvent.type(screen.getByLabelText(/Programme or mentor name/), 'Mentor B');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ title: 'Mentor B', visible: true }));

    await userEvent.click(await screen.findByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ title: 'Mentor A', visible: false }));

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('shows reviews on the home page only when there are some', async () => {
    server(false);
    reviews = [{ id: 'r1', visible: true, title: 'Test Student', detail: 'SHS', quote: 'Sample words', consent: true }];
    open(<HomePage />);
    expect(await screen.findByText('Sample words')).toBeInTheDocument();
    reviews = [];
  });

  it('sends feedback and confirms it', async () => {
    server(false);
    open(<FeedbackPage />);
    await userEvent.type(screen.getByLabelText('Your feedback'), 'Sample words');
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByText('Your feedback has been sent.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/v1/feedback')?.body).toMatchObject({ message: 'Sample words', website: '' });
  });

  it('shows a co-admin only what they were given', async () => {
    rights = { isOwner: false, areas: ['mentorship'], canDelete: false };
    server(true);
    open();
    expect(await screen.findByText('Mentor A')).toBeInTheDocument();
    for (const name of ['Team', 'Activity', 'Feedback inbox', 'Opportunities', 'Delete']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    rights = OWNER;
  });

  it('lists programmes on the public mentorship page', async () => {
    server(false);
    open(<MentorshipPage />);
    expect(await screen.findByRole('link', { name: 'Join or contact' })).toHaveAttribute('href', 'https://a.example');
  });
});
