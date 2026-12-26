import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, env } from './_generated/server';
import { API, TOKEN, WhoopError, object, parseRecord, parseTokens, request } from './whoop/api';
import { hashText } from './calendar/render';
import type { Job, SensorRecord } from './whoop/model';
import { fail } from './lib/util';

const resources = ['cycle', 'recovery', 'activity/sleep', 'activity/workout'];
const kinds = ['cycle', 'recovery', 'sleep', 'workout'] as const;
class Defer extends Error {
  constructor(public delay: number) {
    super('Rate limit reached');
  }
}
export const page = internalAction({
  args: { connectionId: v.id('whoopConnections') },
  returns: v.null(),
  handler: async (ctx, { connectionId }): Promise<null> => {
    const lease = crypto.randomUUID();
    const c = await ctx.runMutation(internal.whoopStore.claim, { connectionId, lease });
    if (!c?.job) return null;
    const claim = { connectionId, lease };
    const budget = async (count: number) => {
      const delay: number = await ctx.runMutation(internal.whoopStore.budget, { count });
      if (delay > 0) throw new Defer(delay);
    };
    let token = c.accessToken;
    const refresh = async () => {
      if (!env.WHOOP_CLIENT_ID || !env.WHOOP_CLIENT_SECRET) fail('WHOOP credentials are not configured.');
      await budget(1);
      if (!(await ctx.runMutation(internal.whoopStore.beginRefresh, claim))) fail('WHOOP sync was superseded.');
      const t = parseTokens(
        await request(TOKEN, {
          method: 'POST',
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: c.refreshToken,
            client_id: env.WHOOP_CLIENT_ID,
            client_secret: env.WHOOP_CLIENT_SECRET,
            scope: 'offline',
          }),
        }),
      );
      if (
        !(await ctx.runMutation(internal.whoopStore.tokens, {
          ...claim,
          accessToken: t.accessToken,
          refreshToken: t.refreshToken,
          expiresAt: t.expiresAt,
        }))
      )
        fail('WHOOP connection changed during refresh.');
      token = t.accessToken;
    };
    const get = async (url: string) => await request(url, { headers: { Authorization: `Bearer ${token}` } });
    try {
      if (c.expiresAt < Date.now() + 120_000) await refresh();
      const task = c.job;
      if (task.target) {
        if (!task.target.deleted) await budget(1);
        const t = task.target;
        const done = { ...claim, eventDoneId: t.eventId };
        if (t.deleted) {
          await ctx.runMutation(internal.whoopStore.finishPage, {
            ...done,
            records: [],
            remove: { kind: t.kind, externalId: t.externalId },
          });
          return null;
        }
        if (t.kind === 'recovery') {
          // v2 recovery IDs are sleep UUIDs, never cycle IDs.
          const path =
            t.phase === 0
              ? `activity/sleep/${encodeURIComponent(t.externalId)}`
              : t.phase === 1
                ? `cycle/${encodeURIComponent(t.cycleId ?? '')}`
                : `cycle/${encodeURIComponent(t.cycleId ?? '')}/recovery`;
          const result = parseRecord(
            t.phase === 0 ? 'sleep' : t.phase === 1 ? 'cycle' : 'recovery',
            await get(`${API}/${path}`),
          );
          if (t.phase === 0 && !result.cycleId) fail('WHOOP sleep has no cycle.');
          const next =
            t.phase < 2
              ? { ...task, target: { ...t, phase: t.phase + 1, cycleId: t.cycleId ?? result.cycleId } }
              : undefined;
          await ctx.runMutation(internal.whoopStore.finishPage, {
            ...claim,
            records: [result],
            nextJob: next,
            ...(!next ? { eventDoneId: t.eventId } : {}),
          });
        } else {
          const result = parseRecord(
            t.kind,
            await get(`${API}/activity/${t.kind}/${encodeURIComponent(t.externalId)}`),
          );
          await ctx.runMutation(internal.whoopStore.finishPage, { ...done, records: [result] });
        }
        return null;
      }
      await budget(resources.length - task.resource);
      const pageOf = async (resource: number, cursor?: string) => {
        const url = new URL(`${API}/${resources[resource]}`);
        url.search = new URLSearchParams({
          limit: '25',
          start: new Date(task.start).toISOString(),
          end: new Date(task.end).toISOString(),
          ...(cursor ? { nextToken: cursor } : {}),
        }).toString();
        const payload = object(await get(url.toString()));
        if (!Array.isArray(payload.records) || payload.records.length > 25) fail('WHOOP returned an invalid page.');
        const nextToken = typeof payload.next_token === 'string' && payload.next_token ? payload.next_token : undefined;
        if (nextToken && nextToken === cursor) fail('WHOOP repeated a pagination cursor.');
        return { records: payload.records.map((r) => parseRecord(kinds[resource], r)), nextToken };
      };
      const records: SensorRecord[] = [];
      let nextJob: Job | undefined;
      let waitMs: number | undefined;
      for (let resource = task.resource; resource < resources.length && !nextJob; resource++) {
        const first = resource === task.resource;
        const page = await pageOf(resource, first ? task.nextToken : undefined).catch((e: unknown) => {
          if (first) throw e;
          waitMs = e instanceof WhoopError ? e.retryMs : undefined;
          return null;
        });
        records.push(...(page?.records ?? []));
        if (!page || page.nextToken)
          nextJob = { start: task.start, end: task.end, resource, ...(page ? { nextToken: page.nextToken } : {}) };
      }
      const known = new Set(c.seen);
      const seen = records.map((r) => hashText(JSON.stringify(r)));
      await ctx.runMutation(internal.whoopStore.finishPage, {
        ...claim,
        records: records.filter((_, i) => !known.has(seen[i])),
        seen: nextJob || task.nextToken || task.resource ? undefined : seen,
        nextJob,
        waitMs,
      });
    } catch (e) {
      if (e instanceof WhoopError && e.status === 404 && c.job.target) {
        await ctx.runMutation(internal.whoopStore.finishPage, {
          ...claim,
          records: [],
          eventDoneId: c.job.target.eventId,
          remove: { kind: c.job.target.kind, externalId: c.job.target.externalId },
        });
        return null;
      }
      if (e instanceof Defer) {
        await ctx.runMutation(internal.whoopStore.defer, { ...claim, delay: e.delay });
        return null;
      }
      const revoked = e instanceof WhoopError && (e.status === 401 || e.status === 400 || e.status === 403);
      await ctx.runMutation(internal.whoopStore.failed, {
        ...claim,
        revoked,
        message: revoked
          ? 'WHOOP access expired. Reconnect to continue.'
          : 'WHOOP could not sync. Your last readings are saved.',
        retryMs: e instanceof WhoopError ? e.retryMs : undefined,
      });
    }
    return null;
  },
});
export const revoke = internalAction({
  args: { connectionId: v.id('whoopConnections') },
  returns: v.null(),
  handler: async (ctx, { connectionId }): Promise<null> => {
    const c = await ctx.runMutation(internal.whoopStore.readConnection, { connectionId });
    if (!c || c.status !== 'disconnecting') return null;
    try {
      await request(`${API}/user/access`, { method: 'DELETE', headers: { Authorization: `Bearer ${c.accessToken}` } });
    } catch {
      // Local erasure must succeed even when the provider is offline or has already revoked the token.
    }
    await ctx.runMutation(internal.whoopStore.erase, { connectionId });
    return null;
  },
});

export const forceRefresh = internalAction({
  args: { connectionId: v.id('whoopConnections') },
  returns: v.boolean(),
  handler: async (ctx, { connectionId }): Promise<boolean> =>
    await ctx.runMutation(internal.whoopStore.expireForRefresh, { connectionId }),
});
