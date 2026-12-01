import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { httpAction } from './_generated/server';
import { ALERT_KEY_PREFIX } from './core/alerts';
import { sha256Hex } from './lib/crypto';
import { ingest, MAX_BATCH, MAX_BODY, type Message } from './money/ingest';

const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });

const MAX_REQUEST = 64 * 1024;

function keyOf(req: Request): string {
  const header = req.headers.get('Authorization') ?? '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return bearer || (req.headers.get('X-Lift-Key') ?? '').trim();
}

function asTime(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  if (typeof value === 'string' && value.trim() !== '') {
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : at;
  }
  return undefined;
}

export function messagesOf(payload: unknown): Message[] | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const list = Array.isArray(record.messages) ? record.messages : [record];
  const out: Message[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) return null;
    const m = item as Record<string, unknown>;
    const body = m.body ?? m.content ?? m.text;
    const sender = m.sender ?? m.from ?? '';
    if (typeof body !== 'string' || body.trim() === '' || typeof sender !== 'string') return null;
    if (body.length > MAX_BODY) return null;
    const receivedAt = asTime(m.receivedAt ?? m.date);
    out.push({ sender, body, ...(receivedAt !== undefined ? { receivedAt } : {}) });
  }
  return out.length > 0 && out.length <= MAX_BATCH ? out : null;
}

export const alerts = httpAction(async (ctx, req) => {
  const key = keyOf(req);
  if (!key.startsWith(ALERT_KEY_PREFIX)) return reply({ error: 'Send your Lift alert key as a Bearer token.' }, 401);
  const userId: Id<'users'> | null = await ctx.runQuery(internal.moneyCapture.byToken, {
    tokenHash: await sha256Hex(key),
  });
  if (!userId)
    return reply({ error: 'That alert key is not active. Make a new one in Lift → Money → Bank alerts.' }, 401);
  const length = Number(req.headers.get('Content-Length') ?? '0');
  if (length > MAX_REQUEST) return reply({ error: 'That request is too large.' }, 413);
  const text = await req.text();
  if (text.length > MAX_REQUEST) return reply({ error: 'That request is too large.' }, 413);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = text.trim() ? { body: text } : null;
  }
  const messages = messagesOf(payload);
  if (!messages)
    return reply(
      { error: `Send {"sender": "...", "body": "..."} or up to ${MAX_BATCH} of them as {"messages": [...]}.` },
      400,
    );
  try {
    const counts = await ingest(ctx, userId, 'shortcut', messages);
    return reply({ ok: true, ...counts });
  } catch (e) {
    const message = e instanceof ConvexError && typeof e.data === 'string' ? e.data : 'Lift couldn’t take that alert.';
    const status = /too many/i.test(message) ? 429 : /is off/i.test(message) ? 403 : 500;
    return reply({ error: message }, status, status === 429 ? { 'Retry-After': '60' } : {});
  }
});
