/// <reference types="vite/client" />
import { fail } from '../lib/util';

const files = import.meta.glob<string>('./fixtures/*', { query: '?inline', import: 'default', eager: true });

export function fixture(name: string): Uint8Array<ArrayBuffer> {
  const url = files[`./fixtures/${name}`];
  if (!url) fail(`No fixture ${name}`);
  const b64 = url.slice(url.indexOf(',') + 1);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
