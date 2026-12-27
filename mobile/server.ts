// The tests' Convex: Lift's real backend (convex/), run in memory by convex-test, behind the
// server half of Convex's sync protocol. `bun exact.mjs test` and `verify` start it, empty for
// each test, when the build's LIFT_CONVEX is ws://127.0.0.1:<port> (tools/gate.mjs sets it), so a
// test drives the same queries, mutations and rules production runs, not a copy of them.
//
// It follows @exact/convex/test/server.ts (Exact's stand-in for plain-JavaScript functions), with
// answers that are awaited, since these are Convex functions. Signing in is Convex Auth's, played
// here: `auth:signIn` redeems a pairing with the real `pairing:redeem` and gives a JWT whose `sub`
// is `<userId>|<sessionId>`, unsigned (nothing here checks a signature, as Exact's stand-in).
//
// For a test's `request` steps (`as <name>` is `Authorization: Bearer <name>`, a test person):
//   POST /test/approve           approve the newest pairing as that person (the web's /pair page)
//   POST /test/program           give that person the first program template (an onboarded user)
//   POST /test/call {path, args} run a public function as that person (an edit from the web)
//   POST /test/whoop {days, seed} connect WHOOP for that person with `days` of made-up scores to today (`seed` varies them)
import { convexTest } from 'convex-test';
import { Glob } from 'bun';
import { dirname, join } from 'node:path';
import { makeFunctionReference, type FunctionReference } from 'convex/server';
import { jsonToConvex } from 'convex/values';
import { api, internal } from '../convex/_generated/api';
import { sha256Hex } from '../convex/lib/crypto';
import schema from '../convex/schema';
import { partnerCleanShares } from '../shared/partners';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Kind = 'query' | 'mutation' | 'action';
type Version = { querySet: number; identity: number; ts: string };
type Session = {
  identity: string | null;
  client: string;
  version: Version;
  queries: Map<number, { udfPath: string; args: Json; last: string }>;
  send: (message: object) => void;
  close: (code?: number, reason?: string) => void;
  idle: ReturnType<typeof setInterval> | undefined;
  chain: Promise<void>;
};
type Outcome = { ok: true; value: Json } | { ok: false; message: string; data?: Json };

const root = join(import.meta.dir, '..');
const glob = (dir: string) => {
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const file of new Glob('**/*.{ts,js}').scanSync(dir)) {
    if (!/\.test\.ts$|\.d\.ts$/.test(file)) modules[`./${file}`] = () => import(join(dir, file));
  }
  return modules;
};
const pkg = (name: string) => dirname(require.resolve(`${name}/package.json`, { paths: [root] }));

process.env.LIFT_VAULT_KEY ||= btoa('stand-in-only-vault-key-32-bytes');
const t = convexTest(schema, glob(join(root, 'convex')));
for (const [name, dir] of [
  ['rateLimiter', pkg('@convex-dev/rate-limiter')],
  ['rateLimiter/batchWorker', pkg('@convex-dev/batch-worker')],
]) {
  t.registerComponent(
    name,
    (await import(join(dir, 'src/component/schema.ts'))).default,
    glob(join(dir, 'src/component')),
  );
}
await t.mutation(makeFunctionReference<'mutation'>('seed:syncLibrary') as never, {});

const ref = (kind: Kind, path: string) =>
  makeFunctionReference(path.replace(/\.js:/, ':')) as FunctionReference<typeof kind, 'public' | 'internal'>;

// --- Sessions: Convex Auth's, played --------------------------------------------------------------

const people = new Map<string, string>(); // a test person's name → their user id
let sessions = 0;
const revoked = new Set<string>();
const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokensFor = (sub: string) => ({
  token: `${b64({ alg: 'none' })}.${b64({ sub, iss: 'stand-in' })}.x`,
  refreshToken: `refresh:${sub}`,
});
export const STAND_IN_CODE = '123456';
const payload = (token: string): Record<string, Json> | null => {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
};
const subject = (token: string): string | null | undefined => {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return undefined;
  }
};

async function person(name: string) {
  const known = people.get(name);
  if (known) return known;
  const id = await t.run((ctx) =>
    ctx.db.insert('users', { name: name.charAt(0).toUpperCase() + name.slice(1), email: `${name}@example.com` }),
  );
  people.set(name, id);
  await t.withIdentity({ subject: `${id}|web` }).mutation(ref('mutation', 'profile:ensure') as never, {} as never);
  return id;
}
const as = async (name: string) => t.withIdentity({ subject: `${await person(name)}|web` });
const sharesOf = (asked: Json | undefined) => partnerCleanShares(Array.isArray(asked) ? asked.map(String) : []);

/** Convex Auth's two actions; anything else runs as written. */
async function auth(path: string, args: Record<string, Json>, identity: string | null): Promise<Json> {
  if (path === 'auth:signOut') {
    if (identity) revoked.add(identity);
    return null;
  }
  if (typeof args.refreshToken === 'string') {
    const sub = args.refreshToken.replace(/^refresh:/, '');
    return { tokens: args.refreshToken.startsWith('refresh:') && !revoked.has(sub) ? tokensFor(sub) : null };
  }
  if (args.provider === 'device') {
    const secret = String((args.params as Record<string, Json> | undefined)?.secret ?? '');
    const redeemed = (await t.mutation(ref('mutation', 'pairing:redeem') as never, { secret })) as {
      userId: string;
    } | null;
    return { tokens: redeemed ? tokensFor(`${redeemed.userId}|s${++sessions}`) : null };
  }
  const params = (args.params as Record<string, Json> | undefined) ?? {};
  if (args.provider === 'apple' || args.provider === 'google-id') {
    const claims = payload(String(params.token ?? ''));
    const who = String(claims?.email ?? claims?.sub ?? '').toLowerCase();
    const name = /^([a-z0-9]+)@/.exec(who)?.[1] ?? who.replace(/[^a-z0-9]/g, '').slice(0, 20);
    if (!name || !params.nonce) throw new Error('That sign-in could not be checked. Try again.');
    return { tokens: tokensFor(`${await person(name)}|s${++sessions}`) };
  }
  const email = String(params.email ?? '')
    .trim()
    .toLowerCase();
  const name = /^([a-z0-9]+)@example\.com$/.exec(email)?.[1];
  if (args.provider === 'password' && name) {
    const flow = String(params.flow ?? 'signIn');
    if (flow === 'signUp' || flow === 'reset') return { tokens: null };
    if ((flow === 'email-verification' || flow === 'reset-verification') && params.code !== STAND_IN_CODE)
      throw new Error('Invalid verification code');
    return { tokens: tokensFor(`${await person(name)}|s${++sessions}`) };
  }
  throw new Error(
    `The stand-in signs in with the device provider, a refresh token, Apple or Google by token, or the password provider as <name>@example.com (a test person; code ${STAND_IN_CODE}), not ${JSON.stringify(args.provider)} ${JSON.stringify(email)}.`,
  );
}

async function call(kind: Kind, path: string, args: Json, identity: string | null): Promise<Outcome> {
  try {
    path = path.replace(/\.js:/, ':');
    if (path.startsWith('auth:')) return { ok: true, value: await auth(path, args as Record<string, Json>, identity) };
    const who = identity && !revoked.has(identity) ? t.withIdentity({ subject: identity }) : t;
    const fn = ref(kind, path) as never;
    const input = jsonToConvex(args);
    const value =
      kind === 'query'
        ? await who.query(fn, input as never)
        : kind === 'mutation'
          ? await who.mutation(fn, input as never)
          : await who.action(fn, input as never);
    return { ok: true, value: (value ?? null) as Json };
  } catch (e) {
    const data = (e as { data?: Json }).data;
    return { ok: false, message: String((e as Error).message ?? e), ...(data === undefined ? {} : { data }) };
  }
}

// --- The sync protocol (as @exact/convex/test/server.ts) ------------------------------------------

const wireTs = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return btoa(String.fromCharCode(...b));
};
const open = new Set<Session>();
const answered = new Map<string, Map<number, string>>();
let clock = 1;
const realNow = Date.now.bind(Date);
let shift = 0;
Date.now = () => realNow() + shift;
let held: Promise<void> | null = null;
let release = () => {};
let away = false;

async function transition(
  s: Session,
  end: Partial<Version>,
  ids: number[] = [],
  removed: number[] = [],
  always = true,
) {
  const modifications: object[] = removed.map((queryId) => ({ type: 'QueryRemoved', queryId }));
  for (const [queryId, q] of s.queries) {
    const outcome = await call('query', q.udfPath, q.args, s.identity);
    const result = outcome.ok
      ? { type: 'QueryUpdated', value: outcome.value }
      : {
          type: 'QueryFailed',
          errorMessage: outcome.message,
          ...(outcome.data === undefined ? {} : { errorData: outcome.data }),
        };
    const text = JSON.stringify(result);
    if (text === q.last && !ids.includes(queryId)) continue;
    q.last = text;
    modifications.push({ ...result, queryId, logLines: [], journal: null });
  }
  if (!modifications.length && !always) return;
  const startVersion = s.version;
  s.version = { ...s.version, ...end };
  s.send({ type: 'Transition', startVersion, endVersion: s.version, modifications });
}
/** After a write, every session's queries it changed, each on that session's own chain. */
function wrote(ts: string, writer?: Session) {
  for (const other of open) other.chain = other.chain.then(() => transition(other, { ts }, [], [], other === writer));
  return Promise.all([...open].map((s) => s.chain));
}

async function message(s: Session, m: Record<string, any>) {
  if (m.type === 'ModifyQuerySet') {
    if (m.baseVersion !== s.version.querySet) {
      s.send({
        type: 'FatalError',
        error: `Base version ${m.baseVersion} passed up doesn't match the current version ${s.version.querySet}`,
      });
      return s.close(1011, 'InternalServerError');
    }
    const added: number[] = [],
      removed: number[] = [];
    for (const mod of m.modifications) {
      if (mod.type === 'Add') {
        s.queries.set(mod.queryId, { udfPath: mod.udfPath, args: mod.args[0] ?? {}, last: '' });
        added.push(mod.queryId);
      } else if (s.queries.delete(mod.queryId)) removed.push(mod.queryId);
    }
    await transition(s, { querySet: m.newVersion, ts: wireTs(clock) }, added, removed);
  } else if (m.type === 'Connect') {
    s.client = String(m.sessionId);
    if (m.connectionCount === 0) answered.delete(s.client);
  } else if (m.type === 'Mutation' || m.type === 'Action') {
    const kind = m.type === 'Mutation' ? 'MutationResponse' : 'ActionResponse';
    const seen =
      m.type === 'Mutation' ? (answered.get(s.client) ?? answered.set(s.client, new Map()).get(s.client)!) : undefined;
    const first = seen?.get(m.requestId);
    if (first !== undefined) return s.send(JSON.parse(first));
    const outcome = await call(m.type === 'Mutation' ? 'mutation' : 'action', m.udfPath, m.args[0] ?? {}, s.identity);
    const ts = outcome.ok ? wireTs(++clock) : undefined;
    const response = outcome.ok
      ? {
          type: kind,
          requestId: m.requestId,
          success: true,
          result: outcome.value,
          logLines: [],
          ...(m.type === 'Mutation' ? { ts } : {}),
        }
      : {
          type: kind,
          requestId: m.requestId,
          success: false,
          result: outcome.message,
          logLines: [],
          ...(outcome.data === undefined ? {} : { errorData: outcome.data }),
        };
    seen?.set(m.requestId, JSON.stringify(response));
    s.send(response);
    if (ts !== undefined) wrote(ts, s);
  } else if (m.type === 'Authenticate') {
    if (m.baseVersion !== s.version.identity) return s.close(1011, 'InternalServerError');
    const identity = m.tokenType === 'User' ? subject(String(m.value)) : null;
    if (identity === undefined || (identity && revoked.has(identity))) {
      s.send({
        type: 'AuthError',
        error: 'Could not parse JWT payload.',
        baseVersion: m.baseVersion,
        authUpdateAttempted: true,
      });
      return s.close();
    }
    s.identity = identity;
    await transition(s, { identity: m.baseVersion + 1, ts: wireTs(clock) });
  }
}

// --- The test steps' routes --------------------------------------------------------------------

async function testRoute(request: Request, pathname: string): Promise<Response | undefined> {
  if (!pathname.startsWith('/test/') || request.method !== 'POST') return undefined;
  const name = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? 'tester';
  const body = (await request.json().catch(() => ({}))) as Record<string, Json>;
  if (pathname === '/test/clock') {
    const at = Number(body.at);
    if (!(at >= Date.now()))
      return Response.json(
        { error: "The backend's clock only moves forward: name an epoch later than today's date." },
        { status: 400 },
      );
    shift = at - realNow();
    return Response.json({ ok: true });
  }
  const user = await as(name);
  try {
    if (pathname === '/test/approve') {
      const rows = await t.run((ctx) => ctx.db.query('devicePairings').order('desc').take(1));
      if (!rows.length) return Response.json({ error: 'No pairing to approve.' }, { status: 404 });
      await user.mutation(ref('mutation', 'pairing:approve') as never, { code: rows[0].code } as never);
    } else if (pathname === '/test/program') {
      const templates = (await user.query(ref('query', 'programs:templates') as never, {} as never)) as {
        key: string;
      }[];
      await user.mutation(
        ref('mutation', 'programs:startFromTemplate') as never,
        { template: templates[0].key } as never,
      );
    } else if (pathname === '/test/time') {
      const [h, m] = String(body.next ?? '10:00')
        .split(':')
        .map(Number);
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: String(body.zone ?? 'UTC'),
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(Date.now());
      const part = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
      const ahead = (h * 60 + m - (part('hour') * 60 + part('minute')) + 1440) % 1440 || 1440;
      shift += ahead * 60000;
    } else if (pathname === '/test/hold') {
      held ??= new Promise<void>((resolve) => {
        release = () => {
          held = null;
          resolve();
        };
      });
    } else if (pathname === '/test/away') {
      away = body.away !== false;
    } else if (pathname === '/test/release') {
      const was = held;
      release();
      await was;
    } else if (pathname === '/test/whoop') {
      await seedWhoop(await person(name), Number(body.days ?? 30), Number(body.seed ?? 7));
    } else if (pathname === '/test/habits') {
      const habits = await user.query(api.habits.list, {});
      for (const [habit, dates] of Object.entries(body)) {
        const h = habits.find((x) => x.name === habit);
        if (!h) return Response.json({ error: `No habit named ${habit}.` }, { status: 404 });
        for (const date of dates as string[]) await user.mutation(api.habits.check, { habitId: h._id, date });
      }
    } else if (pathname === '/test/call' || pathname === '/test/expect') {
      const path = String(body.path ?? '');
      const expecting = pathname === '/test/expect';
      const kind = expecting ? 'query' : (String(body.kind ?? 'mutation') as Kind);
      const fn = ref(kind, path) as never;
      const value =
        kind === 'query'
          ? await user.query(fn, body.args as never)
          : kind === 'mutation'
            ? await user.mutation(fn, body.args as never)
            : await user.action(fn, body.args as never);
      if (expecting) return expected(path, value, body.has);
      await wrote(wireTs(++clock));
      return Response.json({ value: value ?? null });
    } else if (pathname === '/test/agent') {
      const userId = (await person(name)) as never;
      const actorName = String(body.agent ?? 'Claude');
      const rawToken = `lift_test_${actorName.replace(/[^a-zA-Z0-9]/g, '')}_${++clock}`;
      const tokenHash = await sha256Hex(rawToken);
      await t.run((ctx) =>
        ctx.db.insert('apiTokens', {
          userId,
          name: actorName,
          tokenHash,
          prefix: rawToken.slice(0, 10),
          scopes: ['all'],
        }),
      );
      const mcpRes = await t.fetch('/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: String(body.tool ?? ''), arguments: body.args ?? {} },
        }),
      });
      const mcpBody = (await mcpRes.json()) as {
        error?: { message: string };
        result?: { isError?: boolean; content?: { text: string }[] };
      };
      if (mcpBody.error) throw new Error(mcpBody.error.message);
      const text = mcpBody.result?.content?.[0]?.text ?? 'null';
      if (mcpBody.result?.isError) throw new Error(text);
      const value = JSON.parse(text);
      await wrote(wireTs(++clock));
      return Response.json({ value: value ?? null });
    } else if (pathname === '/test/money-approval') {
      // Stand in for provider consent. Exercise Lift’s normal code, storage and confirmation paths.
      const userId = (await person(name)) as never;
      const expiresAt = Date.now() + 600000;
      const id = await t.run((ctx) => ctx.db.insert('moneyLinks', { userId, provider: 'fold', expiresAt }));
      await t.mutation(internal.moneyLinks.install, {
        id,
        proof: '01234567',
        accessToken: 'fake-local-session',
        expiresAt,
      });
    } else if (pathname === '/test/verified') {
      const userId = await person(name);
      await t.run((ctx) => ctx.db.patch(userId, { emailVerificationTime: Date.now() }));
    } else if (pathname === '/test/partner') {
      const them = String(body.with ?? '');
      const { code } = await user.action(api.partners.createLink, {});
      await (await as(them)).mutation(api.partners.acceptCode, { code, share: sharesOf(body.theirs) });
      await user.mutation(api.partners.share, { partnerId: await person(them), share: sharesOf(body.share) });
    } else if (pathname === '/test/host') {
      const link = await user.query(api.screen.myLink, {});
      if (!link) return Response.json({ error: 'No display-screen link to host.' }, { status: 404 });
      const brightness = typeof body.brightness === 'number' ? body.brightness : null;
      await t.mutation(api.screenView.hostReport, { token: link.token, brightness });
    } else {
      return Response.json({ error: `No test route ${pathname}.` }, { status: 404 });
    }
    await wrote(wireTs(++clock));
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}

async function seedWhoop(id: Awaited<ReturnType<typeof person>>, days: number, from: number) {
  let seed = from;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const today = Date.parse(`${new Date(Date.now()).toISOString().slice(0, 10)}T00:00:00Z`);
  await t.run(async (ctx) => {
    await ctx.db.insert('whoopConnections', {
      userId: id,
      whoopUserId: 1,
      accessToken: 'test',
      refreshToken: 'test',
      expiresAt: 9e15,
      scope: 'offline',
      status: 'connected',
      connectedAt: today - days * 86_400_000,
      lastSyncedAt: Date.now(),
    });
    for (let i = days - 1; i >= 0; i--) {
      const wake = today - i * 86_400_000 + 1.5 * 3_600_000;
      const cycleId = `c${i}`;
      const sleepMs = (5 + rand() * 3.5) * 3_600_000;
      const base = { userId: id, cycleId, updatedAt: wake, scoreState: 'SCORED' as const };
      await ctx.db.insert('whoopRecords', {
        ...base,
        kind: 'cycle',
        externalId: cycleId,
        startAt: wake - sleepMs,
        metrics: { strain: Math.round((4 + rand() * 13) * 10) / 10, kilojoule: 6000 + rand() * 5000 },
      });
      await ctx.db.insert('whoopRecords', {
        ...base,
        kind: 'recovery',
        externalId: `r${i}`,
        startAt: wake,
        metrics: {
          recovery: Math.round(25 + rand() * 70),
          hrv: Math.round((38 + rand() * 25) * 10) / 10,
          rhr: Math.round(72 + rand() * 12),
          spo2: Math.round((93 + rand() * 3) * 10) / 10,
          skinTemp: Math.round((32.5 + rand() * 1.8) * 10) / 10,
        },
      });
      await ctx.db.insert('whoopRecords', {
        ...base,
        kind: 'sleep',
        externalId: `s${i}`,
        sleepId: `s${i}`,
        startAt: wake - sleepMs,
        endAt: wake,
        metrics: {
          sleepPerformance: Math.round(45 + rand() * 50),
          sleepMs,
          deepMs: sleepMs * 0.25,
          remMs: sleepMs * 0.24,
          lightMs: sleepMs * 0.41,
          awakeMs: sleepMs * 0.1,
          respiratoryRate: Math.round((13 + rand() * 2) * 10) / 10,
        },
      });
      if (i % 2 === 0)
        await ctx.db.insert('whoopRecords', {
          ...base,
          kind: 'workout',
          externalId: `w${i}`,
          sport: i % 4 === 0 ? 'weightlifting' : 'walking',
          startAt: wake + 8 * 3_600_000,
          endAt: wake + 9 * 3_600_000,
          metrics: { strain: 4 + rand() * 9, avgHr: 120, maxHr: 160, zones: [10, 20, 15, 8, 3, 0] },
        });
    }
  });
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fieldOf = (got: unknown, k: string): unknown =>
  Array.isArray(got) ? got[Number(k)] : isRecord(got) ? got[k] : undefined;

const matches = (got: unknown, want: unknown): boolean =>
  isRecord(want) && (isRecord(got) || Array.isArray(got))
    ? Object.keys(want).every((k) => matches(fieldOf(got, k), want[k]))
    : JSON.stringify(got) === JSON.stringify(want);

function expected(path: string, value: unknown, has: Json | undefined): Response {
  const got: Record<string, unknown> = value && typeof value === 'object' ? { ...value } : {};
  const want = has && typeof has === 'object' && !Array.isArray(has) ? has : {};
  const wrong = Object.keys(want).filter((k) => !matches(got[k], want[k]));
  return wrong.length
    ? Response.json(
        {
          error: wrong
            .map((k) => `${path}.${k} is ${JSON.stringify(got[k])}, not ${JSON.stringify(want[k])}`)
            .join('; '),
        },
        { status: 409 },
      )
    : Response.json({ value: value ?? null });
}

/** Protocol: Convex's HTTP API (ConvexHttpClient), which Convex Auth's web client refreshes its token with. */
async function httpCall(kind: Kind, request: Request): Promise<Response> {
  const body = (await request.json()) as { path: string; args?: Json[] };
  const token = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  const identity = token ? (subject(token) ?? null) : null;
  const outcome = await call(kind, body.path, body.args?.[0] ?? {}, identity);
  if (outcome.ok && kind !== 'query') await wrote(wireTs(++clock));
  return outcome.ok
    ? Response.json({ status: 'success', value: outcome.value, logLines: [] })
    : Response.json(
        {
          status: 'error',
          errorMessage: outcome.message,
          logLines: [],
          ...(outcome.data === undefined ? {} : { errorData: outcome.data }),
        },
        { status: 560 },
      );
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Convex-Client',
};
const withCors = (response: Response) => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
};

const isShortcutAlert = (request: Request, pathname: string) =>
  pathname === '/money/alerts' && request.method === 'POST';

Bun.serve<Session, never>({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 3210),
  async fetch(request, bun) {
    const { pathname } = new URL(request.url);
    const fresh: Session = {
      identity: null,
      client: '',
      version: { querySet: 0, identity: 0, ts: wireTs(0) },
      queries: new Map(),
      send: () => {},
      close: () => {},
      idle: undefined,
      chain: Promise.resolve(),
    };
    if (pathname.endsWith('/sync') && away) return withCors(new Response(null, { status: 503 }));
    if (pathname.endsWith('/sync') && bun.upgrade(request, { data: fresh })) return undefined;
    if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));
    const kind = /^\/api\/(query|mutation|action)$/.exec(pathname)?.[1] as Kind | undefined;
    if (kind && request.method === 'POST') return withCors(await httpCall(kind, request));
    const own = await testRoute(request, pathname);
    if (own) return withCors(own);
    if (isShortcutAlert(request, pathname)) {
      return withCors(
        await t.fetch(pathname, { method: 'POST', headers: request.headers, body: await request.text() }),
      );
    }
    return withCors(
      new Response('Lift’s backend in memory, for the app’s tests (mobile/server.ts).', {
        status: pathname === '/' ? 200 : 404,
      }),
    );
  },
  websocket: {
    open(ws) {
      const s = ws.data;
      s.send = (m) => {
        ws.send(JSON.stringify(m));
      };
      s.close = (code, reason) => ws.close(code, reason);
      s.idle = setInterval(() => s.send({ type: 'Ping' }), 15000);
      open.add(s);
    },
    close(ws) {
      clearInterval(ws.data.idle);
      open.delete(ws.data);
    },
    message(ws, text) {
      const s = ws.data;
      const m = JSON.parse(String(text));
      const take = () => {
        s.chain = s.chain.then(() => message(s, m)).catch((e) => console.error('stand-in:', e));
      };
      if (held && (m.type === 'Mutation' || m.type === 'Action')) void held.then(take);
      else take();
    },
  },
});
