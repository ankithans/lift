/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { sha256Hex } from './lib/crypto';

const modules = import.meta.glob('./**/*.ts');
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const TOKEN = 'lift_test-token-for-mcp';

/** Two users with WHOOP data; the MCP token belongs to `me` (Asia/Kolkata). */
async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', {
      userId: me,
      unit: 'kg',
      weekStartsOn: 0,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
      onboardedAt: 1,
    });
    const tokenId = await ctx.db.insert('apiTokens', {
      userId: me,
      name: 'Claude',
      tokenHash: await sha256Hex(TOKEN),
      prefix: TOKEN.slice(0, 10),
      scopes: ['all'],
    });
    const otherToken = await ctx.db.insert('apiTokens', {
      userId: other,
      name: 'Theirs',
      tokenHash: 'x',
      prefix: 'lift_x',
      scopes: ['all'],
    });
    for (const u of [me, other]) {
      await ctx.db.insert('whoopConnections', {
        userId: u,
        whoopUserId: u === me ? 1 : 2,
        accessToken: 'server-only-access',
        refreshToken: 'server-only-refresh',
        expiresAt: 9e15,
        scope: 'offline',
        status: 'connected',
        connectedAt: 1,
      });
    }
    // Thursday 26 Nov 2026: cycle starts 00:30 IST (= 25 Nov 19:00 UTC), so it belongs to the 26th locally.
    const at = Date.parse('2026-11-25T19:00:00Z');
    const rec = async (u: typeof me, recovery: number) => {
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'cycle',
        externalId: `c${recovery}`,
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { strain: 4.9 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'recovery',
        cycleId: `c${recovery}`,
        externalId: `r${recovery}`,
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { recovery, hrv: 56.53, rhr: 79 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'sleep',
        cycleId: `c${recovery}`,
        externalId: `s${recovery}`,
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { sleepMs: 6 * 3600e3, sleepPerformance: 81 },
      });
    };
    await rec(me, 89);
    await rec(other, 12);
    const walk = Date.parse('2026-11-25T14:44:00Z'); // 20:14 IST on the 25th
    await ctx.db.insert('whoopRecords', {
      userId: me,
      kind: 'workout',
      externalId: 'w1',
      sport: 'walking',
      startAt: walk,
      endAt: walk + 18 * 60e3,
      updatedAt: walk,
      scoreState: 'SCORED',
      metrics: { strain: 4.6, avgHr: 116, zones: [60e3, 600e3, 420e3, 0, 0, 0] },
    });
    return { me, other, tokenId, otherToken };
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body = (await res.json()) as { result: { isError: boolean; content: { text: string }[] } };
    const content = body.result.content[0].text as string;
    return {
      isError: body.result.isError as boolean,
      text: content,
      data: body.result.isError ? null : JSON.parse(content),
    };
  };
  return { t, call, ...ids };
}

describe('MCP covers WHOOP, music and tokens', () => {
  test('tools/list includes the new tools with honest hints', async () => {
    const { t } = await fixture();
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const tools = ((await res.json()) as { result: { tools: unknown } }).result.tools as {
      name: string;
      annotations: Record<string, boolean>;
    }[];
    const by = new Map(tools.map((x) => [x.name, x]));
    for (const n of [
      'get_whoop',
      'get_whoop_for_workout',
      'sync_whoop',
      'connect_whoop',
      'disconnect_whoop',
      'get_music_connections',
      'browse_music',
      'get_spotify_playback',
      'list_spotify_devices',
      'get_spotify_queue',
      'control_spotify',
      'connect_music',
      'disconnect_music',
      'list_api_tokens',
      'revoke_api_token',
    ]) {
      expect(by.has(n), n).toBe(true);
    }
    expect(by.get('get_spotify_playback')!.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
    expect(by.get('control_spotify')!.annotations.readOnlyHint).toBe(false);
    expect(by.get('disconnect_whoop')!.annotations.destructiveHint).toBe(true);
    expect(by.get('revoke_api_token')!.annotations.destructiveHint).toBe(true);
    // Agents can't mint credentials.
    expect([...by.keys()].some((n) => /create.*token|token.*create/.test(n))).toBe(false);
  });

  test("get_whoop returns only the caller's data, grouped by their local date", async () => {
    const { call } = await fixture();
    const { data } = await call('get_whoop', { from: '2026-11-25', to: '2026-11-26' });
    expect(data.status).toBe('connected');
    expect(data.timezone).toBe('Asia/Kolkata');
    const thu = data.days.find((d: { date: string }) => d.date === '2026-11-26');
    expect(thu).toMatchObject({
      recovery: 89,
      hrvMs: 56.5,
      restingHr: 79,
      strain: 4.9,
      sleepHours: 6,
      sleepPerformance: 81,
    });
    const wed = data.days.find((d: { date: string }) => d.date === '2026-11-25');
    expect(wed.activities).toEqual([
      expect.objectContaining({
        sport: 'walking',
        start: '2026-11-25 20:14',
        minutes: 18,
        strain: 4.6,
        avgHr: 116,
        zonesMin: [1, 10, 7, 0, 0, 0],
      }),
    ]);
    expect(JSON.stringify(data)).not.toMatch(/server-only|"recovery":12/);
  });

  test('sleep and recovery survive when WHOOP stores them before their cycle', async () => {
    const { t, call, me } = await fixture();
    const at = Date.parse('2026-11-24T19:00:00Z'); // 25 Nov 00:30 IST
    await t.run(async (ctx) => {
      // Inserted in the order WHOOP sync can produce: sleep, recovery, then the cycle, all at one start time.
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'sleep',
        cycleId: 'c25',
        externalId: 's25',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { sleepMs: 7.5 * 3600e3, sleepPerformance: 90 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'recovery',
        cycleId: 'c25',
        externalId: 'r25',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { recovery: 70, hrv: 50, rhr: 70 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'cycle',
        externalId: 'c25',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { strain: 12 },
      });
    });
    const day = (await call('get_whoop', { from: '2026-11-25', to: '2026-11-25' })).data.days[0];
    expect(day).toMatchObject({ date: '2026-11-25', recovery: 70, sleepHours: 7.5, sleepPerformance: 90, strain: 12 });
  });

  test('get_whoop validates ranges', async () => {
    const { call } = await fixture();
    expect((await call('get_whoop', { from: '2026-10-01', to: '2026-11-26' })).text).toMatch(/31 days/);
    expect((await call('get_whoop', { from: 'yesterday' })).text).toMatch(/YYYY-MM-DD/);
  });

  test('action tools run for the token owner, explain errors and are audited', async () => {
    const { t, call, me } = await fixture();
    // No Spotify linked: a readable error, not a bare code.
    const r = await call('get_spotify_playback');
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/connect_music/);
    // Linked Spotify: the call reaches Spotify with the server-side token, for this user.
    await t.run((ctx) =>
      ctx.db.insert('musicConnections', {
        userId: me,
        provider: 'spotify',
        status: 'connected',
        accessToken: 'srv',
        refreshToken: 'r',
        scope: 's',
        expiresAt: Date.now() + 3600e3,
        connectedAt: 1,
        premium: true,
      }),
    );
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain('/me/player/pause');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer srv');
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetcher);
    const paused = await call('control_spotify', { command: 'pause' });
    expect(paused.isError).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const log = await t.run((ctx) =>
      ctx.db
        .query('activity')
        .withIndex('by_userId_and_at', (q) => q.eq('userId', me))
        .collect(),
    );
    expect(log.map((a) => [a.command, a.summary, a.actorName])).toContainEqual([
      'control_spotify',
      'paused Spotify',
      'Claude',
    ]);
  });

  test('music connections never expose tokens', async () => {
    const { t, call, me } = await fixture();
    await t.run((ctx) =>
      ctx.db.insert('musicConnections', {
        userId: me,
        provider: 'youtube',
        status: 'connected',
        accessToken: 'srv-yt',
        refreshToken: 'r',
        scope: 's',
        expiresAt: 9e15,
        connectedAt: 1,
      }),
    );
    const { data } = await call('get_music_connections');
    expect(data).toEqual([{ provider: 'youtube', status: 'connected' }]);
  });

  test("tokens: list shows no secrets; revoking someone else's token fails", async () => {
    const { call, otherToken, tokenId } = await fixture();
    const { data } = await call('list_api_tokens');
    expect(data).toEqual([expect.objectContaining({ _id: tokenId, name: 'Claude', prefix: 'lift_test-' })]);
    expect(JSON.stringify(data)).not.toMatch(/tokenHash/);
    expect((await call('revoke_api_token', { tokenId: otherToken })).text).toMatch(/not found/i);
    expect((await call('revoke_api_token', { tokenId })).isError).toBe(false);
  });

  test('revoke_api_token takes only an API token’s id, never a connected app’s', async () => {
    const { t, call, me } = await fixture();
    const grantId = await t.run((ctx) =>
      ctx.db.insert('oauthGrants', {
        userId: me,
        clientId: 'chatgpt',
        clientName: 'ChatGPT',
        scopes: ['training:read'],
        resource: 'https://example.com/mcp',
      }),
    );
    const refused = await call('revoke_api_token', { tokenId: grantId });
    expect(refused).toMatchObject({ isError: true, text: 'args.tokenId is not an id from apiTokens' });
    expect((await t.run((ctx) => ctx.db.get(grantId)))?.revokedAt).toBeUndefined();
    expect((await call('revoke_api_token', { tokenId: 'not-an-id' })).text).toBe(
      'args.tokenId is not an id from apiTokens',
    );
  });

  test('a write or a read refuses an id from another table, inside a list too', async () => {
    const { call, tokenId } = await fixture();
    expect((await call('update_program_day', { dayId: tokenId, title: 'Push' })).text).toBe(
      'args.dayId is not an id from programDays',
    );
    expect((await call('reorder_habits', { habitIds: [tokenId] })).text).toBe(
      'args.habitIds[0] is not an id from habits',
    );
    expect((await call('get_note', { id: tokenId })).text).toBe('args.id is not an id from notes');
    expect((await call('get_program_day', { dayId: tokenId })).text).toBe('args.dayId is not an id from programDays');
  });

  test('update_profile refuses a time zone that is not an IANA name, and keeps the one it had', async () => {
    const { t, call, me } = await fixture();
    const refused = await call('update_profile', { timezone: 'Asia/Bangalore' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/"Asia\/Bangalore" is not a time zone Lift knows.*Asia\/Kolkata/);
    expect((await call('update_profile', { timezone: 'Europe/London' })).isError).toBe(false);
    await call('update_profile', { timezone: 'Mars/Phobos' });
    const profile = await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', me))
        .unique(),
    );
    expect(profile?.timezone).toBe('Europe/London');
    expect((await call('get_whoop', { from: '2026-11-25', to: '2026-11-26' })).isError).toBe(false);
  });

  test('a revoked token stops working immediately', async () => {
    const { t, call, tokenId } = await fixture();
    await call('revoke_api_token', { tokenId });
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
  });

  test('sync_whoop needs a connection', async () => {
    const { t, call, me } = await fixture();
    vi.useFakeTimers();
    await t.run(async (ctx) => {
      const c = await ctx.db
        .query('whoopConnections')
        .withIndex('by_userId', (q) => q.eq('userId', me))
        .unique();
      await ctx.db.patch(c!._id, { status: 'disconnecting' });
    });
    expect((await call('sync_whoop')).text).toMatch(/connect_whoop/);
  });
});

describe('display screen over MCP', () => {
  test('make a link, remote-control it, turn it off', async () => {
    const { call } = await fixture();
    expect((await call('get_screen_link')).data).toBeNull();
    expect((await call('control_screen', { mode: 'week' })).text).toMatch(/Create a screen link first/);
    const made = await call('create_screen_link');
    expect(made.data.url).toMatch(/^https:\/\/lift\.ankithans\.com\/screen\/[A-Za-z0-9_-]{32}$/);
    await call('control_screen', {
      mode: 'day',
      note: ' On a  call ',
      noteTone: 'call',
      brightness: 30,
      theme: 'dark',
    });
    const link = (await call('get_screen_link')).data;
    expect(link).toMatchObject({
      mode: 'day',
      note: 'On a call',
      noteTone: 'call',
      brightness: 30,
      theme: 'dark',
      url: made.data.url,
    });
    await call('revoke_screen_link');
    expect((await call('get_screen_link')).data).toBeNull();
  });

  test('a new note does not inherit the end time of the note it replaces', async () => {
    const { t, call, me } = await fixture();
    const hour = 3600_000;
    const ended = Date.now() - 2 * hour;
    const link = await t.run((ctx) =>
      ctx.db.insert('screenLinks', {
        userId: me,
        token: 'screen-secret-screen-secret',
        createdAt: 1,
        note: 'Deep work till 10',
        noteTone: 'focus',
        noteSince: ended - hour,
        noteUntil: ended,
      }),
    );
    await call('control_screen', { note: 'Deep work till 10', noteTone: 'focus' });
    expect((await t.run((ctx) => ctx.db.get(link)))?.noteUntil).toBe(ended);
    await call('control_screen', { note: 'On a call' });
    expect(await t.run((ctx) => ctx.db.get(link))).toMatchObject({ note: 'On a call', noteTone: 'custom' });
    expect((await t.run((ctx) => ctx.db.get(link)))?.noteUntil).toBeUndefined();
    const until = Date.now() + hour;
    await call('control_screen', { note: 'Gym', noteUntil: until });
    expect((await t.run((ctx) => ctx.db.get(link)))?.noteUntil).toBe(until);
  });
});
