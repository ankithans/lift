/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { StorageActionWriter } from 'convex/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { CHILD_TABLES, NOT_EXPORTED, OWNED_TABLES } from './lib/owned';

const modules = import.meta.glob('./**/*.ts');
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const SHARED_TABLES: Partial<Record<TableNames, string>> = {
  users: 'the person themselves: deleted last',
  appliedVersions: 'which library and backfill this database already has: names no person',
  exerciseCards: 'the shared library in brief: a custom exercise never has one',
  oauthClients: 'an app (ChatGPT, Claude): names no person',
  signInNonces: 'a one-time Sign in with Apple nonce: names no person, gone within minutes',
  oauthRequests: 'an authorization request before anyone consents: names no person, gone within minutes',
};

async function seedEveryTable(ctx: MutationCtx & { storage: StorageActionWriter }, userId: Id<'users'>, tag: string) {
  const ids: string[] = [userId];
  const add = <T extends string>(id: T) => (ids.push(id), id);
  const email = `${tag}@example.com`;
  await ctx.db.patch(userId, { email });
  add(await ctx.db.insert('profiles', { userId, unit: 'kg', weekStartsOn: 1, defaultRestSec: 90, onboardedAt: 1 }));
  const exerciseId = add(
    await ctx.db.insert('exercises', {
      userId,
      slug: `${tag}-curl`,
      name: `${tag} curl`,
      aliases: [],
      muscles: [],
      primaryGroups: [],
      secondaryGroups: [],
      categories: [],
      equipment: [],
      kind: 'custom',
      tracking: 'weight_reps',
      unilateral: false,
      steps: [],
      cues: [],
      defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
      listed: true,
      searchText: tag,
      source: 'custom',
    }),
  );
  const programId = add(await ctx.db.insert('programs', { userId, name: `${tag} program` }));
  const programDayId = add(
    await ctx.db.insert('programDays', { userId, programId, order: 0, title: 'Push', kind: 'workout' }),
  );
  add(
    await ctx.db.insert('programExercises', {
      userId,
      programDayId,
      exerciseId,
      order: 0,
      sets: 3,
      repLow: 8,
      repHigh: 12,
      restSec: 90,
    }),
  );
  const workoutId = add(
    await ctx.db.insert('workouts', { userId, title: 'Push', status: 'completed', startedAt: 1, source: 'user' }),
  );
  add(await ctx.db.insert('restTimers', { userId, workoutId, restEndsAt: 1, restTotalSec: 90 }));
  const workoutExerciseId = add(
    await ctx.db.insert('workoutExercises', { userId, workoutId, exerciseId, order: 0, restSec: 90 }),
  );
  add(
    await ctx.db.insert('sets', {
      userId,
      workoutId,
      workoutExerciseId,
      exerciseId,
      order: 0,
      kind: 'working',
      weightKg: 40,
      reps: 10,
      done: true,
      doneAt: 2,
    }),
  );
  add(
    await ctx.db.insert('sets', {
      userId,
      workoutId,
      workoutExerciseId,
      exerciseId,
      order: 1,
      kind: 'working',
      done: false,
    }),
  );
  add(await ctx.db.insert('exerciseStats', { userId, exerciseId, lastSets: [], totalSets: 1 }));
  add(
    await ctx.db.insert('bodyMetrics', {
      userId,
      kind: 'weight',
      value: 80,
      unit: 'kg',
      measuredAt: 1,
      source: 'user',
    }),
  );
  add(
    await ctx.db.insert('bodyMetricTargets', {
      userId,
      kind: 'weight',
      targetValue: 75,
      unit: 'kg',
      updatedAt: 1,
    }),
  );
  const photoStorageId = await ctx.storage.store(new Blob([`${tag} photo`], { type: 'image/png' }));
  add(
    await ctx.db.insert('progressPhotos', {
      userId,
      date: '2026-12-01',
      pose: 'front',
      storageId: photoStorageId,
      contentType: 'image/png',
      bytes: 12,
      takenAt: 1,
      source: 'user',
    }),
  );
  add(
    await ctx.db.insert('nutritionTargets', {
      userId,
      calories: 2400,
      proteinG: 180,
      updatedAt: 1,
    }),
  );
  add(
    await ctx.db.insert('nutritionEntries', {
      userId,
      date: '2026-12-01',
      kind: 'meal',
      name: `${tag} lunch`,
      loggedAt: 1,
      calories: 600,
      proteinG: 45,
      source: 'user',
    }),
  );
  add(
    await ctx.db.insert('healthRecords', {
      userId,
      kind: 'lab',
      date: '2026-12-01',
      title: `${tag} blood panel`,
      createdAt: 1,
      updatedAt: 1,
      source: 'user',
    }),
  );
  const areaId = add(await ctx.db.insert('areas', { userId, name: 'Health', colorId: '2', order: 0 }));
  add(
    await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: 'standard',
      weekdays: [1],
      start: 420,
      end: 480,
      areaId,
      title: 'Gym',
      kind: 'workout',
      fixed: false,
    }),
  );
  add(await ctx.db.insert('planDays', { userId, date: '2026-12-01', mode: 'normal', blocks: [] }));
  add(await ctx.db.insert('calendarBusy', { userId, date: '2026-12-01', title: 'Call', startAt: 1, endAt: 2 }));
  const screenLinkId = await ctx.db.insert('screenLinks', { userId, token: `${tag}-screen-secret`, createdAt: 1 });
  add(screenLinkId);
  add(await ctx.db.insert('screenPresence', { userId, linkId: screenLinkId, kind: 'host', at: 1, brightness: 40 }));
  add(
    await ctx.db.insert('calendarConnections', {
      userId,
      accessToken: `${tag}-gcal-access`,
      refreshToken: `${tag}-gcal-refresh`,
      expiresAt: 9e15,
      scope: 's',
      status: 'connected',
      connectedAt: 1,
    }),
  );
  add(
    await ctx.db.insert('calendarEvents', {
      userId,
      key: 'k',
      date: '2026-12-01',
      eventId: 'e',
      hash: 'h',
      kind: 'planned',
      summary: 'Gym',
      startAt: 1,
      endAt: 2,
      syncedAt: 1,
    }),
  );
  add(await ctx.db.insert('calendarStates', { userId, stateHash: `${tag}-g`, returnTo: '/', expiresAt: 9e15 }));
  add(
    await ctx.db.insert('whoopConnections', {
      userId,
      whoopUserId: tag.length,
      accessToken: `${tag}-whoop-access`,
      refreshToken: `${tag}-whoop-refresh`,
      expiresAt: 9e15,
      scope: 'offline',
      status: 'connected',
      connectedAt: 1,
    }),
  );
  add(await ctx.db.insert('whoopStates', { userId, stateHash: `${tag}-w`, expiresAt: 9e15, returnTo: '/' }));
  add(
    await ctx.db.insert('whoopRecords', {
      userId,
      kind: 'recovery',
      externalId: `${tag}-r`,
      startAt: 1,
      updatedAt: 1,
      scoreState: 'SCORED',
      metrics: { recovery: 70 },
    }),
  );
  add(
    await ctx.db.insert('whoopEvents', {
      userId,
      traceId: `${tag}-t`,
      kind: 'recovery',
      externalId: `${tag}-r`,
      deleted: false,
      done: false,
      at: 1,
    }),
  );
  for (const provider of ['spotify', 'youtube'] as const) {
    const connectionId = add(
      await ctx.db.insert('musicConnections', {
        userId,
        provider,
        accessToken: `${tag}-${provider}-access`,
        refreshToken: `${tag}-${provider}-refresh`,
        expiresAt: 9e15,
        scope: '',
        status: 'connected',
        connectedAt: 1,
      }),
    );
    add(
      await ctx.db.insert('musicCache', {
        connectionId,
        key: 'liked',
        page: { items: [] },
        expiresAt: 9e15,
      }),
    );
    add(
      await ctx.db.insert('musicStates', {
        userId,
        provider,
        stateHash: `${tag}-${provider}`,
        returnTo: '/',
        expiresAt: 9e15,
      }),
    );
  }
  add(
    await ctx.db.insert('apiTokens', {
      userId,
      name: 'Claude',
      tokenHash: `${tag}-hash`,
      prefix: 'lift_x',
      scopes: ['all'],
    }),
  );
  add(
    await ctx.db.insert('devicePairings', {
      code: `${tag}-code`,
      secretHash: `${tag}-pair`,
      deviceName: 'Phone',
      createdAt: 1,
      approvedBy: userId,
      approvedAt: 2,
    }),
  );
  add(
    await ctx.db.insert('items', {
      userId,
      source: 'app',
      sourceKey: `t:${tag}`,
      kind: 'note',
      title: `${tag} note`,
      occurredAt: 1,
      status: 'inbox',
      importance: 'normal',
      links: [],
    }),
  );
  const habitId = add(
    await ctx.db.insert('habits', {
      userId,
      name: `${tag} read`,
      icon: 'book-open',
      colorId: '2',
      order: 0,
      schedule: { days: [1, 2, 3, 4, 5] },
      startDate: '2026-11-30',
    }),
  );
  add(await ctx.db.insert('habitCheckins', { userId, habitId, date: '2026-11-30', at: 1 }));
  add(await ctx.db.insert('partnerLinks', { userId, partnerId: userId, shares: ['habits'], since: 1 }));
  add(
    await ctx.db.insert('partnerInvites', {
      userId,
      codeHash: `${tag}-invite-code`,
      shares: [],
      status: 'pending',
      createdAt: 1,
      expiresAt: 9e15,
    }),
  );
  add(
    await ctx.db.insert('partnerDisplays', {
      userId,
      name: 'Living room',
      tokenHash: `${tag}-display-secret`,
      createdAt: 1,
    }),
  );
  const noteId = add(
    await ctx.db.insert('notes', {
      userId,
      kind: 'journal',
      title: '',
      body: `${tag} journal`,
      date: '2026-12-01',
      itemIds: [],
      energy: 4,
      words: 2,
      source: 'user',
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  add(await ctx.db.insert('noteTerms', { userId, term: `${tag}-term`, noteId, createdAt: 1 }));
  const activityId = add(
    await ctx.db.insert('activity', { userId, actor: 'user', command: 'x', summary: 'did x', at: 1 }),
  );
  add(
    await ctx.db.insert('agentMarks', {
      userId,
      day: 0,
      entries: [{ activityId, at: 1, by: 'Claude', ids: [`${tag}-doc`] }],
    }),
  );
  add(
    await ctx.db.insert('activityChanges', {
      userId,
      activityId,
      table: 'bodyMetrics',
      docId: `${tag}-doc`,
      after: { value: 1 },
      at: 1,
    }),
  );
  add(await ctx.db.insert('moneyLinks', { userId, provider: 'fold', expiresAt: 1, accessToken: 'enc1:a:b' }));
  add(await ctx.db.insert('userKeys', { userId, wrapped: 'mk1:a:b', createdAt: 1 }));
  add(
    await ctx.db.insert('appleGrants', {
      userId,
      sub: `${tag}-apple`,
      clientId: 'com.ankithans.lift',
      refreshToken: '',
      createdAt: 1,
    }),
  );
  add(
    await ctx.db.insert('betaSignups', {
      name: tag,
      email,
      platform: 'android',
      usesAi: true,
      whoop: false,
      status: 'waiting',
    }),
  );
  const moneyAccountId = add(
    await ctx.db.insert('moneyAccounts', {
      userId,
      name: `${tag} savings`,
      institution: 'hdfc',
      kind: 'bank',
      last4: '1234',
      createdAt: 1,
    }),
  );
  add(
    await ctx.db.insert('moneyCategories', {
      userId,
      key: 'food',
      name: 'Food',
      kind: 'spend',
      tint: 'orange',
      order: 1,
      builtIn: true,
    }),
  );
  add(
    await ctx.db.insert('moneyBudgets', {
      userId,
      categoryKey: 'food',
      from: '2026-11',
      monthlyPaise: 500000,
      rollover: false,
      updatedAt: 1,
    }),
  );
  add(
    await ctx.db.insert('moneyCategoryRules', {
      userId,
      match: 'merchant',
      pattern: 'swiggy',
      categoryKey: 'food',
      createdAt: 1,
    }),
  );
  const rawFileId = await ctx.storage.store(new Blob([`${tag} statement`]));
  const statementId = add(
    await ctx.db.insert('moneyStatements', {
      userId,
      accountId: moneyAccountId,
      fileName: `${tag}.csv`,
      format: 'csv',
      institution: 'hdfc',
      status: 'review',
      fileHash: `${tag}-file-sha`,
      rows: 1,
      fresh: 1,
      duplicates: 0,
      merchantCoverage: 1,
      rawFileId,
      rawDeleteAt: 2,
      keepRaw: true,
      createdAt: 1,
    }),
  );
  const line = {
    date: '2026-11-01',
    amountPaise: 100,
    direction: 'debit' as const,
    merchant: 'Swiggy',
    narration: 'UPI/SWIGGY',
    channel: 'upi' as const,
    categoryKey: 'food',
    dedupHash: `${tag}-dedup`,
  };
  add(
    await ctx.db.insert('moneyStatementLines', {
      userId,
      statementId,
      order: 0,
      named: true,
      duplicate: false,
      skip: false,
      ...line,
    }),
  );
  add(
    await ctx.db.insert('moneyTransactions', {
      userId,
      accountId: moneyAccountId,
      source: 'statement',
      statementId,
      createdAt: 1,
      ...line,
    }),
  );
  add(
    await ctx.db.insert('moneyCapture', {
      userId,
      android: true,
      tokenHash: `${tag}-alert-key-hash`,
      tokenHint: 'ab12',
      tokenAt: 1,
      autoAdd: true,
      aiAssist: false,
      createdAt: 1,
    }),
  );
  add(
    await ctx.db.insert('moneyAlerts', {
      userId,
      fingerprint: `${tag}-alert`,
      via: 'android',
      bank: 'hdfc',
      receivedAt: 1,
      status: 'review',
      parser: 'hdfc',
      statementId,
      createdAt: 1,
    }),
  );
  const grantId = add(
    await ctx.db.insert('oauthGrants', {
      userId,
      clientId: `${tag}-client`,
      clientName: 'ChatGPT',
      scopes: ['training:read'],
      resource: 'https://lift.example/mcp',
    }),
  );
  add(
    await ctx.db.insert('oauthTokens', {
      tokenHash: `${tag}-oauth`,
      kind: 'access',
      grantId,
      userId,
      clientId: `${tag}-client`,
      scopes: ['training:read'],
      resource: 'https://lift.example/mcp',
      expiresAt: 9e15,
    }),
  );
  const sessionId = add(await ctx.db.insert('authSessions', { userId, expirationTime: 9e15 }));
  add(await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: 9e15 }));
  add(await ctx.db.insert('authVerifiers', { sessionId, signature: `${tag}-sig` }));
  const accountId = add(
    await ctx.db.insert('authAccounts', { userId, provider: 'google', providerAccountId: `${tag}-google` }),
  );
  add(
    await ctx.db.insert('authVerificationCodes', {
      accountId,
      provider: 'email',
      code: `${tag}-code`,
      expirationTime: 9e15,
    }),
  );
  add(await ctx.db.insert('authRateLimits', { identifier: email, lastAttemptTime: 1, attemptsLeft: 3 }));
  return ids;
}

async function everyRow(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const rows: { table: TableNames; json: string; id: string }[] = [];
    for (const table of Object.keys(schema.tables) as TableNames[])
      for await (const row of ctx.db.query(table)) rows.push({ table, json: JSON.stringify(row), id: row._id });
    return rows;
  });
}

type Call = { url: string; method: string; body: string; auth: string };

function setup() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : '',
        auth: headers.get('Authorization') ?? '',
      });
      return new Response(null, { status: 204 });
    }),
  );
  return { t, calls };
}

async function twoPeople(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const ann = await ctx.db.insert('users', {});
    const bob = await ctx.db.insert('users', {});
    return { ann, bob, annIds: await seedEveryTable(ctx, ann, 'ann'), bobIds: await seedEveryTable(ctx, bob, 'bob') };
  });
}

describe('account deletion and export cover every table', () => {
  test('every table is seeded here and is owned, a child of an owned table, or the person', async () => {
    const { t } = setup();
    await twoPeople(t);
    const seeded = new Set((await everyRow(t)).map((r) => r.table));
    const tables = Object.keys(schema.tables) as TableNames[];
    expect(tables.filter((x) => !seeded.has(x) && !(x !== 'users' && x in SHARED_TABLES))).toEqual([]);
    const covered = new Set<string>([...OWNED_TABLES, ...Object.keys(CHILD_TABLES), ...Object.keys(SHARED_TABLES)]);
    expect(tables.filter((x) => !covered.has(x))).toEqual([]);
  });

  test('deleting an account leaves zero of its rows in any table, keeps everyone else’s, and revokes its grants', async () => {
    const { t, calls } = setup();
    const { ann, annIds, bobIds } = await twoPeople(t);
    const as = t.withIdentity({ subject: `${ann}|session` });

    await expect(as.action(api.account.deleteAccount, { confirm: 'delete me' })).rejects.toThrow(/Type DELETE/);
    expect((await everyRow(t)).length).toBe(annIds.length + bobIds.length);

    const report = await as.action(api.account.deleteAccount, { confirm: 'DELETE' });
    const rows = await everyRow(t);
    const left = rows.filter(
      (r) => annIds.some((id) => r.id === id || r.json.includes(id)) || /\bann[-@ ]/.test(r.json),
    );
    expect(left).toEqual([]);
    expect(rows.map((r) => r.id).sort()).toEqual([...bobIds].sort());
    expect(report.deleted).toBe(annIds.length);
    const files = await t.run(async (ctx) => await ctx.db.system.query('_storage').collect());
    expect(files).toHaveLength(2);

    expect(report.revoked.map((r) => [r.provider, r.outcome]).sort()).toEqual([
      ['google_calendar', 'revoked'],
      ['spotify', 'manual'],
      ['whoop', 'revoked'],
      ['youtube', 'revoked'],
    ]);
    expect(report.revoked.find((r) => r.provider === 'spotify')?.manageAt).toBe(
      'https://www.spotify.com/account/apps/',
    );
    const whoop = calls.filter((c) => c.url.endsWith('/user/access'));
    expect(whoop).toEqual([expect.objectContaining({ method: 'DELETE', auth: 'Bearer ann-whoop-access' })]);
    const google = calls.filter((c) => c.url === 'https://oauth2.googleapis.com/revoke').map((c) => c.body);
    expect(google.sort()).toEqual(['token=ann-gcal-refresh', 'token=ann-youtube-refresh']);
    expect(calls.some((c) => c.body.includes('bob') || c.auth.includes('bob'))).toBe(false);
  });

  test('a provider that is down still lets the account go, and says which grant to remove by hand', async () => {
    const { t } = setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('oops', { status: 503 })),
    );
    const { ann, bobIds } = await twoPeople(t);
    const report = await t
      .withIdentity({ subject: `${ann}|s` })
      .action(api.account.deleteAccount, { confirm: 'DELETE' });
    expect(
      report.revoked
        .filter((r) => r.outcome === 'failed')
        .map((r) => r.provider)
        .sort(),
    ).toEqual(['google_calendar', 'whoop', 'youtube']);
    expect((await everyRow(t)).map((r) => r.id).sort()).toEqual([...bobIds].sort());
  });

  test('a large account is erased in batches until nothing is left', async () => {
    const { t } = setup();
    const { ann, bobIds } = await twoPeople(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 1500; i++)
        await ctx.db.insert('activity', { userId: ann, actor: 'agent', command: 'x', summary: 's', at: i });
    });
    const report = await t
      .withIdentity({ subject: `${ann}|s` })
      .action(api.account.deleteAccount, { confirm: 'DELETE' });
    expect(report.deleted).toBeGreaterThan(1500);
    expect((await everyRow(t)).map((r) => r.id).sort()).toEqual([...bobIds].sort());
  });

  test('the export holds every owned table, the person’s rows only, and withholds every secret', async () => {
    const { t } = setup();
    const { ann } = await twoPeople(t);
    const out = await t.withIdentity({ subject: `${ann}|s` }).action(api.account.exportData, {});
    expect(out.fileName).toMatch(/^lift-export-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(out.json) as { format: string; user: { email: string }; tables: Record<string, unknown[]> };
    expect(doc.format).toBe('lift-export');
    expect(doc.user.email).toBe('ann@example.com');
    const expected = OWNED_TABLES.filter((x) => !NOT_EXPORTED.has(x));
    expect(Object.keys(doc.tables).sort()).toEqual([...expected].sort());
    for (const table of expected) expect([table, doc.tables[table].length > 0]).toEqual([table, true]);
    expect(out.json).not.toMatch(/bob/);
    for (const secret of [
      'ann-gcal-access',
      'ann-gcal-refresh',
      'ann-whoop-access',
      'ann-whoop-refresh',
      'ann-spotify-access',
      'ann-youtube-refresh',
      'ann-hash',
      'ann-screen-secret',
      'ann-invite-code',
      'ann-display-secret',
      'ann-pair',
      'mk1:',
    ])
      expect([secret, out.json.includes(secret)]).toEqual([secret, false]);
    expect(out.json).toContain('[withheld]');
    expect(doc.tables.sets).toHaveLength(2);
  });

  test('agents can neither export nor delete an account', async () => {
    const { TOOL_BY_NAME } = await import('./tools/registry');
    for (const name of ['export_my_data', 'delete_account', 'get_account_data'])
      expect([name, TOOL_BY_NAME.has(name)]).toEqual([name, false]);
  });

  test('the account summary counts what deletion will erase', async () => {
    const { t } = setup();
    const { ann } = await twoPeople(t);
    const data = await t.withIdentity({ subject: `${ann}|s` }).query(api.account.data, {});
    expect(data).toMatchObject({
      email: 'ann@example.com',
      workouts: { n: 1, more: false },
      tokens: 1,
      connections: ['whoop', 'google_calendar', 'spotify', 'youtube'],
    });
  });

  test('the admin erase also leaves nothing behind', async () => {
    const { t } = setup();
    const { annIds, bobIds } = await twoPeople(t);
    await t.mutation(internal.importer.deleteUserData, { email: 'ann@example.com' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await everyRow(t);
    expect(rows.filter((r) => annIds.includes(r.id))).toEqual([]);
    expect(rows.map((r) => r.id).sort()).toEqual([...bobIds].sort());
  });
});
