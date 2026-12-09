import type { Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { fail } from './util';

export const SEALED = 'enc1:';
const WRAP = 'mk1:';

export const SECRET_FIELDS = {
  whoopConnections: ['accessToken', 'refreshToken'],
  musicConnections: ['accessToken', 'refreshToken'],
  calendarConnections: ['accessToken', 'refreshToken'],
} as const satisfies Partial<Record<TableNames, readonly string[]>>;
export type SecretTable = keyof typeof SECRET_FIELDS;

export const SEALED_FIELDS = {
  items: ['title', 'summary', 'url'],
  healthRecords: ['title', 'notes', 'provider', 'bodyPart', 'marker', 'value', 'unit', 'refRange'],
  notes: ['title', 'body', 'win', 'change', 'snippet', 'image'],
} as const satisfies Partial<Record<TableNames, readonly string[]>>;
export type SealedTable = keyof typeof SEALED_FIELDS;

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function unb64(text: string) {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

export const isSealed = (value: string) => value === '' || value.startsWith(SEALED);

function masterKeyBytes() {
  const raw = process.env.LIFT_VAULT_KEY;
  if (!raw) return fail('The vault key (LIFT_VAULT_KEY) is not set on this deployment.');
  let bytes: Uint8Array;
  try {
    bytes = unb64(raw.trim());
  } catch {
    return fail('The vault key (LIFT_VAULT_KEY) is not valid base64.');
  }
  if (bytes.length !== 32) fail('The vault key (LIFT_VAULT_KEY) must be 32 bytes.');
  return bytes;
}

const aes = (bytes: Uint8Array, usages: KeyUsage[]) =>
  crypto.subtle.importKey('raw', bytes as BufferSource, { name: 'AES-GCM' }, false, usages);

async function gcm(mode: 'encrypt' | 'decrypt', key: CryptoKey, iv: Uint8Array, aad: string, data: Uint8Array) {
  const params = { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(aad) as BufferSource };
  const out =
    mode === 'encrypt'
      ? await crypto.subtle.encrypt(params, key, data as BufferSource)
      : await crypto.subtle.decrypt(params, key, data as BufferSource);
  return new Uint8Array(out);
}

// Platform: queries and mutations draw randomness from a generator seeded per run, so a nonce also hashes the value it seals.
async function nonce(aad: string, plain: Uint8Array) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const label = enc.encode(aad);
  const input = new Uint8Array(salt.length + label.length + 1 + plain.length);
  input.set(salt, 0);
  input.set(label, salt.length);
  input.set(plain, salt.length + label.length + 1);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 12);
}

async function wrap(userId: Id<'users'>, dataKey: Uint8Array) {
  const iv = await nonce(`lift-key|${userId}`, dataKey);
  const sealed = await gcm('encrypt', await aes(masterKeyBytes(), ['encrypt']), iv, `lift-key|${userId}`, dataKey);
  return `${WRAP}${b64(iv)}:${b64(sealed)}`;
}

async function unwrap(userId: Id<'users'>, wrapped: string) {
  const [, iv, body] = wrapped.split(':');
  if (!wrapped.startsWith(WRAP) || !iv || !body) return fail('A vault key is damaged.');
  try {
    return await gcm('decrypt', await aes(masterKeyBytes(), ['decrypt']), unb64(iv), `lift-key|${userId}`, unb64(body));
  } catch {
    return fail('A vault key could not be opened: is LIFT_VAULT_KEY the key it was made with?');
  }
}

const opened = new WeakMap<object, Map<string, CryptoKey>>();

async function keyFor(ctx: QueryCtx | MutationCtx, userId: Id<'users'>, create: boolean) {
  const cache = opened.get(ctx.db) ?? new Map<string, CryptoKey>();
  opened.set(ctx.db, cache);
  const hit = cache.get(userId);
  if (hit) return hit;
  const row = await ctx.db
    .query('userKeys')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  let raw: Uint8Array;
  if (row) raw = await unwrap(userId, row.wrapped);
  else if (create && 'insert' in ctx.db) {
    raw = crypto.getRandomValues(new Uint8Array(32));
    await (ctx as MutationCtx).db.insert('userKeys', {
      userId,
      wrapped: await wrap(userId, raw),
      createdAt: Date.now(),
    });
  } else return fail('This person has no vault key, so nothing sealed for them can be opened.');
  const key = await aes(raw, ['encrypt', 'decrypt']);
  cache.set(userId, key);
  return key;
}

const place = (userId: Id<'users'>, table: string, field: string) => `${userId}|${table}.${field}`;

export async function seal(ctx: MutationCtx, userId: Id<'users'>, table: string, field: string, plain: string) {
  if (plain === '') return '';
  if (plain.startsWith(SEALED)) fail('Refusing to seal a value twice.');
  const key = await keyFor(ctx, userId, true);
  const aad = place(userId, table, field);
  const bytes = enc.encode(plain);
  const iv = await nonce(aad, bytes);
  return `${SEALED}${b64(iv)}:${b64(await gcm('encrypt', key, iv, aad, bytes))}`;
}

export async function open(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  table: string,
  field: string,
  stored: string,
) {
  if (stored === '' || !stored.startsWith(SEALED)) return stored;
  const [, iv, body] = stored.split(':');
  if (!iv || !body) return fail('A sealed value is damaged.');
  const key = await keyFor(ctx, userId, false);
  try {
    return dec.decode(await gcm('decrypt', key, unb64(iv), place(userId, table, field), unb64(body)));
  } catch {
    return fail('A sealed value could not be opened.');
  }
}

type Tokens = { accessToken?: string; refreshToken?: string };

export async function sealTokens<T extends Tokens>(ctx: MutationCtx, userId: Id<'users'>, table: SecretTable, t: T) {
  const out = { ...t };
  if (t.accessToken !== undefined) out.accessToken = await seal(ctx, userId, table, 'accessToken', t.accessToken);
  if (t.refreshToken !== undefined) out.refreshToken = await seal(ctx, userId, table, 'refreshToken', t.refreshToken);
  return out;
}

export async function openTokens<T extends { userId: Id<'users'>; accessToken: string; refreshToken: string }>(
  ctx: QueryCtx | MutationCtx,
  table: SecretTable,
  row: T,
): Promise<T> {
  return {
    ...row,
    accessToken: await open(ctx, row.userId, table, 'accessToken', row.accessToken),
    refreshToken: await open(ctx, row.userId, table, 'refreshToken', row.refreshToken),
  };
}

const hmacKey = () =>
  crypto.subtle.importKey('raw', masterKeyBytes() as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

async function mac(key: CryptoKey, userId: Id<'users'>, purpose: string, value: string, length: number) {
  const out = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`lift-fp|${userId}|${purpose}|${value}`) as BufferSource,
  );
  return b64(new Uint8Array(out)).slice(0, length);
}

export async function fingerprint(userId: Id<'users'>, purpose: string, value: string) {
  return await mac(await hmacKey(), userId, purpose, value, 32);
}

export async function fingerprinter(userId: Id<'users'>, purpose: string) {
  const key = await hmacKey();
  return (value: string) => mac(key, userId, purpose, value, 22);
}

export async function openField(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  table: SealedTable,
  field: string,
  stored: string | undefined,
) {
  return stored === undefined ? undefined : await open(ctx, userId, table, field, stored);
}
