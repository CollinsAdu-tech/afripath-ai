import { afterEach, describe, expect, it, vi } from 'vitest';
import proxy from '../../api/neon-auth.js';

const calls = [];
const neon = (response) => vi.stubGlobal('fetch', vi.fn(async (url, init) => { calls.push({ url, init }); return response; }));
afterEach(() => { vi.unstubAllGlobals(); calls.length = 0; });

describe('sign-in proxy', () => {
  it('forwards to Neon without this site\'s hostname and keeps the cookies', async () => {
    const headers = new Headers({ 'content-type': 'application/json', 'set-auth-jwt': 'a.b.c' });
    headers.append('set-cookie', 'one=1; Path=/; Domain=neon.tech; Secure');
    headers.append('set-cookie', 'two=2; Path=/; HttpOnly');
    neon(new Response('{"ok":true}', { status: 200, headers }));
    const res = await proxy.fetch(new Request('https://site.example/api/neon-auth?path=sign-in%2Fsocial', {
      method: 'POST', body: '{}',
      headers: { host: 'site.example', 'x-forwarded-host': 'site.example', origin: 'https://site.example', cookie: 'c=1', 'content-type': 'application/json' },
    }));
    expect(calls[0].url).toMatch(/neon\.tech\/neondb\/auth\/sign-in\/social$/);
    expect(calls[0].init.headers.get('host')).toBeNull();
    expect(calls[0].init.headers.get('x-forwarded-host')).toBeNull();
    expect(calls[0].init.headers.get('cookie')).toBe('c=1');
    expect(res.headers.getSetCookie()).toEqual(['one=1; Path=/; Secure', 'two=2; Path=/; HttpOnly']);
    expect(res.headers.get('set-auth-jwt')).toBe('a.b.c');
  });

  it('keeps the query Google sign-in returns with, and supplies the origin', async () => {
    neon(new Response('null', { status: 200 }));
    await proxy.fetch(new Request('https://site.example/api/neon-auth?path=get-session&neon_auth_session_verifier=xyz'));
    expect(calls[0].url).toMatch(/\/get-session\?neon_auth_session_verifier=xyz$/);
    expect(calls[0].init.headers.get('origin')).toBe('https://site.example');
  });

  it('refuses paths that try to climb out', async () => {
    neon(new Response('x'));
    const res = await proxy.fetch(new Request('https://site.example/api/neon-auth?path=..%2Fadmin'));
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});
