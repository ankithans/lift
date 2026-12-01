import { fail } from '../lib/util';
import { env } from '../_generated/server';

const VERSION = 1;

function keyBytes(): Uint8Array<ArrayBuffer> | null {
  const b64 = env.MONEY_FILE_KEY;
  if (!b64) return null;
  try {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return raw.byteLength === 32 ? raw : null;
  } catch {
    return null;
  }
}

export const canSeal = () => keyBytes() !== null;

async function key(usage: 'encrypt' | 'decrypt') {
  const raw = keyBytes();
  if (!raw) fail('Lift can’t keep originals: MONEY_FILE_KEY is not set.');
  return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [usage]);
}

export async function seal(plain: Uint8Array<ArrayBuffer>, context: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(context);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await key('encrypt'), plain),
  );
  const out = new Uint8Array(1 + iv.byteLength + cipher.byteLength);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(cipher, 13);
  return out;
}

export async function unseal(sealed: Uint8Array<ArrayBuffer>, context: string): Promise<Uint8Array<ArrayBuffer>> {
  if (sealed[0] !== VERSION) fail('That original is in a format Lift doesn’t know.');
  const iv = sealed.subarray(1, 13);
  const additionalData = new TextEncoder().encode(context);
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, await key('decrypt'), sealed.subarray(13)),
  );
}
