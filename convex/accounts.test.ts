/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { exportJWK, exportPKCS8, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import { ERASE_PLAN, NOT_ERASED } from './accounts/erase';

const modules = import.meta.glob('./**/*.ts');

type Tokens = { token: string; refreshToken: string };
type SignInResult = { tokens?: Tokens | null };
type T = ReturnType<typeof convexTest>;

let appleKey: { privateKey: KeyLike; jwk: object };
let googleKey: { privateKey: KeyLike; jwk: object };
let sent: { to: string; subject: string; text: string }[] = [];
let calls: { url: string; body: string }[] = [];

beforeAll(async () => {
  const session = await generateKeyPair('RS256', { extractable: true });
  process.env.JWT_PRIVATE_KEY = (await exportPKCS8(session.privateKey)).trimEnd().replace(/\n/g, ' ');
  process.env.JWKS = JSON.stringify({ keys: [{ use: 'sig', ...(await exportJWK(session.publicKey)) }] });
  process.env.CONVEX_SITE_URL = 'https://test.convex.site';
  process.env.SITE_URL = 'https://lift.example';
  for (const which of ['apple', 'google'] as const) {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const key = {
      privateKey: pair.privateKey,
      jwk: { ...(await exportJWK(pair.publicKey)), kid: which, alg: 'RS256' },
    };
    if (which === 'apple') appleKey = key;
    else googleKey = key;
  }
});

beforeEach(() => {
  sent = [];
  calls = [];
  process.env.AUTH_RESEND_KEY = 're_test';
  process.env.AUTH_GOOGLE_ID = 'web-client.apps.googleusercontent.com';
  delete process.env.APPLE_TEAM_ID;
  delete process.env.APPLE_KEY_ID;
  delete process.env.APPLE_PRIVATE_KEY;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = typeof init?.body === 'string' ? init.body : String(init?.body ?? '');
    calls.push({ url, body });
    if (url === 'https://api.resend.com/emails') {
      sent.push(JSON.parse(body));
      return Response.json({ id: 'email' });
    }
    if (url === 'https://appleid.apple.com/auth/keys') return Response.json({ keys: [appleKey.jwk] });
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [googleKey.jwk] });
    if (url === 'https://appleid.apple.com/auth/token') return Response.json({ refresh_token: 'apple-refresh' });
    if (url === 'https://appleid.apple.com/auth/revoke') return new Response(null, { status: 200 });
    return new Response('not mocked', { status: 599 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
const signIn = (t: T, provider: string, params: Record<string, unknown>) =>
  t.action(api.auth.signIn, { provider, params }) as Promise<SignInResult>;
const lastCode = () => /\b(\d{6})\b/.exec(sent.at(-1)?.text ?? '')?.[1] ?? '';
const isUserId = (s: string): s is Id<'users'> => /^[a-z0-9]{20,}$/.test(s);
function userOf(tokens: Tokens | null | undefined): Id<'users'> {
  const sub: string = JSON.parse(atob(tokens!.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
  const id = sub.split('|')[0];
  if (!isUserId(id)) throw new Error(`not a user id: ${id}`);
  return id;
}

async function idToken(
  provider: 'apple' | 'google',
  claims: Record<string, unknown>,
  { aud, iss }: { aud?: string; iss?: string } = {},
) {
  const key = provider === 'apple' ? appleKey : googleKey;
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: provider })
    .setIssuer(iss ?? (provider === 'apple' ? 'https://appleid.apple.com' : 'https://accounts.google.com'))
    .setAudience(aud ?? (provider === 'apple' ? 'com.ankithans.lift' : 'web-client.apps.googleusercontent.com'))
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key.privateKey);
}

describe('email sign-up', () => {
  test('makes the account only once the emailed code proves the address', async () => {
    const t = setup();
    const started = await signIn(t, 'password', {
      flow: 'signUp',
      email: ' New@Example.com ',
      password: 'lifting-123',
    });
    expect(started.tokens).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('new@example.com');
    expect(sent[0].subject).toMatch(/^\d{6} is your Lift code$/);
    const code = lastCode();

    const wrong = code === '000000' ? '111111' : '000000';
    await expect(
      signIn(t, 'password', { flow: 'email-verification', email: 'new@example.com', code: wrong }),
    ).rejects.toThrow();

    const done = await signIn(t, 'password', { flow: 'email-verification', email: 'new@example.com', code });
    expect(done.tokens?.refreshToken).toBeTruthy();
    const user = await t.run((ctx) => ctx.db.get(userOf(done.tokens)));
    expect(user?.email).toBe('new@example.com');
    expect(user?.emailVerificationTime).toBeTypeOf('number');

    const again = await signIn(t, 'password', { flow: 'signIn', email: 'new@example.com', password: 'lifting-123' });
    expect(userOf(again.tokens)).toBe(userOf(done.tokens));
  });

  test('refuses a short password, and says so', async () => {
    const t = setup();
    await expect(signIn(t, 'password', { flow: 'signUp', email: 'a@example.com', password: 'short' })).rejects.toThrow(
      /at least 8 characters/,
    );
    expect(sent).toHaveLength(0);
  });

  test('without an email key, refuses with words a person can act on', async () => {
    delete process.env.AUTH_RESEND_KEY;
    const t = setup();
    await expect(
      signIn(t, 'password', { flow: 'signUp', email: 'b@example.com', password: 'lifting-123' }),
    ).rejects.toThrow(/Email codes are not set up/);
  });

  test('a forgotten password is reset with an emailed code', async () => {
    const t = setup();
    await signIn(t, 'password', { flow: 'signUp', email: 'c@example.com', password: 'old-password' });
    const first = await signIn(t, 'password', { flow: 'email-verification', email: 'c@example.com', code: lastCode() });

    const asked = await signIn(t, 'password', { flow: 'reset', email: 'c@example.com' });
    expect(asked.tokens).toBeNull();
    expect(sent.at(-1)?.subject).toMatch(/resets your Lift password/);
    const reset = await signIn(t, 'password', {
      flow: 'reset-verification',
      email: 'c@example.com',
      code: lastCode(),
      newPassword: 'new-password',
    });
    expect(userOf(reset.tokens)).toBe(userOf(first.tokens));
    await expect(
      signIn(t, 'password', { flow: 'signIn', email: 'c@example.com', password: 'old-password' }),
    ).rejects.toThrow();
    const after = await signIn(t, 'password', { flow: 'signIn', email: 'c@example.com', password: 'new-password' });
    expect(userOf(after.tokens)).toBe(userOf(first.tokens));
  });
});

describe('Sign in with Apple', () => {
  test('checks the token and its nonce, keeps the name from the first sign-in, and uses each nonce once', async () => {
    const t = setup();
    const nonce = await t.mutation(api.signin.nonce, {});
    const token = await idToken('apple', {
      sub: 'apple-001',
      email: 'x1@privaterelay.appleid.com',
      email_verified: 'true',
      is_private_email: 'true',
      nonce,
    });
    const done = await signIn(t, 'apple', { token, nonce, name: 'Ankit Hans' });
    const userId = userOf(done.tokens);
    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user).toMatchObject({ email: 'x1@privaterelay.appleid.com', name: 'Ankit Hans' });

    await expect(signIn(t, 'apple', { token, nonce })).rejects.toThrow(/took too long/);

    const n2 = await t.mutation(api.signin.nonce, {});
    const again = await signIn(t, 'apple', {
      token: await idToken('apple', { sub: 'apple-001', nonce: n2 }),
      nonce: n2,
    });
    expect(userOf(again.tokens)).toBe(userId);
    expect((await t.run((ctx) => ctx.db.get(userId)))?.name).toBe('Ankit Hans');
  });

  test('refuses a token for another app, from another issuer, or with another nonce', async () => {
    const t = setup();
    for (const [claims, opts] of [
      [{ sub: 's' }, { aud: 'com.someone.else' }],
      [{ sub: 's' }, { iss: 'https://evil.example' }],
      [{ sub: 's', nonce: 'not-the-one-we-issued-xyz' }, {}],
    ] as const) {
      const nonce = await t.mutation(api.signin.nonce, {});
      const token = await idToken('apple', { nonce, ...claims }, opts);
      await expect(signIn(t, 'apple', { token, nonce })).rejects.toThrow(/could not be checked/);
    }
    expect(await t.run((ctx) => ctx.db.query('users').collect())).toHaveLength(0);
  });

  test('with the Apple key set, keeps a grant and revokes it when the account is deleted', async () => {
    const t = setup();
    const p8 = await generateKeyPair('ES256', { extractable: true });
    process.env.APPLE_TEAM_ID = 'TEAM123456';
    process.env.APPLE_KEY_ID = 'KEY1234567';
    process.env.APPLE_PRIVATE_KEY = await exportPKCS8(p8.privateKey);
    const nonce = await t.mutation(api.signin.nonce, {});
    const token = await idToken('apple', { sub: 'apple-002', email: 'me@icloud.com', email_verified: true, nonce });
    const done = await signIn(t, 'apple', { token, nonce, code: 'one-time-code' });
    const userId = userOf(done.tokens);
    expect(
      calls.some((c) => c.url === 'https://appleid.apple.com/auth/token' && c.body.includes('code=one-time-code')),
    ).toBe(true);
    expect(await t.run((ctx) => ctx.db.query('appleGrants').collect())).toMatchObject([
      { userId, sub: 'apple-002', clientId: 'com.ankithans.lift', refreshToken: 'apple-refresh' },
    ]);

    const me = t.withIdentity({ subject: `${userId}|s` });
    expect(await me.action(api.account.remove, { confirm: 'delete' })).toEqual({
      deleted: true,
      appleRevoked: 1,
      appleNotRevoked: 0,
    });
    const revoke = calls.find((c) => c.url === 'https://appleid.apple.com/auth/revoke');
    expect(revoke?.body).toContain('token=apple-refresh');
    expect(revoke?.body).toContain('client_id=com.ankithans.lift');
    expect(await t.run((ctx) => ctx.db.query('appleGrants').collect())).toHaveLength(0);
  });
});

describe('linking', () => {
  test('Google on a phone reaches the account that proved the same address by email', async () => {
    const t = setup();
    await signIn(t, 'password', { flow: 'signUp', email: 'same@example.com', password: 'lifting-123' });
    const byEmail = await signIn(t, 'password', {
      flow: 'email-verification',
      email: 'same@example.com',
      code: lastCode(),
    });

    const nonce = await t.mutation(api.signin.nonce, {});
    const token = await idToken('google', {
      sub: 'g-1',
      email: 'Same@example.com',
      email_verified: true,
      name: 'Same Person',
      nonce,
    });
    const byGoogle = await signIn(t, 'google-id', { token, nonce });
    expect(userOf(byGoogle.tokens)).toBe(userOf(byEmail.tokens));
    const accounts = await t.run((ctx) => ctx.db.query('authAccounts').collect());
    expect(accounts.map((a) => [a.provider, a.providerAccountId]).sort()).toEqual([
      ['google', 'g-1'],
      ['password', 'same@example.com'],
    ]);
    const me = t.withIdentity({ subject: `${userOf(byEmail.tokens)}|s` });
    expect(await me.query(api.account.signInMethods, {})).toMatchObject({ password: true, google: true, apple: false });
  });

  test('an unproven address is not linked: Google makes its own account', async () => {
    const t = setup();
    const owner = await t.run((ctx) => ctx.db.insert('users', { email: 'claimed@example.com' }));
    const nonce = await t.mutation(api.signin.nonce, {});
    const token = await idToken('google', { sub: 'g-2', email: 'claimed@example.com', email_verified: false, nonce });
    const done = await signIn(t, 'google-id', { token, nonce });
    expect(userOf(done.tokens)).not.toBe(owner);
  });
});

describe('deleting an account', () => {
  test('the erasure plan covers every table', () => {
    const planned = new Set<string>();
    const walk = (steps: typeof ERASE_PLAN) =>
      steps.forEach((s) => {
        planned.add(s.table);
        walk(s.children ?? []);
      });
    walk(ERASE_PLAN);
    const tables = schema.tables;
    const owned = new Set<string>(['users']);
    for (let grew = true; grew;) {
      grew = false;
      for (const [name, table] of Object.entries(tables)) {
        if (owned.has(name)) continue;
        const refs = [...JSON.stringify(table.validator).matchAll(/"tableName":"(\w+)"/g)].map((m) => m[1]);
        if (refs.some((r) => owned.has(r) && r !== 'exercises')) {
          owned.add(name);
          grew = true;
        }
      }
    }
    const missing = [...owned].filter((t) => !planned.has(t) && !(t in NOT_ERASED));
    expect(missing).toEqual([]);
  });

  test('erases every row that names the person, and only theirs', async () => {
    const t = setup();
    await t.mutation(internal.seed.syncLibrary, {});
    const make = async (email: string) => {
      await signIn(t, 'password', { flow: 'signUp', email, password: 'lifting-123' });
      const done = await signIn(t, 'password', { flow: 'email-verification', email, code: lastCode() });
      return userOf(done.tokens);
    };
    const gone = await make('gone@example.com');
    const kept = await make('kept@example.com');
    for (const userId of [gone, kept]) {
      const me = t.withIdentity({ subject: `${userId}|s` });
      await me.mutation(api.profile.ensure, {});
      const [template] = await me.query(api.programs.templates, {});
      await me.mutation(api.programs.startFromTemplate, { template: template.key });
      const bench = await t.run((ctx) => ctx.db.query('exercises').first());
      await me.mutation(api.workouts.log, {
        workout: {
          title: 'Push',
          startedAt: Date.now() - 3_600_000,
          finishedAt: Date.now(),
          exercises: [
            {
              exerciseId: bench!._id,
              sets: [
                { weightKg: 60, reps: 8 },
                { weightKg: 62.5, reps: 6 },
              ],
            },
          ],
        },
      });
      await me.mutation(api.workouts.start, { title: 'Pull' });
      await me.mutation(api.progress.logBodyMetric, { kind: 'weight', value: 80 });
      await me.action(api.tokens.create, { name: 'agent' });
      await me.mutation(api.planner.setup, {});
    }
    const named = async (userId: Id<'users'>) =>
      await t.run(async (ctx) => {
        const hits: string[] = [];
        for (const table of Object.keys(schema.tables) as TableNames[]) {
          for (const row of await ctx.db.query(table).collect())
            if (JSON.stringify(row).includes(userId)) hits.push(table);
        }
        return [...new Set(hits)].sort();
      });
    const before = await named(gone);
    expect(before).toEqual(
      expect.arrayContaining([
        'authAccounts',
        'authSessions',
        'profiles',
        'programs',
        'workouts',
        'sets',
        'bodyMetrics',
        'apiTokens',
        'areas',
      ]),
    );

    const me = t.withIdentity({ subject: `${gone}|s` });
    await expect(me.action(api.account.remove, { confirm: 'please' })).rejects.toThrow(/Type DELETE/);
    expect(await me.action(api.account.remove, { confirm: 'DELETE' })).toMatchObject({ deleted: true });
    vi.useFakeTimers();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();

    expect(await named(gone)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(gone))).toBeNull();
    expect(await named(kept)).toEqual(before);
    const fresh = await signIn(t, 'password', { flow: 'signUp', email: 'gone@example.com', password: 'lifting-123' });
    expect(fresh.tokens).toBeNull();
    expect(sent.at(-1)?.to).toBe('gone@example.com');
  });

  test("exports the person's rows without tokens or secrets", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'e@example.com' }));
    const me = t.withIdentity({ subject: `${userId}|s` });
    await me.mutation(api.profile.ensure, {});
    await me.mutation(api.progress.logBodyMetric, { kind: 'weight', value: 81 });
    await me.action(api.tokens.create, { name: 'agent' });
    const data = JSON.parse(await me.action(api.account.exportData, {}));
    expect(data.tables.profiles).toHaveLength(1);
    expect(data.tables.bodyMetrics[0]).toMatchObject({ kind: 'weight', value: 81 });
    expect(data.tables.apiTokens[0].name).toBe('agent');
    expect(JSON.stringify(data)).not.toMatch(/tokenHash/);
  });
});
