// The only file that knows about Neon Auth. The library is loaded on demand so it does not slow the first page.

export interface User { id: string; name: string; email: string }
export interface Session { user: User; token: string }

async function load() {
  const { createAuthClient } = await import('@neondatabase/auth');
  return createAuthClient(`${window.location.origin}/neon-auth`);
}
let client: ReturnType<typeof load> | null = null;
const auth = () => (client ??= load());

export async function getSession(): Promise<Session | null> {
  const c = await auth();
  const { data } = await c.getSession();
  if (!data?.user || !data.session?.token) return null;
  let token = data.session.token;
  // The API needs the signed JWT (three dot-separated parts), not the plain session id.
  if (token.split('.').length !== 3) {
    const res = await c.token();
    if (!res.data?.token) return null;
    token = res.data.token;
  }
  return { user: { id: data.user.id, name: data.user.name, email: data.user.email }, token };
}

export async function signInWithGoogle(): Promise<void> {
  const c = await auth();
  const { error } = await c.signIn.social({ provider: 'google', callbackURL: `${window.location.origin}/login` });
  if (error) throw new Error(error.message ?? 'Sign-in failed');
}

export async function signOut(): Promise<void> {
  const c = await auth();
  await c.signOut();
}
