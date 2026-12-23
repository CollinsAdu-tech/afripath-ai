// Forwards sign-in requests from /neon-auth/* to Neon Auth (see vercel.json).
// A plain rewrite is not enough: it passes this site's hostname on to Neon, which rejects it (INVALID_HOSTNAME).
// Serving it from our own address keeps the login cookie working on phone browsers.

const AUTH_URL = process.env.NEON_AUTH_URL || 'https://ep-gentle-frog-bfds1hlr.neonauth.c-5.us-west-2.aws.neon.tech/neondb/auth';

// Only what sign-in needs is passed through. Hostname headers are deliberately left out.
const FROM_BROWSER = ['accept', 'authorization', 'content-type', 'cookie', 'referer', 'user-agent', 'x-neon-client-info'];
const FROM_NEON = ['content-type', 'location', 'set-auth-jwt', 'set-auth-token'];

export default {
  async fetch(request) {
    const url = new URL(request.url);
    // The rewrite puts the rest of the address in ?path=
    const path = url.pathname.startsWith('/neon-auth/') ? url.pathname.slice('/neon-auth/'.length) : url.searchParams.getAll('path').join('/');
    url.searchParams.delete('path');
    if (!/^[A-Za-z0-9._\-/]+$/.test(path) || path.split('/').includes('..')) return new Response('Not found', { status: 404 });

    const headers = new Headers();
    for (const name of FROM_BROWSER) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    // Neon checks this against its trusted domains. Browsers leave it out of some same-site requests.
    headers.set('origin', request.headers.get('origin') || url.origin);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    let upstream;
    try {
      upstream = await fetch(`${AUTH_URL}/${path}${url.search}`, {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: 'manual',
      });
    } catch {
      return Response.json({ message: 'Sign-in service unreachable' }, { status: 502 });
    }

    const out = new Headers({ 'cache-control': 'no-store' });
    for (const name of FROM_NEON) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    // Drop any Domain so the cookie belongs to this site.
    for (const cookie of upstream.headers.getSetCookie()) out.append('set-cookie', cookie.replace(/;\s*Domain=[^;]*/i, ''));
    const empty = upstream.status === 204 || upstream.status === 304;
    return new Response(empty ? null : await upstream.arrayBuffer(), { status: upstream.status, headers: out });
  },
};
